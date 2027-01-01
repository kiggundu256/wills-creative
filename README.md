# Wills Creative

A responsive creative-agency website and private administration dashboard built with HTML, CSS, vanilla JavaScript, Express on Cloudflare Workers, and Cloudflare D1.

## Included

- Public Home, About, Services, Portfolio and Contact pages.
- Responsive dark visual identity with champagne-gold accents.
- Portfolio project loading, category filtering and safe image URL handling.
- Enquiry form with server-side validation and D1-backed request throttling.
- Legacy administrator login retains its eight-hour sessions during transition.
- New multi-administrator sessions persist until explicit logout, account suspension, password change or Owner revocation.
- Dashboard for projects, services, enquiries and website settings.
- D1 migrations, smoke tests and a GitHub Actions verification workflow.

## Stack and deployment model

- **Hosting/runtime:** Cloudflare Workers.
- **Static website:** Cloudflare Workers Static Assets served from `public/`.
- **API:** Express 5 using Cloudflare's Node.js compatibility runtime.
- **Database:** Cloudflare D1, bound to the Worker as `DB`.
- **Build:** no frontend build step; Wrangler deploys the Worker and static assets.

## Local development

Requirements: Node.js 22 or newer and npm.

1. Install dependencies: `npm install`.
2. Configure the D1 binding with a real database ID in `wrangler.jsonc` (create the database in Cloudflare first; Wrangler local development uses a local copy of that binding).
3. Create a local `.dev.vars` file (never commit it) with:
   - `ADMIN_EMAIL`
   - `ADMIN_PASSWORD_HASH`
   - `ADMIN_SETUP_TOKEN`
4. Apply migrations: `npm run db:local`.
5. Start the Worker: `npm run dev`.
6. Run tests: `npm test`.

Generate a password hash with `node scripts/hash-password.mjs`. The script uses PBKDF2-SHA256; keep the generated hash private.

## Automated D1 provisioning

The repository includes a manual GitHub Actions workflow named **Provision Cloudflare D1**. To use it without sharing credentials in chat:

1. Create a Cloudflare API token with **Account / D1 / Edit** permission for the correct account.
2. In GitHub, open **Settings → Secrets and variables → Actions**.
3. Add repository secrets named `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
4. Open **Actions → Provision Cloudflare D1 → Run workflow**. The workflow creates the database if it does not exist, reuses it if it does, updates `wrangler.jsonc`, and applies the migrations.
5. Review the resulting commit and Actions run before proceeding to Worker secrets and deployment.

The token is used only by the workflow and must never be committed or pasted into chat. The workflow does not upgrade the Cloudflare plan or enable paid services.

## Cloudflare setup

The repository intentionally does **not** contain a fabricated D1 database ID. Before deployment:

1. In the Cloudflare dashboard, create a D1 database named `wills-creative-db`.
2. Copy its actual database ID into the `database_id` field in `wrangler.jsonc`. Keep the binding name as `DB`.
3. Apply the complete migration history to the remote database with `npm run db:remote`.
4. Configure Worker variables/secrets:
   - `ADMIN_EMAIL`: the administrator email.
   - `ADMIN_PASSWORD_HASH`: secret containing the generated password hash.
   - `ADMIN_SETUP_TOKEN`: a long, random, temporary secret used only for first-time provisioning.
5. Deploy with `npm run deploy`.
6. Provision the first administrator once by sending an authenticated POST request to `/api/admin/bootstrap` with `Authorization: Bearer <ADMIN_SETUP_TOKEN>`.
7. Immediately delete `ADMIN_SETUP_TOKEN` from Worker secrets after successful provisioning. Keep `ADMIN_EMAIL` and `ADMIN_PASSWORD_HASH` configured.
8. Test the public website, enquiry form and administrator login/dashboard.

**Do not deploy before the real D1 ID is configured and migrations are applied.** The code cannot persist enquiries, settings, projects or administrator sessions without D1. Creating a database and deploying are separate steps; check the Cloudflare account's current plan and usage before running commands that create or deploy resources.

## Security notes

- Password hashes are never stored in source code.
- Legacy administrator sessions expire after eight hours. New multi-administrator sessions have no database expiry and use a Secure, HttpOnly, SameSite=Lax browser cookie renewed during authenticated activity (browsers may impose their own cookie-lifetime limits).
- Owners can revoke every session belonging to another administrator; suspension and password changes also revoke sessions.
- Login throttling is tracked by email and client IP; public enquiry submissions are throttled by client IP.
- Mutating API requests with a supplied Origin header are restricted to the request host.
- Project and social media URLs are restricted to HTTPS before storage.
- `.dev.vars`, environment files and generated local directories are excluded from Git.

## Multi-administrator system (staged rollout)

The new multi-administrator portal is being developed on `feature/multi-admin-login`. It adds Owner, Admin and Editor roles, permission-scoped access to the existing content dashboard, account suspension, password changes, persistent sessions, Owner-controlled session revocation and audit records.

The new system is intentionally isolated from production until it has passed testing. Its D1 schema is in `migrations/0003_admin_v2.sql`, followed by `migrations/0004_persistent_admin_sessions.sql`; do not apply these migrations to the production database until the rollout is explicitly approved.

### Recovery and cost controls

Email-based password recovery is intentionally disabled; the Worker has no email-sending binding and requires no custom email domain. An Owner can reset another administrator's temporary password in the dashboard. That action revokes all of the administrator's sessions and requires a password change at the next sign-in.

For Owner-account recovery, the manual GitHub Actions workflow **Bootstrap or Recover Wills Creative Owner** can create the first Owner or recover an existing Owner. Configure these repository Actions secrets first:
- `CLOUDFLARE_API_TOKEN` with D1 Edit permission.
- `CLOUDFLARE_ACCOUNT_ID`.
- `WC_ADMIN_EMAIL`.
- `WC_ADMIN_PASSWORD` (at least 14 characters and no more than 200).
- `WC_ADMIN_NAME` (optional).

The workflow reads the D1 database ID from `wrangler.jsonc`. Recovery revokes all Owner sessions and forces a password change at next sign-in. It does not deploy the Worker, upgrade a plan or use a paid email service. Run it only after the v2 D1 migrations have been applied.

## Content still required before public launch

- Add the agency's real email, phone, WhatsApp number, location and social profile URLs in dashboard settings.
- Add agency-owned or properly licensed portfolio photographs and video links.
- Add the optional showreel at `public/assets/wills-showreel.mp4` only when the file is ready; the homepage works without it.
- Set the canonical website domain and generate a matching sitemap after the final domain is known. The repository deliberately omits the previous placeholder sitemap so search engines are not sent to a fake domain.
- Publish a privacy notice explaining how enquiry details are used and retained.
- Test administrator provisioning and all database-backed flows against the deployed Worker.

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Start local Wrangler development |
| `npm run deploy` | Deploy the Worker and static assets |
| `npm run db:local` | Apply pending D1 migrations locally |
| `npm run db:remote` | Apply pending D1 migrations to remote D1 |
| `npm test` | Run automated smoke tests |
