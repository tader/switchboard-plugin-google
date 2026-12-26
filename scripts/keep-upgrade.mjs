// Run from the repository root with both previous tags and SWITCHBOARD_CORE available.
import {execFileSync} from 'node:child_process';
import {generateKeyPairSync} from 'node:crypto';
import {cpSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';

const core=resolve(process.env.SWITCHBOARD_CORE);
const load=name=>import(pathToFileURL(join(core,'server',name+'.ts')).href);
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const root=mkdtempSync(join(tmpdir(),'keep-upgrade-'));
process.env.SWITCHBOARD_DATA_DIR=root;
const id='google-keep', path='plugins/'+id, repo='tader/switchboard-plugin-google';
const from='8543cf60ee49ca3a48aec696cd58670dc241284b', to='b'.repeat(40);
const helper='defe9a37a141f2a12c63c39a334f2de73b2030f7';
const database=await load('db');
try {
  for (const [file,ref] of [['keep.ts',from+':'+path+'/index.ts'],['google.ts',helper+':plugins/google/index.ts'],
    ['sharing-policy.ts',helper+':plugins/google/sharing-policy.ts']]) writeFileSync(join(root,file),git('show',ref));
  const setup=(await import(pathToFileURL(join(root,'google.ts')).href)).default;
  const keep=(await import(pathToFileURL(join(root,'keep.ts')).href)).default;
  const shared=setup({settings:{},require:()=>({authorizationCode:options=>options})});
  const [legacy]=keep({require:()=>shared.exports}).services[0].authMethods;
  const {initKey,encrypt,decrypt}=await load('crypto');
  const {connectionStamp,protectSettings}=await load('plugins/upgrade-settings');
  const {approve,saveDecision,isolatedPackage}=await load('plugins/sandbox/approval');
  const {isolatedInstance}=await load('plugins/sandbox/instance');
  initKey(); database.initDb();
  const {run,one}=database;
  const old=JSON.parse(git('show',from+':'+path+'/plugin.json'));
  const dir=join(root,'plugins',id);
  cpSync(path,dir,{recursive:true});
  const manifest=JSON.parse(readFileSync(join(dir,'plugin.json')));
  const source={type:'github',repo,path,commit:to};
  const pkg=isolatedPackage(dir,manifest,source);
  saveDecision(id,approve(pkg,'admin',[]));
  const key=JSON.stringify({type:'service_account',client_email:'app@example.org',token_uri:'https://oauth2.googleapis.com/token',
    private_key:generateKeyPairSync('rsa',{modulusLength:2048}).privateKey.export({format:'pem',type:'pkcs8'})});
  run("INSERT INTO users(id,username,created_at) VALUES('u','sample',1)");
  const stamps=[], rows=[];
  const get=cid=>one('SELECT * FROM connections WHERE id=?',cid);
  for(const access of ['readonly','full']){
    globalThis.fetch=async (url,init)=>{
      assert.equal(url,'https://oauth2.googleapis.com/token');
      const claims=JSON.parse(Buffer.from(init.body.get('assertion').split('.')[1],'base64url'));
      assert.equal(claims.scope,'https://www.googleapis.com/auth/keep'+(access==='readonly'?'.readonly':''));
      return Response.json({access_token:'sample-'+access,expires_in:3600});
    };
    const result=await legacy.connect({config:{access,key,subject:'person@example.org'}});
    run(`INSERT INTO connections(id,user_id,service_id,method_id,name,account_id,account_label,config_enc,credentials_enc,created_at,updated_at)
      VALUES(?,'u',?,?,?,?,?,?,?,1,1)`,access,id,legacy.id,access,result.account.id,result.account.label,encrypt(result.config),encrypt(result.credentials));
    rows.push(get(access)); stamps.push(connectionStamp(get(access)));
  }
  const settings=protectSettings({manifest:old,source:{...source,commit:from}},{manifest,source},null,stamps);
  run('INSERT INTO plugins(id,source,settings_enc) VALUES(?,?,?)',id,JSON.stringify(source),settings);
  const file=join(root,'review.json');
  writeFileSync(file,JSON.stringify({id,repo,path,from,to,methods:[legacy.id],permissions:manifest.permissions}));
  for(const row of rows){
    const cli=(...extra)=>execFileSync(process.execPath,[join(core,'server/plugins/migrate-host.ts'),file,row.id,...extra],{encoding:'utf8'});
    const {review}=JSON.parse(cli());
    cli('--apply',review);
  }
  const instance=await isolatedInstance({id,manifest,source,dir,enabled:true,origin:'installed',services:[],logs:[],status:'active'});
  try {
    for(const row of rows){
      const current=get(row.id);
      assert.equal(current.credentials_enc,row.credentials_enc);
      assert.equal(current.binding_revision,row.binding_revision);
      const method=instance.services[0].authMethods.find(m=>m.id===current.method_id);
      const conn={methodId:current.method_id,account:{id:current.account_id},credentials:decrypt(current.credentials_enc),config:decrypt(current.config_enc)};
      const headers=new Headers();
      const use=async verb=>method.authorize({url:new URL('https://keep.googleapis.com/v1/notes'),headers,method:verb},conn,{force:false});
      await use('GET');
      assert.equal(headers.get('authorization'),'Bearer sample-'+row.id);
      if(row.id==='readonly')await assert.rejects(use('POST'),/Read-only/);
      else await use('POST');
    }
  } finally {await instance.dispose?.();}
  console.log('PASS: Keep 1.2.0 read-only and full connections');
} finally {database.db?.close();rmSync(root,{recursive:true,force:true,maxRetries:5});}
