import './deny-network.mjs';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {cpSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';

const root=mkdtempSync(join(tmpdir(),'google-profile-'));
process.env.SWITCHBOARD_DATA_DIR=root;
process.env.SWITCHBOARD_WATCH_PLUGINS='false';
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const load=name=>import(pathToFileURL(resolve(process.env.SWITCHBOARD_CORE,'server',name+'.ts')));
const database=await load('db');
const {plugins}=await load('plugins/manager');
try {
  const {initKey,encrypt,decrypt,sha256}=await load('crypto');
  const {connectionStamp,protectSettings}=await load('plugins/upgrade-settings');
  const {approve,saveDecision,isolatedPackage}=await load('plugins/sandbox/approval');
  const {hostFields}=await load('plugins/sandbox/host-api');
  const {apiProfileService}=await load('plugins/sandbox/api-profiles');
  const {inspectHost}=await load('plugins/migrate-host');
  const {localDispatch}=await load('plugins/sandbox/instance');
  const {loadConnection,toView}=await load('connections');
  const {execute}=await load('proxy');
  const {run,one}=database;
  initKey(); database.initDb();
  const id='google',path='plugins/google',repo='tader/switchboard-plugin-google';
  const from=git('rev-parse','google-v1.2.0^{commit}'),to=git('rev-parse','HEAD');
  for(const file of ['index.ts','sharing-policy.ts'])
    writeFileSync(join(root,file),git('show',from+':'+path+'/'+file));
  const old=JSON.parse(git('show',from+':'+path+'/plugin.json'));
  const admin={clientId:'administrator',clientSecret:'fixture-administrator-secret'};
  const previous=(await import(pathToFileURL(join(root,'index.ts')))).default({
    settings:admin,require:()=>({authorizationCode:opts=>opts})}).services[0];
  const user={id:'u',username:'sample',role:'user',disabled:false,hasPassword:false,createdAt:1};
  run("INSERT INTO users(id,username,created_at) VALUES('u','sample',1)");
  const read=cid=>one('SELECT * FROM connections WHERE id=?',cid);
  const dir=join(root,path);
  cpSync(resolve(path),dir,{recursive:true});
  const manifest=JSON.parse(readFileSync(join(dir,'plugin.json')));
  const source={type:'github',repo,path,commit:to};
  const pkg=isolatedPackage(dir,manifest,source);
  saveDecision(id,approve(pkg,'admin',[]));
  const rule=pkg.declaration.required[0].rules[0];
  const tokenUrl=rule.hostApi.signIn.tokenUrl;
  const oauth={kind:'oauth',origin:'https://www.googleapis.com',path:'/drive/v3',methods:['GET'],
    scopes:['https://www.googleapis.com/auth/drive.readonly'],reference:{url:'https://reference.example.test/spec.json',format:'json'}};
  const serviceAccount={kind:'service-account',origin:'https://docs.googleapis.com',path:'/v1/documents',methods:['GET','POST'],
    scopes:['https://www.googleapis.com/auth/documents','https://www.googleapis.com/auth/drive.readonly']};
  const settings=JSON.stringify([oauth,serviceAccount]);
  const key={client_email:'app@example.test',private_key:generateKeyPairSync('rsa',{modulusLength:2048}).privateKey
    .export({format:'pem',type:'pkcs8'}),token_uri:tokenUrl};
  const rows=[];
  for(const method of ['oauth','personal','service-account']){
    const delegated=method==='service-account',personal=method==='personal';
    const profile=delegated?serviceAccount:oauth;
    const client=personal?{clientId:'personal',clientSecret:'fixture-personal-secret'}:admin;
    const cfg={scopes:profile.scopes.join(' '),...(delegated?{subject:'user@example.test'}:{openapi:profile.reference.url}),
      ...(personal?client:{})};
    const legacy=previous.authMethods[delegated?1:0];
    const retained=delegated?undefined:legacy.scopes(cfg).map(s=>['email','profile'].includes(s)?'https://www.googleapis.com/auth/userinfo.'+s:s);
    const credentials={accessToken:'fixture-token',expiresAt:1,...(delegated?{key}:{refreshToken:'fixture-refresh',scope:retained.join(' ')})};
    const subject=delegated?key.client_email+':'+cfg.subject:'subject';
    const cid='connection-'+method;
    run(`INSERT INTO connections(id,user_id,service_id,method_id,name,account_id,account_label,config_enc,credentials_enc,created_at,updated_at)
      VALUES(?,'u',?,?,?,?,?,?,?,1,1)`,cid,id,legacy.id,cid,subject,'Subject',encrypt(cfg),encrypt(credentials));
    const apiProfile={method,digest:pkg.digest,profile,retained};
    rows.push({cid,client,delegated,original:read(cid),pin:{id,repo,path,from,to,permissions:manifest.permissions,apiProfile}});
  }
  const encrypted=protectSettings({manifest:old,source:{...source,commit:from}},{manifest,source},encrypt(admin),
    rows.map(row=>connectionStamp(row.original)));
  run('INSERT INTO plugins(id,source,settings_enc) VALUES(?,?,?)',id,JSON.stringify(source),encrypted);
  const fields=hostFields({id,source,manifest});
  await plugins.start();
  assert(plugins.service(id).authMethods.every(m=>m.unavailable));
  await assert.rejects(plugins.saveSettings(id,{[fields[2].key]:JSON.stringify([{...oauth,origin:'https://googleapis.com.example.org'}])}));
  await plugins.saveSettings(id,{[fields[2].key]:settings});
  assert.equal(plugins.settingsForAdmin(id).values[fields[2].key],settings);
  await plugins.stop();
  for(const {cid,pin,original} of rows){
    const {apiProfile:policy}=pin;
    const reject=change=>assert.rejects(inspectHost({...pin,apiProfile:{...policy,...change}},cid));
    await reject({digest:'f'.repeat(64)});
    await reject({profile:{...policy.profile,path:'/'}});
    await reject({profile:{...policy.profile,scopes:['other']}});
    await reject({profile:{...policy.profile,methods:['DELETE']}});
    await reject({retained:['openid']});
    await assert.rejects(inspectHost({...pin,from:'0'.repeat(40)},cid));
    const preview=await inspectHost(pin,cid);
    assert(!JSON.stringify(preview).includes('fixture-'));
    database.db.exec('BEGIN IMMEDIATE');
    try{await inspectHost(pin,cid,preview.review);database.db.exec('COMMIT');}
    finally{if(database.db.isTransaction)database.db.exec('ROLLBACK');}
    for(const key of ['id','user_id','account_id','credentials_enc','binding_revision'])assert.equal(read(cid)[key],original[key]);
  }
  const installed=decrypt(one('SELECT settings_enc FROM plugins WHERE id=?',id).settings_enc);
  assert.deepEqual(fields.map(f=>installed[f.key]),[admin.clientId,admin.clientSecret,settings]);
  await plugins.start();
  const service=plugins.service(id);
  let renewals=0,calls=0;
  for(const {cid,pin,client,delegated} of rows){
    const {profile,retained}=pin.apiProfile;
    assert(!JSON.stringify(toView(read(cid))).includes('fixture-'));
    const send=async(_,url,signal,method,body,cookies,values,stream,upload,before,headers)=>{
      if(url===tokenUrl){
        renewals++;
        if(delegated){
          const claims=JSON.parse(Buffer.from(body.get('assertion').split('.')[1],'base64url'));
          assert.equal(claims.sub,'user@example.test');
          assert.equal(claims.scope,serviceAccount.scopes.join(' '));
          assert.equal(claims.aud,tokenUrl);
          return Response.json({access_token:'renewed',expires_in:3600});
        }
        assert.equal(body.get('client_id'),client.clientId);
        assert.equal(body.get('client_secret'),client.clientSecret);
        assert.equal(body.get('refresh_token'),'fixture-refresh');
        return Response.json({access_token:'renewed',refresh_token:'rotated',scope:retained.join(' '),expires_in:3600});
      }
      if(url===oauth.reference.url){
        assert(!headers.authorization);
        return Response.json({paths:{}});
      }
      calls++;
      assert.equal(headers.authorization,'Bearer renewed');
      assert.equal(url,profile.origin+profile.path+'/sample');
      return Response.json({ok:true});
    };
    const host=await apiProfileService(id,manifest.name,rule,sha256(pkg.identity),new AbortController().signal,
      admin.clientId,admin.clientSecret,settings,send);
    service.authMethods=host.service.authMethods;
    localDispatch.set(service,host.dispatch);
    const loaded=loadConnection(user.id,cid);
    assert(!loaded.method.token);
    if(!delegated)assert.deepEqual((await host.service.openapi(loaded.conn)).paths,{});
    const proxy=(url,method='GET')=>execute(user,cid,{url,method});
    await assert.rejects(proxy(profile.origin+'/other'));
    await assert.rejects(proxy((delegated?oauth:serviceAccount).origin+profile.path+'/sample'));
    if(!delegated)await assert.rejects(proxy(profile.origin+profile.path+'/sample','POST'));
    assert.deepEqual(await (await proxy(profile.origin+profile.path+'/sample')).response.json(),{ok:true});
    const renewed=decrypt(read(cid).credentials_enc);
    if(delegated)assert.deepEqual(renewed.key,key);
    else assert.equal(renewed.refreshToken,'rotated');
  }
  assert.equal(renewals,3);
  assert.equal(calls,3);
  const adminSettings={[fields[0].key]:admin.clientId,[fields[2].key]:JSON.stringify([serviceAccount])};
  await plugins.saveSettings(id,adminSettings);
  assert.throws(()=>loadConnection(user.id,rows[0].cid));
  assert.doesNotThrow(()=>loadConnection(user.id,rows[2].cid));
  console.log('Google API administrator, personal and delegated upgrades, refreshes and revocation passed');
} finally {await plugins.stop();database.db?.close();rmSync(root,{recursive:true,force:true});}
