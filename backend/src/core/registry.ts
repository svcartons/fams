/**
 * The list of companies and which username belongs to which. It holds no passwords:
 * those stay in each company's own database.
 */
import { PrismaClient } from '@prisma/client';
import { currentCompany, isMultiCompany, runAsCompany, type Company } from './tenant';

export type CompanyRecord = Company & { status: 'active' | 'disabled' | 'creating' | 'broken' };

let registry: PrismaClient | null = null;

// Only raw SQL runs on this client, so the FAMS schema it was generated from does not matter.
function db(): PrismaClient {
  const url = process.env.REGISTRY_DATABASE_URL;
  if (!url) throw new Error('REGISTRY_DATABASE_URL is not set');
  if (!registry) {
    const pooled = new URL(url);
    pooled.searchParams.set('connection_limit', '2');
    registry = new PrismaClient({ datasources: { db: { url: pooled.toString() } } });
  }
  return registry;
}

export async function createRegistryTables(): Promise<void> {
  await db().$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS companies (
    id serial PRIMARY KEY,
    name text NOT NULL,
    db_name text UNIQUE,
    status text NOT NULL,
    is_first boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
  )`);
  await db().$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS logins (
    username text PRIMARY KEY,
    company_id integer NOT NULL REFERENCES companies (id) ON DELETE CASCADE
  )`);
  // Added later, so also on a registry made before
  await db().$executeRawUnsafe('ALTER TABLE companies ADD COLUMN IF NOT EXISTS contact_name text, ADD COLUMN IF NOT EXISTS mobile text, ADD COLUMN IF NOT EXISTS answers text');
}

type Row = { id: number; name: string; db_name: string; status: CompanyRecord['status']; is_first: boolean };
const toCompany = (r: Row): CompanyRecord => ({ id: r.id, name: r.name, dbName: r.db_name, status: r.status, isFirst: r.is_first });

export async function listCompanies(): Promise<CompanyRecord[]> {
  const rows = await db().$queryRaw<Row[]>`SELECT id, name, db_name, status, is_first FROM companies ORDER BY id`;
  return rows.map(toCompany);
}

/** Cached briefly, so disabling a company takes effect within this long. */
const TTL_MS = 30_000;
let cached: { at: number; companies: CompanyRecord[] } | null = null;

export function forgetCompanies(): void {
  cached = null;
}

async function companies(): Promise<CompanyRecord[]> {
  if (!cached || Date.now() - cached.at >= TTL_MS) cached = { at: Date.now(), companies: await listCompanies() };
  return cached.companies;
}

export const companyById = async (id: number) => (await companies()).find((c) => c.id === id);
export const firstCompany = async () => (await companies()).find((c) => c.isFirst);

const normalise = (username: string) => username.trim().toLowerCase();

export async function companyForUsername(username: string): Promise<CompanyRecord | undefined> {
  const rows = await db().$queryRaw<{ company_id: number }[]>`
    SELECT company_id FROM logins WHERE username = ${normalise(username)}`;
  return rows[0] ? companyById(rows[0].company_id) : undefined;
}

export async function addCompany(name: string, isFirst: boolean, dbName: string | null): Promise<number> {
  // The first company is always number 1, however many tries it takes: kiosks rely on it
  const rows = isFirst
    ? await db().$queryRaw<{ id: number }[]>`
        INSERT INTO companies (id, name, db_name, status, is_first) VALUES (1, ${name}, ${dbName}, 'creating', true) RETURNING id`
    : await db().$queryRaw<{ id: number }[]>`
        INSERT INTO companies (name, db_name, status, is_first) VALUES (${name}, ${dbName}, 'creating', false) RETURNING id`;
  if (isFirst) await db().$executeRaw`SELECT setval('companies_id_seq', 1)`;
  forgetCompanies();
  return rows[0].id;
}

export async function updateCompany(id: number, change: { status?: CompanyRecord['status']; dbName?: string }): Promise<void> {
  if (change.status) await db().$executeRaw`UPDATE companies SET status = ${change.status} WHERE id = ${id}`;
  if (change.dbName) await db().$executeRaw`UPDATE companies SET db_name = ${change.dbName} WHERE id = ${id}`;
  forgetCompanies();
}

export async function setCompanyContact(id: number, contact: { name: string; mobile: string }, answers: Record<string, string> = {}): Promise<void> {
  await db().$executeRaw`
    UPDATE companies SET contact_name = ${contact.name}, mobile = ${contact.mobile}, answers = ${JSON.stringify(answers)} WHERE id = ${id}`;
}

/** What a company answered when it signed up. */
export async function companyAnswers(id: number): Promise<Record<string, string>> {
  const rows = await db().$queryRaw<{ answers: string | null }[]>`SELECT answers FROM companies WHERE id = ${id}`;
  return JSON.parse(rows[0]?.answers || '{}');
}

/** Who to call for each company that signed itself up. */
export async function listContacts(): Promise<Map<number, string>> {
  const rows = await db().$queryRaw<{ id: number; contact_name: string; mobile: string }[]>`
    SELECT id, contact_name, mobile FROM companies WHERE mobile IS NOT NULL`;
  return new Map(rows.map((r) => [r.id, `${r.contact_name} ${r.mobile}`]));
}

export async function removeCompany(id: number): Promise<void> {
  await db().$executeRaw`DELETE FROM companies WHERE id = ${id}`;
  forgetCompanies();
}

/** Takes a username for a company. False when anyone, anywhere, already has it. */
export async function claimUsername(username: string, companyId: number): Promise<boolean> {
  const added = await db().$executeRaw`
    INSERT INTO logins (username, company_id) VALUES (${normalise(username)}, ${companyId}) ON CONFLICT DO NOTHING`;
  return added === 1;
}

/** As above for the current company. Always true when there is only one company. */
export async function reserveUsername(username: string): Promise<boolean> {
  if (!isMultiCompany()) return true;
  return claimUsername(username, currentCompany()!.id);
}

export async function releaseUsername(username: string): Promise<void> {
  if (!isMultiCompany()) return;
  await db().$executeRaw`
    DELETE FROM logins WHERE username = ${normalise(username)} AND company_id = ${currentCompany()!.id}`;
}

/** Runs a job once for every company that can be used. One failure does not stop the rest. */
export async function forEachCompany(job: () => Promise<unknown>, onError: (error: unknown, company?: Company) => void): Promise<void> {
  if (!isMultiCompany()) {
    await job().catch((err) => onError(err));
    return;
  }
  try {
    for (const company of await listCompanies()) {
      if (company.status !== 'active') continue;
      await runAsCompany(company, job).catch((err) => onError(err, company));
    }
  } catch (err) {
    onError(err);
  }
}
