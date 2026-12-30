import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { initLocalAuth, createAdmin, renameAdmin } from './local-auth.mjs';

const dir=path.resolve(import.meta.dirname,'../.local');
fs.mkdirSync(dir,{recursive:true});
const db=new DatabaseSync(path.join(dir,'dev.sqlite'));
const output=new Writable({write(chunk,encoding,done){if(!muted)process.stdout.write(chunk);done();}});
let muted=false;
const readline=createInterface({input:process.stdin,output,terminal:process.stdin.isTTY});
async function hiddenPassword(prompt) {
  if(!process.stdin.isTTY)throw Error('Run this command in an interactive terminal.');
  process.stdout.write(prompt);
  muted=true;
  try{return await readline.question('');}
  finally{muted=false;process.stdout.write('\n');}
}
try {
  initLocalAuth(db);
  if(process.argv.includes('--profile')){
    if(!db.prepare("SELECT 1 FROM local_auth_users WHERE kind='admin'").get())throw Error('No administrator exists. Run npm run admin:setup.');
    const name=await readline.question('Your full name: ');
    const password=await hiddenPassword('Current administrator password (hidden): ');
    await renameAdmin(db,{name,password});
    console.log('Administrator display name updated. Refresh your dashboard.');
  }else{
    if(db.prepare("SELECT 1 FROM local_auth_users WHERE kind='admin'").get())throw Error('An administrator already exists. To change your name, run npm run admin:profile.');
    const name=process.env.CLIPHAVOC_ADMIN_NAME || await readline.question('Your full name: ');
    const email=process.env.CLIPHAVOC_ADMIN_EMAIL || await readline.question('Administrator email: ');
    let password=process.env.CLIPHAVOC_ADMIN_PASSWORD;
    if(!password){
      password=await hiddenPassword('Password (12+ characters, hidden): ');
      const confirm=await hiddenPassword('Confirm password: ');
      if(password!==confirm)throw Error('Passwords do not match.');
    }
    await createAdmin(db,{email,password,name});
    console.log('Administrator created. Sign in at http://localhost:3000/login.');
  }
} catch(error){console.error(error.message);process.exitCode=1;}
finally {readline.close();db.close();}
