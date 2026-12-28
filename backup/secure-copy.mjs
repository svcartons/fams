#!/usr/bin/env node
// Encrypt a complete Compose backup set for an off-device copy, or decrypt one for restore.
// Usage: node backup/secure-copy.mjs encrypt|decrypt <source-dir> <destination-dir> <key-file>
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { appendFile, link, mkdir, open, readFile, readdir, rm, stat } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';

const MAGIC = Buffer.from('FAMSBK01');
const HEADER_BYTES = MAGIC.length + 16 + 12;
const TAG_BYTES = 16;
const [mode, sourceDir, destinationDir, keyPath] = process.argv.slice(2);
if (!['encrypt', 'decrypt'].includes(mode) || !sourceDir || !destinationDir || !keyPath) {
  throw new Error('Usage: secure-copy.mjs encrypt|decrypt <source-dir> <destination-dir> <key-file>');
}
if (resolve(sourceDir) === resolve(destinationDir)) throw new Error('Source and destination must differ');
const keyInfo = await stat(keyPath);
if (!keyInfo.isFile() || (keyInfo.mode & 0o077)) throw new Error('Key file must be private (chmod 600)');
const secret = await readFile(keyPath);
if (secret.length < 32) throw new Error('Key file needs at least 32 random bytes');
await mkdir(destinationDir, { recursive: true, mode: 0o700 });

async function transform(name, encrypt) {
  const source = join(sourceDir, name);
  const outputName = encrypt ? `${name}.enc` : name.slice(0, -4);
  const target = join(destinationDir, outputName);
  const partial = `${target}.partial`;
  try {
    if (encrypt) {
      const salt = randomBytes(16);
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', scryptSync(secret, salt, 32), iv);
      const output = createWriteStream(partial, { flags: 'wx', mode: 0o600 });
      output.write(Buffer.concat([MAGIC, salt, iv]));
      await pipeline(createReadStream(source), cipher, output);
      // Append the authentication tag only after all ciphertext has been written.
      await appendFile(partial, cipher.getAuthTag());
    } else {
      const size = (await stat(source)).size;
      if (size < HEADER_BYTES + TAG_BYTES) throw new Error(`Truncated encrypted backup: ${name}`);
      const handle = await open(source, 'r');
      const header = Buffer.alloc(HEADER_BYTES);
      const tag = Buffer.alloc(TAG_BYTES);
      try {
        await handle.read(header, 0, HEADER_BYTES, 0);
        await handle.read(tag, 0, TAG_BYTES, size - TAG_BYTES);
      } finally {
        await handle.close();
      }
      if (!header.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error(`Unknown backup format: ${name}`);
      const salt = header.subarray(MAGIC.length, MAGIC.length + 16);
      const iv = header.subarray(MAGIC.length + 16, HEADER_BYTES);
      const decipher = createDecipheriv('aes-256-gcm', scryptSync(secret, salt, 32), iv);
      decipher.setAuthTag(tag);
      await pipeline(createReadStream(source, { start: HEADER_BYTES, end: size - TAG_BYTES - 1 }), decipher,
        createWriteStream(partial, { flags: 'wx', mode: 0o600 }));
    }
    await link(partial, target);
    await rm(partial);
    console.log(`${mode} ok: ${basename(target)}`);
  } catch (error) {
    await rm(partial, { force: true });
    throw error;
  }
}

const names = await readdir(sourceDir);
let selected;
if (mode === 'encrypt') {
  const archives = names.filter(name => /^payroll_\d{8}_\d{6}\.tar\.gz$/.test(name)).sort();
  const latest = archives.at(-1);
  if (!latest) throw new Error('No complete payroll archive found');
  const stamp = latest.slice('payroll_'.length, -'.tar.gz'.length);
  const dumps = names.filter(name => name.startsWith('fams_') && name.endsWith(`${stamp}.dump`)).sort();
  if (!dumps.length) throw new Error(`No database dump matches ${latest}`);
  selected = [...dumps, latest];
} else {
  selected = names.filter(name => /^fams_.*\.dump\.enc$|^payroll_\d{8}_\d{6}\.tar\.gz\.enc$/.test(name)).sort();
  if (!selected.length) throw new Error('No encrypted backup files found');
}
for (const name of selected) await transform(name, mode === 'encrypt');
