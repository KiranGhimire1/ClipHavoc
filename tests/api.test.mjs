import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { handleApi } from "../src/api.js";

// A small D1 adapter around SQLite executes the actual migration and SQL.
function setup(t, legacy, inspect) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  sql.exec("PRAGMA foreign_keys=ON");
  const migration = readFileSync(new URL("../drizzle/0000_cliphavoc.sql", import.meta.url), "utf8");
  for (const statement of migration.split("--> statement-breakpoint")) sql.exec(statement);
  legacy?.(sql);
  const upgrade = readFileSync(new URL("../drizzle/0001_studio.sql",import.meta.url),"utf8");
  for (const statement of upgrade.split("--> statement-breakpoint")) sql.exec(statement);
  for (const file of ["0002_media_slots.sql","0003_campaign_terms.sql"]) sql.exec(readFileSync(new URL("../drizzle/"+file,import.meta.url),"utf8"));
  inspect?.(sql);
  const DB = {
    prepare(query) {
      const statement = sql.prepare(query);
      let args = [];
      return {
        bind(...values) { args = values; return this; },
        execute() { return statement.columns().length ? { results: statement.all(...args) } : { meta: statement.run(...args) }; },
        async first() { return statement.get(...args) ?? null; },
        async all() { return { results: statement.all(...args) }; },
        async run() { return { meta: statement.run(...args) }; },
      };
    },
    async batch(queries) {
      sql.exec("BEGIN");
      try {
        const results = queries.map(query => query.execute());
        sql.exec("COMMIT");
        return results;
      } catch (error) {
        sql.exec("ROLLBACK");
        throw error;
      }
    },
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
  sourceUrl: "https://example.test/private", budget: "NPR 6000", rate:"750.25", currency:"NPR" };
const person = (api,id,role="clipper") => api(id,"onboard","POST",{role,name:id,discord:id + "_disc"},201);
const profile = (api,id,data) => api("owner","users/" + encodeURIComponent(id),"PATCH",data);
const dashboard = (api,id) => api(id,"dashboard");
const apply = (api,id,campaignId) => api(id,"applications","POST",{ campaignId },201);
const accept = (api,id,app) => api(id,"applications/" + app,"PATCH",{ status:"accepted" });

test("authentication, unverified clipper, admin grants and role escalation", async t => {
  const api = setup(t);
  assert.equal(await handleApi(new Request("https://example.test/app"), {}), null);
  assert.equal((await api(null,"me")).user,null);
  await api(null,"dashboard","GET",undefined,401);
  await api("abc","dashboard","GET",undefined,403);
  for (const role of ["admin","manager","creator"]) await api("abc","onboard","POST",{role},400);
  const { user } = await api("abc","onboard","POST",{role:"clipper",verified:true,canReview:true,email:"owner@example.test"},201);
  assert.equal(user.name,"René Lee");
  assert.equal(user.verified,false);
  assert.equal(user.canReview,false);
  assert.equal((await api("owner","me")).user.role,"admin");
  await api("abc","onboard","POST",{role:"client"},409);
  await api("owner","onboard","POST",{role:"client"},409);
  await api("abc","users/abc","PATCH",{role:"manager"},403);
  await api("owner","users/abc","PATCH",{role:"admin"},400);
  await api("owner","content","POST",{},403,{"sec-fetch-site":"cross-site"});
  await api("owner","content","POST",{},415,{"Content-Type":"text/plain"});
  await api("abc","content","POST",{},403);
  const {id} = await api("owner","campaigns","POST",campaign,201);
  assert.deepEqual((await dashboard(api,"abc")).campaigns,[]);
  await api("abc","applications","POST",{campaignId:id},403);
  await profile(api,"abc",{verified:true});
  const opportunity = (await dashboard(api,"abc")).campaigns[0];
  assert.equal(opportunity.sourceUrl,"");
  assert.equal(opportunity.budget,"");
  assert.equal(opportunity.canManage,false);
  await api("abc","campaigns","POST",campaign,403);
  await profile(api,"abc",{verified:false});
  await api("abc","applications","POST",{campaignId:id},403);
  await person(api,"User:ABC_xyz");
  await profile(api,"User:ABC_xyz",{role:"manager"});
  assert.equal((await api("User:ABC_xyz","me")).user.role,"manager");
});

test("assigned client receives only their metrics, manager needs explicit review permission",async t=>{
  const api=setup(t);
  for (const id of ["client1","client2"]) await person(api,id,"client");
  for (const id of ["manager1","manager2","clipper","other"]) {
    await person(api,id);
    await profile(api,id,id.startsWith("manager")?{role:"manager"}:{verified:true});
  }
  await api("owner","campaigns","POST",{...campaign,sourceUrl:"javascript:alert(1)"},400);
  await api("owner","campaigns","POST",{...campaign,deadline:"2099-02-31"},400);
  await api("owner","campaigns","POST",{...campaign,managerId:"clipper"},409);
  await api("owner","campaigns","POST",{...campaign,rate:"-15.22"},400);
  await api("client1","campaigns","POST",campaign,403);
  const {id:campaignId}=await api("owner","campaigns","POST",{...campaign,managerId:"manager1",clientId:"client1"},201);
  const client=(await dashboard(api,"client1")).campaigns[0];
  assert.deepEqual(Object.keys(client).sort(),["createdAt","deadline","id","metrics","platform","status","title"]);
  assert.deepEqual((await dashboard(api,"client2")).campaigns,[]);
  await api("client1","applications","POST",{campaignId},403);
  await api("client1","campaigns/"+campaignId,"PATCH",{status:"closed"},403);
  await api("manager2","campaigns/"+campaignId,"PATCH",{status:"closed"},403);
  await api("manager1","campaigns/"+campaignId,"PATCH",{clientId:"client2"},403);
  assert.equal((await dashboard(api,"manager2")).campaigns[0].sourceUrl,"");
  const app=(await apply(api,"clipper",campaignId)).id;
  await api("clipper","applications","POST",{campaignId},409);
  await api("manager2","applications/"+app,"PATCH",{status:"accepted"},403);
  await accept(api,"manager1",app);
  await api("manager1","applications/"+app,"PATCH",{status:"accepted"},409);
  const mine=await dashboard(api,"clipper");
  assert.equal(mine.campaigns[0].sourceUrl,campaign.sourceUrl);
  assert.equal(mine.tasks.length,1);
  const taskId=mine.tasks[0].id;
  assert.equal(mine.tasks[0].status,"assigned");
  assert.equal(mine.tasks[0].rate,750.25);
  await api("owner","campaigns/"+campaignId,"PATCH",{rate:"111.05"});
  const clip={taskId,url:"https://example.test/video"};
  await api("clipper","submissions","POST",clip,409);
  await api("other","tasks/"+taskId,"PATCH",{status:"started"},404);
  await api("clipper","tasks/"+taskId,"PATCH",{status:"started"});
  await api("clipper","tasks/"+taskId,"PATCH",{status:"started"},409);
  await api("other","submissions","POST",clip,404);
  const {id:submission}=await api("clipper","submissions","POST",clip,201);
  await api("clipper","submissions","POST",clip,409);
  const review="submissions/"+submission;
  await api("manager1",review,"PATCH",{status:"approved"},403);
  await profile(api,"manager2",{canReview:true});
  await api("manager2",review,"PATCH",{status:"approved"},403);
  assert.deepEqual((await dashboard(api,"manager2")).submissions,[]);
  await profile(api,"manager1",{canReview:true});
  await api("manager1",review,"PATCH",{status:"revision"},400);
  await api("manager1",review,"PATCH",{status:"revision",feedback:"Shorten opening.",version:1});
  const revised=await dashboard(api,"clipper");
  assert.equal(revised.tasks[0].status,"revision");
  assert.equal(revised.submissions[0].feedback,"Shorten opening.");
  const report={campaignId,summary:"Two clips reviewed.",views:123,engagements:4};
  await api("manager1","reports","POST",report,409);
  await api("clipper","submissions","POST",{...clip,notes:"Fixed"},201);
  await api("manager1",review,"PATCH",{status:"approved",version:1},409);
  assert.equal((await dashboard(api,"manager1")).submissions[0].version,2);
  await api("manager1",review,"PATCH",{status:"approved",version:2});
  await api("owner",review,"PATCH",{status:"approved",version:2},409);
  const earnings=(await dashboard(api,"clipper")).earnings;
  assert.equal(earnings.length,1);
  assert.equal(earnings[0].amount,750.25);
  assert.equal(earnings[0].currency,"NPR");
  assert.equal(earnings[0].status,"available");
  assert.deepEqual((await dashboard(api,"manager1")).earnings,[]);
  const request={earningId:earnings[0].id,amount:999999};
  await api("other","payments","POST",request,404);
  const {id:payment}=await api("clipper","payments","POST",request,201);
  await api("clipper","payments","POST",request,409);
  assert.equal((await dashboard(api,"owner")).payments[0].amount,750.25);
  assert.equal((await dashboard(api,"clipper")).earnings[0].status,"requested");
  const paid={status:"paid",reference:"Offline-123"};
  await api("manager1","payments/"+payment,"PATCH",paid,403);
  await api("owner","payments/"+payment,"PATCH",{status:"paid"},400);
  await api("owner","payments/"+payment,"PATCH",paid);
  await api("owner","payments/"+payment,"PATCH",paid,409);
  assert.equal((await dashboard(api,"clipper")).earnings[0].status,"paid");
  const extra=await api("manager1","tasks","POST",{applicationId:app,title:"Shorter clip"},201);
  await api("clipper","tasks/"+extra.id,"PATCH",{status:"started"});
  const reject=await api("clipper","submissions","POST",{taskId:extra.id,url:clip.url+"2"},201);
  await api("manager1","submissions/"+reject.id,"PATCH",{status:"rejected",feedback:"Off brief"});
  assert.equal((await dashboard(api,"clipper")).earnings.length,1);
  await api("manager2","reports","POST",report,403);
  await api("manager1","reports","POST",report,201);
  await api("manager1","reports","POST",report,409);
  await api("owner","campaigns/"+campaignId,"PATCH",{status:"open"},409);
  const end=await dashboard(api,"client1");
  assert.deepEqual(end.reports[0].metrics,{joined:1,tasks:2,submitted:2,approved:1,rejected:1,revision:0});
  assert.equal(end.reports[0].views,123);
  assert.equal(end.campaigns[0].status,"closed");
  for(const key of ["applications","tasks","submissions","users","earnings","payments","inquiries","audit","content"])
    assert.deepEqual(end[key],[]);
  assert.deepEqual((await dashboard(api,"client2")).reports,[]);
  assert.equal((await dashboard(api,"owner")).audit.filter(l=>l.action==="Approved clip").length,1);
  assert.equal((await dashboard(api,"manager1")).audit.some(l=>l.action==="Payment requested"),false);
  assert.equal((await dashboard(api,"manager2")).audit.some(l=>l.campaignId===campaignId),false);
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
  await api("etc", "onboard", "POST", { role: "client" }, 201);
  assert.deepEqual((await api("etc", "dashboard")).inquiries, []);
  assert.equal((await api("owner", "dashboard")).inquiries[0].email, contact.email);
});

test("legacy owner and clipper records survive migration and prior submissions remain reviewable",async t=>{
  const api=setup(t, sql=>sql.exec(`
    INSERT INTO profiles VALUES ('brand','Original brand','creator','2026-01-01');
    INSERT INTO profiles VALUES ('oldEditor','Legacy clipper','clipper','2026-01-02');
    INSERT INTO campaigns VALUES ('existing','brand','Archive','Brief','https://example.test/source',
      'youtube','100','','open','2026-02-01');
    INSERT INTO applications VALUES ('joined','existing','oldEditor','Original application','accepted','2026-02-02');
    INSERT INTO submissions VALUES ('posted','existing','oldEditor','https://example.test/published',
      'First clip','approved','Excellent','2026-02-03');
    INSERT INTO submissions VALUES ('pending','existing','oldEditor','https://example.test/pending',
      'Second clip','pending','','2026-02-04');
    INSERT INTO content VALUES ('f','faq','Question','Answer','','','',1,'2026-02-05','2026-02-05');
  `));
  assert.equal((await api(null,"content")).faq[0].id,"f");
  const old=await dashboard(api,"brand");
  assert.equal(old.user.role,"client");
  assert.equal(old.campaigns[0].id,"existing");
  assert.equal(old.campaigns[0].metrics.approved,1);
  assert.equal(old.campaigns[0].sourceUrl,undefined);
  await api("brand","submissions/pending","PATCH",{status:"approved"},403);
  await api("brand","campaigns/existing","PATCH",{status:"closed"},403);
  assert.equal((await dashboard(api,"oldEditor")).user.verified,false);
  await profile(api,"oldEditor",{verified:true});
  await api("owner","campaigns/existing","PATCH",{rate:"12.15",currency:"USD"});
  assert.equal((await dashboard(api,"brand")).campaigns.length,1);
  await api("owner","submissions/pending","PATCH",{status:"revision",feedback:"Revise captions."});
  const editor=await dashboard(api,"oldEditor");
  assert.equal(editor.submissions.length,2);
  assert.equal(editor.tasks[0].status,"revision");
  assert.equal(editor.applications[0].message,"Original application");
  await api("oldEditor","submissions","POST",{taskId:editor.tasks[0].id,url:"https://example.test/new"},201);
  await api("owner","submissions/pending","PATCH",{status:"approved",version:2});
  assert.equal((await dashboard(api,"oldEditor")).earnings.length,1);
  assert.equal((await dashboard(api,"brand")).campaigns[0].metrics.approved,2);
});

test("manager and owner can participate with personal earnings and manager cannot self-review",async t=>{
  const api=setup(t);
  await person(api,"lead");
  await profile(api,"lead",{role:"manager",canReview:true});
  await person(api,"client","client");
  await api("lead","campaigns","POST",{...campaign,clientId:"client"},403);
  const {id}=await api("lead","campaigns","POST",campaign,201);
  assert.equal((await dashboard(api,"lead")).campaigns[0].managerId,"lead");
  await api("owner","campaigns/"+id,"PATCH",{clientId:"client"});
  assert.equal((await dashboard(api,"client")).campaigns[0].id,id);
  for (const name of ["owner","lead"]) {
    const app=(await apply(api,name,id)).id;
    if (name==="lead") {
      await api(name,"applications/"+app,"PATCH",{status:"accepted"},403);
      await api(name,"tasks","POST",{applicationId:app},403);
    }
    await accept(api,"owner",app);
    const task=(await dashboard(api,name)).tasks.find(row=>row.isMine);
    await api(name,"tasks/"+task.id,"PATCH",{status:"started"});
    const {id:submission}=await api(name,"submissions","POST",{taskId:task.id,url:"https://example.test/"+name},201);
    if (name==="lead") await api("lead","submissions/"+submission,"PATCH",{status:"approved"},403);
    await api("owner","submissions/"+submission,"PATCH",{status:"approved"});
    const e=(await dashboard(api,name)).earnings.find(row=>row.isMine);
    await api(name,"payments","POST",{earningId:e.id},201);
  }
  assert.equal((await dashboard(api,"owner")).payments.length,2);
  assert.equal((await dashboard(api,"lead")).payments.length,1);
  await api("owner","campaigns/"+id,"PATCH",{managerId:""});
  assert.equal((await dashboard(api,"lead")).campaigns[0].canManage,false);
  await api("lead","campaigns/"+id,"PATCH",{status:"closed"},403);
  await profile(api,"lead",{role:"clipper"});
  const downgraded=(await api("lead","me")).user;
  assert.equal(downgraded.verified,false);
  assert.equal(downgraded.canReview,false);
  await api("lead","campaigns","POST",campaign,403);
  await profile(api,"lead",{role:"manager"});
  assert.equal((await api("lead","me")).user.canReview,false);
});

test("an interrupted approval rolls back its review, audit event and earning together",async t=>{
  let sql;
  const api=setup(t,undefined,db=>{sql=db;});
  await person(api,"editor");
  await profile(api,"editor",{verified:true});
  const {id}=await api("owner","campaigns","POST",campaign,201);
  await accept(api,"owner",(await apply(api,"editor",id)).id);
  const task=(await dashboard(api,"editor")).tasks[0];
  await api("editor","tasks/"+task.id,"PATCH",{status:"started"});
  const sub=await api("editor","submissions","POST",{taskId:task.id,url:"https://example.test/clip"},201);
  sql.exec("CREATE TRIGGER stop_test BEFORE INSERT ON earnings BEGIN SELECT RAISE(ABORT,'simulation'); END;");
  await api("owner","submissions/"+sub.id,"PATCH",{status:"approved"},503);
  const first=await dashboard(api,"owner");
  assert.equal(first.submissions[0].status,"pending");
  assert.equal(first.audit.filter(row=>row.action==="Approved clip").length,0);
  assert.equal(sql.prepare("SELECT COUNT(*) AS total FROM submission_reviews").get().total,0);
  sql.exec("DROP TRIGGER stop_test;");
  await api("owner","submissions/"+sub.id,"PATCH",{status:"approved"});
  assert.equal((await dashboard(api,"editor")).earnings.length,1);
});

test("V3 pricing, campaign budget eligibility, deposit gate, reward caps and withdrawal",async t=>{
  const api=setup(t);
  const plans=await api(null,"plans");
  assert.equal(plans.minimum,250);
  await api(null,"contact","POST",{name:"Client",email:"client@example.test",message:"Podcast campaign",campaignBudget:200,platforms:["youtube"]},400);
  await api(null,"contact","POST",{name:"Client",email:"client@example.test",message:"Podcast campaign",campaignBudget:250,platforms:["tiktok"]},400);
  await api(null,"contact","POST",{name:"Client",email:"client@example.test",message:"Podcast campaign",campaignBudget:250,platforms:["youtube"]},201);
  await person(api,"client","client");
  await person(api,"editor");
  await profile(api,"editor",{verified:true});
  const base={...campaign,budget:"250",currency:"USD",rate:"10",rewardModel:"hybrid",cpm:"2",maxClips:1,maxEarnings:25,publisher:"clipper",platforms:["youtube"],clientId:"client"};
  await api("owner","campaigns","POST",{...base,budget:"249.99"},400);
  await api("owner","campaigns","POST",{...base,platforms:["youtube","tiktok"]},400);
  const {id}=await api("owner","campaigns","POST",base,201);
  const {id:app}=await apply(api,"editor",id);
  await api("owner","applications/"+app,"PATCH",{status:"accepted"},409);
  await api("client","funding/"+id,"PATCH",{amount:"125",reference:"dep"},403);
  await api("owner","funding/"+id,"PATCH",{amount:"125",reference:"dep"});
  await api("owner","funding/"+id,"PATCH",{amount:"125",reference:"dep"},409);
  await accept(api,"owner",app);
  await api("owner","tasks","POST",{applicationId:app},409);
  const task=(await dashboard(api,"editor")).tasks[0];
  await api("editor","tasks/"+task.id,"PATCH",{status:"started"});
  const {id:submission}=await api("editor","submissions","POST",{taskId:task.id,url:"https://example.test/video"},201);
  await api("owner","submissions/"+submission,"PATCH",{status:"approved",version:1},400);
  await api("owner","submissions/"+submission,"PATCH",{status:"approved",version:1,eligibleViews:10000});
  const earning=(await dashboard(api,"editor")).earnings[0];
  assert.equal(earning.amount,25);
  await api("editor","payments","POST",{allUSD:true},201);
  await api("editor","payments","POST",{allUSD:true},409);
  await api("owner","increase/"+id,"PATCH",{budget:500});
  const c=(await dashboard(api,"client")).campaigns[0];assert.equal(c.campaignBudget,500);assert.equal(c.platform,"youtube");
  const thresholds=Object.fromEntries(plans.platforms.map(p=>[p.id,p.minimum]));
  await api("editor","thresholds","POST",thresholds,403);
  await api("owner","thresholds","POST",{...thresholds,youtube:300});
  assert.equal((await api(null,"plans")).platforms[0].minimum,300);
});
