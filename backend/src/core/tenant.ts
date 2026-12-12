/**
 * Which company the current request or job belongs to.
 *
 * Every company's rows share one database; `db.ts` shows each request only its own.
 * With MULTI_COMPANY unset there is one company, number 1. With it set, using the
 * database outside runAsCompany() throws: there is no default.
 */
import { AsyncLocalStorage } from 'async_hooks';

export type Company = {
  id: number;
  name: string;
  /** The company that used FAMS before there were several. */
  isFirst: boolean;
};

const context = new AsyncLocalStorage<Company>();

export const isMultiCompany = (): boolean => process.env.MULTI_COMPANY === 'true';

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
