import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = new URL('../public/', import.meta.url);
test('public website pages exist', async () => {
  for (const page of ['index.html','about.html','services.html','portfolio.html','contact.html','admin/login.html','admin/dashboard.html']) {
    const html = await readFile(new URL(page, root), 'utf8');
    assert.match(html, /<html lang="en">/);
    assert.match(html, /WILLS/);
  }
});
test('design and admin scripts are present', async () => {
  const css = await readFile(new URL('css/styles.css', root), 'utf8');
  const js = await readFile(new URL('js/admin.js', root), 'utf8');
  assert.match(css, /--gold/);
  assert.match(js, /api\/admin\/session/);
});
