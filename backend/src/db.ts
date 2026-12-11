/**
 * The database, as seen by the company in this request or job.
 *
 * Every company's rows live in the same tables, and PostgreSQL row security shows a
 * connection only the rows of the company named in `app.company_id`. Each query here runs
 * in a transaction that sets it first, for that transaction only, so a pooled connection
 * never carries one company's setting into another's query.
 *
 * Await queries inside the company's context. Prisma runs a query only when it is awaited;
 * one awaited outside the context finds no company and fails without touching any rows.
 */
import { Prisma, PrismaClient } from '@prisma/client';
import { currentCompany, isMultiCompany } from './core/tenant';
import { withFacePhotos } from './utils/facePhotos';

/** The company whose rows may be used here. With several companies off, it is company 1. */
export function companyId(): number {
  const company = currentCompany();
  if (company) return company.id;
  if (isMultiCompany()) throw new Error('No company in this context');
  return 1;
}

// Employee codes, setting names and device event ids are unique within a company only.
export const settingKey = (key: string) => ({ companyId_key: { companyId: companyId(), key } });
export const workerCode = (employeeCode: string) => ({ companyId_employeeCode: { companyId: companyId(), employeeCode } });
export const deviceEvent = (clientEventId: string) => ({ companyId_clientEventId: { companyId: companyId(), clientEventId } });

function poolUrl(): string {
  const base = process.env.DATABASE_URL || '';
  // Keep the pool small for the low-memory PostgreSQL config. docker-compose already sets this.
  return base.includes('connection_limit')
    ? base
    : `${base}${base.includes('?') ? '&' : '?'}connection_limit=5&pool_timeout=20`;
}

const base = withFacePhotos(new PrismaClient({ datasources: { db: { url: poolUrl() } } }));

/**
 * The same database with no company set: for the tables outside row security only
 * (companies, logins, error reports). Every company table reads as empty through it.
 */
export const ownerDatabase = base;

type Runner = Pick<PrismaClient, '$executeRaw'>;
/** Inside a transaction, shows it company `id`'s rows from here on. */
export const setCompany = (db: Runner, id: number) =>
  db.$executeRaw`SELECT set_config('app.company_id', ${String(id)}, true)`;

/** Several companies rely on row security, which a superuser or BYPASSRLS user skips. */
export async function checkRowSecurity(): Promise<void> {
  if (!isMultiCompany()) return;
  const [me] = await base.$queryRaw<{ rolsuper: boolean; rolbypassrls: boolean }[]>`
    SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`;
  if (!me || me.rolsuper || me.rolbypassrls) {
    throw new Error('MULTI_COMPANY needs a database user that cannot bypass row security');
  }
}

/** Model queries: set the company, then run the query, in one transaction. */
const scoped = base.$extends({
  query: {
    $allModels: {
      async $allOperations({ args, query }) {
        const [, result] = await base.$transaction([setCompany(base, companyId()), query(args)]);
        return result;
      },
    },
  },
});

type TransactionOptions = { maxWait?: number; timeout?: number; isolationLevel?: Prisma.TransactionIsolationLevel };

/** A transaction that sees only this company's rows. */
function transaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>, options?: TransactionOptions): Promise<T> {
  if (typeof fn !== 'function') {
    throw new Error('Pass a function to prisma.$transaction, not a list of queries');
  }
  const id = companyId();
  return base.$transaction(async (tx) => {
    await setCompany(tx, id);
    return fn(tx);
  }, options);
}

const RAW = new Set<PropertyKey>(['$queryRaw', '$executeRaw', '$queryRawUnsafe', '$executeRawUnsafe']);

export type CompanyDatabase = Omit<PrismaClient, '$transaction'> & { $transaction: typeof transaction };

const prisma = new Proxy(scoped, {
  get(target, property) {
    if (property === '$transaction') return transaction;
    if (RAW.has(property)) {
      return (...args: unknown[]) =>
        transaction((tx) => (tx as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[property as string](...args));
    }
    return Reflect.get(target, property);
  },
}) as unknown as CompanyDatabase;

// Compliance audit records are retained. Archival belongs in the backup/export
// pipeline so the primary ledger is never silently deleted by a web process.

export default prisma;
