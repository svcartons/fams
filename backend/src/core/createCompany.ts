/** Makes a company with its own database, for the sign-up page and the owner's command. */
import bcrypt from 'bcryptjs';
import { randomBytes } from 'crypto';
import prisma from '../db';
import { ensureKioskTokenSetting } from '../utils/ensureKioskToken';
import { createDatabase, dropDatabase, migrate } from './provision';
import { addCompany, claimUsername, removeCompany, setCompanyContact, updateCompany } from './registry';
import { databaseUrl, runAsCompany } from './tenant';

export class UsernameTaken extends Error {}

export type NewCompany = {
  name: string;
  username: string;
  password: string;
  adminName?: string;
  /** Who the FAMS owner can call about this company. */
  contact?: { name: string; mobile: string };
  shifts?: Array<{ name: string; startTime: string; endTime: string; capacity: number }>;
  settings?: Record<string, string>;
  /** Skips the button-by-button tour. */
  hasSeenOnboarding?: boolean;
  answers?: Record<string, string>;
};

export async function createCompany(input: NewCompany): Promise<number> {
  const { name, username } = input;
  const id = await addCompany(name, false, null);
  // The suffix keeps two setups on one server, or a restored registry, from colliding
  const dbName = `fams_company_${id}_${randomBytes(3).toString('hex')}`;
  let created = false;
  try {
    if (!(await claimUsername(username, id))) throw new UsernameTaken(`The username "${username}" is already taken`);
    if (input.contact) await setCompanyContact(id, input.contact, input.answers);
    await createDatabase(dbName);
    created = true;
    await updateCompany(id, { dbName });
    await migrate(databaseUrl(process.env.DATABASE_URL!, dbName));
    await runAsCompany({ id, name, dbName, isFirst: false }, async () => {
      await prisma.user.create({
        data: {
          username,
          name: input.adminName || name,
          role: 'admin',
          passwordHash: await bcrypt.hash(input.password, 10),
          authProvider: 'local',
          hasSeenOnboarding: input.hasSeenOnboarding ?? false,
        },
      });
      for (const shift of input.shifts ?? []) await prisma.shift.create({ data: shift });
      for (const [key, value] of Object.entries(input.settings ?? {})) {
        await prisma.systemSetting.create({ data: { key, value } });
      }
      await ensureKioskTokenSetting();
      await prisma.$disconnect();
    });
    await updateCompany(id, { status: 'active' });
    return id;
  } catch (err) {
    // Only ever drops the database made a moment ago
    if (created) await dropDatabase(dbName);
    await removeCompany(id);
    throw err;
  }
}
