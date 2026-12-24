#!/usr/bin/env node
// #1592 / #1225 Step B: upload a local venue area-file directory to private R2.
// Run by hand after import_overture.py, with the R2_* variables in the environment.
import {readdir, readFile} from 'node:fs/promises';
import {join, relative, sep} from 'node:path';
import {S3Client, PutObjectCommand, HeadObjectCommand} from '@aws-sdk/client-s3';
import {createHash} from 'node:crypto';

const args = Object.fromEntries(process.argv.slice(2).reduce((rows, arg, index, all) => {
  if (arg.startsWith('--')) {
    const next = all[index + 1];
    rows.push([arg.slice(2), next === undefined || next.startsWith('--') ? true : next]);
  }
  return rows;
}, []));
const dir = args.dir;
const release = args.release;
if (!dir || !release) { console.error('usage: upload_venues.mjs --dir <local-out> --release <release> [--prefix venues]'); process.exit(2); }
const prefix = args.prefix ?? 'venues';
const account = process.env.R2_ACCOUNT_ID, bucket = process.env.R2_BUCKET;
const accessKeyId = process.env.R2_ACCESS_KEY_ID, secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
if (!account || !bucket || !accessKeyId || !secretAccessKey) { console.error('R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY are required'); process.exit(2); }
const endpoint = process.env.R2_ENDPOINT?.trim() || `https://${account}.r2.cloudflarestorage.com`;
const client = new S3Client({region: 'auto', endpoint, forcePathStyle: true, credentials: {accessKeyId, secretAccessKey}, maxAttempts: 2});

async function files(root) {
  const out = [];
  for (const entry of await readdir(root, {withFileTypes: true})) {
    const full = join(root, entry.name);
    if (entry.isDirectory()) out.push(...await files(full));
    else out.push(full);
  }
  return out;
}
function contentType(key) {
  if (key.endsWith('.json.gz')) return 'application/gzip';
  if (key.endsWith('.json')) return 'application/json';
  if (key.endsWith('.txt')) return 'text/plain; charset=utf-8';
  return 'application/octet-stream';
}
async function same(key, local, bytes) {
  try {
    const head = await client.send(new HeadObjectCommand({Bucket: bucket, Key: key}));
    const etag = String(head.ETag ?? '').replaceAll('"', '');
    if (!/^[a-f0-9]{32}$/i.test(etag)) return false;
    return etag.toLowerCase() === createHash('md5').update(bytes).digest('hex');
  } catch { return false; }
}
const root = join(dir, prefix);
const manifestFile = join(root, 'manifest.json');
const manifest = JSON.parse(await readFile(manifestFile, 'utf8'));
if (manifest.release !== release) { console.error(`manifest release ${manifest.release} does not match --release ${release}`); process.exit(2); }
if (manifest.partial && !args['allow-partial']) { console.error('Refusing to upload a partial (--bbox/--points-file) manifest without --allow-partial: it would replace full tiles in R2.'); process.exit(2); }
let uploaded = 0, skipped = 0;
const manifestRel = `${prefix}/manifest.json`;
const all = (await files(root)).map(file => ({file, key: relative(dir, file).split(sep).join('/')})).filter(entry => !entry.key.endsWith('.tmp'));
const manifestEntry = all.find(entry => entry.key === manifestRel);
const rest = all.filter(entry => entry.key !== manifestRel);
let cursor = 0;
async function worker() {
  while (cursor < rest.length) {
    const {file, key} = rest[cursor++];
    const bytes = await readFile(file);
    if (await same(key, file, bytes)) { skipped++; continue; }
    await client.send(new PutObjectCommand({Bucket: bucket, Key: key, Body: bytes, ContentType: contentType(key)}));
    uploaded++;
  }
}
await Promise.all(Array.from({length: Math.min(8, rest.length)}, () => worker()));
// The manifest switches live lookups to the new release, so it goes last, after every tile and licence.
if (manifestEntry) {
  const bytes = await readFile(manifestEntry.file);
  if (await same(manifestEntry.key, manifestEntry.file, bytes)) skipped++;
  else { await client.send(new PutObjectCommand({Bucket: bucket, Key: manifestEntry.key, Body: bytes, ContentType: 'application/json'})); uploaded++; }
}
console.log(JSON.stringify({release, files: uploaded + skipped, uploaded, skipped, manifestKey: `${prefix}/manifest.json`}));
