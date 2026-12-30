# ClipHavoc V5

A warm, editorial clipping agency website and secure campaign studio. The public website showcases editorial demo work, services, articles, FAQs, and a campaign builder. Visitors can explore without an account; signed-in clients can submit campaign requests, and members sign in to access role-specific studios.

## Agency workflow

Discord is the primary community and team communication channel. The website is designed for attracting clients, public portfolio and blog content, inquiries, and client-facing campaign records. The studio can also manage the operational workflow:

1. Register as a clipper or client; clippers require administrator verification before campaign participation. Administrators are provisioned privately.
2. Verified staff join campaigns; campaign managers or administrators accept applications and assign tasks.
3. Start a task, submit a clip URL, and respond to revision requests.
4. Administrators and explicitly authorized campaign managers review submitted clips.
5. Approved tasks generate earnings at the agreed per-task rate. Staff request a payment; administrators record a payment and its reference.
6. Close a campaign with a final report and manually recorded performance metrics.

Administrative and financial actions are server-authorized, not just hidden in the interface. Managers are scoped to their campaigns; clients see their own assigned campaigns and reports rather than staff submissions or finances. Discord bot configuration and integration, automatic social metrics, and payment transfers are not connected. Payment tracking records real payments handled separately.

## Website media

Administrators can manage three homepage hero slots and four portfolio showcase slots independently. Leave a replacement field blank to retain the current asset; save a valid replacement to update only that slot. Image uploads accept JPEG, PNG and WebP up to 8 MiB; video uploads accept MP4 and WebM up to 32 MiB. HTTPS media links are supported as well. For externally hosted videos, use a direct playable video URL. Uploads are private until attached to a live slot. Existing media is retained if a field is cleared or an upload fails. Default concept images are illustrative, not actual client work.

## Run locally (V5)

Requires Node.js 22.13+ (the SQLite development adapter uses `node:sqlite`). No npm dependencies.

Open the existing ClipHavoc folder in VS Code. Stop the previous development server with Ctrl+C and run:

```sh
npm run build
npm run admin:setup
npm run dev
```

The administrator setup is a **one-time** step. Enter your full name, administrator email and a password of at least 12 characters (the interactive password prompt is hidden). It does not reset an existing administrator. Never share the administrator credentials. After setup, run only `npm run build` and `npm run dev` on future starts.

If the existing account displays a generic name such as Local Administrator, run `npm run admin:profile`, enter your full name and confirm your existing administrator password. Refresh the dashboard. This does not create a new account, change the password or grant any privileges. Production uses the name of the verified owner identity from Auth0.

Open http://localhost:3000. The public marketing website and budget calculator remain available for prospective clients; a client account is required to submit an inquiry. Use **Sign up** to create a client or clipper account; use **Log in** for any registered account, including the administrator. Login redirects automatically to the appropriate role-specific dashboard. A clipper can enter their dashboard immediately but must be verified by an administrator to participate in campaigns. No public admin signup or role switching is allowed.

Local credentials are salted and hashed with scrypt, and opaque session tokens are hashed in SQLite. Admin, client and clipper dashboard routes and API access are server-protected. Sign-out revokes the local session. The previous development-only account selector and demo-account cookie are no longer accepted. Existing campaigns, uploaded media and records are retained in `.local/`; the administrator retains the old local admin profile ID, but old demo member profiles have no login credentials and are not automatically linked to new registrations. Back up the ignored `.local/` folder before replacing your source files.

Local accounts are independent of production Auth0 identities and must never be imported into production. This launcher binds to loopback and is for local use only; do not expose it to the public Internet. Email verification, password recovery, and a production identity provider are not connected for local accounts.

## Production release candidate — direct Cloudflare Workers

**Do not use the localhost password system or the old hosted identity-header model in production.**

Production uses Auth0 Universal Login, verified OIDC identity, login PKCE/state/nonce, fresh MFA, secure server-side sessions, a configured immutable admin subject, strict origin checking, D1 and a private R2 bucket. The Worker does not accept raw identity headers or a demo cookie.

Read **CLOUDFLARE-LAUNCH.md** for the staging and production setup; **SECURITY.md** for the security review, test evidence and remaining risks. Configure the example Wrangler file, encrypted secrets, real Auth0 app, Cloudflare WAF and rate limits, then perform the live staging checks before allowing actual clients. The code intentionally fails closed if configuration is missing.

```sh
npm run security:check
```

The repository build is dependency-free; the production Worker uses standard Web Crypto and Cloudflare bindings. The local Node launcher is not production hosting. Deployment/WAF/IdP configuration has not been performed in this workspace.

## Structure

- `src/public.*`: marketing site and portfolio
- `src/portal.*`: authenticated studio and onboarding
- `src/auth-production.js`: production verified OIDC identity and revocable sessions
- `src/api.js`: account, campaign and workflow API
- `src/media-api.js`: admin-controlled media uploads and slot replacements
- `drizzle/`: database schema and additive migrations
- `worker/index.js`: fail-closed production routing, rate limits, security headers and asset responses
- `scripts/dev.mjs`: local SQLite and file storage adapter, account routes and protected dashboard routing
- `scripts/local-auth.mjs`: persistent local password and session handling
- `scripts/setup-admin.mjs`: private one-time local administrator provisioning

The prior hosted demo is not this release. Deploy V5 directly to your own configured Cloudflare Worker only after testing.

## V3 campaign rules
- New USD campaigns start at $250. Platform unlock thresholds are editable by administrators in Pricing (initial provisional thresholds: $250 YouTube Shorts, $400 Instagram, $600 TikTok, $1,000 Facebook, $1,500 X, $2,500 Snapchat). Client inquiries record the selected budget and eligible platforms in the admin inbox. No estimated view projections are enabled.
- The initial deposit is 50%, with the rest due after completion. Administrators manually record received funds with unique references. Rewards are constrained to 75% of recorded receipts (25% agency commission); this conservative safeguard can pause work if more funding is needed. No payment gateway is connected. Transaction fees are the agency's responsibility outside the app. Unused funds require manual reconciliation.
- USD campaigns define fixed, CPM or hybrid rewards, publishing account, per-clipper task and earnings caps. View-based awards use a manually verified final count at approval; there is no social API sync. The admin may increase a campaign's budget without changing platforms. USD available earnings may be requested together once at least $10 is available.
- Legacy non-USD workflows remain readable; production new campaigns and reward approvals require the funded USD workflow. Generated creator portraits and equipment photos are illustrative, not endorsements or published client work.
