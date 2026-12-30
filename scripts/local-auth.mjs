// Local-only email/password authentication. Production uses verified OIDC identity.
import { randomBytes, randomUUID, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
const derive = promisify(scrypt);
const sessionAge = 7 * 24 * 60 * 60;
export const ADMIN_ID = 'local-demo-admin';
export const SESSION_COOKIE = 'cliphavoc_session';

export function initLocalAuth(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS local_auth_users (
    id TEXT PRIMARY KEY, email TEXT NOT NULL COLLATE NOCASE UNIQUE, name TEXT NOT NULL,
    password_hash TEXT NOT NULL, salt TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('admin','member')),
    created_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS local_only_one_admin ON local_auth_users(kind) WHERE kind='admin';
  CREATE TABLE IF NOT EXISTS local_auth_sessions (
    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES local_auth_users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );`);
}
export function normalizeEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || /[^\x21-\x7e]/.test(email)) throw Error('Enter a valid email address.');
  return email;
}
function validatePassword(value) {
  if (typeof value !== 'string' || value.length < 12 || value.length > 128) throw Error('Choose a password with 12–128 characters.');
}
async function passwordHash(password, salt) {
  return Buffer.from(await derive(password, Buffer.from(salt,'hex'), 64, {N:32768,r:8,p:1,maxmem:64*1024*1024})).toString('hex');
}
async function credentials(password) {
  validatePassword(password);
  const salt = randomBytes(16).toString('hex');
  return {salt, hash:await passwordHash(password,salt)};
}
export async function createAdmin(db, {email,password,name='ClipHavoc Administrator'}) {
  email=normalizeEmail(email);
  name=normalizeName(name);
  if (db.prepare("SELECT 1 FROM local_auth_users WHERE kind='admin'").get()) throw Error('An administrator already exists. This setup does not replace an existing account.');
  if (db.prepare('SELECT 1 FROM local_auth_users WHERE email=?').get(email)) throw Error('That email is already registered.');
  const {salt,hash}=await credentials(password);
  db.prepare("INSERT INTO local_auth_users VALUES (?,?,?,?,?,'admin',?)").run(ADMIN_ID,email,name,hash,salt,new Date().toISOString());
}
function normalizeName(value) {
  const name=String(value||'').trim();
  if (!name || name.length>80 || /[\x00-\x1f\x7f]/.test(name)) throw Error('Enter a display name of 1–80 characters.');
  return name;
}
// Only the existing local administrator can rename their own account. No new privileges or credentials.
export async function renameAdmin(db, {name,password}) {
  name=normalizeName(name);
  const existing=db.prepare("SELECT id,email FROM local_auth_users WHERE kind='admin'").get();
  if(!existing)throw Error('No local administrator exists. Run npm run admin:setup first.');
  const verified=await authenticate(db,existing.email,password);
  if(!verified||verified.kind!=='admin'||verified.id!==existing.id)throw Error('Administrator password is incorrect.');
  const result=db.prepare("UPDATE local_auth_users SET name=? WHERE id=? AND kind='admin'").run(name,verified.id);
  if(result.changes!==1)throw Error('Administrator profile was not updated.');
  return name;
}
export async function createMember(db, {name,email,password,role}, reservedAdminEmail='') {
  email=normalizeEmail(email);
  name=String(name||'').trim();
  if (!name || name.length>80) throw Error('Enter a display name of 1–80 characters.');
  if (!['client','clipper'].includes(role)) throw Error('Choose Client or Clipper. Administrator accounts are provisioned privately.');
  if (email===reservedAdminEmail.trim().toLowerCase() || db.prepare('SELECT 1 FROM local_auth_users WHERE email=?').get(email)) throw Error('This email is unavailable. If you already have an account, sign in.');
  const {salt,hash}=await credentials(password);
  const id=randomUUID(), now=new Date().toISOString();
  db.exec('BEGIN');
  try {
    db.prepare("INSERT INTO local_auth_users VALUES (?,?,?,?,?,'member',?)").run(id,email,name,hash,salt,now);
    db.prepare('INSERT INTO profiles (id,name,role,studio_role,member_email,created_at) VALUES (?,?,?,?,?,?)').run(id,name,role==='client'?'creator':'clipper',role,email,now);
    db.prepare('INSERT INTO studio_audit (id,actor_id,actor_name,action,subject_id,created_at) VALUES (?,?,?,?,?,?)').run(randomUUID(),id,name,'Joined as '+role,id,now);
    db.exec('COMMIT');
    return {id,email,name,kind:'member'};
  } catch(error) { db.exec('ROLLBACK'); if(error.code?.startsWith('SQLITE_CONSTRAINT')) throw Error('This email is unavailable.'); throw error; }
}
export async function authenticate(db,email,password) {
  try {email=normalizeEmail(email);} catch {return null;}
  if(typeof password!=='string'||password.length>128||password.length===0)return null;
  const user=db.prepare('SELECT * FROM local_auth_users WHERE email=?').get(email);
  const candidate=await passwordHash(password,user?.salt||'00000000000000000000000000000000');
  if (!user || !timingSafeEqual(Buffer.from(candidate,'hex'),Buffer.from(user.password_hash,'hex'))) return null;
  return {id:user.id,email:user.email,name:user.name,kind:user.kind};
}
const digest=token=>createHash('sha256').update(token).digest('hex');
const nowSeconds=()=>Math.floor(Date.now()/1000);
export function startSession(db,id) {
  const token=randomBytes(32).toString('hex');
  db.prepare('DELETE FROM local_auth_sessions WHERE expires_at<=?').run(nowSeconds());
  db.prepare('INSERT INTO local_auth_sessions VALUES (?,?,?)').run(digest(token),id,nowSeconds()+sessionAge);
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${sessionAge}`;
}
function readToken(cookie='') {return cookie.match(/(?:^|;\s*)cliphavoc_session=([a-f0-9]{64})(?:;|$)/)?.[1];}
export function sessionUser(db,cookie) {
  const token=readToken(cookie);
  return token ? db.prepare('SELECT u.id,u.email,u.name,u.kind FROM local_auth_users u JOIN local_auth_sessions s ON u.id=s.user_id LEFT JOIN profiles p ON p.id=u.id WHERE s.token_hash=? AND s.expires_at>? AND COALESCE(p.suspended,0)=0').get(digest(token),nowSeconds())||null : null;
}
export function endSession(db,cookie) {
  const token=readToken(cookie);if(token)db.prepare('DELETE FROM local_auth_sessions WHERE token_hash=?').run(digest(token));
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}
export function userRole(db,user){
  if(!user)return null;
  if(user.kind==='admin')return 'admin';
  return db.prepare("SELECT COALESCE(studio_role,CASE WHEN role='creator' THEN 'client' ELSE 'clipper' END) AS role FROM profiles WHERE id=?").get(user.id)?.role||null;
}
