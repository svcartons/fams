/**
 * Manage companies. Run from backend/ after `npm run build`:
 *   npm run company -- init "<name of the company already using FAMS>"
 *   npm run company -- add "<company name>" <admin username>
 *   npm run company -- list | answers <id> | disable <id> | enable <id> | reset-password <username>
 * Passwords are asked for, or read from COMPANY_PASSWORD. Never pass one as an argument.
 */
import bcrypt from 'bcryptjs';
import readline from 'readline';
import prisma from '../db';
import { createCompany } from '../core/createCompany';
import { ONBOARDING_QUESTIONS } from '../utils/onboardingQuestions';
import { createDatabase, databaseName, migrate } from '../core/provision';
import {
  addCompany, claimUsername, companyAnswers, companyById, companyForUsername, createRegistryTables,
  listCompanies, listContacts, removeCompany, updateCompany,
} from '../core/registry';
import { databaseUrl, isMultiCompany, runAsCompany } from '../core/tenant';

const MIN_PASSWORD = 12;

async function askPassword(): Promise<string> {
  let password = process.env.COMPANY_PASSWORD || '';
  if (!password) {
    const input = readline.createInterface({ input: process.stdin, output: process.stdout });
    password = await new Promise((resolve) => input.question('Password (typed text is shown): ', resolve));
    input.close();
  }
  if (password.length < MIN_PASSWORD) throw new Error(`Password must be at least ${MIN_PASSWORD} characters`);
  return password;
}

async function init(name: string) {
  const dbName = databaseName(process.env.DATABASE_URL!);
  const registryName = databaseName(process.env.REGISTRY_DATABASE_URL!);
  if (registryName === dbName) throw new Error('REGISTRY_DATABASE_URL must name its own database');
  await createDatabase(registryName).catch((err) => {
    if (!/already exists/i.test(String(err.message))) throw err;
  });
  await createRegistryTables();
  if ((await listCompanies()).length > 0) throw new Error('Already set up');

  const id = await addCompany(name, true, dbName);
  const company = { id, name, dbName, isFirst: true };
  try {
    const users = await runAsCompany(company, async () => await prisma.user.findMany({ select: { username: true } }));
    const clashes: string[] = [];
    for (const { username } of users) {
      if (!(await claimUsername(username, id))) clashes.push(username);
    }
    if (clashes.length) {
      throw new Error(`These usernames differ only in capitals. Rename them first: ${clashes.join(', ')}`);
    }
    await updateCompany(id, { status: 'active' });
    console.log(`"${name}" is company ${id}, with ${users.length} user(s): ${users.map((u) => u.username).join(', ')}`);
  } catch (err) {
    await removeCompany(id);
    throw err;
  }
}

async function add(name: string, username: string) {
  if ((await listCompanies()).length === 0) throw new Error('Run "init" first');
  const password = await askPassword();
  const id = await createCompany({ name, username, password });
  console.log(`Added "${name}" as company ${id}. It signs in as "${username}".`);
}

async function answers(id: number) {
  await createRegistryTables();
  const saved = await companyAnswers(id);
  const asked = Object.entries(ONBOARDING_QUESTIONS).filter(([key]) => saved[key]);
  console.log(asked.map(([key, question]) => `${question}  ${saved[key]}`).join('\n') || 'No answers saved.');
}

async function setStatus(id: number, status: 'active' | 'disabled') {
  const company = await companyById(id);
  if (!company) throw new Error(`No company ${id}`);
  if (status === 'active') await migrate(databaseUrl(process.env.DATABASE_URL!, company.dbName));
  await updateCompany(id, { status });
  console.log(`Company ${id} is now ${status}. The server notices within 30 seconds.`);
}

async function resetPassword(username: string) {
  const company = await companyForUsername(username);
  if (!company) throw new Error(`No company has the username "${username}"`);
  const passwordHash = await bcrypt.hash(await askPassword(), 10);
  await runAsCompany(company, async () => {
    const user = await prisma.user.findFirst({ where: { username: { equals: username, mode: 'insensitive' } } });
    if (!user) throw new Error(`"${username}" is not in that company's database`);
    await prisma.user.update({ where: { id: user.id }, data: { passwordHash, mfaEnabled: false, mfaSecret: null } });
    await prisma.auditLog.create({
      data: { actor: 'System', action: 'Password Reset (command)', target: user.username, details: 'Set by the FAMS owner', ipAddress: 'System' },
    });
  });
  console.log(`Password changed for "${username}".`);
}

async function main() {
  if (!isMultiCompany()) throw new Error('Set REGISTRY_DATABASE_URL first');
  const [command, first, second] = process.argv.slice(2);
  if (command === 'init' && first) return init(first);
  if (command === 'add' && first && second) return add(first, second);
  if (command === 'answers' && first) return answers(Number(first));
  if (command === 'disable' && first) return setStatus(Number(first), 'disabled');
  if (command === 'enable' && first) return setStatus(Number(first), 'active');
  if (command === 'reset-password' && first) return resetPassword(first);
  if (command === 'list') {
    await createRegistryTables();
    const contacts = await listContacts();
    for (const c of await listCompanies()) console.log([c.id, c.status, c.name, contacts.get(c.id)].filter(Boolean).join('\t'));
    return;
  }
  throw new Error('Usage: company init "<name>" | add "<name>" <username> | list | answers <id> | disable <id> | enable <id> | reset-password <username>');
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err.message);
    process.exit(1);
  },
);
