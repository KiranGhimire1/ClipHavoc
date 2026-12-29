// Sites supplies the identity headers. Never read an account ID or permission
// from a form, cookie or query parameter.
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

async function clipUser(request, env) {
  const headers = request.headers;
  const id = headers.get("oai-authenticated-user-id")?.trim();
  const email = headers.get("oai-authenticated-user-email")?.trim();
  if (!id || !email) return null;
  let name = headers.get("oai-authenticated-user-full-name") || "";
  if (headers.get("oai-authenticated-user-full-name-encoding") === "percent-encoded-utf-8") {
    try { name = decodeURIComponent(name); } catch { name = ""; }
  }
  name = name.trim().slice(0, 80);
  const admin = env.ADMIN_EMAIL?.trim().toLowerCase();
  if (admin && admin === email.toLowerCase()) return { id, email, name: name || "Admin", role: "admin" };
  const profile = await env.DB.prepare("SELECT name, role FROM profiles WHERE id = ?").bind(id).first();
  return { id, email, name: profile?.name || name, role: profile?.role || null };
}

const clipContentFields = `id, type, title, body, category, url, image, published,
  created_at AS createdAt, updated_at AS updatedAt`;

async function clipContent(db, drafts = false) {
  const { results } = await db.prepare(`SELECT ${clipContentFields} FROM content
    ${drafts ? "" : "WHERE published = 1"} ORDER BY created_at DESC, id`).all();
  return results.map(row => ({ ...row, published: !!row.published }));
}

async function clipEditContent(db, method, id, data, now) {
  if (id && method === "DELETE") {
    const result = await db.prepare("DELETE FROM content WHERE id = ?").bind(id).run();
    clipCheck(result.meta.changes, 404, "Content not found.");
    return clipJson({ ok: true });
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
  const published = data.published === undefined ? true : data.published;
  clipCheck(typeof published === "boolean", 400, "Choose a publication status.");
  const fields = [type, title, body, category, url, image, +published, now];
  if (id) {
    const result = await db.prepare(`UPDATE content SET type=?, title=?, body=?, category=?, url=?,
      image=?, published=?, updated_at=? WHERE id=?`).bind(...fields, id).run();
    clipCheck(result.meta.changes, 404, "Content not found.");
    return clipJson({ ok: true, id });
  }
  id = crypto.randomUUID();
  await db.prepare(`INSERT INTO content (type,title,body,category,url,image,published,updated_at,id,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).bind(...fields, id, now).run();
  return clipJson({ ok: true, id }, 201);
}

const clipOpen = "(c.status = 'open' AND (c.deadline = '' OR c.deadline >= date('now')))";

async function clipDashboard(db, user) {
  const admin = user.role === "admin", clipper = user.role === "clipper";
  const campaigns = db.prepare(`SELECT c.id, c.title, c.brief, c.platform, c.budget,
      c.deadline, c.created_at AS createdAt, p.name AS creatorName,
      CASE WHEN ${clipOpen} THEN 'open' ELSE 'closed' END AS status,
      ${clipper ? "CASE WHEN a.status = 'accepted' THEN c.source_url ELSE '' END" : "c.source_url"} AS sourceUrl
    FROM campaigns c JOIN profiles p ON p.id = c.creator_id
    ${clipper ? "LEFT JOIN applications a ON a.campaign_id = c.id AND a.clipper_id = ?" : ""}
    WHERE ${admin ? "1" : clipper ? `(${clipOpen} OR a.id IS NOT NULL)` : "c.creator_id = ?"}
    ORDER BY c.created_at DESC, c.id`);
  const scope = admin ? "1" : clipper ? "item.clipper_id = ?" : "c.creator_id = ?";
  const records = (table, details) => db.prepare(`SELECT item.id, item.status, item.created_at AS createdAt,
      item.campaign_id AS campaignId, c.title AS campaignTitle, p.name AS clipperName, ${details}
    FROM ${table} item JOIN campaigns c ON c.id = item.campaign_id
    JOIN profiles p ON p.id = item.clipper_id WHERE ${scope}
    ORDER BY item.created_at DESC, item.id`);
  const queries = [
    campaigns,
    records("applications", "item.message"),
    records("submissions", "item.url, item.notes, item.feedback"),
  ];
  const [rows, content, inquiries] = await Promise.all([
    db.batch(queries.map(q => admin ? q : q.bind(user.id))),
    admin ? clipContent(db, true) : [],
    admin ? db.prepare(`SELECT id, name, email, message, created_at AS createdAt
      FROM inquiries ORDER BY created_at DESC, id`).all().then(r => r.results) : [],
  ]);
  return clipJson({
    user, campaigns: rows[0].results, applications: rows[1].results,
    submissions: rows[2].results, content, inquiries,
  });
}

async function clipCampaign(db, user, data, now) {
  const id = crypto.randomUUID();
  const title = clipText(data.title, "a title", 160, true);
  const brief = clipText(data.brief, "the campaign brief", 8000, true);
  const source = clipLink(data.sourceUrl, "the source video", true);
  const platform = clipText(data.platform, "a platform", 100, true);
  const budget = clipText(typeof data.budget === "number" ? String(data.budget) : data.budget, "the budget", 100);
  const deadline = clipText(data.deadline, "the deadline", 10);
  if (deadline) {
    const parsed = new Date(deadline + "T00:00:00Z");
    clipCheck(/^\d{4}-\d{2}-\d{2}$/.test(deadline) && !isNaN(parsed.valueOf()) &&
      parsed.toISOString().slice(0, 10) === deadline && deadline >= now.slice(0, 10),
      400, "Choose a valid deadline today or later.");
  }
  await db.prepare(`INSERT INTO campaigns (id,creator_id,title,brief,source_url,platform,budget,deadline,status,created_at)
    VALUES (?,?,?,?,?,?,?,?,'open',?)`).bind(id, user.id, title, brief, source, platform, budget, deadline, now).run();
  return clipJson({ ok: true, id }, 201);
}

// Put eligibility checks in the write itself. Closing a campaign or reviewing
// the same item from another tab cannot bypass a check made on an earlier read.
async function clipApply(db, user, data, now, submit) {
  const id = crypto.randomUUID();
  const campaign = clipText(data.campaignId, "the campaign", 64, true);
  if (submit) {
    const url = clipLink(data.url, "the clip", true);
    const notes = clipText(data.notes, "notes", 3000);
    const result = await db.prepare(`INSERT INTO submissions
      (id,campaign_id,clipper_id,url,notes,status,feedback,created_at)
      SELECT ?,c.id,a.clipper_id,?,?,'pending','',? FROM campaigns c
      JOIN applications a ON a.campaign_id = c.id WHERE c.id = ?
      AND a.clipper_id = ? AND a.status = 'accepted' AND ${clipOpen}
      ON CONFLICT(campaign_id,url) DO NOTHING`).bind(id, url, notes, now, campaign, user.id).run();
    clipCheck(result.meta.changes, 409, "Submit a new clip to an open campaign that accepted you.");
  } else {
    const message = clipText(data.message, "your application", 3000);
    const result = await db.prepare(`INSERT INTO applications (id,campaign_id,clipper_id,message,status,created_at)
      SELECT ?,c.id,?,?,'pending',? FROM campaigns c WHERE c.id = ? AND ${clipOpen}
      ON CONFLICT(campaign_id,clipper_id) DO NOTHING`).bind(id, user.id, message, now, campaign).run();
    clipCheck(result.meta.changes, 409, "This campaign is unavailable or you already applied.");
  }
  return clipJson({ ok: true, id }, 201);
}

async function clipReview(db, user, resource, id, data) {
  const admin = user.role === "admin";
  const owner = admin ? "" : " AND creator_id = ?";
  const args = admin ? [id] : [id, user.id];
  let result;
  if (resource === "campaigns") {
    const status = clipChoice(data.status, ["open","closed"], "campaign status");
    result = await db.prepare(`UPDATE campaigns SET status=? WHERE id=? ${owner}
      AND (? = 'closed' OR deadline = '' OR deadline >= date('now'))`).bind(status, ...args, status).run();
  } else {
    const submission = resource === "submissions";
    const status = clipChoice(data.status, submission ? ["approved","rejected"] : ["accepted","declined"], "decision");
    const values = submission ? [status, clipText(data.feedback, "feedback", 3000)] : [status];
    const onlyOpen = status === "accepted" ? " AND " + clipOpen : "";
    result = await db.prepare(`UPDATE ${submission ? "submissions" : "applications"}
      SET status=? ${submission ? ",feedback=?" : ""} WHERE id=? AND status='pending'
      AND campaign_id IN (SELECT c.id FROM campaigns c WHERE 1 ${owner} ${onlyOpen})`).bind(...values, ...args).run();
  }
  clipCheck(result.meta.changes, 404, "This item is unavailable or no longer open for changes.");
  return clipJson({ ok: true });
}

async function clipContact(db, data, now) {
  const name = clipText(data.name, "your name", 100, true);
  const email = clipText(data.email, "your email", 254, true).toLowerCase();
  clipCheck(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), 400, "Enter a valid email address.");
  const message = clipText(data.message, "your message", 5000, true);
  const since = new Date(Date.parse(now) - 3600000).toISOString();
  const result = await db.prepare(`INSERT INTO inquiries (id,name,email,message,created_at)
    SELECT ?,?,?,?,? WHERE (SELECT count(*) FROM inquiries WHERE email=? AND created_at >= ?) < 5`)
    .bind(crypto.randomUUID(), name, email, message, now, email, since).run();
  clipCheck(result.meta.changes, 429, "Please wait before sending another message.");
  return clipJson({ ok: true }, 201);
}

export async function handleApi(request, env) {
  const path = new URL(request.url).pathname;
  if (path !== "/api" && !path.startsWith("/api/")) return null;
  try {
    const route = /^\/api\/([a-z]+)(?:\/([a-z0-9-]{1,64}))?\/?$/.exec(path);
    clipCheck(route, 404, "Endpoint not found.");
    const [, resource, id] = route;
    const method = request.method;
    const db = env.DB;
    const now = new Date().toISOString();
    if (method !== "GET") {
      const site = request.headers.get("sec-fetch-site");
      clipCheck(!site || site === "same-origin" || site === "none", 403, "Please use the ClipHavoc website.");
      const origin = request.headers.get("origin");
      clipCheck(!origin || site === "same-origin" || origin === new URL(request.url).origin, 403, "Invalid request origin.");
    }
    if (!id && resource === "content" && method === "GET") {
      const rows = await clipContent(db);
      return clipJson({
        portfolio: rows.filter(row => row.type === "portfolio"),
        blog: rows.filter(row => row.type === "blog"),
        faq: rows.filter(row => row.type === "faq"),
      });
    }
    if (!id && resource === "contact" && method === "POST") {
      return await clipContact(db, await clipBody(request), now);
    }
    const user = await clipUser(request, env);
    if (!id && resource === "me" && method === "GET") return clipJson({ user });
    clipCheck(user, 401, "Sign in to use the studio.");
    if (!id && resource === "onboard" && method === "POST") {
      clipCheck(!user.role, 409, "Your account already has a role.");
      const data = await clipBody(request);
      const role = clipChoice(data.role, ["creator", "clipper"], "role");
      const name = clipText(data.name, "your display name", 80) || user.name || (role === "creator" ? "Creator" : "Clipper");
      const result = await db.prepare(`INSERT INTO profiles (id,name,role,created_at) VALUES (?,?,?,?)
        ON CONFLICT(id) DO NOTHING`).bind(user.id, name, role, now).run();
      clipCheck(result.meta.changes, 409, "Your account already has a role.");
      return clipJson({ user: { ...user, role, name } }, 201);
    }
    const allowed = (...roles) => clipCheck(roles.includes(user.role), 403, "You do not have permission for this action.");
    if (!id && resource === "dashboard" && method === "GET") {
      allowed("admin", "creator", "clipper");
      return await clipDashboard(db, user);
    }
    if (resource === "content" && ((!id && method === "POST") || (id && ["PATCH", "DELETE"].includes(method)))) {
      allowed("admin");
      return await clipEditContent(db, method, id, method === "DELETE" ? {} : await clipBody(request), now);
    }
    if (["campaigns", "applications", "submissions"].includes(resource)) {
      if (id && method === "PATCH") {
        allowed("creator", "admin");
        return await clipReview(db, user, resource, id, await clipBody(request));
      }
      if (!id && method === "POST") {
        if (resource === "campaigns") {
          allowed("creator");
          return await clipCampaign(db, user, await clipBody(request), now);
        }
        allowed("clipper");
        return await clipApply(db, user, await clipBody(request), now, resource === "submissions");
      }
    }
    return clipJson({ error: "Endpoint not found." }, 404);
  } catch (error) {
    if (error instanceof ClipApiError) return clipJson({ error: error.message }, error.status);
    return clipJson({ error: "The studio is temporarily unavailable. Please try again." }, 503);
  }
}
