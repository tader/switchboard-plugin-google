import './deny-network.mjs';
// Offline only. Run at the repository root with the release tags and SWITCHBOARD_CORE available.
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';

const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const root=mkdtempSync(join(tmpdir(),'oauth-upgrade-'));
process.env.SWITCHBOARD_DATA_DIR=root;
const load=name=>import(pathToFileURL(resolve(process.env.SWITCHBOARD_CORE,'server',name+'.ts')));
const source={type:'github',repo:'tader/switchboard-plugin-google'};
const database=await load('db');
const fetchBefore=globalThis.fetch;
try {
  const {initKey,encrypt,decrypt}=await load('crypto');
  const {connectionStamp,protectSettings}=await load('plugins/upgrade-settings');
  const {approve,saveDecision,isolatedPackage}=await load('plugins/sandbox/approval');
  const {hostFields,hostService}=await load('plugins/sandbox/host-api');
  const {inspectHost}=await load('plugins/migrate-host');
  initKey(); database.initDb();
  const {run,one,db}=database;
  const helper={id:'google',path:'plugins/google',commit:git('rev-parse','google-v1.2.0^{commit}')};
  const admin={clientId:'administrator',clientSecret:'fixture-administrator-secret'};
  run("INSERT INTO users(id,username,created_at) VALUES('u','sample',1)");
  run('INSERT INTO plugins(id,source,settings_enc) VALUES(?,?,?)',helper.id,JSON.stringify({...source,path:helper.path,commit:helper.commit}),encrypt(admin));
  for (const file of ['index.ts','sharing-policy.ts'])
    writeFileSync(join(root,file),git('show',helper.commit+':'+helper.path+'/'+file));
  const setup=(await import(pathToFileURL(join(root,'index.ts')))).default;
  const {plugins}=await load('plugins/manager');
  const {localDispatch}=await load('plugins/sandbox/instance');
  const {promoteCredential,linkCredential}=await load('credentials');
  const {execute}=await load('proxy');
  const {loadConnection,toView}=await load('connections');
  const {sha256}=await load('crypto');
  const {authorizationCode}=await import(pathToFileURL(resolve(process.env.SWITCHBOARD_CORE,'plugins/oauth2/index.ts')));
  const shared=setup({settings:admin,require:()=>({authorizationCode})});
  const read=cid=>one('SELECT * FROM connections WHERE id=?',cid);
  const grant=id=>one('SELECT * FROM credentials WHERE id=?',id);
  const user={id:'u',username:'sample',role:'user',disabled:false,hasPassword:false,createdAt:1};
  const apps=[];
  globalThis.fetch=async url=>{
    assert.equal(url,'https://openidconnect.googleapis.com/v1/userinfo');
    return Response.json({sub:'subject'});
  };
  for (const [id,pathPrefix] of [['google-docs','/v1/documents'],['google-drive','/drive/v3'],['google-sheets','/v4/spreadsheets']]) {
    const path='plugins/'+id,dir=join(root,path);
    const from=git('rev-parse',id+'-v1.2.0^{commit}'),to=git('rev-parse',id+'-v2.0.0^{commit}');
    const old=JSON.parse(git('show',from+':'+path+'/plugin.json'));
    writeFileSync(join(root,id+'.ts'),git('show',from+':'+path+'/index.ts'));
    const service=(await import(pathToFileURL(join(root,id+'.ts')))).default({require:()=>shared.exports}).services[0];
    plugins.services.set(id,{service,pluginId:id});
    mkdirSync(dir,{recursive:true});
    for(const file of ['plugin.json','isolated.ts']) writeFileSync(join(dir,file),execFileSync('git',['show',to+':'+path+'/'+file]));
    const manifest=JSON.parse(readFileSync(join(dir,'plugin.json')));
    const target={...source,path,commit:to};
    const pkg=isolatedPackage(dir,manifest,target);
    saveDecision(id,approve(pkg,'admin',[]));
    const rule=pkg.declaration.required[0].rules[0];
    assert.equal(rule.path,pathPrefix);
    apps.push({id,pathPrefix,from,to,old,service,manifest,target,pkg,rule,rows:[]});
  }
  const groups=[];
  for(const personal of [false,true]) for(const accessList of [
    ['readonly','readonly','readonly'],['full','file','full'],['full-drive','full','full-drive'],
  ]) {
    const client=personal?{clientId:'individual',clientSecret:'fixture-personal-secret'}:admin;
    const group={client,personal,rows:[],calls:0,renewals:0};
    for(const [index,app] of apps.entries()) {
      const access=accessList[index],cfg={access,...(personal?client:{})};
      const cid=app.id+'-'+access+'-'+personal;
      const method=app.service.authMethods[0];
      const scopes=method.reusable.requiredScopes(cfg);
      const scope=scopes.find(s=>app.rule.hostApi.signIn.access.some(a=>a.scope===s));
      assert(scope);
      const row={cid,access,cfg,app,method,scopes,scope,group};
      group.rows.push(row);
      app.rows.push(row);
    }
    const retained=[...new Set(group.rows.flatMap(row=>row.scopes).map(s=>
      ['email','profile'].includes(s)?'https://www.googleapis.com/auth/userinfo.'+s:s))];
    const creds={scope:retained.join(' '),accessToken:'fixture-token',refreshToken:'fixture-refresh'};
    for(const row of group.rows) {
      const {cid,cfg,app,method,scopes,scope,access}=row;
      run(`INSERT INTO connections(id,user_id,service_id,method_id,name,account_id,account_label,config_enc,credentials_enc,created_at,updated_at)
        VALUES(?,'u',?,?,?,'subject','Subject',?,?,1,1)`,cid,app.id,method.id,cid,encrypt(cfg),encrypt(creds));
      if(!group.id) group.id=(await promoteCredential(user,cid,cid)).id;
      else await linkCredential(user,cid,group.id);
      row.original=read(cid);
      const {hosts,baseUrl}=decrypt(row.original.credential_binding_enc);
      assert.deepEqual(hosts,[...app.service.allowedHosts].sort());
      assert.equal(baseUrl,app.service.baseUrl);
      const readOnly=access==='readonly';
      const methods=app.rule.methods.filter(m=>method.reusable.allowRequest(
        {method:m,url:new URL(app.rule.origin+app.pathPrefix+'/sample'),headers:new Headers()},
        {config:cfg,credentials:creds}));
      const link={id:group.id,service:apps[0].id,baseUrl,hosts,scopes,path:app.pathPrefix,methods,readOnly};
      const fixedAccess={digest:app.pkg.digest,access,scope,retained,application:personal?'personal':helper,shared:link};
      row.pin={id:app.id,repo:source.repo,path:app.target.path,from:app.from,to:app.to,permissions:app.manifest.permissions,fixedAccess};
    }
    run('UPDATE credentials SET credentials_enc=? WHERE id=?',encrypt({...creds,expiresAt:1}),group.id);
    group.original=grant(group.id);
    groups.push(group);
  }
  globalThis.fetch=async()=>{throw Error('Unexpected fetch')};
  // Repeat with the application recovered from the retired helper's exact transition.
  if(process.env.ARCHIVED_HELPER==='1'){
    const previous={manifest:JSON.parse(git('show',helper.commit+':'+helper.path+'/plugin.json')),
      source:{...source,path:helper.path,commit:helper.commit}};
    const next={manifest:JSON.parse(readFileSync(join(helper.path,'plugin.json'))),
      source:{...source,path:helper.path,commit:git('rev-parse','HEAD')}};
    run('UPDATE plugins SET source=?,settings_enc=? WHERE id=?',JSON.stringify(next.source),
      protectSettings(previous,next,encrypt(admin)),helper.id);
    for(const app of apps)for(const {pin,group} of app.rows)if(!group.personal)
      pin.fixedAccess.application={...helper,archivedBy:next.source.commit};
  }
  for(const {id,old,from,target,manifest,rows,rule,pkg} of apps) {
    plugins.services.delete(id);
    const settings=protectSettings({manifest:old,source:{...target,commit:from}},{manifest,source:target},null,rows.map(r=>connectionStamp(r.original)));
    run('INSERT INTO plugins(id,source,settings_enc) VALUES(?,?,?)',id,JSON.stringify(target),settings);
    for(const {cid,pin,original,group} of rows) {
      const {fixedAccess}=pin;
      const reject=change=>assert.rejects(inspectHost({...pin,fixedAccess:{...fixedAccess,...change}},cid));
      if(fixedAccess.application.archivedBy) {
        await reject({application:helper});
        await reject({application:{...helper,archivedBy:'0'.repeat(40)}});
      }
      await reject({shared:undefined});
      await reject({shared:{...fixedAccess.shared,service:'google-drive'}});
      await reject({shared:{...fixedAccess.shared,path:rule.path+'/other'}});
      await reject({shared:{...fixedAccess.shared,scopes:['openid']}});
      await reject({application:group.personal?helper:'personal'});
      const preview=await inspectHost(pin,cid);
      assert(!JSON.stringify(preview).includes('fixture-'));
      db.exec('BEGIN IMMEDIATE');
      try{await inspectHost(pin,cid,preview.review);db.exec('COMMIT');}
      finally{if(db.isTransaction)db.exec('ROLLBACK');}
      for(const key of ['id','user_id','account_id','credentials_enc','binding_revision','credential_id'])
        assert.equal(read(cid)[key],original[key]);
      assert.deepEqual(grant(group.id),group.original);
      await assert.rejects(inspectHost(pin,cid));
    }
    const fields=hostFields({id,source:target,manifest});
    const installed=decrypt(one('SELECT settings_enc FROM plugins WHERE id=?',id).settings_enc);
    assert(!JSON.stringify(installed).includes('fixture-personal-secret'));
    const send=async(_,url,signal,method,body,cookies,values,stream,upload,before,headers)=>{
      const group=groups.find(g=>g.rows.some(row=>row.app.id===id && row.running));
      assert(group);
      if(url===rule.hostApi.signIn.tokenUrl) {
        group.renewals++;
        assert.equal(body.get('client_id'),group.client.clientId);
        assert.equal(body.get('client_secret'),group.client.clientSecret);
        assert.equal(body.get('refresh_token'),'fixture-refresh');
        return Response.json({access_token:'renewed',refresh_token:'rotated',scope:decrypt(group.original.credentials_enc).scope,expires_in:3600});
      }
      group.calls++;
      assert.equal(url,rule.origin+rule.path+'/sample');
      assert.equal(headers.authorization,'Bearer renewed');
      return Response.json({ok:true});
    };
    const {service,dispatch}=await hostService(id,manifest.name,rule,sha256(pkg.identity),
      new AbortController().signal,installed[fields[0].key],installed[fields[1].key],send);
    plugins.services.set(id,{service,pluginId:id});
    localDispatch.set(service,dispatch);
  }
  for(const [i,group] of groups.entries()) {
    // Let each consumer be the first to renew a shared authorization.
    for(const n of [0,1,2]) {
      const row=group.rows[(i+n)%3];
      row.running=true;
      const {cid,app:{rule},access}=row;
      assert(!JSON.stringify(toView(read(cid))).includes('fixture-'));
      assert.equal(loadConnection(user.id,cid).method.token,undefined);
      const call=(url,method='GET')=>execute(user,cid,{method,url});
      const url=rule.origin+rule.path+'/sample';
      await assert.rejects(call(rule.origin+'/other'));
      await assert.rejects(call(url+'?_method=DELETE'));
      if(access==='readonly')await assert.rejects(call(url,'POST'));
      assert.equal(group.calls,n);
      assert.deepEqual(await (await call(url)).response.json(),{ok:true});
      row.running=false;
    }
    assert.equal(group.renewals,1);
    assert.equal(group.calls,3);
    const current=grant(group.id);
    assert.equal(current.version,group.original.version+1);
    assert.equal(decrypt(current.credentials_enc).refreshToken,'rotated');
    for(const key of ['service_id','account_id','config_enc','context_enc','method_id'])assert.equal(current[key],group.original[key]);
  }
  console.log('18 linked upgrades, 6 shared authorizations and 18 proxied API requests passed');
} finally {globalThis.fetch=fetchBefore;database.db?.close();rmSync(root,{recursive:true,force:true});}
