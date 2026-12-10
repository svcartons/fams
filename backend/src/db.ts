import type { PrismaClient } from '@prisma/client';
import { companyClient } from './core/tenant';

/**
 * The database of the company in this request or job. Every use looks the company up
 * again, so nothing that imports this can hold on to another company's connection.
 */
const prisma = new Proxy({} as PrismaClient, {
  get(_target, property) {
    const client = companyClient();
    const value = Reflect.get(client, property);
    return typeof value === 'function' ? value.bind(client) : value;
  },
});

// Compliance audit records are retained. Archival belongs in the backup/export
// pipeline so the primary ledger is never silently deleted by a web process.

export default prisma;
