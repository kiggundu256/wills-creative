import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';

const root = new URL('../public/', import.meta.url);
const repoRoot = new URL('../', import.meta.url);

test('all public website and administrator pages exist', async () => {
  for (const page of ['index.html', 'about.html', 'services.html', 'portfolio.html', 'contact.html', 'admin/login.html', 'admin/dashboard.html']) {
    const html = await readFile(new URL(page, root), 'utf8');
    assert.match(html, /<html lang="en">/);
    assert.match(html, /WILLS/);
  }
});

test('public pages do not reference missing local assets', async () => {
  for (const page of ['index.html', 'about.html', 'services.html', 'portfolio.html', 'contact.html', 'admin/login.html', 'admin/dashboard.html']) {
    const html = await readFile(new URL(page, root), 'utf8');
    const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(match => match[1]);
    for (const ref of refs) {
      if (!ref.startsWith('/') || ref.startsWith('//') || ref.startsWith('/api/')) continue;
      await access(new URL(ref.split(/[?#]/)[0].slice(1), root));
    }
  }
});

test('design assets and admin script are present', async () => {
  const css = await readFile(new URL('css/styles.css', root), 'utf8');
  const js = await readFile(new URL('js/admin.js', root), 'utf8');
  assert.match(css, /--gold/);
  assert.match(js, /api\/admin\/session/);
  assert.match(js, /location\.replace/);
});

test('D1 migrations include request protection tables and indexes', async () => {
  const initial = await readFile(new URL('migrations/0001_initial.sql', repoRoot), 'utf8');
  const protection = await readFile(new URL('migrations/0002_request_protection.sql', repoRoot), 'utf8');
  assert.match(initial, /CREATE TABLE IF NOT EXISTS login_attempts/);
  assert.match(protection, /ALTER TABLE login_attempts ADD COLUMN ip/);
  assert.match(protection, /CREATE TABLE IF NOT EXISTS enquiry_attempts/);
});

test('API includes database health, URL validation and request throttling', async () => {
  const server = await readFile(new URL('src/index.js', repoRoot), 'utf8');
  assert.match(server, /enquiry_attempts/);
  assert.match(server, /WHERE \(email=\? OR ip=\?\)/);
  assert.match(server, /safeHttpsUrl/);
  assert.match(server, /database: 'connected'/);
});

test('Cloudflare worker config points to the API entry and public assets', async () => {
  const config = await readFile(new URL('wrangler.jsonc', repoRoot), 'utf8');
  assert.match(config, /"main":\s*"src\/index\.js"/);
  assert.match(config, /"directory":\s*"\.\/public"/);
  assert.match(config, /"binding":\s*"DB"/);
});
