import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { handleApi } from "../src/api.js";

// A small D1 adapter around SQLite executes the actual migration and SQL.
function setup(t) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  sql.exec("PRAGMA foreign_keys=ON");
  const migration = readFileSync(new URL("../drizzle/0000_cliphavoc.sql", import.meta.url), "utf8");
  for (const statement of migration.split("--> statement-breakpoint")) sql.exec(statement);
  const DB = {
    prepare(query) {
      const statement = sql.prepare(query);
      let args = [];
      return {
        bind(...values) { args = values; return this; },
        async first() { return statement.get(...args) ?? null; },
        async all() { return { results: statement.all(...args) }; },
        async run() { return { meta: statement.run(...args) }; },
      };
    },
    batch(queries) { return Promise.all(queries.map(query => query.all())); },
  };
  const env = { DB, ADMIN_EMAIL: "Owner@example.test" };
  return async (who, path, method = "GET", data, expected = 200, extra = {}) => {
    const identity = who ? {
      "oai-authenticated-user-id": who,
      "oai-authenticated-user-email": who + "@example.test",
      "oai-authenticated-user-full-name": "Ren%C3%A9%20Lee",
      "oai-authenticated-user-full-name-encoding": "percent-encoded-utf-8",
    } : {};
    const request = new Request("https://studio.example.test/api/" + path, {
      method,
      headers: { ...identity, "Content-Type": "application/json", ...extra },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    const response = await handleApi(request, env);
    const body = await response.json();
    assert.equal(response.status, expected, method + " " + path + " " + JSON.stringify(body));
    assert.match(response.headers.get("cache-control"), /no-store/);
    if (expected >= 400) assert.equal(typeof body.error, "string");
    return body;
  };
}

const campaign = { title: "New launch", brief: "Cut a short interview.", platform: "youtube",
  sourceUrl: "https://example.test/private", budget: "USD 60" };

test("anonymous and role boundaries", async t => {
  const api = setup(t);
  assert.equal(await handleApi(new Request("https://example.test/app"), {}), null);
  assert.equal((await api(null, "me")).user, null);
  await api(null, "dashboard", "GET", undefined, 401);
  await api(null, "onboard", "POST", { role: "creator" }, 401);
  await api("abc", "dashboard", "GET", undefined, 403);
  await api("abc", "onboard", "POST", { role: "admin" }, 400);
  const { user } = await api("abc", "onboard", "POST", { role: "clipper", email: "owner@example.test" }, 201);
  assert.equal(user.name, "René Lee");
  assert.equal(user.role, "clipper");
  await api("abc", "onboard", "POST", { role: "creator" }, 409);
  await api("abc", "campaigns", "POST", campaign, 403);
  await api("abc", "content", "POST", {}, 403);
  assert.equal((await api("owner", "me")).user.role, "admin");
  await api("owner", "onboard", "POST", { role: "creator" }, 409);
  await api("owner", "content", "POST", {}, 403, { "sec-fetch-site": "cross-site" });
  await api("owner", "content", "POST", {}, 415, { "Content-Type": "text/plain" });
});

test("creator, clipper and admin flow with scoped record access", async t => {
  const api = setup(t);
  for (const [who, role] of [["ann","creator"],["bob","creator"],["cal","clipper"],["dan","clipper"]]) {
    await api(who, "onboard", "POST", { name: who, role }, 201);
  }
  await api("ann", "campaigns", "POST", { ...campaign, sourceUrl: "javascript:alert(1)" }, 400);
  await api("ann", "campaigns", "POST", { ...campaign, deadline: "2099-02-31" }, 400);
  const { id: campaignId } = await api("ann", "campaigns", "POST", campaign, 201);
  assert.deepEqual((await api("bob", "dashboard")).campaigns, []);
  assert.equal((await api("cal","dashboard")).campaigns[0].sourceUrl, "");
  const { id: application } = await api("cal", "applications", "POST", { campaignId }, 201);
  await api("cal", "applications", "POST", { campaignId }, 409);
  const clip = { campaignId, url: "https://example.test/clip" };
  await api("cal", "submissions", "POST", clip, 409);
  await api("bob", "applications/" + application, "PATCH", { status: "accepted" }, 404);
  await api("cal", "applications/" + application, "PATCH", { status: "accepted" }, 403);
  await api("ann", "applications/" + application, "PATCH", { status: "accepted" });
  assert.equal((await api("cal", "dashboard")).campaigns[0].sourceUrl, campaign.sourceUrl);
  assert.equal((await api("dan", "dashboard")).campaigns[0].sourceUrl, "");
  await api("dan", "submissions", "POST", clip, 409);
  const { id: submission } = await api("cal", "submissions", "POST", clip, 201);
  await api("cal", "submissions", "POST", clip, 409);
  assert.deepEqual((await api("dan", "dashboard")).submissions, []);
  assert.deepEqual((await api("bob", "dashboard")).submissions, []);
  await api("bob", "submissions/" + submission, "PATCH", { status: "approved" }, 404);
  await api("ann", "submissions/" + submission, "PATCH", { status: "approved", feedback: "Thanks." });
  const result = (await api("cal", "dashboard")).submissions[0];
  assert.equal(result.status, "approved");
  assert.equal(result.feedback, "Thanks.");
  assert.equal((await api("owner", "dashboard")).applications[0].clipperName, "cal");
  await api("bob", "campaigns/" + campaignId, "PATCH", { status: "closed" }, 404);
  await api("ann", "campaigns/" + campaignId, "PATCH", { status: "closed" });
  await api("dan", "applications", "POST", { campaignId }, 409);
  await api("cal", "submissions", "POST", { ...clip, url: clip.url + "2" }, 409);
  assert.deepEqual((await api("dan", "dashboard")).campaigns, []);
  await api("owner", "campaigns/" + campaignId, "PATCH", { status: "open" });
  await api("dan", "applications", "POST", { campaignId }, 201);
});

test("public CMS visibility, drafts, deletion, safe links and private contact inbox", async t => {
  const api = setup(t);
  assert.deepEqual(await api(null, "content"), { portfolio: [], blog: [], faq: [] });
  for (const type of ["portfolio", "blog", "faq"]) {
    const entry = { type, title: "Example", body: "Details", published: false };
    await api("owner", "content", "POST", { ...entry, image: "data:text/html,test" }, 400);
    const { id } = await api("owner", "content", "POST", entry, 201);
    assert.deepEqual((await api(null, "content"))[type], []);
    assert.equal((await api("owner", "dashboard")).content[0].published, false);
    await api("owner", "content/" + id, "PATCH", { published: true });
    assert.equal((await api(null, "content"))[type][0].body, entry.body);
    await api("owner", "content/" + id, "DELETE");
    assert.deepEqual((await api(null, "content"))[type], []);
  }
  const contact = { name: "Chris", message: "A brief", email: "chris@example.test" };
  await api(null, "contact", "POST", { ...contact, email: "invalid" }, 400);
  await api(null, "contact", "POST", contact, 201);
  await api("etc", "onboard", "POST", { role: "creator" }, 201);
  assert.deepEqual((await api("etc", "dashboard")).inquiries, []);
  assert.equal((await api("owner", "dashboard")).inquiries[0].email, contact.email);
});
