import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';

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


test('new multi-administrator portal pages are present and protected from indexing', async () => {
  for (const page of ['admin/new-login.html', 'admin/new-dashboard.html', 'admin/new-reset-password.html']) {
    const html = await readFile(new URL(page, root), 'utf8');
    assert.match(html, /noindex,nofollow/);
    assert.match(html, /<html lang="en">/);
  }
});

test('multi-administrator migration defines isolated accounts, sessions and audit tables', async () => {
  const migration = await readFile(new URL('migrations/0003_admin_v2.sql', repoRoot), 'utf8');
  for (const table of ['admin_users', 'admin_user_permissions', 'admin_v2_sessions', 'admin_audit_logs']) {
    assert.match(migration, new RegExp('CREATE TABLE IF NOT EXISTS ' + table));
  }
  assert.match(migration, /UNIQUE COLLATE NOCASE/);
  assert.match(migration, /ON DELETE CASCADE/);
});

test('multi-administrator API enforces password policy, role permissions and session invalidation', async () => {
  const server = await readFile(new URL('src/admin-v2.js', repoRoot), 'utf8');
  assert.match(server, /PBKDF2/);
  assert.match(server, /iterations: 310000/);
  assert.match(server, /Only the Owner can manage administrator accounts/);
  assert.match(server, /last active Owner cannot be suspended or demoted/);
  assert.match(server, /DELETE FROM admin_v2_sessions WHERE admin_id=\?/);
  assert.match(server, /ADMIN_V2_SETUP_TOKEN/);
  assert.match(server, /replace\(\/\^Bearer\\s\+\/i/);
  assert.match(server, /\^\[\^\\s@\]\+@/);
});

test('administrator list uses text nodes rather than injecting database values as HTML', async () => {
  const dashboard = await readFile(new URL('admin/new-dashboard.html', root), 'utf8');
  assert.match(dashboard, /textContent=String\(value\?\?''\)/);
  assert.match(dashboard, /replaceChildren\(heading,table\)/);
  assert.doesNotMatch(dashboard, /data\.admins\.map\(a=>'<tr>/);
});


test('administrator recovery does not depend on email services or paid bindings', async () => {
  const server = await readFile(new URL('src/admin-v2.js', repoRoot), 'utf8');
  const config = await readFile(new URL('wrangler.jsonc', repoRoot), 'utf8');
  const recovery = await readFile(new URL('admin/new-reset-password.html', root), 'utf8');
  assert.doesNotMatch(server, /sendRecoveryEmail|forgot-password|\/auth\/reset-password/);
  assert.doesNotMatch(config, /send_email|EMAIL/);
  assert.match(recovery, /Email-based recovery is intentionally disabled/);
  assert.match(server, /admin\.password_reset_by_owner/);
});


test('new multi-admin sessions can use the existing content dashboard with scoped permissions', async () => {
  const server = await readFile(new URL('src/index.js', repoRoot), 'utf8');
  const dashboard = await readFile(new URL('admin/dashboard.html', root), 'utf8');
  const script = await readFile(new URL('js/admin.js', root), 'utf8');
  assert.match(server, /wc_admin_v2/);
  assert.match(server, /admin_v2_sessions/);
  assert.ok(server.includes("path.startsWith('/api/admin/projects/')"));
  assert.ok(server.includes("path.startsWith('/api/admin/projects/')"));
  assert.match(server, /enquiries\.view/);
  assert.match(server, /settings\.manage/);
  assert.match(server, /req\.adminAuthVersion === 2/);
  assert.match(dashboard, /admin-management-link/);
  assert.match(script, /api\('\/api\/v2\/admin\/auth\/me'\)/);
});

test('new login opens the full content dashboard after authentication', async () => {
  const login = await readFile(new URL('admin/new-login.html', root), 'utf8');
  assert.match(login, /location\.href='\/admin\/dashboard\.html'/);
});


test('temporary administrator passwords must be changed before opening the content dashboard', async () => {
  const script = await readFile(new URL('js/admin.js', root), 'utf8');
  assert.match(script, /must_change_password/);
  assert.match(script, /location\.replace\('\/admin\/new-dashboard\.html'\)/);
});


test('role-specific dashboard hides edit controls from view-only administrators', async () => {
  const script = await readFile(new URL('js/admin.js', root), 'utf8');
  assert.match(script, /button\.hidden = !permitted/);
  assert.match(script, /canManageProjects/);
  assert.match(script, /canManageEnquiries/);
  assert.match(script, /'View only'/);
});


test('new administrator sessions take precedence over legacy sessions and unknown routes fail closed', async () => {
  const server = await readFile(new URL('src/index.js', repoRoot), 'utf8');
  assert.ok(server.indexOf("const v2Token = cookieValue(req.headers.cookie, 'wc_admin_v2')") < server.indexOf("const legacyToken = cookieValue(req.headers.cookie, COOKIE)"));
  assert.match(server, /if \(requiredPermissions === null\) return jsonError\(res, 403/);
  assert.match(server, /path\.startsWith\('\/api\/admin\/projects\/'\)/);
});





test('Owner account management can inspect and update each administrator role and permission set', async () => {
  const server = await readFile(new URL('src/admin-v2.js', repoRoot), 'utf8');
  const dashboard = await readFile(new URL('admin/new-dashboard.html', root), 'utf8');
  assert.match(server, /SELECT admin_id,permission FROM admin_user_permissions/);
  assert.match(server, /permissions: admin\.role === 'owner' \? OWNER_PERMISSIONS/);
  assert.match(dashboard, /Manage access/);
  assert.match(dashboard, /Save access/);
  assert.match(dashboard, /permissions:\[\.\.\.form\.querySelectorAll/);
});


test('inline administrator dashboard syntax checker is included in CI', async () => {
  const workflow = await readFile(new URL('.github/workflows/ci.yml', repoRoot), 'utf8');
  const checker = await readFile(new URL('scripts/check-inline-admin.mjs', repoRoot), 'utf8');
  assert.match(workflow, /node scripts\/check-inline-admin\.mjs/);
  assert.match(checker, /--input-type=module/);
  assert.match(checker, /new-dashboard\.html/);
});


test('Owner bootstrap is race-safe and administrator creation batches account, permissions and audit writes', async () => {
  const server = await readFile(new URL('src/admin-v2.js', repoRoot), 'utf8');
  assert.ok(server.includes("WHERE NOT EXISTS (SELECT 1 FROM admin_users)"));
  assert.ok(server.includes("await db.batch(statements)"));
  assert.ok(server.includes("INSERT INTO admin_user_permissions(admin_id,permission) SELECT id,? FROM admin_users WHERE email=?"));
  assert.ok(server.includes("INSERT INTO admin_audit_logs(actor_id,target_admin_id,action,details) SELECT"));
});


test('new administrator logout clears both new and legacy browser session cookies', async () => {
  const server = await readFile(new URL('src/admin-v2.js', repoRoot), 'utf8');
  assert.match(server, /wc_session=; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=0/);
});


test('Owner-only administrator and security permissions cannot be granted to ordinary accounts', async () => {
  const server = await readFile(new URL('src/admin-v2.js', repoRoot), 'utf8');
  assert.match(server, /!\['admins\.view','admins\.manage','security\.view'\]\.includes\(x\)/);
});


test('administrator permission updates cannot delegate Owner-only permissions', async () => {
  const server = await readFile(new URL('src/admin-v2.js', repoRoot), 'utf8');
  assert.ok(server.includes("filter(x=>ALL_PERMISSIONS.includes(x) && !['admins.view','admins.manage','security.view'].includes(x))"));
});

test('new multi-administrator sessions are non-expiring and survive content dashboard authorization', async () => {
  const auth = await readFile(new URL('src/admin-v2.js', repoRoot), 'utf8');
  const server = await readFile(new URL('src/index.js', repoRoot), 'utf8');
  const migration = await readFile(new URL('migrations/0004_persistent_admin_sessions.sql', repoRoot), 'utf8');
  assert.match(auth, /VALUES\(\?,\?,NULL\)/);
  assert.match(auth, /s\.expires_at IS NULL OR s\.expires_at>\?/);
  assert.match(server, /s\.expires_at IS NULL OR s\.expires_at>\?/);
  assert.match(server, /Max-Age=\$\{SESSION_COOKIE_SECONDS\}/);
  assert.match(migration, /expires_at INTEGER,/);
  assert.match(migration, /SELECT id_hash, admin_id, NULL, created_at FROM admin_v2_sessions/);
});

test('Owner can revoke another administrator’s persistent sessions and session revocation is audited', async () => {
  const auth = await readFile(new URL('src/admin-v2.js', repoRoot), 'utf8');
  const dashboard = await readFile(new URL('public/admin/new-dashboard.html', repoRoot), 'utf8');
  assert.match(auth, /\/revoke-sessions/);
  assert.match(auth, /DELETE FROM admin_v2_sessions WHERE admin_id=\?/);
  assert.match(auth, /admin\.sessions_revoked/);
  assert.match(dashboard, /Revoke sessions/);
});

test('new login clearly explains persistent sessions and does not offer unavailable email recovery', async () => {
  const login = await readFile(new URL('admin/new-login.html', root), 'utf8');
  assert.match(login, /session stays active until you log out or the Owner revokes it/);
  assert.match(login, /fetch\('\/api\/v2\/admin\/auth\/me'\)/);
  assert.doesNotMatch(login, /Forgot your password/);
});

test('legacy and new session lifetimes remain separate during rollout', async () => {
  const server = await readFile(new URL('src/index.js', repoRoot), 'utf8');
  assert.match(server, /LEGACY_SESSION_SECONDS = 60 \* 60 \* 8/);
  assert.match(server, /SESSION_COOKIE_SECONDS = 400 \* 24 \* 60 \* 60/);
  assert.match(server, /Max-Age=\$\{LEGACY_SESSION_SECONDS\}/);
});

test('Owner bootstrap and password recovery are available as a manual no-deploy workflow', async () => {
  const workflow = await readFile(new URL('.github/workflows/manage-owner-v2.yml', repoRoot), 'utf8');
  assert.match(workflow, /workflow_dispatch/);
  assert.match(workflow, /bootstrap/);
  assert.match(workflow, /recover/);
  assert.match(workflow, /admin_v2_sessions WHERE admin_id=\?/);
  assert.match(workflow, /must_change_password=1/);
  assert.match(workflow, /No Worker deployment, plan upgrade or paid service was triggered/);
});

test('Owner can reset another administrator password and revoke sessions without email', async () => {
  const server = await readFile(new URL('src/admin-v2.js', repoRoot), 'utf8');
  const dashboard = await readFile(new URL('admin/new-dashboard.html', root), 'utf8');
  assert.match(server, /\/users\/:id\/reset-password/);
  assert.match(server, /must_change_password=1/);
  assert.match(server, /admin\.password_reset_by_owner/);
  assert.match(dashboard, /Reset password/);
  assert.match(dashboard, /temporaryPassword:resetInput\.value/);
});

test('temporary-password accounts cannot call privileged v2 administrator APIs', async () => {
  const server = await readFile(new URL('src/admin-v2.js', repoRoot), 'utf8');
  assert.match(server, /must_change_password && !\['\/api\/v2\/admin\/auth\/me','\/api\/v2\/admin\/auth\/change-password','\/api\/v2\/admin\/auth\/logout'\]/);
});

test('standard administrator login route forwards to the new multi-admin portal', async () => {
  const login = await readFile(new URL('admin/login.html', root), 'utf8');
  assert.match(login, /location\.replace\('\/admin\/new-login\.html'\)/);
});

test('administrator password inputs and APIs enforce bounded lengths', async () => {
  const server = await readFile(new URL('src/admin-v2.js', repoRoot), 'utf8');
  const login = await readFile(new URL('admin/new-login.html', root), 'utf8');
  const dashboard = await readFile(new URL('admin/new-dashboard.html', root), 'utf8');
  assert.match(server, /password\.length > 200/);
  assert.match(login, /maxlength="200"/);
  assert.match(dashboard, /maxlength="200"/);
});

test('Owner recovery workflow inline JavaScript is syntactically valid', async () => {
  const workflow = await readFile(new URL('.github/workflows/manage-owner-v2.yml', repoRoot), 'utf8');
  const script = workflow.match(/node --input-type=module <<'NODE'\n([\s\S]*?)\n\s+NODE/);
  assert.ok(script, 'Owner workflow must contain its Node recovery script');
  const checked = spawnSync(process.execPath, ['--check', '--input-type=module'], { input: script[1], encoding: 'utf8' });
  assert.equal(checked.status, 0, checked.stderr);
});

test('all administrators can change passwords and temporary accounts are gated until updated', async () => {
  const dashboard = await readFile(new URL('admin/new-dashboard.html', root), 'utf8');
  const server = await readFile(new URL('src/admin-v2.js', repoRoot), 'utf8');
  assert.match(dashboard, /id="password-heading">Change password/);
  assert.doesNotMatch(dashboard, /id="force-password" hidden/);
  assert.match(dashboard, /content-link.*hidden=true/);
  assert.match(server, /must_change_password && !\['\/api\/v2\/admin\/auth\/me'/);
});
