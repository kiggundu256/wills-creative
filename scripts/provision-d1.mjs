import { readFile, writeFile } from 'node:fs/promises';

const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const apiToken = process.env.CLOUDFLARE_API_TOKEN;
if (!accountId || !apiToken) throw new Error('Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in the GitHub Actions environment.');

const endpoint = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database`;
const headers = { Authorization: `Bearer ${apiToken}`, 'Content-Type': 'application/json' };
async function api(url, options = {}) {
  const response = await fetch(url, { ...options, headers: { ...headers, ...(options.headers || {}) } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.success !== true) throw new Error(body.errors?.map(item => item.message).join('; ') || `Cloudflare API request failed (${response.status}).`);
  return body.result;
}

const databases = await api(`${endpoint}?per_page=100`);
let database = databases.find(item => item.name === 'wills-creative-db');
if (!database) {
  database = await api(endpoint, { method: 'POST', body: JSON.stringify({ name: 'wills-creative-db' }) });
  console.log('Created Cloudflare D1 database wills-creative-db.');
} else {
  console.log('Reusing existing Cloudflare D1 database wills-creative-db.');
}

if (!database.uuid) throw new Error('Cloudflare did not return a database UUID.');
const configPath = new URL('../wrangler.jsonc', import.meta.url);
const config = JSON.parse(await readFile(configPath, 'utf8'));
const binding = config.d1_databases?.find(item => item.binding === 'DB' && item.database_name === 'wills-creative-db');
if (!binding) throw new Error('Expected D1 binding DB / wills-creative-db was not found in wrangler.jsonc.');
binding.database_id = database.uuid;
await writeFile(configPath, JSON.stringify(config, null, 2) + '\n');
console.log('Updated wrangler.jsonc with the real D1 database ID.');
