"use strict";
const assert=require("node:assert/strict");
const {test}=require("node:test");
const {randomUUID}=require("node:crypto");
const {daemon}=require("../connector/daemon.cjs");
const handler=require("../api/pilot.js");
function lab(){
  let now=Date.now(),app,mode="ok",count=0;
  const jobs=[],users=Array.from({length:6},()=>randomUUID()),data=new Map(),replies=new Map(),revoked=new Set(),numbers=new Map();
  const rpc=async(action,p)=>{
    const row=data.get(p.owner)||{revision:0,content:{}};
    if(action==="take")return jobs.shift()||{};
    if(action==="reply")return replies.set(p.id,structuredClone(p.answer));
    if(action==="load")return structuredClone(row);
    if(action==="check")return !revoked.has(p.owner);
    if(action==="release")return true;
    assert.equal(action,"save");assert.equal(p.revision,row.revision);
    data.set(p.owner,{content:structuredClone(p.content),revision:row.revision+1});
    return row.revision+1;
  };
  function boot(){
    app=daemon(rpc,{now:()=>now,create(queue){
      const index=count++;
      const wa={session:null,status:"offline",number:"",start(){this.session={};this.status="qr";},
        summary(qr){return {status:this.status,qr:qr&&this.status==="qr"?"fake-"+index:undefined};},
        scan(){this.number="5500000000"+index;this.status="ready";return this.number;},
        async disconnect(){this.session=null;this.status="offline";this.number="";queue.pauseAll();},
        async send(n,text,media,valid){
          assert.ok(valid());assert.equal(text,"Teste");
          assert.ok([...data.values()].some(row=>row.content.campaigns.some(c=>c.log.some(l=>l.status==="sending"))));
          if(mode==="error")throw Error("interrompido");
          return "sent";
        }};
      numbers.set(index,wa);return wa;
    }});
  }
  boot();
  async function call(index,op,params={}){
    const id=randomUUID();jobs.push({owner:users[index],id,request:{op,...params}});
    await app.take();await app.drain();return replies.get(id);
  }
  const step=async ms=>{now+=ms;await app.take();await app.tick();};
  return {call,step,boot,numbers,data,users,revoked,fail:()=>mode="error",close:()=>app.close()};
}
const data=sender=>({title:"Demonstração",messages:["Teste"],delay:15,batch:2,consent:true,sender,
  people:[{name:"ABC",phone:"55000000001",company:""}]});
test("Cinco conexões temporárias, sexto bloqueado, listas separadas e saída após a última campanha",async()=>{
  const {call,step,boot,numbers,close}=lab();
  const qr=new Set();
  for(let i=0;i<5;i++)qr.add((await call(i,"connect")).value.qr);
  assert.equal(qr.size,5);assert.equal((await call(5,"connect")).ok,false);
  const first=await call(0,"manageList",{action:"new",title:"Lista A"});
  assert.equal((await call(1,"contacts",{id:first.value.id})).ok,false);
  const sender=numbers.get(0).scan();
  assert.equal((await call(0,"activate",{sender,data:{...data(sender),consent:false}})).ok,false);
  assert.equal((await call(0,"activate",{sender,data:data(sender)})).ok,true);
  await step(1500);
  assert.equal(numbers.get(0).status,"offline");
  assert.equal(numbers.get(1).status,"qr");
  assert.equal((await call(5,"connect")).ok,true);
  await step(181000);assert.equal(numbers.get(1).status,"offline");
  await close();boot();
  assert.equal((await call(0,"lists")).value[0].title,"Lista A");
  assert.equal((await call(0,"history")).value.totals.sent,1);
  assert.equal((await call(1,"history")).value.count,0);
  await close();
});
test("Interrupção deixa o envio incerto e pausado mesmo ao reiniciar",async()=>{
  const {call,numbers,step,fail,boot,close}=lab();
  await call(0,"connect");const sender=numbers.get(0).scan();
  await call(0,"activate",{sender,data:data(sender)});
  fail();await step(1500);await step(35000);await close();boot();
  assert.equal((await call(0,"history")).value.totals.unknown,1);
  assert.equal((await call(0,"list")).value[0].status,"paused");
  await close();
});
test("Suspender e revogar antes do envio não permite enviar",async()=>{
  const {call,numbers,step,revoked,users,close,data:store}=lab();
  await call(0,"connect");const sender=numbers.get(0).scan();
  await call(0,"activate",{sender,data:data(sender)});
  revoked.add(users[0]);await step(500);
  assert.equal(numbers.get(0).session,null);
  assert.equal(store.get(users[0]).content.campaigns[0].log.length,0);
  await close();
});
test("A API só aceita ações de cliente, com cookie próprio e mesma origem",async t=>{
  process.env.SUPABASE_URL="https://example.supabase.co";process.env.SUPABASE_PUBLISHABLE_KEY="sb_publishable_demo";
  const ask=async(action,extra={})=>{
    const res={setHeader(){},status(code){this.code=code;return this;},json(body){this.body=body;}};
    await handler({method:"POST",headers:{host:"example.org",origin:"https://example.org",
      "content-type":"application/json",cookie:"__Host-maps=test",...extra},body:{action,params:{}}},res);
    return res.code;
  };
  let n=0;
  t.mock.method(global,"fetch",async(url,o)=>{
    assert.equal(url,"https://example.supabase.co/rest/v1/rpc/maps_pilot");
    assert.equal(o.headers.Authorization,"Bearer test");n++;return Response.json({});
  });
  assert.equal(await ask("status",{cookie:""}),401);
  assert.equal(await ask("push",{origin:"https://outro.example"}),403);
  for(const action of ["take","check","save","reply","load","release"])assert.equal(await ask(action),400);
  assert.equal(await ask("status"),200);assert.equal(n,1);
});
