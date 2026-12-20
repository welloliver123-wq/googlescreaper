"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path"),http=require("node:http");
const {randomUUID}=require("node:crypto");
const {hosted}=require("./hosted.cjs");
const {Channel}=require("./whatsapp.cjs");
const {cloudAuth}=require("./cloud-auth.cjs");
const site="https://painel.example.org",endpoint="https://canal.example.org";
const secret=()=>randomUUID()+randomUUID();
const forbidden=()=>{throw Object.assign(Error("private"),{status:403});};
test("O login técnico é compartilhado entre requisições e não permite consultar buscas",async()=>{
  let logins=0,calls=0;
  const api=cloudAuth({SUPABASE_URL:"https://example.supabase.co",SUPABASE_PUBLISHABLE_KEY:"sb_publishable_demo",
    CHANNEL_EMAIL:"demo@example.org",CHANNEL_PASSWORD:"demo"},async(url,opts)=>{
    assert.equal(opts.redirect,"error");
    if(url.endsWith("grant_type=password")){
      logins++;return Response.json({access_token:"mock",expires_in:3600});
    }
    assert.ok(url.endsWith("/rpc/maps_channel"));calls++;
    assert.equal(opts.headers.Authorization,"Bearer mock");
    return Response.json(true);
  });
  await Promise.all(Array.from({length:5},()=>api("check",{key:secret()})));
  assert.equal(logins,1);assert.equal(calls,5);
  await assert.rejects(api("claim",{}));await assert.rejects(api("receipt",{}));assert.equal(calls,5);
});
async function harness(t,onIdle=null){
  const base=fs.mkdtempSync(path.join(os.tmpdir(),"wa-demo-"));
  const users=Array.from({length:6},randomUUID.bind(null,{}));
  const grants=new Map(),keys=new Map(),active=new Set(users),browsers=new Map();
  let now=Date.now(),app;
  function createChannel(folder,queue){
    const user=path.basename(path.dirname(folder));
    assert.ok(users.includes(user));
    const wa=new Channel(folder,queue,{temporary:true});
    browsers.set(user,wa);
    wa.start=function(){
      if(this.client)return this.summary(true);
      this.client={destroy:async()=>{},logout:async()=>{this.logouts=(this.logouts||0)+1;}};
      this.qr="QR fictício "+user;
      this.status="qr";
      if(fs.existsSync(path.join(folder,"linked")))this.scan();
      return this.summary(true);
    };
    wa.scan=function(){
      fs.mkdirSync(path.join(folder,"session","Default","IndexedDB"),{recursive:true});
      this.status="ready";this.number="550000"+users.indexOf(user);this.remember(true);
    };
    return wa;
  }
  const remote=async(action,{key,user})=>{
    if(action==="cloud_active")return active.has(user);
    if(action==="exchange"){
      const owner=grants.get(key);grants.delete(key);
      if(!active.has(owner))return forbidden();
      const lease=secret();keys.set(lease,owner);return {user:owner,key:lease};
    }
    if(action==="revoke")return keys.delete(key);
    if(action==="check"&&active.has(keys.get(key)))return true;
    return forbidden();
  };
  async function boot(){
    app=hosted({base,onIdle,site,endpoint,remote,createChannel,now:()=>now});
    await new Promise((resolve,reject)=>app.server.on("error",reject).listen(0,"127.0.0.1",resolve));
    await app.audit();
  }
  async function restart(){
    await app.close();browsers.clear();await boot();
  }
  async function request(body,token="",headers={}){
    return new Promise((resolve,reject)=>{
      const r=http.request({hostname:"127.0.0.1",port:app.server.address().port,path:"/channel",method:"POST",
        headers:{Host:"canal.example.org",Origin:site,"X-Forwarded-Proto":"https","X-Channel":token,
          "Content-Type":"application/json",...headers}},response=>{
        let answer="";response.on("data",b=>answer+=b);
        response.on("end",()=>resolve({code:response.statusCode,data:JSON.parse(answer)}));
      });
      r.on("error",reject);r.end(JSON.stringify(body));
    });
  }
  async function pair(user){
    const code=secret();grants.set(code,user);
    const result=await request({op:"pair",code});
    assert.equal(result.code,200);
    assert.equal(result.data.key,undefined);
    return {...result.data,code};
  }
  t.after(async()=>{await app.close();fs.rmSync(base,{recursive:true,force:true});});
  await boot();
  return {request,pair,users,active,browsers,restart,audit:()=>app.audit(),advance:ms=>{now+=ms;return app.tick();}};
}
test("HTTP recusa origem, domínio, protocolo e token inválidos e não reutiliza códigos",async t=>{
  const {request,pair,users,advance}=await harness(t);
  assert.equal((await request({op:"status"})).code,401);
  assert.equal((await request({op:"pair",code:"x".repeat(540)})).code,413);
  const grant=await pair(users[0]);
  assert.equal((await request({op:"pair",code:grant.code})).code,401);
  for(const h of [{Origin:"https://outro.example.org"},{Host:"outro.example.org"},{"X-Forwarded-Proto":"http"}])
    assert.equal((await request({op:"status"},grant.token,h)).code,403);
  await advance(96000);
  assert.equal((await request({op:"status"},grant.token)).code,401);
});
test("Cinco perfis com QR, listas e campanhas separadas, limite e reinício",async t=>{
  const {request,pair,users,active,browsers,restart,audit,advance}=await harness(t);
  const grants=await Promise.all(users.map(pair));
  assert.equal(new Set(grants.map(g=>g.profile)).size,6);
  const call=(i,op,data={})=>request({op,user:users[(i+1)%6],...data},grants[i].token);
  const results=await Promise.all(users.map((_,i)=>call(i,"connect")));
  for(let i=0;i<5;i++){
    assert.equal(results[i].data.qr,"QR fictício "+users[i]);
    assert.equal((await call(i,"status")).data.qr,undefined);
    assert.equal((await call(i,"status",{qr:true})).data.qr,"QR fictício "+users[i]);
    browsers.get(users[i]).scan();
  }
  assert.equal(results[5].code,422);
  assert.equal(browsers.get(users[5]).client,undefined);
  const ids=[];
  for(let i=0;i<5;i++){
    const result=await call(i,"manageList",{action:"new",title:"Lista "+i,people:[{name:"Lead "+i,phone:"1190000000"+i}]});
    assert.equal(result.code,200);ids.push(result.data.id);
    assert.equal((await call(i,"chats")).code,422);
    const draft={title:"Plano "+i,tags:[],stage:"",messages:["Teste"],people:[],delay:60,batch:2};
    assert.equal((await call(i,"draft",{data:draft})).code,200);
  }
  assert.equal((await call(1,"contacts",{id:ids[0]})).code,422);
  const campaign=(await call(0,"list")).data[0].id;
  assert.equal((await call(1,"get",{id:campaign})).code,422);
  await restart();
  assert.equal([...browsers.values()].filter(b=>b.status==="ready").length,0);
  assert.equal((await call(0,"status")).code,401);
  for(let i=0;i<5;i++){
    grants[i]=await pair(users[i]);
    assert.equal((await call(i,"status")).data.status,"offline");
    assert.equal((await call(i,"connect")).data.status,"qr");
    browsers.get(users[i]).scan();
    assert.deepEqual((await call(i,"lists")).data.map(l=>l.title),["Lista "+i]);
    assert.deepEqual((await call(i,"contacts",{id:ids[i]})).data.people.map(c=>c.name),["Lead "+i]);
    assert.equal((await call(i,"history")).data.count,0);
    assert.deepEqual((await call(i,"list")).data.map(c=>c.title),["Plano "+i]);
  }
  active.delete(users[0]);await advance(9000);
  assert.equal((await call(0,"history")).code,401);
  assert.equal(browsers.get(users[0]).client,null);
  grants[5]=await pair(users[5]);
  assert.equal((await call(5,"connect")).code,200);
  await call(1,"disconnect");
  await audit();assert.equal(browsers.get(users[1]).status,"offline");
  assert.equal(browsers.get(users[2]).status,"ready");
});
test("Sem navegador ativo a sessão persiste, a fila respeita o prazo e não envia de outra conta",async t=>{
  const {request,pair,users,browsers,advance}=await harness(t);
  const a=await pair(users[0]),b=await pair(users[1]),sent=[];
  for(const [i,g] of [a,b].entries()){
    await request({op:"connect"},g.token);
    const wa=browsers.get(users[i]);wa.scan();
    wa.send=async()=>{sent.push(i);return "sent";};
  }
  const data={title:"Agenda",sender:"5500000",consent:true,tags:[],stage:"",delay:60,batch:2,messages:["Teste"],
    people:[{name:"A",company:"Demo A",phone:"5511900000001"},{name:"B",company:"Demo B",phone:"5511900000002"}]};
  assert.equal((await request({op:"activate",sender:data.sender,data},b.token)).code,422);
  assert.equal((await request({op:"activate",sender:data.sender,data},a.token)).code,200);
  await advance(120000);
  assert.deepEqual(sent,[0]);
  assert.equal((await request({op:"status"},a.token)).code,401);
  await advance(24*3600000);
  assert.deepEqual(sent,[0]);
  const next=await pair(users[0]);
  assert.equal((await request({op:"status"},next.token)).data.status,"offline");
  assert.equal((await request({op:"list"},next.token)).data[0].status,"paused");
  assert.equal((await request({op:"history"},next.token)).data.totals.sent,1);
  const other=await pair(users[1]);
  assert.equal((await request({op:"history"},other.token)).data.count,0);
});

function campaign(i,n=1){
  const sender="550000"+i;
  return {op:"activate",sender,data:{sender,title:"Campanha "+i,consent:true,delay:60,batch:10,messages:["Teste"],
    people:Array.from({length:n},(_,j)=>({name:"Teste",company:"Demo",phone:"55119000000"+i+j}))}};
}
async function link(h,i=0){
  const g=await h.pair(h.users[i]);
  const call=body=>h.request(body,g.token);
  assert.equal((await call({op:"connect"})).data.status,"qr");
  const wa=h.browsers.get(h.users[i]);wa.scan();
  wa.send=async()=>"sent";
  return {wa,call};
}
test("Cinco campanhas isoladas encerram o respectivo WhatsApp e liberam as vagas",async t=>{
  const h=await harness(t),clients=await Promise.all([0,1,2,3,4].map(i=>link(h,i)));
  for(const [i,c] of clients.entries())assert.equal((await c.call(campaign(i,i===4?2:1))).code,200);
  await h.advance(1000);
  for(const [i,c] of clients.entries()){
    const result=await c.call({op:"status"});
    assert.equal(result.data.status,i===4?"ready":"offline");
    assert.equal(c.wa.logouts||0,i===4?0:1);
    assert.equal((await c.call({op:"history"})).data.totals.sent,1);
  }
  const last=await link(h,5);
  await h.advance(61000);
  assert.equal(clients[4].wa.logouts,1);
  assert.equal((await clients[4].call({op:"history"})).data.totals.sent,2);
  assert.equal(last.wa.status,"ready");
  assert.equal((await clients[0].call({op:"connect"})).data.status,"qr");
});
test("Encerramento aguarda a última campanha, respeita lote, retomada e cancelamento",async t=>{
  const h=await harness(t),{wa,call}=await link(h);
  await call(campaign(0));
  const b=campaign(0,2);b.data.batch=1;
  const id=(await call(b)).data.id;
  await h.advance(1000);assert.equal(wa.status,"ready");
  await h.advance(61000);assert.equal(wa.status,"ready");
  assert.equal((await call({op:"get",id})).data.status,"batch");
  assert.equal((await call({op:"resume",sender:wa.number,id})).code,200);
  await call({op:"cancel",id});assert.equal(wa.logouts,1);
});
test("Uma falha de logout avisa o usuário e nunca restaura a sessão",async t=>{
  const h=await harness(t),{wa,call}=await link(h);
  wa.client.logout=async()=>{throw Error("sem conexão");};
  await call(campaign(0));await h.advance(1000);
  const s=(await call({op:"status"})).data;
  assert.equal(s.warning,true);assert.equal(s.status,"offline");
  assert.equal((await call({op:"connect"})).data.status,"qr");
});
test("Ociosidade fecha sessões abandonadas e solicita uma única parada, mesmo com a aba consultando",async t=>{
  let stops=0;
  const h=await harness(t,()=>{stops++}),{wa}=await link(h);
  await h.advance(10);
  await h.advance(14*60000);assert.equal(stops,0);assert.equal(wa.status,"ready");
  await h.advance(60000);assert.equal(wa.status,"offline");assert.equal(wa.logouts,1);
  const g=await h.pair(h.users[0]);
  await h.request({op:"status"},g.token);await h.request({op:"list"},g.token);
  await h.advance(9*60000);assert.equal(stops,0);
  await h.advance(60000);await h.advance(60000);assert.equal(stops,1);
});
test("QR abandonado expira e uma campanha agendada impede a parada",async t=>{
  let stops=0;
  const h=await harness(t,()=>{stops++}),g=await h.pair(h.users[1]);
  await h.request({op:"connect"},g.token);
  const {call,wa}=await link(h),c=campaign(0);
  c.data.start=Date.now()+3600000;
  await call(c);await h.advance(4*60000);assert.equal(h.browsers.get(h.users[1]).status,"offline");
  await h.advance(25*60000);assert.equal(wa.status,"ready");assert.equal(stops,0);
  await h.advance(32*60000);assert.equal(wa.logouts,1);assert.equal(stops,0);
  await h.advance(10*60000);assert.equal(stops,1);
});
