import './gmail-offline.mjs';
// Exercise the published legacy service and helper on a disposable offline database.
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {cpSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';

const root=mkdtempSync(join(tmpdir(),'gmail-upgrade-'));
process.env.SWITCHBOARD_DATA_DIR=root;
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const load=name=>import(pathToFileURL(resolve(process.env.SWITCHBOARD_CORE,'server',name+'.ts')));
const database=await load('db'),fetchBefore=globalThis.fetch;
let instance;
try {
  const {initKey,encrypt,decrypt,sha256}=await load('crypto');
  const {connectionStamp,protectSettings}=await load('plugins/upgrade-settings');
  const {approve,saveDecision,isolatedPackage}=await load('plugins/sandbox/approval');
  const {hostFields,hostService}=await load('plugins/sandbox/host-api');
  const {inspectHost}=await load('plugins/migrate-host');
  const {plugins}=await load('plugins/manager');
  const {localDispatch,isolatedInstance}=await load('plugins/sandbox/instance');
  const {promoteCredential}=await load('credentials');
  const {loadConnection,toView}=await load('connections');
  const {execute}=await load('proxy');
  const {authorizationCode}=await import(pathToFileURL(resolve(process.env.SWITCHBOARD_CORE,'plugins/oauth2/index.ts')));
  const {run,one}=database;
  initKey(); database.initDb();
  const id='gmail',path='plugins/gmail',repo='tader/switchboard-plugin-google';
  const from=git('rev-parse','gmail-v1.4.0^{commit}'),to=git('rev-parse','HEAD');
  const helper={id:'google',path:'plugins/google',commit:git('rev-parse','google-v1.2.0^{commit}')};
  for(const [commit,folder] of [[from,path],[helper.commit,helper.path]]) {
    for(const file of git('ls-tree','-r','--name-only',commit,'--',folder).split('\n')) {
      if(!/\.(ts|js|json)$/.test(file))continue;
      const dest=join(root,'previous',file);
      mkdirSync(dirname(dest),{recursive:true});
      writeFileSync(dest,execFileSync('git',['show',commit+':'+file]));
    }
  }
  const old=JSON.parse(readFileSync(join(root,'previous',path,'plugin.json')));
  const admin={clientId:'administrator',clientSecret:'fixture-administrator-secret'};
  const google=(await import(pathToFileURL(join(root,'previous',helper.path,'index.ts')))).default({
    settings:admin,require:()=>({authorizationCode})});
  const legacy=(await import(pathToFileURL(join(root,'previous',path,'index.ts')))).default({
    dataDir:root,require:()=>google.exports}).services[0];
  const method=legacy.authMethods[0];
  plugins.services.set(id,{service:legacy,pluginId:id});
  const user={id:'u',username:'sample',role:'user',disabled:false,hasPassword:false,createdAt:1};
  run("INSERT INTO users(id,username,created_at) VALUES('u','sample',1)");
  run('INSERT INTO plugins(id,source,settings_enc) VALUES(?,?,?)',helper.id,
    JSON.stringify({type:'github',repo,path:helper.path,commit:helper.commit}),encrypt(admin));
  const read=cid=>one('SELECT * FROM connections WHERE id=?',cid);
  const grant=key=>one('SELECT * FROM credentials WHERE id=?',key);
  globalThis.fetch=async url=>{
    assert.equal(url,'https://openidconnect.googleapis.com/v1/userinfo');
    return Response.json({sub:'subject'});
  };
  const dir=join(root,path);
  cpSync(resolve(path),dir,{recursive:true});
  const manifest=JSON.parse(readFileSync(join(dir,'plugin.json')));
  const source={type:'github',repo,path,commit:to};
  const pkg=isolatedPackage(dir,manifest,source);
  saveDecision(id,approve(pkg,'admin',[]));
  const rule=pkg.declaration.required[0].rules[0];
  const rows=[];
  for(const {value:access} of method.fields.find(f=>f.key==='access').options)
    for(const personal of [false,true])for(const linked of [false,true]) {
      const cid=[id,access,personal,linked].join('-');
      const client=personal?{clientId:'individual',clientSecret:'fixture-personal-secret'}:admin;
      const cfg=personal?{access,...client}:{access};
      const scopes=method.reusable.requiredScopes(cfg);
      const retained=scopes.map(s=>['email','profile'].includes(s)?'https://www.googleapis.com/auth/userinfo.'+s:s);
      const option=rule.hostApi.signIn.access.find(o=>o.level===access);
      assert(scopes.includes(option.scope));
      const creds={scope:retained.join(' '),accessToken:'fixture-token',refreshToken:'fixture-refresh'};
      run(`INSERT INTO connections(id,user_id,service_id,method_id,name,account_id,account_label,config_enc,credentials_enc,created_at,updated_at)
        VALUES(?,'u',?,?,?,'subject','Subject',?,?,1,1)`,cid,id,method.id,cid,encrypt(cfg),encrypt(creds));
      const fixedAccess={access,digest:pkg.digest,scope:option.scope,retained,application:personal?'personal':helper};
      if(linked) {
        const {id:key}=await promoteCredential(user,cid,cid);
        const methods=option.readOnly?['GET']:access==='send'?['GET','POST']:rule.methods;
        for(const write of option.writes??[])assert(method.reusable.allowRequest({
          url:new URL(rule.origin+write.path.replace('{id}','one')),method:write.method,headers:new Headers()},
          {config:cfg,credentials:creds}));
        fixedAccess.shared={id:key,service:id,baseUrl:legacy.baseUrl,hosts:[...legacy.allowedHosts].sort(),scopes,
          path:'/gmail/v1/users/me',methods,readOnly:access==='readonly',writes:option.writes};
        run('UPDATE credentials SET credentials_enc=? WHERE id=?',encrypt({...creds,expiresAt:1}),key);
      } else run('UPDATE connections SET credentials_enc=? WHERE id=?',encrypt({...creds,expiresAt:1}),cid);
      const original=read(cid);
      rows.push({cid,access,client,creds,original,grant:linked?grant(original.credential_id):undefined,
        pin:{id,repo,path,from,to,permissions:manifest.permissions,fixedAccess}});
    }
  plugins.services.delete(id);
  globalThis.fetch=async()=>{throw Error('Network disabled')};
  const settings=protectSettings({manifest:old,source:{...source,commit:from}},{manifest,source},null,rows.map(r=>connectionStamp(r.original)));
  run('INSERT INTO plugins(id,source,settings_enc) VALUES(?,?,?)',id,JSON.stringify(source),settings);
  for(const {cid,pin,original,grant:before} of rows){
    const changed=overrides=>inspectHost({...pin,fixedAccess:{...pin.fixedAccess,...overrides}},cid);
    await assert.rejects(changed({access:'other'}));
    await assert.rejects(changed({retained:['openid']}));
    if(before){
      await assert.rejects(changed({shared:undefined}));
      await assert.rejects(changed({shared:{...pin.fixedAccess.shared,path:'/gmail/v1/users/me/messages'}}));
    }
    const preview=await inspectHost(pin,cid);
    assert(!JSON.stringify(preview).includes('fixture-'));
    database.db.exec('BEGIN IMMEDIATE');
    try{await inspectHost(pin,cid,preview.review);database.db.exec('COMMIT');}
    finally{if(database.db.isTransaction)database.db.exec('ROLLBACK');}
    const current=read(cid);
    for(const key of ['id','user_id','account_id','credentials_enc','binding_revision','credential_id'])
      assert.equal(current[key],original[key]);
    if(before)assert.deepEqual(grant(current.credential_id),before);
  }
  const fields=hostFields({id,source,manifest});
  const installed=decrypt(one('SELECT settings_enc FROM plugins WHERE id=?',id).settings_enc);
  assert.deepEqual(fields.map(f=>installed[f.key]),[admin.clientId,admin.clientSecret]);
  instance=await isolatedInstance({id,dir,manifest,source},undefined,undefined,admin.clientSecret,admin.clientId);
  const service=instance.services[0];
  plugins.services.set(id,{pluginId:id,service});
  let renewals=0,calls=0;
  for(const {cid,access,client,creds,original} of rows) {
    const send=async(_,url,signal,method,body,cookies,values,stream,upload,before,headers)=>{
      if(url===rule.hostApi.signIn.tokenUrl){
        renewals++;
        assert.equal(body.get('client_id'),client.clientId);
        assert.equal(body.get('client_secret'),client.clientSecret);
        assert.equal(body.get('refresh_token'),creds.refreshToken);
        return Response.json({access_token:'renewed',refresh_token:'rotated',scope:creds.scope,expires_in:3600});
      }
      calls++;
      assert.equal(headers.authorization,'Bearer renewed');
      assert.equal(url,rule.origin+rule.path+'/profile');
      return Response.json({example:true});
    };
    const host=await hostService(id,manifest.name,rule,sha256(pkg.identity),new AbortController().signal,
      admin.clientId,admin.clientSecret,send);
    service.authMethods=host.service.authMethods;
    localDispatch.set(service,host.dispatch);
    const loaded=loadConnection(user.id,cid);
    assert.equal(service.contracts.available(loaded.conn).length,access==='readonly'?5:access==='send'?8:15);
    assert(!JSON.stringify(toView(read(cid))).includes('fixture-'));
    const proxy=(path,method='GET')=>execute(user,cid,{url:rule.origin+rule.path+path,method});
    if(access!=='full')await assert.rejects(proxy('/messages/m','DELETE'));
    if(access==='send')await assert.rejects(proxy('/labels','POST'));
    assert.deepEqual(await (await proxy('/profile')).response.json(),{example:true});
    const owner=original.credential_id?grant(original.credential_id):read(cid);
    assert.equal(decrypt(owner.credentials_enc).refreshToken,'rotated');
  }
  assert.equal(renewals,16);
  assert.equal(calls,16);
  console.log('16 Gmail 1.4.0 isolated upgrades and mediated renewals passed');
} finally {globalThis.fetch=fetchBefore;await instance?.dispose();database.db?.close();rmSync(root,{recursive:true,force:true});}
