# ClipHavoc

A warm, editorial clipping agency website and secure campaign studio. The public website showcases editorial demo work, services, articles, FAQs, and a contact form. Visitors can explore without an account; members sign in to access their role-specific studio.

## Agency workflow

Discord is the primary community and team communication channel. The website is designed for attracting clients, public portfolio and blog content, inquiries, and client-facing campaign records. The studio can also manage the operational workflow:

1. Register as a clipper or client; administrators verify and assign roles.
2. Verified staff join campaigns; campaign managers or administrators accept applications and assign tasks.
3. Start a task, submit a clip URL, and respond to revision requests.
4. Administrators and explicitly authorized campaign managers review submitted clips.
5. Approved tasks generate earnings at the agreed per-task rate. Staff request a payment; administrators record a payment and its reference.
6. Close a campaign with a final report and manually recorded performance metrics.

Administrative and financial actions are server-authorized, not just hidden in the interface. Managers are scoped to their campaigns; clients see their own assigned campaigns and reports rather than staff submissions or finances. Discord bot configuration and integration, automatic social metrics, and payment transfers are not connected. Payment tracking records real payments handled separately.

## Website media

Administrators can manage three homepage hero slots and four portfolio showcase slots independently. Leave a replacement field blank to retain the current asset; save a valid replacement to update only that slot. Image uploads accept JPEG, PNG and WebP up to 8 MiB; video uploads accept MP4 and WebM up to 32 MiB. HTTPS media links are supported as well. For externally hosted videos, use a direct playable video URL. Uploads are private until attached to a live slot. Existing media is retained if a field is cleared or an upload fails. Default concept images are illustrative, not actual client work.

## Run locally

Requires Node.js 22.13+ (the SQLite development adapter uses `node:sqlite`). No npm dependencies.

```sh
npm run build
npm run dev
```

Open http://localhost:3000. The local-only sign-in route offers a demo administrator and demo member accounts. Records and uploaded media persist in the ignored `.local/` directory. This is **not production authentication**, and the local launcher is not safe for public deployment.

## Hosted deployment

The standalone Worker build embeds all assets into `dist/server/index.js` and includes D1 migrations. Configure D1 binding `DB` and R2 binding `BUCKET`; apply SQL in `drizzle/` in order. ClipHavoc uses the hosted Sites identity boundary: the platform must authenticate and sanitize the trusted identity headers, handle sign-in/out and never accept spoofed client headers. Do not use this code outside that trusted boundary without implementing proper verified identity. Set `ADMIN_EMAIL` in hosting secrets; never commit the actual administrator address or other credentials. The hosted sign-in is the platform's identity flow, not a separate email/password identity service.

```sh
npm run build
npm run validate
npm test
```

## Structure

- `src/public.*`: marketing site and portfolio
- `src/portal.*`: authenticated studio and onboarding
- `src/api.js`: account, campaign and workflow API
- `src/media-api.js`: admin-controlled media uploads and slot replacements
- `drizzle/`: database schema and additive migrations
- `worker/index.js`: production routing, security and asset responses
- `scripts/dev.mjs`: development-only SQLite and file storage adapter

Published demo: https://cliphavoc.kiran-ghimir-6852.chatgpt.site

The GitHub copy uses a portable hosting manifest; when deploying to a new Sites project, associate that project's ID through the hosting workflow.

## V3 campaign rules
- New USD campaigns start at $250. Platform unlock thresholds are editable by administrators in Pricing (initial provisional thresholds: $250 YouTube Shorts, $400 Instagram, $600 TikTok, $1,000 Facebook, $1,500 X, $2,500 Snapchat). Client inquiries record the selected budget and eligible platforms in the admin inbox. No estimated view projections are enabled.
- The initial deposit is 50%, with the rest due after completion. Administrators manually record received funds with unique references. Rewards are constrained to 75% of recorded receipts (25% agency commission); this conservative safeguard can pause work if more funding is needed. No payment gateway is connected. Transaction fees are the agency's responsibility outside the app. Unused funds require manual reconciliation.
- USD campaigns define fixed, CPM or hybrid rewards, publishing account, per-clipper task and earnings caps. View-based awards use a manually verified final count at approval; there is no social API sync. The admin may increase a campaign's budget without changing platforms. USD available earnings may be requested together once at least $10 is available.
- Legacy non-USD workflows remain compatible. Generated creator portraits and equipment photos are illustrative, not endorsements or published client work.
