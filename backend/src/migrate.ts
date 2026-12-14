/** Brings the database up to date before the server starts. Every company shares it. */
import { execFile } from 'child_process';
import path from 'path';
import { promisify } from 'util';

const run = promisify(execFile);
const prisma = require.resolve('prisma/build/index.js');

run(process.execPath, [prisma, 'migrate', 'deploy'], { cwd: path.join(__dirname, '..') }).then(
  ({ stdout }) => {
    process.stdout.write(stdout);
    process.exit(0);
  },
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
