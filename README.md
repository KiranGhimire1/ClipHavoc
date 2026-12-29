# ClipHavoc

A cinematic content clipping agency website and role-based campaign studio. Visitors can view the marketing site, blog, portfolio, FAQ and contact form anonymously. Account members can create or join campaigns, submit clips and review work; administrators manage public content and inquiries.

## Run locally

Requires Node.js 22.13+ (the SQLite development adapter uses `node:sqlite`). No npm dependencies.

```sh
npm run build
npm run dev
```

Open http://localhost:3000. The local-only sign-in route simulates a demo member and persists records in `.local/dev.sqlite` for development. It is **not production authentication**. The local launcher is not the hosted Worker.

## Live website

https://cliphavoc.kiran-ghimir-6852.chatgpt.site/

## Hosted deployment

The standalone Cloudflare Worker build embeds all assets into `dist/server/index.js` and includes D1 migrations. Configure a new hosting project ID in `.openai/hosting.json` when deploying a new instance. The published site's identifier is intentionally not included in this portable repository. Configure the D1 binding as `DB`; apply SQL in `drizzle/` in order. ClipHavoc uses the hosted Sites identity boundary: the platform must authenticate and sanitize the trusted identity headers, handle sign-in/out and never accept spoofed client headers. Do not deploy this code outside that trusted boundary without implementing proper verified identity. Set `ADMIN_EMAIL` as a hosting secret; only that email can access administrative actions. Public registration choices are creator or clipper.

```sh
npm run build
npm run validate
npm test
```

Real media and campaign statistics are not fabricated. Public examples are illustrative; publish real showcase items through Admin > Content. Media submission uses HTTPS source and video links; actual storage, payments, email verification/password accounts, analytics integrations and payouts are not configured.

## Structure

- `src/public.*`: public marketing site and browser interactions
- `src/portal.*`: authenticated studio and onboarding interface
- `src/api.js`: authenticated server API and role checks
- `drizzle/`: database schema
- `worker/index.js`: production routing, security and asset responses
- `scripts/dev.mjs`: development-only local SQLite server
