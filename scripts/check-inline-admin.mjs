import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';

const html = await readFile(new URL('../public/admin/new-dashboard.html', import.meta.url), 'utf8');
const match = html.match(/<script type="module">([\\s\\S]*?)<\\/script>/i);
if (!match) throw new Error('New administrator dashboard module script was not found.');
const check = spawnSync(process.execPath, ['--check', '--input-type=module'], { input: match[1], encoding: 'utf8' });
if (check.stdout) process.stdout.write(check.stdout);
if (check.stderr) process.stderr.write(check.stderr);
if (check.status !== 0) process.exit(check.status || 1);
console.log('New administrator dashboard module syntax is valid.');
