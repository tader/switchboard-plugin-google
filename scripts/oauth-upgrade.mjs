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
  const shared=setup({settings:admin,require:()=>({authorizationCode:options=>options})});
  const read=cid=>one('SELECT * FROM connections WHERE id=?',cid);
  for(const id of ['google-docs','google-drive','google-sheets','google-calendar']){
    const path='plugins/'+id,dir=join(root,path);
    const calendar=id==='google-calendar';
    const from=git('rev-parse',id+(calendar?'-v1.3.0':'-v1.2.0')+'^{commit}'),to=calendar?'b'.repeat(40):git('rev-parse',id+'-v2.0.0^{commit}');
    const old=JSON.parse(git('show',from+':'+path+'/plugin.json'));
    if(calendar) for(const file of ['contracts.ts','calendar-schema.ts','calendar-v1.json'])
      writeFileSync(join(root,file),git('show',from+':'+path+'/'+file));
    writeFileSync(join(root,id+'.ts'),git('show',from+':'+path+'/index.ts'));
    const legacy=(await import(pathToFileURL(join(root,id+'.ts')))).default({require:()=>shared.exports}).services[0].authMethods[0];
    mkdirSync(dir,{recursive:true});
    for(const file of ['plugin.json','isolated.ts',...(calendar?['operations.ts']:[])]) writeFileSync(join(dir,file),calendar?readFileSync(join(path,file)):execFileSync('git',['show',to+':'+path+'/'+file]));
    const manifest=JSON.parse(readFileSync(join(dir,'plugin.json')));
    const target={...source,path,commit:to};
    const pkg=isolatedPackage(dir,manifest,target);
    saveDecision(id,approve(pkg,'admin',[]));
    const rule=pkg.declaration.required[0].rules[0];
    const rows=[];
    for(const {value:access} of legacy.fields.find(f=>f.key==='access').options) for(const personal of [true,false]){
      const cid=id+'-'+access+'-'+personal;
      const cfg=personal?{access,clientId:'individual',clientSecret:'fixture-individual-secret'}:{access};
      const retained=legacy.scopes(cfg).map(s=>['email','profile'].includes(s)?'https://www.googleapis.com/auth/userinfo.'+s:s);
      const scope=retained.find(s=>rule.hostApi.signIn.access.some(a=>a.scope===s));
      assert(scope);
      const creds={scope:retained.join(' '),accessToken:'fixture-token',refreshToken:'fixture-refresh'};
      run(`INSERT INTO connections(id,user_id,service_id,method_id,name,account_id,config_enc,credentials_enc,created_at,updated_at)
        VALUES(?,'u',?,?,?,'subject',?,?,1,1)`,cid,id,legacy.id,cid,encrypt(cfg),encrypt(creds));
      const fixedAccess={digest:pkg.digest,access,scope,retained,application:personal?'personal':helper};
      const pin={id,repo:source.repo,path,from,to,permissions:manifest.permissions,fixedAccess};
      rows.push({cid,pin,original:read(cid),personal,cfg,creds});
    }
    const settings=protectSettings({manifest:old,source:{...target,commit:from}},{manifest,source:target},null,rows.map(r=>connectionStamp(r.original)));
    run('INSERT INTO plugins(id,source,settings_enc) VALUES(?,?,?)',id,JSON.stringify(target),settings);
    for(const {cid,pin,original,personal,cfg,creds} of rows){
      const changed=[{access:'wrong'},{retained:['openid']},{scope:'other'},{application:personal?helper:'personal'}];
      if(!personal) changed.push({application:{...helper,commit:'f'.repeat(40)}});
      for(const change of changed) await assert.rejects(inspectHost({...pin,fixedAccess:{...pin.fixedAccess,...change}},cid));
      const preview=await inspectHost(pin,cid);
      assert(!JSON.stringify(preview).includes('fixture-'));
      db.exec('BEGIN IMMEDIATE');
      try{await inspectHost(pin,cid,preview.review);db.exec('COMMIT');}
      finally{if(db.isTransaction)db.exec('ROLLBACK');}
      const row=read(cid);
      for(const key of ['id','user_id','account_id','credentials_enc','binding_revision']) assert.equal(row[key],original[key]);
      const fields=hostFields({id,source:target,manifest});
      const installed=decrypt(one('SELECT settings_enc FROM plugins WHERE id=?',id).settings_enc);
      assert(!JSON.stringify(installed).includes('fixture-individual-secret'));
      const send=async(_,url,signal,method,body)=>{
        assert.equal(url,rule.hostApi.signIn.tokenUrl);
        assert.equal(body.get('client_id'),legacy.clientId(cfg));
        assert.equal(body.get('client_secret'),legacy.clientSecret(cfg));
        assert.equal(body.get('refresh_token'),creds.refreshToken);
        return Response.json({access_token:'renewed',scope:creds.scope});
      };
      const {service}=await hostService(id,manifest.name,rule,(await load('crypto')).sha256(pkg.identity),
        new AbortController().signal,installed[fields[0].key],installed[fields[1].key],send);
      const auth=service.authMethods.find(m=>m.id===row.method_id);
      const conn={config:decrypt(row.config_enc),credentials:decrypt(row.credentials_enc),methodId:row.method_id};
      const req={method:'GET',url:new URL(rule.origin+rule.path),headers:new Headers()};
      if(cfg.access==='readonly')await assert.rejects(auth.authorize({...req,method:'POST'},conn,{force:true}));
      const result=await auth.authorize(req,conn,{force:true});
      assert.equal(req.headers.get('authorization'),'Bearer renewed');
      assert.equal(result.credentials.refreshToken,creds.refreshToken);
      await assert.rejects(inspectHost(pin,cid));
      if(calendar) {
        const {isolatedInstance}=await load('plugins/sandbox/instance');
        const instance=await isolatedInstance({id,manifest,dir,source:target},undefined,undefined,installed[fields[1].key],installed[fields[0].key]);
        try {
          const contracts=instance.services[0].contracts;
          const calls=[];
          const ctx={connection:{...conn,id:cid,serviceId:id},signal:new AbortController().signal,
            checkAccess:async()=>{},request:async req=>{
              calls.push(req);
              assert(!JSON.stringify(req).includes('fixture-'));
              if(req.method==='DELETE')return new Response(null,{status:204});
              return Response.json({items:[{id:'one',summary:'Test',accessRole:'owner'}],nextPageToken:'ü'});
            }};
          const names=await contracts.available(ctx.connection);
          const invoke=(name,input)=>contracts.operations['calendar.'+name].invoke(input,ctx);
          const list=await invoke('calendars.list',{});
          assert.equal(list.items[0].id,'one');
          await assert.rejects(invoke('calendars.list',{cursor:'invalid'}),{code:'invalid_cursor'});
          assert.equal(instance.services[0].outputPreviews[0].path,'/calendar/v3/colors');
          assert.equal((await contracts.collect({},ctx)).events[0].event.type,'invalidated');
          const remove=()=>invoke('events.delete',{calendarId:'one',id:'two',version:'v1'});
          if(cfg.access==='readonly'){
            assert(!names.includes('calendar.events.delete'));
            await assert.rejects(remove());
            assert.equal(calls.length,2);
          }else{
            assert.equal((await remove()).status,'accepted');
            assert.equal(calls.at(-1).url,rule.origin+'/calendar/v3/calendars/one/events/two?sendUpdates=none');
            assert.equal(new Headers(calls.at(-1).headers).get('if-match'),'v1');
          }
        }finally{await instance.dispose?.();}
      }
    }
    console.log(id,rows.length,'fixed access upgrades and refreshes passed');
  }
} finally {database.db?.close();rmSync(root,{recursive:true,force:true});}
