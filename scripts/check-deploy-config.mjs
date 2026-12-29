import { readFile, access } from 'node:fs/promises';

const config = JSON.parse(await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
const errors = [];
if (!config.name) errors.push('Worker name is missing.');
if (!config.main) errors.push('Worker entry point is missing.');
else await access(new URL(`../${config.main}`, import.meta.url)).catch(() => errors.push(`Worker entry point does not exist: ${config.main}`));
if (!config.assets?.directory) errors.push('Static assets directory is missing.');
else await access(new URL(`../${config.assets.directory.replace(/^\.\//, '')}`, import.meta.url)).catch(() => errors.push(`Static assets directory does not exist: ${config.assets.directory}`));
if (!Array.isArray(config.d1_databases) || config.d1_databases.length === 0) errors.push('At least one D1 database binding is required.');
for (const database of config.d1_databases || []) {
  if (!database.binding || !database.database_name) errors.push('D1 binding and database name are required.');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(database.database_id || '')) {
    errors.push(`D1 database "${database.database_name || 'unknown'}" has no valid database ID. Create it in Cloudflare and copy its ID into wrangler.jsonc.`);
  }
}
if (errors.length) {
  console.error('Deployment configuration is not ready:\n- ' + errors.join('\n- '));
  process.exit(1);
}
console.log('Cloudflare deployment configuration looks structurally ready.');
