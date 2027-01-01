// Browser cookies are commonly capped at 400 days; refresh this persistent cookie on authenticated activity.
const SESSION_COOKIE_SECONDS = 400 * 24 * 60 * 60;
const RESET_SECONDS = 60 * 30;
const COOKIE = 'wc_admin_v2';
const ALL_PERMISSIONS = [
  'dashboard.view', 'projects.view', 'projects.manage', 'services.manage',
  'enquiries.view', 'enquiries.manage', 'settings.manage',
  'admins.view', 'admins.manage', 'security.view'
];
const OWNER_PERMISSIONS = ALL_PERMISSIONS;

const clean = (v, n = 200) => String(v ?? '').trim().slice(0, n);
const hashToken = async value => {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(x => x.toString(16).padStart(2, '0')).join('');
};
const randomToken = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return [...bytes].map(x => x.toString(16).padStart(2, '0')).join('');
};
async function passwordHash(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 310000, hash: 'SHA-256' }, key, 256);
  const b64 = bytes => btoa(String.fromCharCode(...bytes));
  return `pbkdf2-sha256$310000$${b64(salt)}$${b64(new Uint8Array(bits))}`;
}
async function verifyPassword(password, encoded) {
  try {
    const [scheme, rounds, salt64, hash64] = encoded.split('$');
    if (scheme !== 'pbkdf2-sha256' || Number(rounds) !== 310000) return false;
    const decode = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    const actual = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: decode(salt64), iterations: 310000, hash: 'SHA-256' }, key, 256));
    const expected = decode(hash64);
    if (actual.length !== expected.length) return false;
    let diff = 0; for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
    return diff === 0;
  } catch { return false; }
}
function cookie(req) {
  const item = (req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith(COOKIE + '='));
  return item ? decodeURIComponent(item.slice(COOKIE.length + 1)) : '';
}
function setCookie(res, value, age = SESSION_COOKIE_SECONDS) {
  res.append('Set-Cookie', `${COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`);
}
function clearCookie(res) { setCookie(res, '', 0); }
const fail = (res, status, error) => res.status(status).json({ ok: false, error });
const constantTimeEqual = (a, b) => { if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false; let diff = 0; for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i); return diff === 0; };
async function audit(db, actor, target, action, details = {}) {
  await db.prepare('INSERT INTO admin_audit_logs(actor_id,target_admin_id,action,details) VALUES(?,?,?,?)')
    .bind(actor || null, target || null, action, JSON.stringify(details)).run();
}
async function getAdmin(req, db) {
  const raw = cookie(req);
  if (!raw) return null;
  const idHash = await hashToken(raw);
  return db.prepare(`SELECT u.id,u.name,u.email,u.role,u.status,u.must_change_password,s.expires_at
    FROM admin_v2_sessions s JOIN admin_users u ON u.id=s.admin_id
    WHERE s.id_hash=? AND (s.expires_at IS NULL OR s.expires_at>?) AND u.status='active'`)
    .bind(idHash, Math.floor(Date.now() / 1000)).first();
}
async function sendRecoveryEmail(env, to, link) {
  if (!env.EMAIL || typeof env.EMAIL.send !== 'function' || !env.ADMIN_EMAIL_FROM) {
    throw new Error('Cloudflare Email Service is not configured for this Worker.');
  }
  const response = await env.EMAIL.send({
    from: String(env.ADMIN_EMAIL_FROM),
    to,
    subject: 'Reset your Wills Creative administrator password',
    text: `A password reset was requested for your Wills Creative administrator account. Use this one-time link within 30 minutes: ${link}\n\nIf you did not request this, ignore this email.`,
    html: `<p>A password reset was requested for your Wills Creative administrator account.</p><p><a href="${link}">Reset your password</a></p><p>This one-time link expires in 30 minutes. If you did not request this, ignore this email.</p>`
  });
  if (!response || !response.messageId) throw new Error('Cloudflare Email Service did not confirm the recovery message.');
}
export function registerAdminV2(app, env, db) {
  const authenticated = async (req, res, next) => {
    try {
      req.adminV2 = await getAdmin(req, db);
      if (!req.adminV2) return fail(res, 401, 'Please sign in to the new administrator portal.');
      // Renew the persistent browser cookie on activity; the database session itself has no expiry.
      setCookie(res, cookie(req));
      next();
    } catch { fail(res, 500, 'Unable to verify administrator session.'); }
  };
  const permitted = permission => async (req, res, next) => {
    if (req.adminV2.role === 'owner') return next();
    if (permission === 'admins.manage') return fail(res, 403, 'Only the Owner can manage administrator accounts.');
    const row = await db.prepare('SELECT 1 AS allowed FROM admin_user_permissions WHERE admin_id=? AND permission=?')
      .bind(req.adminV2.id, permission).first();
    if (!row) return fail(res, 403, 'You do not have permission to perform this action.');
    next();
  };

  app.post('/api/v2/admin/bootstrap-owner', async (req, res) => {
    const supplied = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!env.ADMIN_V2_SETUP_TOKEN || !supplied || !constantTimeEqual(supplied, String(env.ADMIN_V2_SETUP_TOKEN))) return fail(res,403,'Owner setup authorization is invalid.');
    const name = clean(req.body?.name,100), email = clean(req.body?.email,160).toLowerCase(), password = String(req.body?.password || '');
    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 12) return fail(res,400,'Provide owner name, valid email and a password of at least 12 characters.');
    try {
      const created = await db.prepare("INSERT INTO admin_users(name,email,password_hash,role,must_change_password) SELECT ?,?,?,'owner',0 WHERE NOT EXISTS (SELECT 1 FROM admin_users)")
        .bind(name,email,await passwordHash(password)).run();
      if (!created.meta.changes) return fail(res,409,'The new administrator system has already been initialized.');
      await audit(db,null,null,'owner.initialized',{email});
      res.status(201).json({ok:true,message:'Owner account created. Remove ADMIN_V2_SETUP_TOKEN from Worker secrets.'});
    } catch { fail(res,409,'Could not create the initial Owner account.'); }
  });

  app.post('/api/v2/admin/auth/login', async (req, res) => {
    const email = clean(req.body?.email, 160).toLowerCase(), password = String(req.body?.password || '');
    if (!email || !password) return fail(res, 400, 'Enter your email and password.');
    const ip = clean(req.headers['cf-connecting-ip'] || 'unknown', 80);
    const now = Math.floor(Date.now() / 1000);
    const recent = await db.prepare('SELECT COUNT(*) AS count FROM login_attempts WHERE (email=? OR ip=?) AND attempted_at>?').bind(email, ip, now - 900).first();
    if (recent.count >= 8) return fail(res, 429, 'Too many sign-in attempts. Try again in 15 minutes.');
    const admin = await db.prepare('SELECT * FROM admin_users WHERE email=?').bind(email).first();
    if (!admin || admin.status !== 'active' || !(await verifyPassword(password, admin.password_hash))) {
      await db.prepare('INSERT INTO login_attempts(email,ip,attempted_at) VALUES(?,?,?)').bind(email, ip, now).run();
      return fail(res, 401, 'Email or password is incorrect.');
    }
    await db.prepare('DELETE FROM login_attempts WHERE email=? OR ip=?').bind(email, ip).run();
    const raw = randomToken();
    await db.prepare('INSERT INTO admin_v2_sessions(id_hash,admin_id,expires_at) VALUES(?,?,NULL)')
      .bind(await hashToken(raw), admin.id).run();
    setCookie(res, raw);
    res.json({ ok: true, admin: { id: admin.id, name: admin.name, email: admin.email, role: admin.role, mustChangePassword: !!admin.must_change_password } });
  });

  app.post('/api/v2/admin/auth/logout', authenticated, async (req, res) => {
    await db.prepare('DELETE FROM admin_v2_sessions WHERE id_hash=?').bind(await hashToken(cookie(req))).run();
    clearCookie(res);
    res.append('Set-Cookie', 'wc_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0');
    res.json({ ok: true });
  });
  app.get('/api/v2/admin/auth/me', authenticated, async (req, res) => {
    const permissions = req.adminV2.role === 'owner' ? OWNER_PERMISSIONS :
      (await db.prepare('SELECT permission FROM admin_user_permissions WHERE admin_id=?').bind(req.adminV2.id).all()).results.map(x => x.permission);
    res.json({ ok: true, admin: { ...req.adminV2, permissions } });
  });
  app.post('/api/v2/admin/auth/change-password', authenticated, async (req, res) => {
    const current = String(req.body?.currentPassword || ''), next = String(req.body?.newPassword || '');
    if (next.length < 12 || next.length > 200) return fail(res, 400, 'New password must be at least 12 characters.');
    const row = await db.prepare('SELECT password_hash FROM admin_users WHERE id=?').bind(req.adminV2.id).first();
    if (!(await verifyPassword(current, row.password_hash))) return fail(res, 401, 'Current password is incorrect.');
    await db.prepare('UPDATE admin_users SET password_hash=?,must_change_password=0,updated_at=CURRENT_TIMESTAMP WHERE id=?')
      .bind(await passwordHash(next), req.adminV2.id).run();
    await db.prepare('DELETE FROM admin_v2_sessions WHERE admin_id=?').bind(req.adminV2.id).run();
    const raw = randomToken();
    await db.prepare('INSERT INTO admin_v2_sessions(id_hash,admin_id,expires_at) VALUES(?,?,NULL)')
      .bind(await hashToken(raw), req.adminV2.id).run();
    setCookie(res, raw); await audit(db, req.adminV2.id, req.adminV2.id, 'password.changed');
    res.json({ ok: true });
  });
  app.post('/api/v2/admin/auth/forgot-password', async (req, res) => {
    const email = clean(req.body?.email, 160).toLowerCase();
    const ip = clean(req.headers['cf-connecting-ip'] || 'unknown', 80);
    const now = Math.floor(Date.now()/1000);
    await db.prepare('DELETE FROM admin_recovery_attempts WHERE attempted_at<?').bind(now-86400).run();
    const recent = await db.prepare('SELECT COUNT(*) AS count FROM admin_recovery_attempts WHERE ip=? AND attempted_at>?').bind(ip,now-900).first();
    if (recent.count >= 5) return fail(res,429,'Too many recovery requests. Try again in 15 minutes.');
    await db.prepare('INSERT INTO admin_recovery_attempts(ip,attempted_at) VALUES(?,?)').bind(ip,now).run();
    const generic = 'If an active administrator account matches that email, a recovery link will be sent.';
    const admin = await db.prepare("SELECT id,email FROM admin_users WHERE email=? AND status='active'").bind(email).first();
    if (admin) {
      const token = randomToken(), now = Math.floor(Date.now()/1000);
      await db.prepare('DELETE FROM admin_password_resets WHERE admin_id=? OR expires_at<?').bind(admin.id, now).run();
      await db.prepare('INSERT INTO admin_password_resets(token_hash,admin_id,expires_at) VALUES(?,?,?)')
        .bind(await hashToken(token), admin.id, now + RESET_SECONDS).run();
      try {
        const base = new URL(String(env.ADMIN_PUBLIC_URL || ''));
        if (base.protocol !== 'https:' || base.username || base.password) throw new Error('ADMIN_PUBLIC_URL must be a valid HTTPS website URL.');
        const resetUrl = new URL('/admin/new-reset-password.html', base);
        resetUrl.searchParams.set('token', token);
        await sendRecoveryEmail(env, admin.email, resetUrl.toString());
        await audit(db, null, admin.id, 'password.reset_email_sent');
      } catch (error) {
        await db.prepare('DELETE FROM admin_password_resets WHERE token_hash=? AND used_at IS NULL').bind(await hashToken(token)).run();
        await audit(db, null, admin.id, 'password.reset_email_failed');
        console.error('Administrator recovery email delivery failed:', error);
      }
    }
    res.json({ ok: true, message: generic });
  });
  app.post('/api/v2/admin/auth/reset-password', async (req, res) => {
    const token = clean(req.body?.token, 128), password = String(req.body?.newPassword || '');
    if (password.length < 12 || password.length > 200) return fail(res, 400, 'Password must be at least 12 characters.');
    const tokenHash = await hashToken(token), now = Math.floor(Date.now()/1000);
    const passwordHashValue = await passwordHash(password);
    const reset = await db.prepare('UPDATE admin_password_resets SET used_at=? WHERE token_hash=? AND used_at IS NULL AND expires_at>? RETURNING admin_id').bind(now, tokenHash, now).first();
    if (!reset) return fail(res, 400, 'This password reset link is invalid, expired or already used.');
    await db.prepare('UPDATE admin_users SET password_hash=?,must_change_password=0,updated_at=CURRENT_TIMESTAMP WHERE id=?')
      .bind(passwordHashValue, reset.admin_id).run();
    await db.prepare('DELETE FROM admin_password_resets WHERE admin_id=? AND token_hash<>?').bind(reset.admin_id, tokenHash).run();
    await db.prepare('DELETE FROM admin_v2_sessions WHERE admin_id=?').bind(reset.admin_id).run();
    await audit(db, null, reset.admin_id, 'password.reset_completed');
    res.json({ ok: true, message: 'Password updated. Please sign in again.' });
  });

  app.get('/api/v2/admin/users', authenticated, permitted('admins.view'), async (_req, res) => {
    const [rows, grants] = await Promise.all([
      db.prepare('SELECT id,name,email,role,status,must_change_password,created_at FROM admin_users ORDER BY created_at').all(),
      db.prepare('SELECT admin_id,permission FROM admin_user_permissions').all()
    ]);
    const byAdmin = new Map();
    for (const grant of grants.results) {
      if (!byAdmin.has(grant.admin_id)) byAdmin.set(grant.admin_id, []);
      byAdmin.get(grant.admin_id).push(grant.permission);
    }
    res.json({ ok: true, admins: rows.results.map(admin => ({ ...admin, permissions: admin.role === 'owner' ? OWNER_PERMISSIONS : (byAdmin.get(admin.id) || []) })) });
  });
  app.post('/api/v2/admin/users', authenticated, permitted('admins.manage'), async (req, res) => {
    const name = clean(req.body?.name, 100), email = clean(req.body?.email, 160).toLowerCase();
    const role = ['admin','editor'].includes(req.body?.role) ? req.body.role : '';
    const password = String(req.body?.temporaryPassword || '');
    const permissions = Array.isArray(req.body?.permissions) ? [...new Set(req.body.permissions)].filter(x => ALL_PERMISSIONS.includes(x) && !['admins.view','admins.manage','security.view'].includes(x)) : [];
    if (!name || !/^\S+@\S+\.\S+$/.test(email) || !role || password.length < 12) return fail(res, 400, 'Provide a name, valid email, Admin or Editor role, and a temporary password of at least 12 characters.');
    try {
      const statements = [
        db.prepare("INSERT INTO admin_users(name,email,password_hash,role,must_change_password,created_by) VALUES(?,?,?,?,1,?)")
          .bind(name,email,await passwordHash(password),role,req.adminV2.id),
        ...permissions.map(permission => db.prepare('INSERT INTO admin_user_permissions(admin_id,permission) SELECT id,? FROM admin_users WHERE email=?')
          .bind(permission,email)),
        db.prepare("INSERT INTO admin_audit_logs(actor_id,target_admin_id,action,details) SELECT ?,id,'admin.created',? FROM admin_users WHERE email=?")
          .bind(req.adminV2.id,JSON.stringify({role,permissions}),email)
      ];
      await db.batch(statements);
      const created = await db.prepare('SELECT id FROM admin_users WHERE email=?').bind(email).first();
      res.status(201).json({ok:true,id:created.id});
    } catch { fail(res,409,'Could not create administrator. Check that the email is not already registered.'); }
  });
  app.post('/api/v2/admin/users/:id/reset-password', authenticated, permitted('admins.manage'), async (req, res) => {
    const id = Number(req.params.id);
    const password = String(req.body?.temporaryPassword || '');
    if (!Number.isSafeInteger(id) || id <= 0) return fail(res, 400, 'Invalid administrator account.');
    if (id === req.adminV2.id) return fail(res, 400, 'Use Change password to update your own password.');
    if (password.length < 12 || password.length > 200) return fail(res, 400, 'Temporary password must be at least 12 characters.');
    const target = await db.prepare('SELECT id FROM admin_users WHERE id=?').bind(id).first();
    if (!target) return fail(res, 404, 'Administrator not found.');
    await db.prepare('UPDATE admin_users SET password_hash=?,must_change_password=1,updated_at=CURRENT_TIMESTAMP WHERE id=?')
      .bind(await passwordHash(password), id).run();
    await db.prepare('DELETE FROM admin_v2_sessions WHERE admin_id=?').bind(id).run();
    await db.prepare('DELETE FROM admin_password_resets WHERE admin_id=?').bind(id).run();
    await audit(db, req.adminV2.id, id, 'admin.password_reset_by_owner');
    res.json({ ok: true, message: 'Temporary password set. The administrator must change it at next sign-in.' });
  });

  app.post('/api/v2/admin/users/:id/revoke-sessions', authenticated, permitted('admins.manage'), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return fail(res, 400, 'Invalid administrator account.');
    if (id === req.adminV2.id) return fail(res, 400, 'Use Log out to end your own current session.');
    const target = await db.prepare('SELECT id FROM admin_users WHERE id=?').bind(id).first();
    if (!target) return fail(res, 404, 'Administrator not found.');
    const result = await db.prepare('DELETE FROM admin_v2_sessions WHERE admin_id=?').bind(id).run();
    await audit(db, req.adminV2.id, id, 'admin.sessions_revoked', { count: result.meta.changes || 0 });
    res.json({ ok: true, revoked: result.meta.changes || 0 });
  });

  app.patch('/api/v2/admin/users/:id', authenticated, permitted('admins.manage'), async (req, res) => {
    const id = Number(req.params.id), target = await db.prepare('SELECT id,role,status FROM admin_users WHERE id=?').bind(id).first();
    if (!target) return fail(res,404,'Administrator not found.');
    if (id === req.adminV2.id && (req.body?.status === 'suspended' || req.body?.role && req.body.role !== 'owner')) return fail(res,400,'You cannot suspend or demote your own account.');
    if (target.role === 'owner' && (req.body?.status === 'suspended' || req.body?.role && req.body.role !== 'owner')) {
      const owners = await db.prepare("SELECT COUNT(*) AS count FROM admin_users WHERE role='owner' AND status='active'").first();
      if (owners.count <= 1) return fail(res,400,'The last active Owner cannot be suspended or demoted.');
    }
    const role = ['owner','admin','editor'].includes(req.body?.role) ? req.body.role : target.role;
    const status = ['active','suspended'].includes(req.body?.status) ? req.body.status : target.status;
    await db.prepare('UPDATE admin_users SET role=?,status=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').bind(role,status,id).run();
    if (status === 'suspended') await db.prepare('DELETE FROM admin_v2_sessions WHERE admin_id=?').bind(id).run();
    if (Array.isArray(req.body?.permissions)) {
      await db.prepare('DELETE FROM admin_user_permissions WHERE admin_id=?').bind(id).run();
      for (const permission of [...new Set(req.body.permissions)].filter(x=>ALL_PERMISSIONS.includes(x) && !['admins.view','admins.manage','security.view'].includes(x))) {
        await db.prepare('INSERT INTO admin_user_permissions(admin_id,permission) VALUES(?,?)').bind(id,permission).run();
      }
    }
    await audit(db,req.adminV2.id,id,'admin.updated',{role,status});
    res.json({ok:true});
  });
}
