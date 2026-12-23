/**
 * Manage companies. Run from backend/ after `npm run build`:
 *   npm run company -- name "<name of the company already using FAMS>"
 *   npm run company -- add "<company name>" <admin username>
 *   npm run company -- list | answers <id> | disable <id> | enable <id> | reset-password <username>
 * Passwords are asked for, or read from COMPANY_PASSWORD. Never pass one as an argument.
 */
import { hashPassword } from '../utils/passwords';
import readline from 'readline';
import prisma from '../db';
import { createCompany } from '../core/createCompany';
import { ONBOARDING_QUESTIONS } from '../utils/onboardingQuestions';
import { companyAnswers, companyById, companyForUsername, listCompanies, listContacts, updateCompany } from '../core/registry';
import { isMultiCompany, runAsCompany } from '../core/tenant';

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

/** The company that used FAMS before there were several is company 1. */
async function nameFirst(name: string) {
  const first = (await listCompanies()).find((c) => c.isFirst);
  if (!first) throw new Error('The first company is missing; run the database migrations');
  await updateCompany(first.id, { name });
  console.log(`Company ${first.id} is now called "${name}".`);
}

async function add(name: string, username: string) {
  if (!isMultiCompany()) throw new Error('Set MULTI_COMPANY=true first: with it off, every sign-in is company 1');
  const password = await askPassword();
  const id = await createCompany({ name, username, password });
  console.log(`Added "${name}" as company ${id}. It signs in as "${username}".`);
}

async function answers(id: number) {
  const saved = await companyAnswers(id);
  const asked = Object.entries(ONBOARDING_QUESTIONS).filter(([key]) => saved[key]);
  console.log(asked.map(([key, question]) => `${question}  ${saved[key]}`).join('\n') || 'No answers saved.');
}

async function setStatus(id: number, status: 'active' | 'disabled') {
  const company = await companyById(id);
  if (!company) throw new Error(`No company ${id}`);
  await updateCompany(id, { status });
  console.log(`Company ${id} is now ${status}. The server notices within 30 seconds.`);
}

async function resetPassword(username: string) {
  const company = await companyForUsername(username);
  if (!company) throw new Error(`No company has the username "${username}"`);
  const passwordHash = await hashPassword(await askPassword());
  await runAsCompany(company, async () => {
    const user = await prisma.user.findFirst({ where: { username: { equals: username, mode: 'insensitive' } } });
    if (!user) throw new Error(`"${username}" is not one of that company's users`);
    await prisma.user.update({ where: { id: user.id }, data: { passwordHash, mfaEnabled: false, mfaSecret: null, sessionVersion: { increment: 1 } } });
    await prisma.auditLog.create({
      data: { actor: 'System', action: 'Password Reset (command)', target: user.username, details: 'Set by the FAMS owner', ipAddress: 'System' },
    });
  });
  console.log(`Password changed for "${username}".`);
}

async function main() {
  const [command, first, second] = process.argv.slice(2);
  if (command === 'name' && first) return nameFirst(first);
  if (command === 'add' && first && second) return add(first, second);
  if (command === 'answers' && first) return answers(Number(first));
  if (command === 'disable' && first) return setStatus(Number(first), 'disabled');
  if (command === 'enable' && first) return setStatus(Number(first), 'active');
  if (command === 'reset-password' && first) return resetPassword(first);
  if (command === 'list') {
    const contacts = await listContacts();
    for (const c of await listCompanies()) console.log([c.id, c.status, c.name, contacts.get(c.id)].filter(Boolean).join('\t'));
    return;
  }
  throw new Error('Usage: company name "<name>" | add "<name>" <username> | list | answers <id> | disable <id> | enable <id> | reset-password <username>');
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err.message);
    process.exit(1);
  },
);
