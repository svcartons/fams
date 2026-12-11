/**
 * The list of companies and which username belongs to which, in the main database outside
 * row security. It holds no passwords: those are in each company's own rows.
 */
import { ownerDatabase as db } from '../db';
import { companyKey, runAsCompany, type Company } from './tenant';

export type CompanyStatus = 'active' | 'disabled';
export type CompanyRecord = Company & { status: CompanyStatus };

const toCompany = (c: { id: number; name: string; status: string; isFirst: boolean }): CompanyRecord => ({
  id: c.id,
  name: c.name,
  status: c.status === 'active' ? 'active' : 'disabled',
  isFirst: c.isFirst,
});

export async function listCompanies(): Promise<CompanyRecord[]> {
  return (await db.company.findMany({ orderBy: { id: 'asc' } })).map(toCompany);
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

export const normaliseUsername = (username: string) => username.trim().toLowerCase();

export async function companyForUsername(username: string): Promise<CompanyRecord | undefined> {
  const login = await db.login.findUnique({ where: { username: normaliseUsername(username) } });
  return login ? companyById(login.companyId) : undefined;
}

export async function updateCompany(id: number, change: { name?: string; status?: CompanyStatus }): Promise<void> {
  await db.company.update({ where: { id }, data: change });
  forgetCompanies();
}

/** What a company answered when it signed up. */
export async function companyAnswers(id: number): Promise<Record<string, string>> {
  const company = await db.company.findUnique({ where: { id }, select: { answers: true } });
  return JSON.parse(company?.answers || '{}');
}

/** Who to call for each company that signed itself up. */
export async function listContacts(): Promise<Map<number, string>> {
  const rows = await db.company.findMany({ where: { mobile: { not: null } }, select: { id: true, contactName: true, mobile: true } });
  return new Map(rows.map((r) => [r.id, `${r.contactName} ${r.mobile}`]));
}

/** The company of the current request or job; company 1 when there is only one. */
const ownCompany = () => companyKey() || 1;

/** Takes a username for the current company. False when anyone, anywhere, already has it. */
export async function reserveUsername(username: string): Promise<boolean> {
  const added = await db.$executeRaw`
    INSERT INTO logins (username, company_id) VALUES (${normaliseUsername(username)}, ${ownCompany()}) ON CONFLICT DO NOTHING`;
  return added === 1;
}

export async function releaseUsername(username: string): Promise<void> {
  await db.login.deleteMany({ where: { username: normaliseUsername(username), companyId: ownCompany() } });
}

/** Runs a job once for every company that can be used. One failure does not stop the rest. */
export async function forEachCompany(job: () => Promise<unknown>, onError: (error: unknown, company?: Company) => void): Promise<void> {
  try {
    for (const company of await listCompanies()) {
      if (company.status !== 'active') continue;
      await runAsCompany(company, async () => await job()).catch((err) => onError(err, company));
    }
  } catch (err) {
    onError(err);
  }
}
