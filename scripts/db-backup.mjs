import {spawn} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {createReadStream, createWriteStream} from 'node:fs';
import {link, mkdtemp, rm, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {backupPrefix, expiredBackupKeys, hasFreshBackup, isBackupKey} from './lib/db-backup-retention.mjs';

const countSql = `select json_build_object(
  'posts', (select count(*) from public.posts),
  'post_media', (select count(*) from public.post_media),
  'post_items', (select count(*) from public.post_items),
  'profiles', (select count(*) from public.profiles),
  'auth.users', (select count(*) from auth.users),
  'jobs', (select count(*) from public.jobs)
)`;


class BackupFailure extends Error {}

let phase = 'configuration';
const fail = message => { throw new BackupFailure(message); };
const timeout = (name, fallback) => {
  const seconds = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 3600) fail('Invalid backup timeout');
  return seconds*1000;
};

function subprocess(command, args, options = {}) {
  const {timeoutMs = 30_000, ...spawnOptions} = options;
  const child = spawn(command, args, {stdio: 'ignore', signal: AbortSignal.timeout(timeoutMs), ...spawnOptions});
  let interrupted = false;
  const done = new Promise(resolve => {
    child.once('error', () => { interrupted = true; });
    child.once('close', code => resolve({ok: code === 0 && !interrupted, code}));
  });
  return {child, done};
}

function requireSuccess(result, message) {
  if (!result.ok) fail(message+' (exit '+(result.code ?? 'unavailable')+')');
}

async function publishFile(source, destination) {
  try { await link(source, destination); }
  catch (error) {
    if (error.code === 'EEXIST') fail('Output file already exists');
    throw error;
  }
}

function postgresEnv(connection) {
  const url = new URL(connection);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || !url.username || !url.pathname.slice(1)) {
    fail('Invalid database configuration');
  }
  const ssl = url.searchParams.get('sslmode') ?? 'require';
  if (!['require', 'verify-ca', 'verify-full'].includes(ssl) &&
      !(ssl === 'disable' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))) {
    fail('Production backup requires TLS');
  }
  return {
    PATH: process.env.PATH, LC_ALL: 'C.UTF-8',
    PGHOST: url.hostname.replace(/^\[|\]$/g, ''), PGPORT: url.port || '5432',
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)), PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password), PGSSLMODE: ssl, PGCONNECT_TIMEOUT: '5',
    PGOPTIONS: '-c default_transaction_read_only=on'
  };
}

async function capture(output, scratch) {
  phase = 'database configuration';
  const env = postgresEnv(process.env.SUPABASE_DB_URL);
  const databaseDeadline = timeout('DB_BACKUP_DUMP_TIMEOUT_SECONDS', 300);
  const encryptionDeadline = timeout('DB_BACKUP_ENCRYPT_TIMEOUT_SECONDS', 300);
  phase = 'client version';
  const tool = subprocess('pg_dump', ['--version'], {env, stdio: ['ignore', 'pipe', 'ignore']});
  let versionText = '';
  for await (const chunk of tool.child.stdout) versionText += chunk;
  requireSuccess(await tool.done, 'Could not check pg_dump version');
  if (!/^pg_dump \(PostgreSQL\) 17\./.test(versionText)) fail('PostgreSQL dump tool version mismatch');
  phase = 'snapshot';
  const recipient = process.env.DB_BACKUP_AGE_RECIPIENT;
  if (!recipient || !/^age1[a-z0-9]+$/.test(recipient)) fail('Invalid age recipient');
  const {child, done} = subprocess('psql', ['-XqAt', '-v', 'ON_ERROR_STOP=1'], {
    env, timeoutMs: Math.max(databaseDeadline,encryptionDeadline)+30_000, stdio: ['pipe', 'pipe', 'ignore']
  });
  child.stdin.on('error', () => {});
  const lines = createInterface({input: child.stdout});
  try {
    child.stdin.write(`begin isolation level repeatable read read only;
      set local statement_timeout='20s';
      select json_build_object('snapshot',pg_export_snapshot(),
        'version',current_setting('server_version_num')::int/10000,'counts',(${countSql}));\n`);
    const result = await lines[Symbol.asyncIterator]().next();
    if (result.done) {
      requireSuccess(await done, 'Could not export database snapshot');
      fail('Database returned no snapshot');
    }
    const {snapshot, version, counts} = JSON.parse(result.value);
    if (version !== 17 || !/^[0-9A-F-]+$/.test(snapshot) ||
        Object.values(counts).some(count => !Number.isSafeInteger(count) || count < 0)) {
      fail('Invalid PostgreSQL 17 snapshot');
    }
    phase = 'database dump';
    const encrypted = join(scratch, 'archive.age');
    const dump = subprocess('pg_dump', [
      '--snapshot='+snapshot, '--format=custom', '--lock-wait-timeout=10s'
    ], {env, timeoutMs: databaseDeadline, stdio: ['ignore', 'pipe', 'ignore']});
    const age = subprocess('age', ['--encrypt', '--recipient', recipient, '--output', encrypted], {
      timeoutMs: encryptionDeadline, stdio: ['pipe', 'ignore', 'ignore']
    });
    // Keep the manifest and the binary dump inside one age stream. The newline
    // ends only the JSON header. No plaintext database archive is staged.
    const source = Readable.from((async function* () {
      yield Buffer.from(JSON.stringify({format: 1, counts})+'\n');
      yield* dump.child.stdout;
    })());
    const [piped, dumped, encryptedOk] = await Promise.all([
      pipeline(source, age.child.stdin).then(() => true, () => false), dump.done, age.done
    ]);
    requireSuccess(dumped, 'Database dump failed');
    phase = 'archive encryption';
    requireSuccess(encryptedOk, 'Age encryption failed');
    if (!piped || (await stat(encrypted)).size === 0) fail('Encrypted archive is incomplete');
    await publishFile(encrypted, output);
  } finally {
    child.stdin.end('rollback;\n');
    lines.close();
    await done;
  }
}

async function sha256(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

async function transfer(mode, scratch, requested) {
  const {
    S3Client, PutObjectCommand, GetObjectCommand, ListObjectsV2Command, DeleteObjectCommand
  } = await import('@aws-sdk/client-s3');
  const {R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY} = process.env;
  if (!/^[a-f0-9]{32}$/.test(R2_ACCOUNT_ID ?? '') || !R2_BUCKET || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY) {
    fail('Invalid backup R2 configuration');
  }
  const client = new S3Client({
    endpoint: 'https://'+R2_ACCOUNT_ID+'.r2.cloudflarestorage.com', region: 'auto', maxAttempts: 2,
    credentials: {accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY}
  });
  const transferDeadline = timeout('DB_BACKUP_TRANSFER_TIMEOUT_SECONDS', 90);
  const send = command => client.send(command, {abortSignal: AbortSignal.timeout(transferDeadline)});
  const date = new Date().toISOString().slice(0, 10);
  const key = backupPrefix+date+'-'+randomUUID().replaceAll('-', '')+'.pgdump.age';
  const archive = join(scratch, 'upload.age');
  const list = async () => {
    const entries = [];
    let cursor;
    do {
      const page = await send(new ListObjectsV2Command({Bucket: R2_BUCKET, Prefix: backupPrefix, ContinuationToken: cursor}));
      entries.push(...(page.Contents ?? []));
      cursor = page.IsTruncated ? page.NextContinuationToken : undefined;
      if (page.IsTruncated && !cursor) fail('Incomplete backup listing');
    } while (cursor);
    return entries;
  };
  try {
    if (mode === 'check') {
      phase = 'R2 freshness';
      if (!hasFreshBackup(await list(), Date.now())) fail('No backup in the last 26 hours');
      return;
    }
    if (mode === 'download') {
      phase = 'R2 download';
      const [key, output] = requested;
      if (!isBackupKey(key)) fail('Invalid archive key');
      const response = await send(new GetObjectCommand({Bucket: R2_BUCKET, Key: key}));
      await pipeline(response.Body, createWriteStream(archive, {mode: 0o600}), {signal: AbortSignal.timeout(transferDeadline)});
      const checksum = await sha256(archive);
      if ((await stat(archive)).size !== response.ContentLength || checksum !== response.Metadata?.sha256) {
        fail('Downloaded archive failed verification');
      }
      await publishFile(archive, output);
      return;
    }
    await capture(archive, scratch);
    const bytes = (await stat(archive)).size;
    const checksum = await sha256(archive);
    phase = 'R2 upload';
    await send(new PutObjectCommand({
      Bucket: R2_BUCKET, Key: key, Body: createReadStream(archive), ContentLength: bytes,
      IfNoneMatch: '*', ContentType: 'application/octet-stream', Metadata: {sha256: checksum}
    }));
    phase = 'R2 read-back';
    try {
      const returned = await send(new GetObjectCommand({Bucket: R2_BUCKET, Key: key}));
      const readback = join(scratch, 'readback.age');
      await pipeline(returned.Body, createWriteStream(readback, {mode: 0o600}), {
        signal: AbortSignal.timeout(transferDeadline)
      });
      if ((await stat(readback)).size !== bytes || await sha256(readback) !== checksum) {
        fail('Uploaded archive failed verification');
      }
    } catch (error) {
      try { await send(new DeleteObjectCommand({Bucket: R2_BUCKET, Key: key})); }
      catch { fail('Read-back failed and the new unverified archive could not be removed'); }
      throw error;
    }
    console.log(JSON.stringify({key, bytes, sha256: checksum}));
    phase = 'R2 retention';
    const keys = (await list()).map(item => item.Key);
    for (const prior of expiredBackupKeys(keys, key)) {
      await send(new DeleteObjectCommand({Bucket: R2_BUCKET, Key: prior}));
    }
  } finally {
    client.destroy();
  }
}

process.umask(0o077);
const [mode, first, second, extra] = process.argv.slice(2);
let scratch;
try {
  if (extra || !(mode === 'capture' && first && !second || ['upload','check'].includes(mode) && !first ||
      mode === 'download' && first && second)) fail('Invalid backup command');
  const output = mode === 'capture' ? resolve(first) : mode === 'download' ? resolve(second) : undefined;
  scratch = await mkdtemp(join(output ? dirname(output) : tmpdir(), '.myfoodai-db-backup-'));
  if (mode === 'capture') await capture(output, scratch);
  else await transfer(mode, scratch, [first, output]);
} catch (error) {
  const status = error?.$metadata?.httpStatusCode;
  const reason = error instanceof BackupFailure ? error.message : 'Operation did not complete';
  console.error('Nightly database backup failed ['+phase+']: '+reason+
    (Number.isInteger(status) ? ' (HTTP '+status+')' : ''));
  process.exitCode = 1;
} finally {
  if (scratch) await rm(scratch, {recursive: true, force: true});
}
