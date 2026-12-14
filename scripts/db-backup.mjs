import {spawn} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {createReadStream, createWriteStream} from 'node:fs';
import {link, mkdtemp, rm, stat, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {pipeline} from 'node:stream/promises';
import {backupPrefix, expiredBackupKeys, isBackupKey} from './lib/db-backup-retention.mjs';

const countSql = `select json_build_object(
  'posts', (select count(*) from public.posts),
  'post_media', (select count(*) from public.post_media),
  'post_items', (select count(*) from public.post_items),
  'profiles', (select count(*) from public.profiles),
  'auth.users', (select count(*) from auth.users),
  'jobs', (select count(*) from public.jobs)
)`;


function subprocess(command, args, options = {}) {
  const child = spawn(command, args, {stdio: 'ignore', signal: AbortSignal.timeout(300_000), ...options});
  const done = new Promise((resolve) => {
    child.once('error', () => resolve(false));
    child.once('close', code => resolve(code === 0));
  });
  return {child, done};
}

function postgresEnv(connection) {
  const url = new URL(connection);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || !url.username || !url.pathname.slice(1)) {
    throw Error('Invalid database configuration');
  }
  const ssl = url.searchParams.get('sslmode') ?? 'require';
  if (!['require', 'verify-ca', 'verify-full'].includes(ssl) &&
      !(ssl === 'disable' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))) {
    throw Error('Production backup requires TLS');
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
  const env = postgresEnv(process.env.SUPABASE_DB_URL);
  const tool = subprocess('pg_dump', ['--version'], {env, stdio: ['ignore', 'pipe', 'ignore']});
  let versionText = '';
  for await (const chunk of tool.child.stdout) versionText += chunk;
  if (!await tool.done || !/^pg_dump \(PostgreSQL\) 17\./.test(versionText)) throw Error('PostgreSQL dump tool version mismatch');
  const recipient = process.env.DB_BACKUP_AGE_RECIPIENT;
  if (!recipient || !/^age1[a-z0-9]+$/.test(recipient)) throw Error('Invalid age recipient');
  const {child, done} = subprocess('psql', ['-XqAt', '-v', 'ON_ERROR_STOP=1'], {
    env, stdio: ['pipe', 'pipe', 'ignore']
  });
  child.stdin.on('error', () => {});
  const lines = createInterface({input: child.stdout});
  try {
    child.stdin.write(`begin isolation level repeatable read read only;
      set local statement_timeout='20s';
      select json_build_object('snapshot',pg_export_snapshot(),
        'version',current_setting('server_version_num')::int/10000,'counts',(${countSql}));\n`);
    const result = await lines[Symbol.asyncIterator]().next();
    if (result.done) throw Error('Could not export database snapshot');
    const {snapshot, version, counts} = JSON.parse(result.value);
    if (version !== 17 || !/^[0-9A-F-]+$/.test(snapshot) ||
        Object.values(counts).some(count => !Number.isSafeInteger(count) || count < 0)) {
      throw Error('Invalid PostgreSQL 17 snapshot');
    }
    const dump = join(scratch, 'database.dump');
    const resultDump = subprocess('pg_dump', [
      '--snapshot='+snapshot, '--format=custom', '--lock-wait-timeout=10s', '--file='+dump
    ], {env});
    if (!await resultDump.done || (await stat(dump)).size === 0) throw Error('Database dump failed');
    await writeFile(join(scratch, 'counts.json'), JSON.stringify(counts)+'\n', {mode: 0o600});
  } finally {
    child.stdin.end('rollback;\n');
    lines.close();
    await done;
  }

  const tar = subprocess('tar', ['-C', scratch, '-cf', '-', 'database.dump', 'counts.json'], {
    stdio: ['ignore', 'pipe', 'ignore']
  });
  const encrypted = join(scratch, 'archive.age');
  const age = subprocess('age', ['--encrypt', '--recipient', recipient, '--output', encrypted], {
    stdio: ['pipe', 'ignore', 'ignore']
  });
  const [piped, tarOk, encryptedOk] = await Promise.all([
    pipeline(tar.child.stdout, age.child.stdin).then(() => true, () => false), tar.done, age.done
  ]);
  if (!piped || !tarOk || !encryptedOk || (await stat(encrypted)).size === 0) throw Error('Archive encryption failed');
  await link(encrypted, output);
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
    throw Error('Invalid backup R2 configuration');
  }
  const client = new S3Client({
    endpoint: 'https://'+R2_ACCOUNT_ID+'.r2.cloudflarestorage.com', region: 'auto', maxAttempts: 2,
    credentials: {accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY}
  });
  const send = command => client.send(command, {abortSignal: AbortSignal.timeout(90_000)});
  const date = new Date().toISOString().slice(0, 10);
  const key = backupPrefix+date+'-'+randomUUID().replaceAll('-', '')+'.tar.age';
  const archive = join(scratch, 'upload.age');
  try {
    if (mode === 'download') {
      const [key, output] = requested;
      if (!isBackupKey(key)) throw Error('Invalid archive key');
      const response = await send(new GetObjectCommand({Bucket: R2_BUCKET, Key: key}));
      await pipeline(response.Body, createWriteStream(archive, {mode: 0o600}), {signal: AbortSignal.timeout(90_000)});
      const checksum = await sha256(archive);
      if ((await stat(archive)).size !== response.ContentLength || checksum !== response.Metadata?.sha256) {
        throw Error('Downloaded archive failed verification');
      }
      await link(archive, output);
      return;
    }
    await capture(archive, scratch);
    const bytes = (await stat(archive)).size;
    const checksum = await sha256(archive);
    await send(new PutObjectCommand({
      Bucket: R2_BUCKET, Key: key, Body: createReadStream(archive), ContentLength: bytes,
      IfNoneMatch: '*', ContentType: 'application/octet-stream', Metadata: {sha256: checksum}
    }));
    const returned = await send(new GetObjectCommand({Bucket: R2_BUCKET, Key: key}));
    const readback = join(scratch, 'readback.age');
    await pipeline(returned.Body, createWriteStream(readback, {mode: 0o600}), {signal: AbortSignal.timeout(90_000)});
    if ((await stat(readback)).size !== bytes || await sha256(readback) !== checksum) {
      throw Error('Uploaded archive failed verification');
    }
    const older = [];
    let cursor;
    do {
      const page = await send(new ListObjectsV2Command({Bucket: R2_BUCKET, Prefix: backupPrefix, ContinuationToken: cursor}));
      older.push(...(page.Contents ?? []).map(item => item.Key));
      cursor = page.IsTruncated ? page.NextContinuationToken : undefined;
      if (page.IsTruncated && !cursor) throw Error('Incomplete backup listing');
    } while (cursor);
    for (const prior of expiredBackupKeys(older, key)) {
      await send(new DeleteObjectCommand({Bucket: R2_BUCKET, Key: prior}));
    }
    console.log(JSON.stringify({key, bytes, sha256: checksum}));
  } finally {
    client.destroy();
  }
}

process.umask(0o077);
const [mode, first, second, extra] = process.argv.slice(2);
let scratch;
try {
  if (extra || !(mode === 'capture' && first && !second || mode === 'upload' && !first ||
      mode === 'download' && first && second)) throw Error('Invalid backup command');
  const output = mode === 'capture' ? resolve(first) : mode === 'download' ? resolve(second) : undefined;
  scratch = await mkdtemp(join(output ? dirname(output) : tmpdir(), '.myfoodai-db-backup-'));
  if (mode === 'capture') await capture(output, scratch);
  else await transfer(mode, scratch, [first, output]);
} catch {
  console.error('Nightly database backup failed.');
  process.exitCode = 1;
} finally {
  if (scratch) await rm(scratch, {recursive: true, force: true});
}
