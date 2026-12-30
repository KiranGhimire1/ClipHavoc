# ClipHavoc V5 — production security release candidate

**Status: hardened code candidate; not a penetration-test certification or live deployment approval.**
This release is specifically different from V4's local/demo authentication and old hosted header-based authentication. Do not put those older builds on a public domain.

## Security model and controls

| Area | Implemented |
|---|---|
| Identity | Managed Auth0 Universal Login; OAuth authorization code + PKCE, one-use state tied to initiating browser, nonce, strict RS256 ID token signature verification and issuer/audience/time checks; email verification and fresh signed MFA evidence required. |
| Administrator | Exact configured immutable provider subject only; email matching, public admin registration and client-selected admin/manager roles rejected. Production owner cannot act as a participant/payout requester. |
| Sessions | Cryptographically random app token; only its SHA-256 digest in D1; Secure/HttpOnly/SameSite=Lax host-only cookies; member maximum 8h/idle 30m; owner maximum 30m/idle 15m; sign-out and admin member permission changes revoke sessions. Passive status polling does not extend idle time. |
| Authorization | Checked on backend, not just menus; client assigned records only; managers assigned scope; clippers personal work/earnings and eligible campaign opportunities; private source links only for active accepted participants and assigned staff. Suspended accounts blocked. |
| Browser | Strict script CSP (no inline scripts or outside script origins), frame-ancestors none, no-referrer, nosniff, HSTS on production, no cross-site form writes, no CORS enablement, private/no-store on API and session pages. Dynamic inline styles remain allowed for the existing UI; external media embed origins are allowlisted. |
| Request abuse | Production Worker fails closed without valid configuration and rate-limit bindings; exact HTTPS origin; HTTP method allowlist; Cloudflare per-IP auth/API budgets and per-user write budget; capped request bodies and data responses. Authenticated clients only can submit inquiries, using the account's verified email. |
| Storage | D1 parameterized statements, private R2 binding; only the owner can upload website media; unpublished files require owner access; image dimensions and container headers checked; MIME allowlist and limits, no arbitrary script/HTML/SVG uploads; external clip-sharing and embed origins are restricted. |
| Finance | Funded USD workflow required in production; no unfunded legacy bypass; one deposit reference globally, guarded state transitions, atomic audit/financial changes, fixed agreed reward terms, exact integer reward arithmetic and no direct payment initiation. |
| Operations | Audit for role/suspension, campaign, payment, CMS and slot changes; short-lived auth flow/session cleanup cron; production config disables preview/alternate URLs and query-string invocation logging. |

## Findings fixed in the code review
- Critical: standalone Worker previously trusted client-supplied identity header names. Replaced with server-established verified session identity; existing Node local adapter is a separate, non-routable function.
- Critical: admin identity previously relied on email comparison. Now tied to the authenticated issuer/subject and MFA proof.
- High: production had no real secure sign-in, replay prevention, session revocation or MFA. Added production auth and protected routes; local passwords remain localhost-only.
- High: public contact intake permitted email impersonation and spam. Requires a signed-in client; server provides verified email and enforces guards.
- High: campaign brief could be exposed before acceptance; source links remained available after closure. Limited disclosure. An external storage link already copied must be revoked at its storage provider.
- High: a non-USD legacy campaign could avoid the funded reward guard. New production campaigns and assignments/approvals require the funded USD workflow.
- High: same receipt could fund two campaigns. Added global case-insensitive uniqueness and transactional guard.
- High: no explicit suspension/session invalidation after role modifications. Added revocation with audit and server checks.
- Medium: CSP allowed inline scripts and frames; response hardening was inconsistent. Centralized security headers.
- Medium: arbitrary media embeds caused tracking/phishing risk, and simplistic image checks allowed malformed size headers. Added exact configured origins, dimension validation, caps and private delivery.
- Medium: unbounded dashboard responses. Cap at latest 500 rows per category; CMS at 200. Existing records stay stored; expanded pagination is a future scaling feature.
- Medium: owner participation/self-approval path conflicted with separation of duties. Blocked new owner participation in production.

## Test evidence

Run from the project root with Node 22.13+:

    npm run security:check

Tests exercise the production Worker using SQLite adapters, actual generated RSA signatures and a simulated identity provider, plus existing workflow and media regression cases. This is not a test against a real Auth0 or Cloudflare account. No third-party runtime packages are used. Provider/Cloudflare version updates are still relevant.

## Residual risk and launch gates

- No system is unhackable; no code review guarantees no data breach.
- Live Auth0 configuration and MFA evidence are mandatory; real user verification and account recovery must be tested end-to-end, especially the signed `amr` and `auth_time` claims. If unavailable, the application will reject login rather than downgrade security.
- MFA capability and WAF features may require particular plans. Do not disable MFA to solve an integration issue.
- Cloudflare WAF, account MFA, scoped access, TLS, cloud backups, alerts and private R2 configuration require your actual account. See CLOUDFLARE-LAUNCH.md. No live edge firewall has been activated by this code change.
- App session logout revokes that session. Disabling an account in the identity provider alone does not immediately revoke existing app sessions: suspend the member in ClipHavoc and revoke sessions; for owner incidents revoke sessions/rotate secrets as an operator. Provider-hosted credentials/recovery are separate.
- External clip links are not files stored in ClipHavoc. Restrict access at the upstream provider, avoid public/share-anyone links, revoke shares at completion, and avoid storing bank/card details in campaign messages. Links within allowlisted domains can still redirect or contain malicious content.
- Media header checks are not a malware scanner or complete image/video decoder. Only authorized admins can upload website media; scan and re-encode untrusted files offline. Never publish client source footage via a public portfolio slot.
- Role permissions stop newly unauthorized requests; an already in-flight response or previously downloaded file cannot be recalled. Take care with devices and session sharing.
- Review data privacy, contract and retention requirements with appropriate professionals before collecting real client data. Establish a restricted backup/export process and incident-response owner.
- Do not commit secrets, test databases or customer files into Git. Use independent staged penetration testing and restore rehearsal before enabling general access.
