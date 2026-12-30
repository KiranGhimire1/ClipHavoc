import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { initLocalAuth, createAdmin, renameAdmin, createMember, authenticate, startSession, sessionUser, endSession, userRole } from '../scripts/local-auth.mjs';
function setup(t){
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 db.exec('PRAGMA foreign_keys=ON');
 for(const migration of readdirSync(new URL('../drizzle/',import.meta.url)).filter(n=>n.endsWith('.sql')).sort()){
  db.exec(readFileSync(new URL('../drizzle/'+migration,import.meta.url),'utf8'));
 }
 initLocalAuth(db);return db;
}
const password='Test-only Password 14!';
test('local accounts have persistent role assignment; no public admin signup',async t=>{
 const db=setup(t);
 await createAdmin(db,{email:'owner@example.test',password});
 await assert.rejects(createAdmin(db,{email:'other@example.test',password}),/already exists/);
 await assert.rejects(createMember(db,{name:'Admin',email:'bad@example.test',password,role:'admin'}),/Administrator accounts/);
 await assert.rejects(createMember(db,{name:'Admin',email:'owner@example.test',password,role:'client'}),/unavailable/);
 for(const role of ['client','clipper']){
  const created=await createMember(db,{name:role,email:role+'@example.test',password,role});
  const user=await authenticate(db,role.toUpperCase()+'@EXAMPLE.TEST',password);
  assert.equal(user.id,created.id);assert.equal(userRole(db,user),role);
  assert.equal(db.prepare('SELECT verified FROM profiles WHERE id=?').get(user.id).verified,0);
  const stored=db.prepare('SELECT password_hash,salt FROM local_auth_users WHERE id=?').get(user.id);
  assert.notEqual(stored.password_hash,password);assert.equal(stored.salt.length,32);
 }
 assert.equal(userRole(db,await authenticate(db,'owner@example.test',password)),'admin');
 await assert.rejects(createMember(db,{name:'Client',email:'CLIENT@example.test',password,role:'client'}),/unavailable/);
 assert.equal(await authenticate(db,'client@example.test','wrong-password'),null);
});
test('opaque sessions expire, cannot be forged and are revoked on logout',async t=>{
 const db=setup(t);
 const user=await createMember(db,{name:'Client',email:'client@example.test',password,role:'client'});
 const cookie=startSession(db,user.id);
 assert.match(cookie,/HttpOnly/);assert.match(cookie,/SameSite=Lax/);
 assert.equal(sessionUser(db,cookie).id,user.id);
 assert.equal(sessionUser(db,'cliphavoc_dev=admin'),null);
 assert.equal(sessionUser(db,'cliphavoc_session='+'a'.repeat(64)),null);
 const token=cookie.match(/cliphavoc_session=([a-f0-9]{64})/)[1];
 assert.notEqual(db.prepare('SELECT token_hash FROM local_auth_sessions').get().token_hash,token);
 endSession(db,cookie);
 assert.equal(sessionUser(db,cookie),null);
 const expired=startSession(db,user.id);
 db.prepare('UPDATE local_auth_sessions SET expires_at=0').run();
 assert.equal(sessionUser(db,expired),null);
});

test('owner name can be updated only after current admin authentication; identity and role stay intact',async t=>{
 const db=setup(t);
 await createAdmin(db,{email:'owner@example.test',password,name:'Owner Name'});
 const owner=await authenticate(db,'owner@example.test',password);
 const cookie=startSession(db,owner.id);
 await assert.rejects(renameAdmin(db,{name:'Changed Name',password:'incorrect'}),/incorrect/);
 assert.equal(sessionUser(db,cookie).name,'Owner Name');
 await assert.rejects(renameAdmin(db,{name:'',password}),/display name/);
 assert.equal(await renameAdmin(db,{name:'Updated Owner',password}),'Updated Owner');
 assert.equal(sessionUser(db,cookie).name,'Updated Owner');
 const updated=await authenticate(db,'owner@example.test',password);
 assert.equal(updated.id,owner.id);
 assert.equal(userRole(db,updated),'admin');
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM local_auth_users WHERE kind='admin'").get().n,1);
});
