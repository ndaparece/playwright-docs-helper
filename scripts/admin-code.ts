// Makes your private owner code and saves it in .env. It does not show the code on the screen.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { newCode } from '../src/access.ts';

const file = new URL('../.env', import.meta.url);
const current = existsSync(file) ? readFileSync(file, 'utf8') : '';
if (/^ADMIN_CODE=\S/m.test(current)) console.log('ADMIN_CODE is already in .env. To change it, delete that line and run this again.');
else {
  const line = `ADMIN_CODE=${newCode()}-${newCode()}`;
  const next = /^ADMIN_CODE=.*$/m.test(current) ? current.replace(/^ADMIN_CODE=.*$/m, line)
    : `${current}${current && !current.endsWith('\n') ? '\n' : ''}\n# Your private owner code. Never share it.\n${line}\n`;
  writeFileSync(file, next);
  console.log('Saved ADMIN_CODE in .env. Open that file to see it.');
}
