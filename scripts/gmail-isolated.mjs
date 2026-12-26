import './gmail-offline.mjs';
// Local Deno, real package approval, host authorization and proxy, synthetic transport.
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {compose} from '../plugins/gmail/mime.ts';

const dir=resolve('plugins/gmail'),manifest=JSON.parse(readFileSync(join(dir,'plugin.json')));
const root=mkdtempSync(join(tmpdir(),'gmail-isolated-'));
process.env.SWITCHBOARD_DATA_DIR=root;
const load=name=>import(pathToFileURL(resolve(process.env.SWITCHBOARD_CORE,'server',name+'.ts')));
const database=await load('db');
let instance;
try {
  const {initKey,encrypt,sha256}=await load('crypto');
  const {plugins,validateManifest}=await load('plugins/manager');
  const {isolatedPackage,approve,saveDecision}=await load('plugins/sandbox/approval');
  const {isolatedInstance,localDispatch}=await load('plugins/sandbox/instance');
  const {hostService}=await load('plugins/sandbox/host-api');
  const {execute}=await load('proxy');
  const {loadConnection}=await load('connections');
  initKey(); database.initDb(); validateManifest(manifest);
  const pkg=isolatedPackage(dir,manifest);
  saveDecision('gmail',approve(pkg,'admin',[]));
  const plugin={id:'gmail',manifest,dir};
  const user={id:'u',username:'sample',role:'user',disabled:false,hasPassword:false,createdAt:1};
  database.run("INSERT INTO users(id,username,created_at) VALUES('u','sample',1)");
  const rule=pkg.declaration.required[0].rules[0];
  const base=rule.origin+rule.path;
  const to=[{address:'person@example.test'}];
  const draft={id:'draft',message:{id:'m',labelIds:['DRAFT'],payload:{
    mimeType:'text/plain',headers:[{name:'To',value:'person@example.test'}],body:{data:'SGVsbG8'}}}};
  const raw=compose({to,text:'example',subject:'Fixture'},{from:[{address:'sender@example.test'}],
    messageId:'<one@example.test>',attachments:[{filename:'file.bin',mimeType:'application/octet-stream',
      disposition:'attachment',content:new Uint8Array(300000)}]});
  let writes=0,reads=0,mode='';
  const send=async(_,url,signal,method,body,cookies,values,stream,upload,before,headers)=>{
    assert(url.startsWith(base+'/'));
    assert.equal(headers.authorization,'Bearer fixture');
    const endpoint=new URL(url),path=endpoint.pathname.slice(rule.path.length);
    if(method!=='GET'){
      writes++;
      if(mode==='retry'){mode='';return new Response(null,{status:429});}
      if(mode==='uncertain')throw Error('offline');
      if(mode==='large')assert(Buffer.byteLength(body)>300000);
      if(method==='DELETE')return new Response(null,{status:204});
      return Response.json({id:'m'});
    }
    reads++;
    if(path==='/labels')return Response.json({labels:[{id:'INBOX',name:'Inbox'},{id:'Label_work',name:'Work'}]});
    if(path==='/labels/INBOX')return Response.json({type:'system',hidden:'sample'});
    if(path==='/profile')return Response.json({emailAddress:'self@example.test'});
    if(path==='/messages')return Response.json({messages:Array.from({length:40},(_,i)=>({id:'m'+i})),nextPageToken:'page'});
    if(path==='/drafts')return Response.json({drafts:[{id:'draft'}]});
    if(path==='/drafts/draft')return Response.json(endpoint.searchParams.get('format')==='raw'?
      {id:'draft',message:{id:'m',labelIds:['DRAFT'],raw}}:draft);
    if(path.startsWith('/messages/'))return Response.json(endpoint.searchParams.get('format')==='raw'?
      {raw,id:'m',threadId:'thread'}:{...draft.message,id:path.split('/').pop(),labelIds:['INBOX']});
    throw Error('Unexpected fixture request');
  };
  const host=await hostService('gmail','Gmail',rule,sha256(pkg.identity),new AbortController().signal,'app','secret',send);
  const start=async()=>{
    instance=await isolatedInstance(plugin,undefined,undefined,'secret','app');
    const service=instance.services[0];
    localDispatch.set(service,host.dispatch);
    plugins.services.set('gmail',{pluginId:'gmail',service});
    (await load('contracts/model')).validateDefinition(service.contracts);
    assert.deepEqual(service.outputPreviews[0].fields,{type:{maxBytes:32}});
    return service.contracts;
  };
  let contracts=await start();
  for(const [index,option] of rule.hostApi.signIn.access.entries()){
    const method=host.service.authMethods.find(m=>m.id.startsWith('oauth-'+index+'-'));
    const scope=['openid',option.scope,...(option.additional??[])].join(' ');
    database.run(`INSERT INTO connections(id,user_id,service_id,method_id,name,account_id,account_label,config_enc,credentials_enc,created_at,updated_at)
      VALUES(?,'u','gmail',?,?,'subject','Subject',?,?,1,1)`,option.level,method.id,option.level,encrypt({}),encrypt({scope,accessToken:'fixture'}));
    const names=contracts.available(loadConnection(user.id,option.level).conn);
    assert.equal(names.length,option.level==='readonly'?5:option.level==='send'?8:15);
  }
  const proxy=(id,path,method='GET')=>execute(user,id,{url:base+path,method});
  for(const [id,path,method] of [['readonly','/messages/send','POST'],['send','/labels','POST'],
    ['modify','/messages/m','DELETE'],['modify','/messages/batchDelete','POST'],['full','/../other/messages','GET']])
    await assert.rejects(proxy(id,path,method));
  assert.equal(writes+reads,0);
  const context=(id='modify')=>({
    connection:loadConnection(user.id,id).conn,signal:new AbortController().signal,idempotencyKey:'fixture-key',
    checkAccess:async()=>{},request:async input=>(await execute(user,id,input)).response,
  });
  const call=(name,input={},id)=>contracts.operations['email.'+name].invoke(input,context(id));
  const page=await call('mailboxes.list',{limit:1});
  assert(page.nextCursor);
  await instance.dispose();
  contracts=await start();
  assert.equal((await call('mailboxes.list',{limit:1,cursor:page.nextCursor})).items.length,1);
  await assert.rejects(call('mailboxes.list',{limit:2,cursor:page.nextCursor}),/invalid_cursor/);
  await assert.rejects(call('mailboxes.list',{limit:1,cursor:page.nextCursor},'full'),/invalid_cursor/);
  assert.equal((await call('messages.list')).items.length,40);
  assert.equal((await call('messages.get',{id:'m'})).text,'Hello');
  assert.equal((await call('drafts.list')).items.length,1);
  assert.equal((await call('drafts.get',{id:'draft'})).id,'draft');
  assert.equal((await contracts.collect({},context())).events.length,1);
  for(const [name,input,behavior] of [
    ['messages.update',{id:'m',changes:{isRead:true}}],
    ['messages.move',{id:'m',destinationId:'Label_work'}],
    ['messages.trash',{id:'m'}],
    ['messages.send',{to,text:'example'},'retry'],
    ['messages.reply',{id:'m',text:'example'}],
    ['messages.forward',{id:'m',to,text:'example'},'large'],
    ['drafts.create',{to,text:'example'}],
    ['drafts.update',{id:'draft',changes:{subject:'Updated'}},'large'],
    ['drafts.delete',{id:'draft'}],
    ['drafts.send',{id:'draft'}],
  ]){
    const before=writes;
    mode=behavior;
    assert.equal((await call(name,input,name==='messages.send'?'send':'modify')).status,'accepted',name);
    assert.equal(writes-before,behavior==='retry'?2:1);
  }
  mode='uncertain';
  const before=writes;
  await assert.rejects(call('messages.send',{to,text:'example'}));
  assert.equal(writes-before,1);
  console.log('Gmail isolated API, 15 Email operations, collection, signed cursors and bounded retries passed');
} finally {await instance?.dispose();database.db?.close();rmSync(root,{recursive:true,force:true});}
