// A conservative configuration gate; live account and WAF checks are still manual.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const config=readFileSync(new URL('../wrangler.toml',import.meta.url),'utf8').replace(/^\s*#.*$/gm,'');
assert.ok(!config.includes('REPLACE_'),'Replace every configuration placeholder.');
assert.match(config,/^workers_dev\s*=\s*false\s*$/m,'Disable workers.dev in production.');
assert.match(config,/^preview_urls\s*=\s*false\s*$/m,'Disable preview URLs in production.');
assert.match(config,/^custom_domain\s*=\s*true\s*$/m,'Use an explicit production custom domain.');
assert.match(config,/^APP_ORIGIN\s*=\s*"https:\/\/[^"/]+"\s*$/m,'Configure the exact HTTPS application origin.');
assert.match(config,/^OIDC_ISSUER\s*=\s*"https:\/\/[^"/]+\/"\s*$/m,'Configure the exact issuer with a trailing slash.');
assert.match(config,/^invocation_logs\s*=\s*false\s*$/m,'Disable invocation logging for auth callback privacy.');
assert.match(config,/^redact_query_string\s*=\s*true\s*$/m,'Enable query-string redaction.');
assert.doesNotMatch(config,/^(?:ADMIN_SUBJECT|OIDC_CLIENT_SECRET)\s*=/m,'Use Cloudflare encrypted secrets, not TOML.');
for(const binding of ['DB','BUCKET','AUTH_LIMIT','API_LIMIT','WRITE_LIMIT'])assert.ok(config.includes('"'+binding+'"'),'Missing '+binding);
const domain=config.match(/^pattern\s*=\s*"([^"]+)"\s*$/m)?.[1];
const origin=config.match(/^APP_ORIGIN\s*=\s*"([^"]+)"\s*$/m)?.[1];
assert.equal(origin,'https://'+domain,'The configured custom domain and application origin must match.');
console.log('Production configuration template checks passed. Verify real secrets, live IdP, WAF, database, and private R2 before deployment.');
