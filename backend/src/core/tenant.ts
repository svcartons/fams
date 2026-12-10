/**
 * Which company the current request or job belongs to, and that company's database.
 *
 * With REGISTRY_DATABASE_URL unset there is one company and one database, as before.
 * With it set, asking for a database outside runAsCompany() throws: there is no default.
 */
import { AsyncLocalStorage } from 'async_hooks';
import { withFacePhotos } from '../utils/facePhotos';
import { PrismaClient } from '@prisma/client';

export type Company = {
  id: number;
  name: string;
  dbName: string;
  /** The company that used FAMS before there were several. */
  isFirst: boolean;
};

const IDLE_MS = 10 * 60 * 1000;
/** Pools open at once, at 3 connections each. Compose allows PostgreSQL 20 in all. */
const MAX_POOLS = Number(process.env.MAX_COMPANY_POOLS) || 5;
const context = new AsyncLocalStorage<Company>();
const clients = new Map<string, { client: PrismaClient; usedAt: number }>();
let single: PrismaClient | null = null;

export const isMultiCompany = (): boolean => !!process.env.REGISTRY_DATABASE_URL;

export const runAsCompany = <T>(company: Company, fn: () => T): T => context.run(company, fn);

export const currentCompany = (): Company | undefined => context.getStore();

/** Whether the database may be used here. */
export const hasDatabase = (): boolean => !isMultiCompany() || !!context.getStore();

/** Tells companies apart in anything held in memory or on disk. 0 when there is only one. */
export function companyKey(): number {
  if (!isMultiCompany()) return 0;
  const company = context.getStore();
  if (!company) throw new Error('No company in this context');
  return company.id;
}

/** `base` pointed at another database on the same server, with a small connection pool. */
export function databaseUrl(base: string, dbName: string): string {
  const url = new URL(base);
  url.pathname = `/${dbName}`;
  url.searchParams.set('connection_limit', '3');
  url.searchParams.set('pool_timeout', '20');
  return url.toString();
}

function singleClient(): PrismaClient {
  if (single) return single;
  const base = process.env.DATABASE_URL || '';
  // Keep the pool small for the low-memory PostgreSQL config. docker-compose already sets this.
  const url = base.includes('connection_limit')
    ? base
    : `${base}${base.includes('?') ? '&' : '?'}connection_limit=5&pool_timeout=20`;
  single = withFacePhotos(new PrismaClient({ datasources: { db: { url } } }));
  return single;
}

export function companyClient(): PrismaClient {
  if (!isMultiCompany()) return singleClient();
  const company = context.getStore();
  if (!company) throw new Error('No company in this context');
  let entry = clients.get(company.dbName);
  if (!entry) {
    while (clients.size >= MAX_POOLS) closeOldest();
    const url = databaseUrl(process.env.DATABASE_URL || '', company.dbName);
    entry = { client: withFacePhotos(new PrismaClient({ datasources: { db: { url } } })), usedAt: 0 };
    clients.set(company.dbName, entry);
  }
  entry.usedAt = Date.now();
  return entry.client;
}

/** A closed client reconnects by itself if a request still holds it. */
function closeOldest(): void {
  const [dbName, entry] = [...clients].sort((a, b) => a[1].usedAt - b[1].usedAt)[0];
  clients.delete(dbName);
  entry.client.$disconnect().catch(() => {});
}

/** Closes the connections of companies nobody has used for a while. */
setInterval(() => {
  const cutoff = Date.now() - IDLE_MS;
  for (const [dbName, entry] of clients) {
    if (entry.usedAt >= cutoff) continue;
    clients.delete(dbName);
    entry.client.$disconnect().catch(() => {});
  }
}, 60 * 1000).unref();
