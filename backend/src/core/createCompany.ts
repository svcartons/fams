/** Makes a company, for the sign-up page and the owner's command. All of it or nothing. */
import { hashPassword } from '../utils/passwords';
import { Prisma } from '@prisma/client';
import { ownerDatabase, setCompany } from '../db';
import { newKioskToken } from '../utils/ensureKioskToken';
import { forgetCompanies, normaliseUsername } from './registry';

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
  const passwordHash = await hashPassword(input.password);
  try {
    const id = await ownerDatabase.$transaction(async (tx) => {
      const company = await tx.company.create({
        data: {
          name,
          status: 'active',
          contactName: input.contact?.name,
          mobile: input.contact?.mobile,
          answers: input.contact ? JSON.stringify(input.answers ?? {}) : undefined,
          logins: { create: { username: normaliseUsername(username) } },
        },
      });
      // From here on this transaction sees, and writes, only the new company's rows
      await setCompany(tx, company.id);
      await tx.user.create({
        data: {
          username,
          name: input.adminName || name,
          role: 'admin',
          passwordHash,
          authProvider: 'local',
          hasSeenOnboarding: input.hasSeenOnboarding ?? false,
        },
      });
      for (const shift of input.shifts ?? []) await tx.shift.create({ data: shift });
      const settings = { ...input.settings, sec_kiosk_token: newKioskToken(company.id) };
      for (const [key, value] of Object.entries(settings)) await tx.systemSetting.create({ data: { key, value } });
      return company.id;
    });
    forgetCompanies();
    return id;
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new UsernameTaken(`The username "${username}" is already taken`);
    }
    throw err;
  }
}
