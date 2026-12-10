/** Creating and migrating company databases. */
import { execFile } from 'child_process';
import path from 'path';
import { promisify } from 'util';
import { PrismaClient } from '@prisma/client';
import { listCompanies, updateCompany } from './registry';
import { databaseUrl, isMultiCompany } from './tenant';

const run = promisify(execFile);
const ROOT = path.join(__dirname, '..', '..');

export async function migrate(url: string): Promise<void> {
  const prisma = require.resolve('prisma/build/index.js');
  await run(process.execPath, [prisma, 'migrate', 'deploy'], { cwd: ROOT, env: { ...process.env, DATABASE_URL: url } });
}

export const databaseName = (url: string): string => decodeURIComponent(new URL(url).pathname.slice(1));

/** Runs one statement on the server FAMS already uses. Names are checked: they cannot be parameters. */
async function onServer(sql: (name: string) => string, name: string): Promise<void> {
  if (!/^[a-z0-9_]+$/i.test(name)) throw new Error(`Unsafe database name: ${name}`);
  const client = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL! } } });
  try {
    await client.$executeRawUnsafe(sql(name));
  } finally {
    await client.$disconnect();
  }
}

export const createDatabase = (name: string) => onServer((n) => `CREATE DATABASE "${n}"`, name);
export const dropDatabase = (name: string) => onServer((n) => `DROP DATABASE IF EXISTS "${n}" WITH (FORCE)`, name);

/**
 * Brings every database up to date before the server starts. A company whose database
 * will not migrate is marked broken and left out; the others carry on.
 */
export async function migrateAll(log: (message: string) => void = console.log): Promise<void> {
  if (!isMultiCompany()) {
    await migrate(process.env.DATABASE_URL!);
    return;
  }
  for (const company of await listCompanies()) {
    if (company.status !== 'active' && company.status !== 'broken') continue;
    try {
      await migrate(databaseUrl(process.env.DATABASE_URL!, company.dbName));
      if (company.status === 'broken') await updateCompany(company.id, { status: 'active' });
    } catch (err) {
      await updateCompany(company.id, { status: 'broken' });
      log(`Company ${company.id} could not be migrated and is unavailable: ${(err as Error).message}`);
    }
  }
}
