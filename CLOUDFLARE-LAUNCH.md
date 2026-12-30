# ClipHavoc V5 — controlled Cloudflare launch

**Do not deploy V4 or expose the localhost development launcher.** The V5 Worker deliberately refuses to serve a configured production website without the required identity, database, private bucket and rate-limit settings.

## Day 1 — Create isolated staging and confirm identity

1. Create a Cloudflare account (or use your existing account). Protect your Cloudflare, identity provider, GitHub and registrar accounts with MFA, preferably hardware security keys; store recovery codes offline. Do not share administrator credentials.
2. Confirm use of Auth0 (this release implements its managed Universal Login/OIDC flow). Create separate staging and production Auth0 **Regular Web Applications** using separate tenants or connections and credentials. Use the strongest available password policy, enable email verification and a reliable transactional verification email sender. Enable attack protection (brute-force, suspicious IP, compromised credentials and bot detection as available).
3. Configure MFA for all users, including the owner. Enable a strong factor such as an authenticator app or WebAuthn. In a Post Login Action for this application, enforce a fresh MFA challenge with remembered browser disabled, according to Auth0's documented configuration. Example:

   ```js
   exports.onExecutePostLogin = async (event, api) => {
     if (event.client.client_id === event.secrets.CLIPHAVOC_CLIENT_ID) {
       api.multifactor.enable('any', { allowRememberBrowser: false });
     }
   };
   ```

   Add the application's client ID to the Action's secret and deploy/bind that Action to the Login flow. Configure tenant policy and factors appropriately; test it. ClipHavoc requests a fresh login and refuses tokens without verified email and signed MFA evidence. Do not loosen these checks if the tenant is misconfigured.
4. Configure RS256 signing and token endpoint authentication method **client_secret_post**. The only allowed callback is your exact app origin plus `/auth/callback`; do not allow wildcard or localhost callback URLs in production. Grant only the OpenID, profile and email scopes. Create the owner account privately, verify email, enroll strong MFA, and take its immutable User ID (subject; e.g. auth0|… from Auth0 dashboard). Do not use email for the owner secret and do not give owner privileges to a publicly self-selected role.
5. Use a fresh staging D1 and private R2 bucket, a different Worker name, separate identity app and unique rate-limit namespaces. For the temporary workers.dev staging URL only, use a separate uncommitted Wrangler config with workers_dev=true, preview_urls=false, no custom domain routes, and the exact staging HTTPS origin. Do not migrate actual customer data or launch publicly on this staging URL.

## Day 2 — Prepare production (once you purchase the domain)

You'll need Node.js 22.13+ for local testing and a current Wrangler 4.x release (use at least a version supporting query-string log redaction). From the project root in VS Code:

```powershell
npm run security:check
npx wrangler@4 login
npx wrangler@4 d1 create cliphavoc-production
npx wrangler@4 r2 bucket create cliphavoc-production-private
Copy-Item wrangler.toml.example wrangler.toml
```

- Copy the actual D1 database UUID into the config. Set the exact HTTPS domain, Auth0 issuer (with trailing slash), and application client ID. Use unique rate-limit namespace IDs within your Cloudflare account. Keep production workers.dev and preview URLs disabled.
- Add and verify your custom domain in your Cloudflare account before deploying production. Set the Auth0 callback URL to the exact canonical production origin, with no wildcard. If you want www and apex, redirect the noncanonical host at the edge (the Worker rejects other hosts).
- Ensure that R2's public development URL is disabled and there are no public bucket custom domains. R2 must be accessible only through the Worker binding. Never store private client footage in website portfolio slots.
- The default approved clip-sharing hosts are in the config template; configure only trusted exact HTTPS origins you actually use. Leave external media embeds disabled unless you intentionally trust a particular host.
- Use a fresh production D1; don't import local/demo database, passwords, IDs or sessions. If migrating an existing D1, first back it up, review existing funding receipts and reconcile duplicates; migration 0005 intentionally rejects duplicated references. Existing provider identities must be explicitly migrated, not matched by email.

Run:

```powershell
npm run deploy:check
npx wrangler@4 d1 migrations apply DB --remote
npx wrangler@4 secret put OIDC_CLIENT_SECRET
npx wrangler@4 secret put ADMIN_SUBJECT
npm run build
npx wrangler@4 deploy
```

Enter secrets into Wrangler's secure prompt; do not put them into chat, files, terminal arguments, Git or browser JavaScript. If your Cloudflare account first requires creating the Worker, create the empty named Worker with preview/alternate routes disabled, then install secrets. Never deploy staging/demo configuration to production.

## Cloudflare web application firewall (WAF) — required account configuration

These controls require action in your Cloudflare dashboard after the domain is active. The included Worker rate limits are a separate layer and do not replace WAF.

- Security rules: enable the applicable Cloudflare managed WAF ruleset (or Free Managed Ruleset depending on plan). Test with logging if available before blocking; keep exclusions narrow.
- Add a rate-limiting rule matching login/signup/auth callback requests. Initial suggestion: approximately 20 requests per minute per IP, temporary block; tune for real customers behind shared networks.
- Add a rate-limiting rule for API requests (e.g. 120–240 per minute per IP subject to plan). Worker additionally enforces 240 API requests/minute per Cloudflare location and 30 writes/minute per verified user, plus 20 auth requests/minute per IP. These edge counters are not a global hard quota.
- Enable appropriate bot protections and network DDoS defenses. Avoid interactive challenges on the OIDC callback or normal authenticated API writes; test actual browser flows. Auth0 is responsible for its own login attack protection.
- Enforce HTTPS, use modern TLS settings (minimum 1.2), and ensure the custom-domain certificate is active. No direct public alternate origin or preview URLs.
- Cache Rules: explicitly bypass cache for /api/*, /app, /dashboard*, /login, /signup, /auth/*, /logout and /slot-media/*. Do not override private/no-store. Purge any earlier insecure cached pages before launch. Public static assets alone may cache.
- Enable alerts for abnormal request volumes, excessive 401/403/429/5xx responses, unusual logins and unexpected changes in privileged accounts. Restrict log access; don't log request headers, body, token or query values. Keep query-string redaction and invocation logging disabled in the template. Review IdP and security event logs.
- Keep account permissions least-privilege; production deploy tokens restricted to the necessary Worker and resources. Do not share account/global API keys. Rotate secrets if access changes or compromise is suspected.

Official setup references:
- Cloudflare Wrangler configuration: https://developers.cloudflare.com/workers/wrangler/configuration/
- Worker rate limits: https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/
- WAF managed rules: https://developers.cloudflare.com/waf/managed-rules/deploy-zone-dashboard/
- Rate limit rules: https://developers.cloudflare.com/waf/rate-limiting-rules/create-zone-dashboard/
- R2 private/public buckets: https://developers.cloudflare.com/r2/buckets/public-buckets/
- D1 backups: https://developers.cloudflare.com/d1/reference/time-travel/
- Workers logs: https://developers.cloudflare.com/workers/observability/logs/workers-logs/
- Auth0 MFA policies: https://auth0.com/docs/secure/multi-factor-authentication/multi-factor-authentication-factors
- Auth0 attack protection: https://auth0.com/docs/secure/attack-protection

## Day 3 — No-go / go security checklist

Before taking real contracts or customer data, complete ALL items:
- [ ] Real Auth0 login and signup succeeds for client and clipper after verified email and fresh MFA.
- [ ] Unverified email, missing MFA, invalid login, revoked session, expired session and replayed callback fail.
- [ ] Owner account has distinct immutable subject, MFA and restricted access; no public admin signup.
- [ ] Two different clients cannot read each other's campaigns/reports, and two clippers cannot read or modify others' tasks/earnings; unverified clippers cannot participate.
- [ ] Suspension and role changes immediately invalidate the app session; sign-out blocks direct dashboard/API URLs.
- [ ] WAF and rate limits are enabled in the actual Cloudflare account and tested on staging.
- [ ] Verify HTTPS, CSP, no-store, no-caching for private pages, private R2 object access and disabled alternate URLs on the actual production host.
- [ ] Confirm identity-provider email/password recovery and the real client onboarding workflow.
- [ ] Confirm worker build/migrations succeed, separate staging/production identities and data.
- [ ] Confirm payment/deposit guards, duplicate payment reference handling and manual reconciliation.
- [ ] Ensure privacy notice, client content permissions, data retention obligations, secure footage sharing and contractual permissions are reviewed. No bank or card data stored in app.
- [ ] Test D1 Time Travel recovery/backup and restricted R2 restore; verify a restored database does not restore old sessions. Set up backup retention and a responsible incident-response contact.
- [ ] Independent security reviewer tests deployed staging using authorized test accounts and synthetic data. Fix all critical/high findings before launch.

If any required item fails, delay public launch; the code's safety checks are designed to fail closed.

## Incident response

1. Suspend affected member(s) in the Admin dashboard, block them at the identity provider, and revoke app sessions. If owner or platform credentials are affected, restrict access/disable the Worker while containing the incident; rotate the affected secrets with Cloudflare and Auth0.
2. Preserve restricted audit and security logs, document timestamps and scope, and avoid exposing customer info in investigations.
3. If needed restore from verified backups, validate data consistency and clear all restored app sessions and outstanding auth flows before reconnecting the app. Never restore expired secrets or old public bucket settings.
4. Rotate compromised external footage-sharing links, reconcile financial records with actual receipts, investigate impact and follow applicable notification obligations with professional advice.
5. Run the full verification again before re-opening service.
