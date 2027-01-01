import express from 'express';
import { env } from 'cloudflare:workers';
import { httpServerHandler } from 'cloudflare:node';
import { registerAdminV2 } from './admin-v2.js';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '200kb' }));
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.path.startsWith('/api/')) {
    const origin = req.headers.origin;
    const host = req.headers.host;
    if (origin) { try { if (new URL(origin).host !== host) return res.status(403).json({ ok: false, error: 'Cross-origin request blocked.' }); } catch { return res.status(403).json({ ok: false, error: 'Invalid request origin.' }); } }
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cache-Control', req.path.startsWith('/api/') ? 'no-store' : 'no-cache');
  next();
});

const COOKIE = 'wc_session';
const LEGACY_SESSION_SECONDS = 60 * 60 * 8;
const SESSION_COOKIE_SECONDS = 400 * 24 * 60 * 60;
const jsonError = (res, status, message) => res.status(status).json({ ok: false, error: message });
const db = () => env.DB;

function cookieValue(header, name) {
  const item = (header || '').split(';').map(x => x.trim()).find(x => x.startsWith(`${name}=`));
  return item ? decodeURIComponent(item.slice(name.length + 1)) : '';
}
function setSessionCookie(res, id) {
  res.append('Set-Cookie', `${COOKIE}=${encodeURIComponent(id)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${LEGACY_SESSION_SECONDS}`);
}
function clearSessionCookie(res) {
  res.append('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
}
async function requireAdmin(req, res, next) {
  try {
    const v2Token = cookieValue(req.headers.cookie, 'wc_admin_v2');
    if (v2Token) {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v2Token));
      const tokenHash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
      const now = Math.floor(Date.now() / 1000);
      const session = await db().prepare(`SELECT u.id,u.email,u.role,u.must_change_password FROM admin_v2_sessions s JOIN admin_users u ON u.id=s.admin_id WHERE s.id_hash=? AND (s.expires_at IS NULL OR s.expires_at>?) AND u.status='active'`).bind(tokenHash, now).first();
      if (!session) return jsonError(res, 401, 'Your administrator session is no longer active. Please sign in again.');
      res.append('Set-Cookie', `wc_admin_v2=${encodeURIComponent(v2Token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_COOKIE_SECONDS}`);
      const path = req.path, method = req.method;
      let requiredPermissions = null;
      if (path === '/api/admin/session' && method === 'GET') requiredPermissions = [];
      else if (path === '/api/admin/logout' && method === 'POST') requiredPermissions = [];
      else if (path === '/api/admin/summary' && method === 'GET') requiredPermissions = ['dashboard.view'];
      else if (path === '/api/admin/projects' && method === 'GET') requiredPermissions = ['projects.view','projects.manage'];
      else if (path === '/api/admin/projects' && method === 'POST') requiredPermissions = ['projects.manage'];
      else if (path.startsWith('/api/admin/projects/') && /^\d+$/.test(path.slice('/api/admin/projects/'.length)) && ['PUT','DELETE'].includes(method)) requiredPermissions = ['projects.manage'];
      else if (path === '/api/admin/enquiries' && method === 'GET') requiredPermissions = ['enquiries.view','enquiries.manage'];
      else if (path.startsWith('/api/admin/enquiries/') && /^\d+$/.test(path.slice('/api/admin/enquiries/'.length)) && method === 'PATCH') requiredPermissions = ['enquiries.manage'];
      else if (path === '/api/admin/services' && method === 'GET') requiredPermissions = ['services.manage'];
      else if (path.startsWith('/api/admin/services/') && /^\d+$/.test(path.slice('/api/admin/services/'.length)) && method === 'PUT') requiredPermissions = ['services.manage'];
      else if (path === '/api/admin/settings' && method === 'GET') requiredPermissions = ['settings.manage'];
      else if (path === '/api/admin/settings' && method === 'PUT') requiredPermissions = ['settings.manage'];
      if (requiredPermissions === null) return jsonError(res, 403, 'This administrator action is not enabled.');
      if (session.must_change_password && !(['GET /api/admin/session','POST /api/admin/logout'].includes(`${method} ${path}`))) {
        return jsonError(res, 403, 'Change your temporary password before using the administrator dashboard.');
      }
      if (session.role !== 'owner' && requiredPermissions.length) {
        let allowed = false;
        for (const permission of requiredPermissions) {
          const row = await db().prepare('SELECT 1 AS allowed FROM admin_user_permissions WHERE admin_id=? AND permission=?').bind(session.id, permission).first();
          if (row) { allowed = true; break; }
        }
        if (!allowed) return jsonError(res, 403, 'You do not have permission to perform this action.');
      }
      req.admin = { id: session.id, email: session.email, must_change_password: !!session.must_change_password };
      req.adminAuthVersion = 2;
      req.adminV2Role = session.role;
      return next();
    }
    const legacyToken = cookieValue(req.headers.cookie, COOKIE);
    if (!legacyToken) return jsonError(res, 401, 'Please sign in.');
    const legacy = await db().prepare(`SELECT admins.id, admins.email FROM sessions JOIN admins ON admins.id=sessions.admin_id WHERE sessions.id=? AND sessions.expires_at>?`).bind(legacyToken, Math.floor(Date.now() / 1000)).first();
    if (!legacy) return jsonError(res, 401, 'Your session has expired. Please sign in again.');
    req.admin = legacy;
    req.adminAuthVersion = 1;
    return next();
  } catch { return jsonError(res, 500, 'Unable to verify administrator session.'); }
}
async function passwordMatches(password, encoded) {
  try {
    const [scheme, iterationsText, saltText, hashText] = encoded.split('$');
    if (scheme !== 'pbkdf2-sha256') return false;
    const iterations = Number(iterationsText);
    if (!Number.isInteger(iterations) || iterations < 100000 || iterations > 1000000) return false;
    const decode = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: decode(saltText), iterations, hash: 'SHA-256' }, key, 256);
    const actual = new Uint8Array(bits), expected = decode(hashText);
    if (actual.length !== expected.length) return false;
    let diff = 0; for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
    return diff === 0;
  } catch { return false; }
}
const slugify = value => String(value || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
const text = (value, max = 2000) => String(value ?? '').trim().slice(0, max);
const safeHttpsUrl = value => {
  const candidate = text(value, 1000);
  if (!candidate) return '';
  try { const url = new URL(candidate); return url.protocol === 'https:' ? url.toString() : ''; }
  catch { return ''; }
};

app.get('/api/health', async (_req, res) => {
  try {
    await db().prepare('SELECT 1 AS connected').first();
    res.json({ ok: true, service: 'Wills Creative API', database: 'connected' });
  } catch {
    jsonError(res, 503, 'The database is not configured or is currently unavailable.');
  }
});

app.get('/api/site', async (_req, res) => {
  try {
    const [services, projects, settings, testimonials] = await Promise.all([
      db().prepare('SELECT id,title,slug,summary,details FROM services WHERE published=1 ORDER BY sort_order,id').all(),
      db().prepare("SELECT id,title,slug,category,summary,cover_url,video_url,client_name,project_year FROM projects WHERE status='published' ORDER BY created_at DESC LIMIT 24").all(),
      db().prepare('SELECT key,value FROM settings').all(),
      db().prepare("SELECT id,client_name,organization,quote FROM testimonials WHERE status='published' ORDER BY created_at DESC LIMIT 6").all()
    ]);
    res.json({ ok: true, services: services.results, projects: projects.results, settings: Object.fromEntries(settings.results.map(x => [x.key, x.value])), testimonials: testimonials.results });
  } catch { jsonError(res, 500, 'Unable to load website content.'); }
});

app.post('/api/enquiries', async (req, res) => {
  const name = text(req.body?.name, 100), email = text(req.body?.email, 160), phone = text(req.body?.phone, 40);
  const service = text(req.body?.service, 120), budget = text(req.body?.budget, 80), message = text(req.body?.message, 3000);
  if (!name || !/^\S+@\S+\.\S+$/.test(email) || !service || message.length < 10) return jsonError(res, 400, 'Please provide your name, a valid email, service and a message of at least 10 characters.');
  try {
    const ip = text(req.headers['cf-connecting-ip'] || 'unknown', 80);
    const now = Math.floor(Date.now() / 1000);
    const recent = await db().prepare('SELECT COUNT(*) AS count FROM enquiry_attempts WHERE ip=? AND attempted_at>?').bind(ip, now - 900).first();
    if (recent.count >= 5) return jsonError(res, 429, 'Too many enquiries from this connection. Please try again later.');
    await db().prepare('INSERT INTO enquiry_attempts (ip,attempted_at) VALUES (?,?)').bind(ip, now).run();
    await db().prepare('INSERT INTO enquiries (name,email,phone,service,budget,message) VALUES (?,?,?,?,?,?)').bind(name,email,phone,service,budget,message).run();
    res.status(201).json({ ok: true, message: 'Thank you. Your enquiry has been received.' });
  } catch { jsonError(res, 500, 'We could not submit your enquiry. Please contact us on WhatsApp.'); }
});

app.post('/api/admin/bootstrap', async (req, res) => {
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!env.ADMIN_SETUP_TOKEN || !token || token !== env.ADMIN_SETUP_TOKEN) return jsonError(res, 403, 'Setup authorization is invalid.');
  if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD_HASH) return jsonError(res, 503, 'Administrator credentials are not configured.');
  try {
    const existing = await db().prepare('SELECT COUNT(*) AS count FROM admins').first();
    if (existing.count > 0) return jsonError(res, 409, 'An administrator has already been provisioned.');
    await db().prepare('INSERT INTO admins (email,password_hash) VALUES (?,?)').bind(String(env.ADMIN_EMAIL).toLowerCase(), env.ADMIN_PASSWORD_HASH).run();
    res.status(201).json({ ok: true, message: 'Administrator created. Remove ADMIN_SETUP_TOKEN from Worker secrets now.' });
  } catch { jsonError(res, 500, 'Unable to provision administrator.'); }
});

app.post('/api/admin/login', async (req, res) => {
  const email = text(req.body?.email, 160).toLowerCase(), password = String(req.body?.password || '');
  if (!email || !password || !env.ADMIN_EMAIL || !env.ADMIN_PASSWORD_HASH) return jsonError(res, 503, 'Administrator login has not been configured yet.');
  const ip = text(req.headers['cf-connecting-ip'] || 'unknown', 80);
  const windowStart = Math.floor(Date.now() / 1000) - 900;
  const attempts = await db().prepare('SELECT COUNT(*) AS count FROM login_attempts WHERE (email=? OR ip=?) AND attempted_at>?').bind(email, ip, windowStart).first();
  if (attempts.count >= 8) return jsonError(res, 429, 'Too many sign-in attempts. Try again in 15 minutes.');
  if (email !== String(env.ADMIN_EMAIL).toLowerCase() || !(await passwordMatches(password, env.ADMIN_PASSWORD_HASH))) {
    await db().prepare('INSERT INTO login_attempts (email,ip,attempted_at) VALUES (?,?,?)').bind(email, ip, Math.floor(Date.now()/1000)).run();
    return jsonError(res, 401, 'Email or password is incorrect.');
  }
  await db().prepare('DELETE FROM login_attempts WHERE email=? OR ip=?').bind(email, ip).run();
  const id = crypto.randomUUID();
  try {
    await db().prepare('INSERT INTO sessions (id,admin_id,expires_at) SELECT ?,id,? FROM admins WHERE email=?').bind(id, Math.floor(Date.now()/1000)+LEGACY_SESSION_SECONDS, email).run();
    const check = await db().prepare('SELECT id FROM sessions WHERE id=?').bind(id).first();
    if (!check) return jsonError(res, 403, 'Administrator account is not provisioned in the database.');
    setSessionCookie(res, id);
    res.json({ ok: true, email });
  } catch { jsonError(res, 500, 'Unable to start administrator session.'); }
});

app.get('/api/admin/session', requireAdmin, (req, res) => res.json({ ok: true, admin: req.admin }));
app.post('/api/admin/logout', requireAdmin, async (req, res) => {
  if (req.adminAuthVersion === 2) {
    const token = cookieValue(req.headers.cookie, 'wc_admin_v2');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
    const tokenHash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
    await db().prepare('DELETE FROM admin_v2_sessions WHERE id_hash=?').bind(tokenHash).run();
    res.append('Set-Cookie', 'wc_admin_v2=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0');
  } else {
    await db().prepare('DELETE FROM sessions WHERE id=?').bind(cookieValue(req.headers.cookie, COOKIE)).run();
    clearSessionCookie(res);
  }
  res.json({ ok: true });
});

app.get('/api/admin/summary', requireAdmin, async (_req, res) => {
  try {
    const [projects, drafts, enquiries, fresh] = await Promise.all([
      db().prepare("SELECT COUNT(*) AS count FROM projects WHERE status='published'").first(),
      db().prepare("SELECT COUNT(*) AS count FROM projects WHERE status='draft'").first(),
      db().prepare("SELECT COUNT(*) AS count FROM enquiries WHERE status='new'").first(),
      db().prepare('SELECT id,name,email,service,status,created_at FROM enquiries ORDER BY created_at DESC LIMIT 6').all()
    ]);
    res.json({ ok: true, counts: { projects: projects.count, drafts: drafts.count, newEnquiries: enquiries.count }, recentEnquiries: fresh.results });
  } catch { jsonError(res, 500, 'Unable to load dashboard summary.'); }
});

app.get('/api/admin/projects', requireAdmin, async (_req, res) => {
  const rows = await db().prepare('SELECT * FROM projects ORDER BY updated_at DESC').all();
  res.json({ ok: true, projects: rows.results });
});
app.post('/api/admin/projects', requireAdmin, async (req, res) => {
  const title = text(req.body?.title, 160), category = text(req.body?.category, 80), summary = text(req.body?.summary, 300);
  if (!title || !category || !summary) return jsonError(res, 400, 'Title, category and summary are required.');
  const slug = slugify(req.body?.slug || title);
  try {
    const result = await db().prepare('INSERT INTO projects (title,slug,category,summary,description,cover_url,gallery_json,video_url,client_name,project_year,status) VALUES (?,?,?,?,?,?,?,?,?,?,?)').bind(title,slug,category,summary,text(req.body?.description,5000),safeHttpsUrl(req.body?.cover_url),JSON.stringify(Array.isArray(req.body?.gallery)?req.body.gallery.slice(0,20).map(safeHttpsUrl).filter(Boolean):[]),safeHttpsUrl(req.body?.video_url),text(req.body?.client_name,160),text(req.body?.project_year,12),['draft','published','archived'].includes(req.body?.status)?req.body.status:'draft').run();
    res.status(201).json({ ok: true, id: result.meta.last_row_id });
  } catch { jsonError(res, 409, 'Could not create project. Check that its URL slug is unique.'); }
});
app.put('/api/admin/projects/:id', requireAdmin, async (req, res) => {
  const id = Number(req.params.id), title = text(req.body?.title,160), category = text(req.body?.category,80), summary = text(req.body?.summary,300);
  if (!Number.isInteger(id) || !title || !category || !summary) return jsonError(res,400,'A valid project, title, category and summary are required.');
  try {
    const result = await db().prepare('UPDATE projects SET title=?,slug=?,category=?,summary=?,description=?,cover_url=?,gallery_json=?,video_url=?,client_name=?,project_year=?,status=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').bind(title,slugify(req.body?.slug||title),category,summary,text(req.body?.description,5000),safeHttpsUrl(req.body?.cover_url),JSON.stringify(Array.isArray(req.body?.gallery)?req.body.gallery.slice(0,20).map(safeHttpsUrl).filter(Boolean):[]),safeHttpsUrl(req.body?.video_url),text(req.body?.client_name,160),text(req.body?.project_year,12),['draft','published','archived'].includes(req.body?.status)?req.body.status:'draft',id).run();
    if (!result.meta.changes) return jsonError(res,404,'Project not found.'); res.json({ok:true});
  } catch { jsonError(res,409,'Could not update project. Check that its URL slug is unique.'); }
});
app.delete('/api/admin/projects/:id', requireAdmin, async (req,res) => {
  const result = await db().prepare('DELETE FROM projects WHERE id=?').bind(Number(req.params.id)).run();
  if (!result.meta.changes) return jsonError(res,404,'Project not found.'); res.json({ok:true});
});

app.get('/api/admin/enquiries', requireAdmin, async (_req,res) => {
  const rows = await db().prepare('SELECT * FROM enquiries ORDER BY created_at DESC LIMIT 200').all(); res.json({ok:true,enquiries:rows.results});
});
app.patch('/api/admin/enquiries/:id', requireAdmin, async (req,res) => {
  const allowed = ['new','contacted','in_discussion','converted','closed'];
  if (!allowed.includes(req.body?.status)) return jsonError(res,400,'Invalid enquiry status.');
  const result = await db().prepare('UPDATE enquiries SET status=?,internal_notes=? WHERE id=?').bind(req.body.status,text(req.body?.internal_notes,2000),Number(req.params.id)).run();
  if (!result.meta.changes) return jsonError(res,404,'Enquiry not found.'); res.json({ok:true});
});

app.get('/api/admin/settings', requireAdmin, async (_req,res) => {
  const rows = await db().prepare('SELECT key,value FROM settings').all(); res.json({ok:true,settings:Object.fromEntries(rows.results.map(x=>[x.key,x.value]))});
});
app.put('/api/admin/settings', requireAdmin, async (req,res) => {
  const allowed = ['agency_name','tagline','email','phone','whatsapp','location','instagram','facebook','youtube'];
  const entries = Object.entries(req.body || {}).filter(([key,value])=>allowed.includes(key) && typeof value==='string').slice(0,allowed.length).map(([key,value]) => [key, ['instagram','facebook','youtube'].includes(key) ? safeHttpsUrl(value) : text(value,500)]);
  for (const [key,value] of entries) await db().prepare('INSERT INTO settings (key,value,updated_at) VALUES (?,?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP').bind(key,text(value,500)).run();
  res.json({ok:true});
});

app.get('/api/admin/services', requireAdmin, async (_req,res) => { const rows=await db().prepare('SELECT * FROM services ORDER BY sort_order,id').all(); res.json({ok:true,services:rows.results}); });
app.put('/api/admin/services/:id', requireAdmin, async (req,res) => {
  const title=text(req.body?.title,120),summary=text(req.body?.summary,300),details=text(req.body?.details,2000),published=req.body?.published?1:0;
  if(!title||!summary) return jsonError(res,400,'Service title and summary are required.');
  const result=await db().prepare('UPDATE services SET title=?,summary=?,details=?,published=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').bind(title,summary,details,published,Number(req.params.id)).run();
  if(!result.meta.changes) return jsonError(res,404,'Service not found.');res.json({ok:true});
});

registerAdminV2(app, env, db());

app.use('/api', (_req,res) => jsonError(res,404,'API endpoint not found.'));
app.use((err,_req,res,_next) => { console.error('API error',err); jsonError(res,500,'An unexpected error occurred.'); });
app.listen(3000);
export default httpServerHandler({ port: 3000 });
