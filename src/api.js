// Identity is assigned by the verified Worker session or the explicit localhost adapter.
// Request headers, form fields, and URL parameters never establish privileges.
class ClipApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function clipCheck(condition, status, message) {
  if (!condition) throw new ClipApiError(status, message);
}

function clipJson(data, status = 200) {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function clipText(value, label, max, required = false) {
  if (value == null) value = "";
  clipCheck(typeof value === "string", 400, "Check " + label + ".");
  const text = value.trim();
  clipCheck(!required || text.length, 400, "Enter " + label + ".");
  clipCheck(text.length <= max, 400, "Keep " + label + " under " + (max + 1) + " characters.");
  clipCheck(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text), 400, "Check " + label + ".");
  return text;
}

function clipChoice(value, choices, label) {
  clipCheck(choices.includes(value), 400, "Choose a valid " + label + ".");
  return value;
}

function clipLink(value, label, required = false) {
  const text = clipText(value, label, 2048, required);
  if (!text) return "";
  let parsed;
  try { parsed = new URL(text); } catch { /* Invalid link handled below */ }
  clipCheck(/^https:\/\//i.test(text) && !/[\s\\]/.test(text) &&
    parsed?.protocol === "https:" && !parsed.username && !parsed.password, 400,
    "Use a complete HTTPS link for " + label + ".");
  return parsed.href;
}

async function clipBody(request) {
  const type = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  clipCheck(type === "application/json", 415, "Use a JSON request.");
  const limit = 160 * 1024;
  const reader = request.body?.getReader();
  clipCheck(reader, 400, "Enter the requested information.");
  const decoder = new TextDecoder();
  let text = "", size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new ClipApiError(413, "Shorten your request and try again.");
    }
    text += decoder.decode(value, { stream: true });
  }
  let data;
  try { data = JSON.parse(text + decoder.decode()); } catch { /* Handled below */ }
  clipCheck(data && typeof data === "object" && !Array.isArray(data), 400, "Invalid JSON request.");
  return data;
}

async function clipUser(_request, env) {
  const identity=env.IDENTITY;
  if (!identity || typeof identity.id!=="string" || !identity.id || typeof identity.email!=="string" || !identity.email) return null;
  const {id,email}=identity;
  const name=String(identity.name||"").trim().slice(0,80);
  if (identity.admin===true) return { id,email,name:name||"Administrator",role:"admin",verified:true,canReview:true,discord:"" };
  const profile=await env.DB.prepare(`SELECT name,${clipRole} AS role,verified,can_review,discord,suspended FROM profiles WHERE id=?`).bind(id).first();
  if(profile?.suspended)return null;
  return { id,email,name:profile?.name||name,role:profile?.role||null,
    verified:profile?.role==="manager"||!!profile?.verified,
    canReview:profile?.role==="manager"&&!!profile.can_review,discord:profile?.discord||"" };
}

// Legacy profile roles never grant administrator access. Owner identity is verified by the Worker.
const clipRole = "COALESCE(studio_role, CASE WHEN role='creator' THEN 'client' ELSE 'clipper' END)";
const clipClientId = "CASE WHEN c.currency IS NULL THEN c.creator_id ELSE c.client_id END";
const clipLive = "NOT EXISTS (SELECT 1 FROM campaign_reports r WHERE r.campaign_id=c.id)";
const clipOpen = `(c.status='open' AND (c.deadline='' OR c.deadline>=date('now')) AND ${clipLive})`;
const clipReviewStatus = "CASE WHEN s.revision=1 THEN 'revision' ELSE s.status END";

function clipRoleRequired(user, ...roles) {
  clipCheck(roles.includes(user.role), 403, "You do not have permission for this action.");
}

function clipParticipant(user, production=false) {
  clipCheck(!production||user.role!=="admin",403,"Administrator accounts cannot request participation or payouts in production.");
  clipRoleRequired(user, "admin", "manager", "clipper");
  clipCheck(user.verified, 403, "Your clipper profile needs verification first.");
}

function clipMoney(rate) {
  if (rate == null || rate === "") return 0;
  clipCheck(["string","number"].includes(typeof rate) && /^\d{1,8}(?:\.\d{1,2})?$/.test(String(rate)),
    400, "Use a nonnegative rate with up to two decimal places.");
  const [whole, cents = ""] = String(rate).split(".");
  return Number(whole) * 100 + Number(cents.padEnd(2, "0"));
}

// V3 campaigns use USD cents; legacy currency campaigns remain readable.
const clipPlatforms = [
  ["youtube","YouTube Shorts",25000],["instagram","Instagram Reels",40000],
  ["tiktok","TikTok",60000],["facebook","Facebook Reels",100000],
  ["x","X",150000],["snapchat","Snapchat Spotlight",250000]
];
async function clipPlans(db) {
  const rows = (await db.prepare("SELECT platform,minimum_minor FROM platform_thresholds").all()).results;
  const thresholds = new Map(rows.map(row => [row.platform,row.minimum_minor]));
  return clipPlatforms.map(([id,name,min]) => ({id,name,minimum:(thresholds.get(id) ?? min)/100}));
}
function clipBudget(value) {
  const amount = clipMoney(value);
  clipCheck(amount >= 25000,400,"The minimum campaign budget is $250 USD.");
  return amount;
}
async function clipPlanSelection(db,budget,platforms) {
  const plans = await clipPlans(db);
  clipCheck(Array.isArray(platforms) && platforms.length > 0 && new Set(platforms).size === platforms.length &&
    platforms.every(id => plans.some(p => p.id === id && p.minimum*100 <= budget)),400,
    "Choose at least one platform available at this budget.");
  return platforms.join(",");
}
async function clipThresholds(ctx,data) {
  clipRoleRequired(ctx.user,"admin");
  const rows = await clipPlans(ctx.db);
  const values=rows.map(p=>[p.id,clipBudget(data[p.id])]);
  const writes=values.map(([id,amount])=>["INSERT INTO platform_thresholds(platform,minimum_minor) SELECT ?,? WHERE @authorized ON CONFLICT(platform) DO UPDATE SET minimum_minor=excluded.minimum_minor",id,amount]);
  return clipChange(ctx,"Updated platform thresholds","pricing",null,["1"],writes);
}
async function clipFunding(ctx,id,data) {
  clipRoleRequired(ctx.user,"admin");
  const amount=clipMoney(data.amount), reference=clipText(data.reference,"a payment reference",160,true);
  clipCheck(amount>0,400,"Enter a positive payment amount.");
  const event=crypto.randomUUID();
  return clipChange(ctx,"Recorded client funding",event,id,
    ["EXISTS(SELECT 1 FROM campaign_terms t WHERE t.campaign_id=? AND t.funded_minor+?<=t.budget_minor AND NOT EXISTS(SELECT 1 FROM campaign_funding f WHERE f.reference=? COLLATE NOCASE))",id,amount,reference],
    [["INSERT INTO campaign_funding(id,campaign_id,amount_minor,reference,recorded_at) SELECT ?,?,?,?,? WHERE @authorized",event,id,amount,reference,ctx.now],
    ["UPDATE campaign_terms SET funded_minor=funded_minor+? WHERE campaign_id=? AND @authorized",amount,id]],
    {error:"Payment exceeds the campaign balance or the payment reference was already recorded."});
}
async function clipIncrease(ctx,id,data) {
  clipRoleRequired(ctx.user,"admin");
  const budget=clipBudget(data.budget);
  return clipChange(ctx,"Increased campaign budget",id,id,
    ["EXISTS(SELECT 1 FROM campaign_terms t JOIN campaigns c ON c.id=t.campaign_id WHERE t.campaign_id=? AND t.budget_minor<? AND "+clipLive+")",id,budget],
    [["UPDATE campaign_terms SET budget_minor=? WHERE campaign_id=? AND @authorized",budget,id],
    ["UPDATE campaigns SET budget=? WHERE id=? AND @authorized",String(budget/100),id]],
    {error:"New budget must exceed the current budget and the campaign must not have a final report."});
}
function clipCurrency(value) {
  const currency = clipText(value, "the currency", 3).toUpperCase() || "USD";
  clipCheck(/^[A-Z]{3}$/.test(currency), 400, "Use a three-letter currency code.");
  return currency;
}

// A single D1 transaction guards the full state transition. The audit row
// doubles as an operation token so an ineligible retry cannot create a task,
// repeat a payout request or leave an audit entry for a failed operation.
async function clipChange({ db, user, now, sessionHash }, action, subject, campaignId, check, writes, options = {}) {
  const event = crypto.randomUUID();
  const [condition, ...params] = check;
  // Recheck revocable roles and verification at the time of the write.
  const actor = !user.role || user.role === "admin" ? ["1"] :
    [`EXISTS (SELECT 1 FROM profiles WHERE id=? AND ${clipRole}=? AND verified=? AND can_review=? AND suspended=0)`,
      user.id, user.role, +user.verified, +user.canReview];
  const session=sessionHash?["EXISTS (SELECT 1 FROM auth_sessions WHERE token_hash=? AND user_id=? AND expires_at>?)",sessionHash,user.id,Math.floor(Date.parse(now)/1000)]:["1"];
  const audit = db.prepare(`INSERT INTO studio_audit(id,actor_id,actor_name,action,subject_id,campaign_id,created_at)
    SELECT ?,?,?,?,?,?,? WHERE (${condition}) AND ${actor[0]} AND ${session[0]}`)
    .bind(event, user.id, user.name || "Member", action, subject, campaignId, now, ...params,...actor.slice(1),...session.slice(1));
  const commands = writes.map(([query, ...args]) => {
    if (!query.includes("@authorized")) throw new Error("Missing authorization predicate");
    return db.prepare(query.replace("@authorized", "EXISTS (SELECT 1 FROM studio_audit WHERE id=?)")).bind(...args, event);
  });
  const [result] = await db.batch([audit, ...commands]);
  clipCheck(result.meta.changes === 1, 409, options.error || "This item is unavailable or has already changed.");
  return clipJson(options.body || { ok: true, id: subject }, options.created ? 201 : 200);
}

async function clipOnboard(ctx, data) {
  const { user, now } = ctx;
  clipCheck(!user.role, 409, "Your account already has a role.");
  const role = clipChoice(data.role, ["client","clipper"], "role");
  const name = clipText(data.name, "your display name", 80) || user.name || (role === "client" ? "Client" : "Clipper");
  const discord = clipText(data.discord, "your Discord handle", 80);
  const next = { ...user, name, role, discord, verified:false, canReview:false };
  return clipChange({ ...ctx, user: { ...user, name } }, "Joined as " + role, user.id, null,
    ["NOT EXISTS (SELECT 1 FROM profiles WHERE id=?)", user.id],
    [[`INSERT INTO profiles(id,name,role,studio_role,discord,member_email,created_at)
      SELECT ?,?,?,?,?,?,? WHERE @authorized`, user.id, name, role === "client" ? "creator" : "clipper",
      role, discord, user.email, now]], { created:true, body:{ user:next } });
}

async function clipMember(ctx, id, data) {
  const { db, user } = ctx;
  clipRoleRequired(user, "admin");
  clipCheck(id !== user.id, 403, "The owner role is configured separately.");
  const old = await db.prepare(`SELECT ${clipRole} AS role,verified,can_review,suspended FROM profiles WHERE id=?`).bind(id).first();
  clipCheck(old, 404, "Member not found.");
  const role = clipChoice(data.role ?? old.role, ["manager","client","clipper"], "member role");
  const verify = data.verified ?? (old.role === role && !!old.verified);
  const review = data.canReview ?? (old.role === role && !!old.can_review);
  const suspended=data.suspended??!!old.suspended;
  clipCheck(typeof verify === "boolean" && typeof review === "boolean" && typeof suspended==="boolean", 400, "Choose valid account permissions.");
  const verified = role === "manager" || (role === "clipper" && verify);
  const canReview = role === "manager" && review;
  const action = suspended!==!!old.suspended ? (suspended?"Suspended account":"Restored account") : role !== old.role ? "Assigned " + role + " role" :
    role === "manager" ? (canReview ? "Enabled campaign review" : "Removed campaign review") :
    verified ? "Verified clipper" : "Updated member access";
  return clipChange(ctx, action, id, null,
    [`EXISTS (SELECT 1 FROM profiles WHERE id=? AND ${clipRole}=? AND verified=? AND can_review=? AND suspended=?)`,
      id,old.role,old.verified,old.can_review,old.suspended],
    [[`UPDATE profiles SET studio_role=?,verified=?,can_review=?,suspended=? WHERE id=? AND @authorized`,role,+verified,+canReview,+suspended,id],
     ["DELETE FROM auth_sessions WHERE user_id=? AND @authorized",id]]);
}

const clipContentFields = `id, type, title, body, category, url, image, published,
  created_at AS createdAt, updated_at AS updatedAt`;

async function clipContent(db, drafts = false) {
  const { results } = await db.prepare(`SELECT ${clipContentFields} FROM content
    ${drafts ? "" : "WHERE published = 1"} ORDER BY created_at DESC, id LIMIT 201`).all();
  return results.slice(0,200).map(row => ({ ...row, published: !!row.published }));
}

async function clipEditContent(ctx, method, id, data, env) {
  const {db,now}=ctx;
  if (id && method === "DELETE") {
    clipCheck(await db.prepare("SELECT id FROM content WHERE id=?").bind(id).first(),404,"Content not found.");
    return clipChange(ctx,"Deleted website content",id,null,["EXISTS (SELECT 1 FROM content WHERE id=?)",id],
      [["DELETE FROM content WHERE id=? AND @authorized",id]]);
  }
  if (id) {
    const existing = await db.prepare(`SELECT ${clipContentFields} FROM content WHERE id = ?`).bind(id).first();
    clipCheck(existing, 404, "Content not found.");
    data = { ...existing, published: !!existing.published, ...data };
  }
  const type = clipChoice(data.type, ["portfolio", "blog", "faq"], "content type");
  const title = clipText(data.title, "a title", 200, true);
  const body = clipText(data.body, "the text", 40000, type !== "portfolio");
  const category = clipText(data.category, "the category", 80);
  const url = clipLink(data.url, "the video or project");
  clipCheck(body || url, 400, "Add a description or a project link.");
  const image = clipLink(data.image, "the image");
  if(env.PRODUCTION&&image)clipCheck([env.APP_ORIGIN,...productionMediaOrigins(env)].includes(new URL(image).origin),400,"External image host is not approved. Configure the approved media host or use the website media slots.");
  const published = data.published === undefined ? true : data.published;
  clipCheck(typeof published === "boolean", 400, "Choose a publication status.");
  const fields = [type, title, body, category, url, image, +published, now];
  if (id) {
    return clipChange(ctx,"Updated website content",id,null,["EXISTS (SELECT 1 FROM content WHERE id=?)",id],
      [[`UPDATE content SET type=?,title=?,body=?,category=?,url=?,image=?,published=?,updated_at=? WHERE id=? AND @authorized`,...fields,id]]);
  }
  id = crypto.randomUUID();
  return clipChange(ctx,"Created website content",id,null,["1"],
    [[`INSERT INTO content(type,title,body,category,url,image,published,updated_at,id,created_at)
      SELECT ?,?,?,?,?,?,?,?,?,? WHERE @authorized`,...fields,id,now]],{created:true});
}


async function clipDashboard(db, user) {
  const admin = user.role === "admin", manager = user.role === "manager", client = user.role === "client";
  const result = { user, users:[], campaigns:[], applications:[], tasks:[], submissions:[],
    earnings:[], payments:[], reports:[], audit:[], content:[], inquiries:[] };
  if (!client && !user.verified) return clipJson(result);
  const queries = {};
  const read = (key, sql) => {
    queries[key] = db.prepare(`WITH viewer AS (SELECT ? AS uid) SELECT * FROM (${sql}) LIMIT 501`).bind(user.id);
  };
  const staff = admin ? "1" : manager ? "c.manager_id IS v.uid" : "0";
  const assigned = client ? `${clipClientId} IS v.uid` : staff;
  const opportunity = client ? assigned : `(${staff} OR ${clipOpen} OR mine.id IS NOT NULL)`;
  const clientFields = `c.id,c.title,c.platform,c.deadline,c.created_at AS createdAt,
    CASE WHEN ${clipOpen} THEN 'open' ELSE 'closed' END AS status,
    t.reward_model AS rewardModel,t.cpm_minor/100.0 AS cpm,t.max_clips AS maxClips,
    t.max_earnings_minor/100.0 AS maxEarnings,t.publisher,
    CASE WHEN ${assigned} THEN t.budget_minor/100.0 END AS campaignBudget,
    CASE WHEN ${assigned} THEN t.funded_minor/100.0 END AS funded,
    CASE WHEN ${assigned} THEN (SELECT COALESCE(sum(e.amount_minor),0)/100.0 FROM earnings e JOIN submissions s ON s.id=e.submission_id WHERE s.campaign_id=c.id) END AS committed`;
  const memberFields = `,CASE WHEN ${staff} OR mine.status='accepted' THEN c.brief ELSE '' END AS brief,c.rate_minor/100.0 AS rate,COALESCE(c.currency,'USD') AS currency,
    CASE WHEN ${staff} OR (mine.status='accepted' AND ${clipOpen}) THEN c.source_url ELSE '' END AS sourceUrl,
    CASE WHEN ${staff} THEN c.budget ELSE '' END AS budget,
    CASE WHEN ${staff} THEN c.manager_id END AS managerId,CASE WHEN ${staff} THEN mp.name END AS managerName,
    CASE WHEN ${staff} THEN ${clipClientId} END AS clientId,CASE WHEN ${staff} THEN cp.name END AS clientName,
    (${staff}) AS canManage, (${staff} AND ${user.canReview ? 1 : 0}) AS canReview`;
  read("campaigns", `SELECT ${clientFields}${client ? "" : memberFields}
    FROM campaigns c CROSS JOIN viewer v LEFT JOIN campaign_terms t ON t.campaign_id=c.id
    LEFT JOIN applications mine ON mine.campaign_id=c.id AND mine.clipper_id=v.uid
    LEFT JOIN profiles mp ON mp.id=c.manager_id LEFT JOIN profiles cp ON cp.id=${clipClientId}
    WHERE ${opportunity} ORDER BY c.created_at DESC,c.id`);

  if (client || admin || manager) {
    // Aggregates are computed from current records, never accepted from clients.
    read("metrics", `SELECT c.id AS campaignId,
      (SELECT count(*) FROM applications a WHERE a.campaign_id=c.id AND a.status='accepted') AS joined,
      (SELECT count(*) FROM tasks t JOIN applications a ON a.id=t.application_id WHERE a.campaign_id=c.id) AS tasks,
      count(s.id) AS submitted,
      count(CASE WHEN s.status='approved' THEN 1 END) AS approved,
      count(CASE WHEN s.status='rejected' THEN 1 END) AS rejected,
      count(CASE WHEN s.revision=1 THEN 1 END) AS revision
      FROM campaigns c CROSS JOIN viewer v LEFT JOIN submissions s ON s.campaign_id=c.id
      WHERE ${assigned} GROUP BY c.id ORDER BY c.created_at DESC,c.id`);
    read("reports", `SELECT r.id,c.id AS campaignId,c.title AS campaignTitle,r.summary,r.views,r.engagements,
      r.created_at AS createdAt FROM campaign_reports r JOIN campaigns c ON c.id=r.campaign_id
      CROSS JOIN viewer v WHERE ${assigned} ORDER BY r.created_at DESC`);
  }
  if (!client) {
    const common = `c.id AS campaignId,c.title AS campaignTitle,p.id AS clipperId,p.name AS clipperName,
      p.id=v.uid AS isMine`;
    const records = `JOIN campaigns c ON c.id=a.campaign_id JOIN profiles p ON p.id=a.clipper_id CROSS JOIN viewer v
      WHERE (${staff} OR p.id=v.uid)`;
    read("applications", `SELECT a.id,a.status,a.message,a.created_at AS createdAt,p.discord,${common}
      FROM applications a ${records} ORDER BY a.created_at DESC`);
    read("tasks", `SELECT t.id,t.application_id AS applicationId,t.title,t.brief,t.rate_minor/100.0 AS rate,t.currency,
      t.created_at AS createdAt,t.started_at AS startedAt,${common},
      CASE WHEN s.revision=1 THEN 'revision' WHEN s.status='pending' THEN 'submitted'
        WHEN s.status IS NOT NULL THEN s.status WHEN t.started_at IS NULL THEN 'assigned' ELSE 'started' END AS status
      FROM tasks t JOIN applications a ON a.id=t.application_id LEFT JOIN submissions s ON s.task_id=t.id
      ${records} ORDER BY t.created_at DESC`);
    read("submissions", `SELECT s.id,s.task_id AS taskId,s.url,s.notes,s.feedback,s.version,
      ${clipReviewStatus} AS status,s.created_at AS createdAt,${common}
      FROM submissions s JOIN applications a ON a.campaign_id=s.campaign_id AND a.clipper_id=s.clipper_id
      ${records} ORDER BY s.created_at DESC`);
    const finance = `e.amount_minor/100.0 AS amount,e.currency,${common}`;
    const moneyScope = `JOIN submissions s ON s.id=e.submission_id JOIN campaigns c ON c.id=s.campaign_id
      JOIN profiles p ON p.id=s.clipper_id CROSS JOIN viewer v WHERE ${admin ? "1" : "p.id=v.uid"}`;
    read("earnings", `SELECT e.id,e.submission_id AS submissionId,e.created_at AS createdAt,${finance},
      CASE WHEN f.paid_at IS NOT NULL THEN 'paid' WHEN f.id IS NULL THEN 'available' ELSE 'requested' END AS status
      FROM earnings e LEFT JOIN payments f ON f.earning_id=e.id ${moneyScope} ORDER BY e.created_at DESC`);
    read("payments", `SELECT f.id,f.earning_id AS earningId,f.created_at AS createdAt,f.reference,f.paid_at AS paidAt,
      CASE WHEN f.paid_at IS NOT NULL THEN 'paid' ELSE 'requested' END AS status,${finance}
      FROM payments f JOIN earnings e ON e.id=f.earning_id ${moneyScope} ORDER BY f.created_at DESC`);
  }
  if (admin || manager) {
    read("audit", `SELECT l.id,l.actor_name AS actorName,l.action,l.campaign_id AS campaignId,c.title AS campaignTitle,
      l.created_at AS createdAt FROM studio_audit l LEFT JOIN campaigns c ON c.id=l.campaign_id CROSS JOIN viewer v
      WHERE ${admin ? "1" : "(l.actor_id=v.uid OR (c.manager_id=v.uid AND l.action NOT IN ('Payment requested','Payment recorded')))"}
      ORDER BY l.created_at DESC,l.rowid DESC LIMIT 200`);
  }
  if (admin) {
    read("users", `SELECT id,name,member_email AS email,${clipRole} AS role,verified,can_review AS canReview,suspended,discord,
      created_at AS createdAt FROM profiles CROSS JOIN viewer v WHERE id<>v.uid ORDER BY created_at DESC`);
    read("inquiries", `SELECT id,name,email,message,created_at AS createdAt FROM inquiries CROSS JOIN viewer v
      ORDER BY created_at DESC`);
  }
  const batch = await db.batch(Object.values(queries));
  const rows = Object.fromEntries(Object.keys(queries).map((key,i) => [key, batch[i].results]));
  result.truncated=Object.keys(rows).filter(key=>rows[key].length>500);
  for(const key of Object.keys(rows))rows[key]=rows[key].slice(0,500);
  const metrics = new Map((rows.metrics || []).map(({ campaignId, ...counts }) => [campaignId, counts]));
  delete rows.metrics;
  Object.assign(result, rows);
  for (const member of result.users) {
    member.verified = !!member.verified;
    member.canReview = !!member.canReview;
    member.suspended=!!member.suspended;
  }
  for (const campaign of result.campaigns) {
    if (!client) {
      campaign.canManage = !!campaign.canManage;
      campaign.canReview = !!campaign.canReview;
    }
    if (!campaign.rewardModel) for (const key of ["rewardModel","cpm","maxClips","maxEarnings","publisher","campaignBudget","funded","committed"]) delete campaign[key];
    if (client) for (const key of ["rewardModel","cpm","maxClips","maxEarnings","publisher","committed"]) delete campaign[key];
    if (metrics.has(campaign.id)) campaign.metrics = metrics.get(campaign.id);
  }
  for (const report of result.reports) report.metrics = metrics.get(report.campaignId);
  for (const key of ["applications","tasks","submissions","earnings","payments"]) {
    for (const item of result[key]) item.isMine = !!item.isMine;
  }
  if (admin) result.content = await clipContent(db, true);
  return clipJson(result);
}


function clipStaff(user, row, review = false) {
  if (user.role === "admin") return;
  clipCheck(user.role === "manager" && row.manager_id === user.id, 403, "Only assigned campaign staff can do this.");
  if (review) clipCheck(user.canReview, 403, "An administrator must grant review permission.");
}

function clipAssignments(client, manager) {
  return [`(? IS NULL OR EXISTS (SELECT 1 FROM profiles WHERE id=? AND ${clipRole}='client' AND suspended=0))
    AND (? IS NULL OR EXISTS (SELECT 1 FROM profiles WHERE id=? AND ${clipRole}='manager' AND suspended=0))`, client, client, manager, manager];
}

async function clipCampaign(ctx, id, data) {
  const { db, user, now } = ctx;
  clipRoleRequired(user, "manager", "admin");
  const admin = user.role === "admin";
  if (!id) {
    const campaignId = crypto.randomUUID();
    const title = clipText(data.title, "a title", 160, true);
    const brief = clipText(data.brief, "the campaign brief", 8000, true);
    const source = clipLink(data.sourceUrl, "the source video", true);
    if(ctx.production)clipCheck(ctx.linkOrigins.includes(new URL(source).origin),400,"Use an approved secure footage host.");
    const platform = clipText(data.platform, "a platform", 100, true);
    const budget = clipText(typeof data.budget === "number" ? String(data.budget) : data.budget, "the budget", 100);
    const deadline = clipText(data.deadline, "the deadline", 10);
    if (deadline) {
      const parsed = new Date(deadline + "T00:00:00Z");
      clipCheck(/^\d{4}-\d{2}-\d{2}$/.test(deadline) && !isNaN(parsed.valueOf()) &&
        parsed.toISOString().slice(0, 10) === deadline && deadline >= now.slice(0, 10),
        400, "Choose a valid deadline today or later.");
    }
    clipCheck(admin || (!data.clientId && (!data.managerId || data.managerId === user.id)),
      403, "Only administrators can assign campaign members.");
    const client = clipText(data.clientId, "the client", 256) || null;
    const manager = admin ? clipText(data.managerId, "the manager", 256) || null : user.id;
    const rate = clipMoney(data.rate), currency = clipCurrency(data.currency);
    const isV3=currency==="USD";
    clipCheck(!ctx.production||isV3,400,"New production campaigns must use USD and the funded reward workflow.");
    const writes=[[`INSERT INTO campaigns(id,creator_id,title,brief,source_url,platform,budget,deadline,status,created_at,
         manager_id,client_id,rate_minor,currency) SELECT ?,?,?,?,?,?,?,?,'open',?,?,?,?,? WHERE @authorized`,
        campaignId,user.id,title,brief,source,platform,budget,deadline,now,manager,client,rate,currency]];
    if(isV3) {
      const amount=clipBudget(data.budget), platforms=await clipPlanSelection(db,amount,data.platforms ?? [platform]);
      const model=clipChoice(data.rewardModel || "fixed",["fixed","cpm","hybrid"],"reward model");
      const cpm=clipMoney(data.cpm), cap=clipMoney(data.maxEarnings ?? (amount/100*0.75).toFixed(2));
      const limit=Number(data.maxClips ?? 20);
      clipCheck(Number.isSafeInteger(limit)&&limit>0&&limit<=100000&&cap>0&&cap<=Math.floor(amount*0.75),400,"Set a valid clip and earnings limit within the reward pool.");
      clipCheck((model==="cpm"||rate>0)&&(model==="fixed"||cpm>0),400,"Enter positive rates for the selected reward model.");
      const publisher=clipChoice(data.publisher||"clipper",["clipper","client","agency"],"publisher");
      // V3 funding is recorded separately by the administrator; no rewards can be approved before receipt.
      writes[0][6]=platforms;
      writes[0][7]=String(amount/100);
      writes.push(["INSERT INTO campaign_terms(campaign_id,budget_minor,platforms,reward_model,cpm_minor,max_clips,max_earnings_minor,publisher) SELECT ?,?,?,?,?,?,?,? WHERE @authorized",
        campaignId,amount,platforms,model,cpm,limit,cap,publisher]);
    }
    return clipChange(ctx, "Created campaign", campaignId, campaignId, clipAssignments(client,manager),writes,
      {created:true,error:"Choose an existing client and manager or leave them unassigned."});
  }
  const row = await db.prepare(`SELECT c.*,${clipClientId} AS client FROM campaigns c WHERE c.id=?`).bind(id).first();
  clipCheck(row, 404, "Campaign not found.");
  clipStaff(user, row);
  const editing = ["managerId","clientId","rate","currency"].some(key => key in data);
  clipCheck(admin || !editing, 403, "Only administrators can change assignments or rates.");
  clipCheck(editing || "status" in data, 400, "Choose a campaign change.");
  const status = clipChoice(data.status ?? row.status, ["open","closed"], "campaign status");
  if (data.status === "open") clipCheck(!row.deadline || row.deadline >= now.slice(0,10), 409, "This deadline has passed.");
  const client = "clientId" in data ? clipText(data.clientId,"the client",256) || null : row.client;
  const manager = "managerId" in data ? clipText(data.managerId,"the manager",256) || null : row.manager_id;
  const rate = "rate" in data ? clipMoney(data.rate) : row.rate_minor;
  const currency = clipCurrency(data.currency ?? row.currency);
  const terms=await db.prepare("SELECT * FROM campaign_terms WHERE campaign_id=?").bind(id).first();
  if(terms) clipCheck(currency==="USD" && rate===row.rate_minor,400,"V3 reward terms are locked once the campaign is created.");
  const [valid, ...params] = clipAssignments("clientId" in data ? client : null,"managerId" in data ? manager : null);
  return clipChange(ctx, editing ? "Updated campaign" : status === "open" ? "Reopened campaign" : "Closed campaign", id, id,
    [`${valid} AND EXISTS (SELECT 1 FROM campaigns c WHERE c.id=? AND c.manager_id IS ?
      AND c.client_id IS ? AND c.status=? AND c.rate_minor=? AND c.currency IS ? AND ${clipLive})`,
      ...params,id,row.manager_id,row.client_id,row.status,row.rate_minor,row.currency],
    [[`UPDATE campaigns SET status=?,client_id=?,manager_id=?,rate_minor=?,currency=? WHERE id=? AND @authorized`,
      status,client,manager,rate,currency,id]]);
}

async function clipJoin(ctx, data) {
  const { user,now } = ctx;
  clipParticipant(user,ctx.production);
  const id = crypto.randomUUID();
  const campaign = clipText(data.campaignId,"the campaign",64,true);
  const message = clipText(data.message,"your application",3000);
  return clipChange(ctx, "Applied to campaign", id, campaign,
    [`EXISTS (SELECT 1 FROM campaigns c WHERE c.id=? AND ${clipOpen})
      AND NOT EXISTS (SELECT 1 FROM applications WHERE campaign_id=? AND clipper_id=?)`,
      campaign,campaign,user.id],
    [[`INSERT INTO applications(id,campaign_id,clipper_id,message,status,created_at)
      SELECT ?,?,?,?,'pending',? WHERE @authorized`,id,campaign,user.id,message,now]],
    {created:true,error:"This campaign is unavailable or you already applied."});
}

// Acceptance assigns the first task. Extra tasks can be assigned to a member
// later. The agreed rate and currency are frozen when each task is issued.
async function clipAssign(ctx, applicationId, data) {
  const { db,user,now } = ctx;
  clipRoleRequired(user,"admin","manager");
  const extra = !applicationId;
  const app = applicationId || clipText(data.applicationId,"the application",64,true);
  const status = extra ? "accepted" : clipChoice(data.status,["accepted","declined"],"decision");
  const row = await db.prepare(`SELECT c.id,c.manager_id,a.clipper_id FROM campaigns c
    JOIN applications a ON a.campaign_id=c.id WHERE a.id=?`).bind(app).first();
  clipCheck(row,404,"Application not found.");
  clipStaff(user,row);
  clipCheck(user.role === "admin" || row.clipper_id !== user.id,403,"Another reviewer must manage your application.");
  const task = crypto.randomUUID(), writes = [];
  const targetEligible=ctx.production&&status==="accepted"?" AND EXISTS (SELECT 1 FROM profiles p WHERE p.id=a.clipper_id AND p.suspended=0 AND p.verified=1 AND COALESCE(p.studio_role,CASE WHEN p.role='creator' THEN 'client' ELSE 'clipper' END) IN ('manager','clipper'))":"";
  if (!extra) writes.push(["UPDATE applications SET status=? WHERE id=? AND @authorized",status,app]);
  if (status === "accepted") {
    if(ctx.production)clipCheck(await db.prepare("SELECT campaign_id FROM campaign_terms WHERE campaign_id=?").bind(row.id).first(),409,"A funded USD campaign is required.");
    const title = clipText(data.title,"the task title",160) || null;
    const brief = clipText(data.brief,"the task brief",8000) || null;
    writes.push([`INSERT INTO tasks(id,application_id,title,brief,rate_minor,currency,created_at)
      SELECT ?,?,COALESCE(?,c.title),COALESCE(?,c.brief),c.rate_minor,COALESCE(c.currency,'USD'),?
      FROM campaigns c WHERE c.id=? AND @authorized`,task,app,title,brief,now,row.id]);
  }
  return clipChange(ctx, extra ? "Assigned task" : status === "accepted" ? "Accepted application and assigned task" :
    "Declined application", extra ? task : app,row.id,
    [`EXISTS (SELECT 1 FROM applications a JOIN campaigns c ON c.id=a.campaign_id
      WHERE a.id=? AND a.status=? AND c.manager_id IS ? AND ${status === "accepted" ? clipOpen + " AND NOT EXISTS(SELECT 1 FROM campaign_terms t WHERE t.campaign_id=c.id AND (t.funded_minor<((t.budget_minor+1)/2) OR (SELECT count(*) FROM tasks WHERE application_id=a.id)>=t.max_clips))" : clipLive}${targetEligible})`,
      app,extra ? "accepted" : "pending",row.manager_id], writes, {created:extra});
}

async function clipTask(ctx, taskId, data) {
  const { db,user,now } = ctx;
  clipParticipant(user,ctx.production);
  const start = !!taskId;
  const id = taskId || clipText(data.taskId,"the task",64,true);
  const task = await db.prepare(`SELECT t.id,a.campaign_id,t.started_at,s.id AS submission,s.revision,s.version
    FROM tasks t JOIN applications a ON a.id=t.application_id LEFT JOIN submissions s ON s.task_id=t.id
    WHERE t.id=? AND a.clipper_id=? AND a.status='accepted'`).bind(id,user.id).first();
  clipCheck(task,404,"Assigned task not found.");
  const campaign = task.campaign_id;
  const available = `EXISTS (SELECT 1 FROM campaigns c WHERE c.id=? AND ${clipOpen})`;
  if (start) {
    clipChoice(data.status,["started"],"task status");
    return clipChange(ctx,"Started task",id,campaign,
      [`${available} AND EXISTS (SELECT 1 FROM tasks WHERE id=? AND started_at IS NULL)`,campaign,id],
      [["UPDATE tasks SET started_at=? WHERE id=? AND @authorized",now,id]]);
  }
  clipCheck(task.started_at && (!task.submission || task.revision),409,"Start the task before submitting, or wait for revision feedback.");
  const url = clipLink(data.url,"the clip",true);
  if(ctx.production)clipCheck(ctx.linkOrigins.includes(new URL(url).origin),400,"Use an approved secure clip-sharing host.");
  const notes = clipText(data.notes,"notes",3000);
  const submission = task.submission || crypto.randomUUID();
  const state = task.submission ? ["EXISTS (SELECT 1 FROM submissions WHERE id=? AND revision=1 AND version=?)",submission,task.version]
    : ["NOT EXISTS (SELECT 1 FROM submissions WHERE task_id=?)",id];
  const write = task.submission
    ? [`UPDATE submissions SET url=?,notes=?,revision=0,version=version+1,feedback='',created_at=?
       WHERE id=? AND @authorized`,url,notes,now,submission]
    : [`INSERT INTO submissions(id,campaign_id,clipper_id,url,notes,status,feedback,created_at,task_id)
       SELECT ?,?,?,?,?,'pending','',?,? WHERE @authorized`,submission,campaign,user.id,url,notes,now,id];
  return clipChange(ctx,task.submission ? "Submitted revision" : "Submitted clip",submission,campaign,
    [`${available} AND ${state[0]} AND NOT EXISTS (SELECT 1 FROM submissions WHERE campaign_id=? AND url=? AND id<>?)`,
      campaign,...state.slice(1),campaign,url,submission],[write],
    {created:true,error:"The task is closed, has already been submitted or this link has been used."});
}


async function clipReview(ctx, id, data) {
  const { db,user,now } = ctx;
  clipRoleRequired(user,"admin","manager");
  const row = await db.prepare(`SELECT s.*,c.manager_id,c.rate_minor,c.currency FROM submissions s
    JOIN campaigns c ON c.id=s.campaign_id WHERE s.id=?`).bind(id).first();
  clipCheck(row,404,"Submission not found.");
  clipStaff(user,row,true);
  clipCheck(user.role === "admin" || row.clipper_id !== user.id,403,"Another reviewer must review your clip.");
  const status = clipChoice(data.status,["approved","rejected","revision"],"decision");
  const feedback = clipText(data.feedback,"feedback",3000,status === "revision");
  const version = Number(data.version ?? 1);
  clipCheck(Number.isSafeInteger(version) && version > 0,400,"Check the submission version.");
  const writes = [[`INSERT INTO submission_reviews(id,submission_id,version,reviewer_id,url,notes,decision,feedback,created_at)
    SELECT ?,id,version,?,url,notes,?,?,? FROM submissions WHERE id=? AND @authorized`,
    crypto.randomUUID(),user.id,status,feedback,now,id]];
  // A pre-upgrade submission has no task. Attach a started task on its first
  // revision request so the clipper can update it without losing the old URL.
  if (status === "revision" && !row.task_id) {
    const task = crypto.randomUUID();
    writes.push([`INSERT INTO tasks(id,application_id,title,brief,rate_minor,currency,started_at,created_at)
      SELECT ?,a.id,c.title,c.brief,c.rate_minor,COALESCE(c.currency,'USD'),?,? FROM applications a
      JOIN campaigns c ON c.id=a.campaign_id WHERE a.campaign_id=? AND a.clipper_id=? AND @authorized`,
      task,row.created_at,row.created_at,row.campaign_id,row.clipper_id]);
    writes.push(["UPDATE submissions SET task_id=? WHERE id=? AND @authorized",task,id]);
  }
  writes.push([`UPDATE submissions SET status=?,revision=?,feedback=? WHERE id=? AND @authorized`,
    status === "revision" ? "pending" : status, +(status === "revision"),feedback,id]);
  let rewardGuard="1", rewardArgs=[];
  if (status === "approved") {
    const terms=await db.prepare("SELECT * FROM campaign_terms WHERE campaign_id=?").bind(row.campaign_id).first();
    if(ctx.production)clipCheck(terms,409,"A funded USD campaign is required before approval.");
    if(terms) {
      const task = row.task_id ? await db.prepare("SELECT rate_minor FROM tasks WHERE id=?").bind(row.task_id).first() : null;
      const base=terms.reward_model==="cpm"?0:(task?.rate_minor??row.rate_minor);
      const views=terms.reward_model==="fixed"?0:clipCount(data.eligibleViews);
      clipCheck(views!==null,400,"Enter manually verified eligible views before approving.");
      const exact=BigInt(base)+(BigInt(views||0)*BigInt(terms.cpm_minor))/1000n;
      clipCheck(exact>=0n&&exact<=BigInt(Number.MAX_SAFE_INTEGER),400,"Invalid reward.");
      const calculated=Number(exact);
      const personal=(await db.prepare("SELECT COALESCE(sum(e.amount_minor),0) AS total FROM earnings e JOIN submissions s ON s.id=e.submission_id WHERE s.campaign_id=? AND s.clipper_id=?").bind(row.campaign_id,row.clipper_id).first()).total;
      const amount=Math.min(calculated,Math.max(0,terms.max_earnings_minor-personal));
      rewardGuard=`EXISTS (SELECT 1 FROM campaign_terms t WHERE t.campaign_id=? AND
        (SELECT COALESCE(sum(e.amount_minor),0) FROM earnings e JOIN submissions s ON s.id=e.submission_id WHERE s.campaign_id=t.campaign_id)+? <= CAST(t.funded_minor*75/100 AS INTEGER)
        AND (SELECT COALESCE(sum(e.amount_minor),0) FROM earnings e JOIN submissions s ON s.id=e.submission_id WHERE s.campaign_id=t.campaign_id AND s.clipper_id=?)=?)`;
      rewardArgs=[row.campaign_id,amount,row.clipper_id,personal];
      if(terms.reward_model!=="fixed") writes.push(["INSERT INTO clip_view_reviews(submission_id,eligible_views,recorded_by,recorded_at) SELECT ?,?,?,? WHERE @authorized",id,views,user.id,now]);
      if(amount>0) writes.push(["INSERT INTO earnings(id,submission_id,amount_minor,currency,created_at) SELECT ?,?,?, 'USD',? WHERE @authorized",crypto.randomUUID(),id,amount,now]);
    } else writes.push([`INSERT INTO earnings(id,submission_id,amount_minor,currency,created_at)
      SELECT ?,s.id,COALESCE(t.rate_minor,c.rate_minor),COALESCE(t.currency,c.currency,'USD'),?
      FROM submissions s JOIN campaigns c ON c.id=s.campaign_id LEFT JOIN tasks t ON t.id=s.task_id
      WHERE s.id=? AND COALESCE(t.rate_minor,c.rate_minor)>0 AND @authorized`,crypto.randomUUID(),now,id]);
  }
  const action = {approved:"Approved clip",rejected:"Rejected clip",revision:"Requested revision"}[status];
  return clipChange(ctx,action,id,row.campaign_id,
    [`EXISTS (SELECT 1 FROM submissions s JOIN campaigns c ON c.id=s.campaign_id
      WHERE s.id=? AND s.status='pending' AND s.revision=0 AND s.version=? AND c.manager_id IS ? AND ${clipLive}) AND (${rewardGuard})`,
      id,version,row.manager_id,...rewardArgs],writes,{error:"Submission changed or funded reward balance is insufficient. Refresh or record client funding."});
}

async function clipPayment(ctx, id, data) {
  const { db,user,now } = ctx;
  if (!id) {
    clipParticipant(user,ctx.production);
    if(data.allUSD === true) {
      const payment=crypto.randomUUID();
      const eligible="e.currency='USD' AND s.clipper_id=? AND s.status='approved' AND NOT EXISTS(SELECT 1 FROM payments f WHERE f.earning_id=e.id)";
      return clipChange(ctx,"Payment requested",payment,null,
        [`(SELECT COALESCE(sum(e.amount_minor),0) FROM earnings e JOIN submissions s ON s.id=e.submission_id WHERE ${eligible})>=1000`,user.id],
        [[`INSERT INTO payments(id,earning_id,created_at) SELECT lower(hex(randomblob(16))),e.id,? FROM earnings e JOIN submissions s ON s.id=e.submission_id WHERE ${eligible} AND @authorized`,now,user.id]],
        {created:true,error:"At least $10 in approved, unrequested USD earnings is required."});
    }
    const earning = clipText(data.earningId,"an earning",64,true);
    const row = await db.prepare(`SELECT s.campaign_id,e.currency,e.amount_minor FROM earnings e JOIN submissions s ON s.id=e.submission_id
      WHERE e.id=? AND s.clipper_id=? AND s.status='approved'`).bind(earning,user.id).first();
    clipCheck(row,404,"Earning not found.");
    clipCheck(row.currency!=="USD" || row.amount_minor>=1000,400,"Minimum USD withdrawal is $10. Request the available USD balance instead.");
    const payment = crypto.randomUUID();
    return clipChange(ctx,"Payment requested",payment,row.campaign_id,
      ["NOT EXISTS (SELECT 1 FROM payments WHERE earning_id=?)",earning],
      [["INSERT INTO payments(id,earning_id,created_at) SELECT ?,?,? WHERE @authorized",payment,earning,now]],
      {created:true,error:"A payment has already been requested for this earning."});
  }
  clipRoleRequired(user,"admin");
  clipChoice(data.status,["paid"],"payment status");
  const reference = clipText(data.reference,"a manual payment reference",160,true);
  const row = await db.prepare(`SELECT s.campaign_id FROM payments f JOIN earnings e ON e.id=f.earning_id
    JOIN submissions s ON s.id=e.submission_id WHERE f.id=?`).bind(id).first();
  clipCheck(row,404,"Payment request not found.");
  return clipChange(ctx,"Payment recorded",id,row.campaign_id,
    ["EXISTS (SELECT 1 FROM payments WHERE id=? AND paid_at IS NULL)",id],
    [["UPDATE payments SET paid_at=?,paid_by=?,reference=? WHERE id=? AND @authorized",now,user.id,reference,id]],
    {error:"This manual payment is already recorded."});
}

function clipCount(value) {
  if (value == null || value === "") return null;
  clipCheck(["string","number"].includes(typeof value) && /^\d+$/.test(String(value)) &&
    Number.isSafeInteger(Number(value)),400,"Metrics must be nonnegative whole numbers.");
  return Number(value);
}

async function clipReport(ctx, data) {
  const { db,user,now } = ctx;
  clipRoleRequired(user,"admin","manager");
  const campaign = clipText(data.campaignId,"the campaign",64,true);
  const summary = clipText(data.summary,"the report summary",12000,true);
  const views = clipCount(data.views), engagements = clipCount(data.engagements);
  const row = await db.prepare("SELECT manager_id FROM campaigns WHERE id=?").bind(campaign).first();
  clipCheck(row,404,"Campaign not found.");
  clipStaff(user,row);
  const id = crypto.randomUUID();
  // Reported counts stay stable because publishing freezes all campaign work.
  // Outstanding payment requests and paid records can still be processed.
  return clipChange(ctx,"Published final report",id,campaign,
    [`EXISTS (SELECT 1 FROM campaigns c WHERE c.id=? AND c.manager_id IS ? AND ${clipLive}
       AND NOT EXISTS (SELECT 1 FROM submissions s WHERE s.campaign_id=c.id AND s.status='pending'))`,
      campaign,row.manager_id],
    [[`INSERT INTO campaign_reports(id,campaign_id,summary,views,engagements,author_id,created_at)
       SELECT ?,?,?,?,?,?,? WHERE @authorized`,id,campaign,summary,views,engagements,user.id,now],
      ["UPDATE campaigns SET status='closed' WHERE id=? AND @authorized",campaign]],
    {created:true,error:"Resolve pending submissions and revisions before publishing. Each campaign allows one final report."});
}

async function clipContact(db, data, now, user, sessionHash) {
  const name = clipText(data.name, "your name", 100, true);
  const email = clipText(data.email, "your email", 254, true).toLowerCase();
  clipCheck(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), 400, "Enter a valid email address.");
  const message = clipText(data.message, "your message", 5000, true);
  const since = new Date(Date.parse(now) - 3600000).toISOString();
  const result = await db.prepare(`INSERT INTO inquiries (id,name,email,message,created_at)
    SELECT ?,?,?,?,? WHERE (SELECT count(*) FROM inquiries WHERE email=? AND created_at >= ?) < 5
      AND EXISTS (SELECT 1 FROM profiles WHERE id=? AND ${clipRole}='client' AND suspended=0)
      AND (? IS NULL OR EXISTS (SELECT 1 FROM auth_sessions WHERE token_hash=? AND user_id=? AND expires_at>?))`)
    .bind(crypto.randomUUID(),name,email,message,now,email,since,user.id,sessionHash||null,sessionHash||null,user.id,Math.floor(Date.parse(now)/1000)).run();
  clipCheck(result.meta.changes, 429, "Please wait before sending another message.");
  return clipJson({ ok: true }, 201);
}

export async function handleApi(request, env) {
  const path = new URL(request.url).pathname;
  if (path !== "/api" && !path.startsWith("/api/")) return null;
  try {
    const route = /^\/api\/([a-z]+)(?:\/([^/]{1,768}))?\/?$/.exec(path);
    clipCheck(route, 404, "Endpoint not found.");
    const [, resource, rawId] = route;
    let id;
    if (rawId) {
      try { id = decodeURIComponent(rawId); } catch { throw new ClipApiError(400,"Invalid record ID."); }
      clipCheck(id.length <= 256,400,"Invalid record ID.");
    }
    const method = request.method;
    const db = env.DB;
    const now = new Date().toISOString();
    if (method !== "GET") {
      const site = request.headers.get("sec-fetch-site");
      clipCheck(!site || site === "same-origin" || site === "none", 403, "Please use the ClipHavoc website.");
      const origin = request.headers.get("origin");
      clipCheck(env.PRODUCTION?origin===new URL(request.url).origin:(!origin||origin===new URL(request.url).origin),403,"Invalid request origin.");
    }
    if (!id && resource === "content" && method === "GET") {
      const rows = await clipContent(db);
      return clipJson({
        portfolio: rows.filter(row => row.type === "portfolio"),
        blog: rows.filter(row => row.type === "blog"),
        faq: rows.filter(row => row.type === "faq"),
      });
    }
    if (!id && resource === "plans" && method === "GET") return clipJson({minimum:250,commission:25,platforms:await clipPlans(db)});
    const user = await clipUser(request, env);
    if (!id && resource === "me" && method === "GET") return clipJson({ user });
    clipCheck(user, 401, "Sign in to use the studio.");
    if (!id && resource === "contact" && method === "POST") {
      clipRoleRequired(user,"client");
      const data=await clipBody(request);
      // Never accept an arbitrary submitted email as the authenticated customer's identity.
      data.email=user.email;
      if(data.campaignBudget != null && data.campaignBudget !== "") {
        const budget=clipBudget(data.campaignBudget);
        const platforms=await clipPlanSelection(db,budget,data.platforms);
        data.message="Campaign inquiry — USD "+(budget/100).toFixed(2)+"; platforms: "+platforms+
          "; 50% upfront / 50% after completion. Client request, not payment.\n\n"+clipText(data.message,"campaign details",4000,true);
      }
      return await clipContact(db,data,now,user,env.IDENTITY?.sessionHash);
    }
    const ctx = { db,user,now,production:env.PRODUCTION===true,sessionHash:env.IDENTITY?.sessionHash,linkOrigins:env.PRODUCTION?productionClipLinkOrigins(env):[] };
    if (!id && resource === "onboard" && method === "POST") return await clipOnboard(ctx,await clipBody(request));
    if (!id && resource === "dashboard" && method === "GET") {
      clipRoleRequired(user,"admin","manager","clipper","client");
      return await clipDashboard(db,user);
    }
    if (resource === "content" && ((!id && method === "POST") || (id && ["PATCH", "DELETE"].includes(method)))) {
      clipRoleRequired(user,"admin");
      return await clipEditContent(ctx,method,id,method === "DELETE" ? {} : await clipBody(request),env);
    }
    if (id && resource === "users" && method === "PATCH") return await clipMember(ctx,id,await clipBody(request));
    if ((!id && method === "POST") || (id && method === "PATCH")) {
      const data = await clipBody(request);
      if (user.role === "admin" && !id && ["applications","campaigns"].includes(resource)) {
        // Legacy foreign keys require a profile for a participating owner.
        // This row confers no administrative rights.
        await db.prepare(`INSERT INTO profiles(id,name,role,created_at) VALUES (?,?,'clipper',?)
          ON CONFLICT(id) DO NOTHING`).bind(user.id,user.name,now).run();
      }
      if (resource === "thresholds" && !id) return await clipThresholds(ctx,data);
      if (resource === "funding" && id) return await clipFunding(ctx,id,data);
      if (resource === "increase" && id) return await clipIncrease(ctx,id,data);
      if (resource === "campaigns") return await clipCampaign(ctx,id,data);
      if (resource === "applications") return id ? await clipAssign(ctx,id,data) : await clipJoin(ctx,data);
      if (resource === "tasks") return id ? await clipTask(ctx,id,data) : await clipAssign(ctx,null,data);
      if (resource === "submissions") return id ? await clipReview(ctx,id,data) : await clipTask(ctx,null,data);
      if (resource === "payments") return await clipPayment(ctx,id,data);
      if (resource === "reports" && !id) return await clipReport(ctx,data);
    }
    return clipJson({ error:"Endpoint not found." },404);
  } catch (error) {
    if (error instanceof ClipApiError) return clipJson({ error:error.message },error.status);
    console.error("Studio request failed",error?.name);
    return clipJson({ error:"The studio is temporarily unavailable. Please try again." },503);
  }
}
