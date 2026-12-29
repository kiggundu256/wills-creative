# Wills Creative

Cinematic creative-agency website and private admin dashboard built with HTML, CSS, vanilla JavaScript, Node.js, Express and Cloudflare D1.

## Current implementation

- Public pages: Home, About, Services, Portfolio and Contact.
- Responsive dark-cinematic visual system with champagne-gold accents and WILLS / CREATIVE wordmark.
- Optional full-screen hero reel at `public/assets/wills-showreel.mp4`; the image poster remains visible until a video is added.
- Portfolio category filters and database-backed published project loading.
- Enquiry form with server-side validation and D1 persistence.
- Private admin login, session handling, dashboard summary, project CRUD, service editing, enquiry status updates and website settings.
- Cloudflare Workers Static Assets + Express API + D1.

## Local setup

1. Install Node.js 22 or newer.
2. Run `npm install`.
3. Create a D1 database: `npx wrangler d1 create wills-creative-db`.
4. Copy the generated database ID into `wrangler.jsonc` in place of `REPLACE_WITH_DATABASE_ID`.
5. Apply the migration locally: `npm run db:local`.
6. Generate a password hash with `node scripts/hash-password.mjs`.
7. Create a local `.dev.vars` file containing `ADMIN_EMAIL`, `ADMIN_PASSWORD_HASH` and `ADMIN_SETUP_TOKEN` (never commit it).
8. Start `npm run dev`, then call `POST /api/admin/bootstrap` once with `Authorization: Bearer <ADMIN_SETUP_TOKEN>` to create the first administrator. Remove the setup token after provisioning.
9. Run the website locally and test the public and admin flows.

## Administrator provisioning

The first administrator is provisioned through a one-time bootstrap endpoint. Set a long random `ADMIN_SETUP_TOKEN` secret alongside `ADMIN_EMAIL` and `ADMIN_PASSWORD_HASH`, apply the D1 migration, then send one authenticated POST to `/api/admin/bootstrap`. The endpoint refuses to run if an administrator already exists. Remove the setup-token secret immediately after successful provisioning. The password hash is generated locally and is never transmitted as a plaintext password.

## Password hash format

`ADMIN_PASSWORD_HASH` uses `pbkdf2-sha256$iterations$base64Salt$base64Hash` with at least 210,000 PBKDF2-SHA256 iterations. Generate it with a trusted local password-hashing script; never place a real password in source code or commit the hash.

## Production setup

- Create a D1 database and replace the placeholder database ID in `wrangler.jsonc`.
- Apply `migrations/0001_initial.sql` to the remote database.
- Provision the first administrator row securely and set `ADMIN_EMAIL` and `ADMIN_PASSWORD_HASH` as Worker secrets.
- Deploy with `npm run deploy` only after reviewing the Cloudflare account's current plan and usage limits.

## Media

The portfolio editor currently accepts externally hosted image and video URLs. Do not upload large source videos to the Git repository. The hero reel is intentionally optional; add a licensed, optimized MP4 at `public/assets/wills-showreel.mp4` when ready.

## Important launch checklist

- Replace all temporary demo portfolio imagery with agency-owned or properly licensed work.
- Add real contact details and social profiles in settings.
- Configure and test administrator provisioning, login, session expiry and recovery.
- Verify same-origin request checks and sign-in rate limiting in production.
- Add an enquiry anti-spam/rate-limit policy before public launch.
- Add image URL allowlisting / safe media handling and verify all embeds.
- Review accessibility, metadata, privacy notice and enquiry retention policy.
- Test all routes and D1 migrations against local and production environments.
