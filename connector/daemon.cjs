"use strict";
const {randomUUID}=require("node:crypto");
const {setTimeout:sleep}=require("node:timers/promises");
const {Queue,ensure}=require("./queue.cjs");
const {SocketChannel}=require("./pilot/socket.cjs");
const {cloudAuth}=require("./cloud-auth.cjs");
const operation=require("./operations.cjs");
const {book}=require("./book.cjs");
const active=a=>[...a.queue.records.values()].some(c=>c.status==="running");
const linked=a=>!!a.wa.session;
const readOnly=new Set(["lists","contacts","list","history","get","entry"]);
const ms=60000;

function restore(content){
  const q=new Queue(":memory:");
  book(q,{op:"lists"});
  for(const r of content.lists||[])q.db.prepare("insert into contact_lists values (?,?,?,?,?,?,?)")
    .run(r.id,r.title,r.label,r.updated,r.archived,r.revision,r.people);
  for(const n of content.denied||[])q.stop(n);
  let changed=false;
  for(const c of content.campaigns||[]){
    if(c.status==="running"){c.status="paused";changed=true;}
    for(const l of c.log)if(l.status==="sending"){l.status="unknown";changed=true;}
    q.put(c);
  }
  return {queue:q,changed};
}
function snapshot(q){
  return {lists:q.db.prepare("select * from contact_lists order by rowid").all(),
    denied:q.db.prepare("select phone from denied").all().map(r=>r.phone),campaigns:[...q.records.values()]};
}
function daemon(remote,{create=q=>new SocketChannel(q),now=Date.now}={}){
  const instance=randomUUID(),profiles=new Map(),locks=new Map();
  const rpc=(action,params={})=>remote(action,{...params,instance});
  let stopping=false,lease=0;
  function serial(owner,fn){
    const task=(locks.get(owner)||Promise.resolve()).then(fn,fn);
    locks.set(owner,task);
    const done=()=>{if(locks.get(owner)===task)locks.delete(owner);};
    task.then(done,done);return task;
  }
  async function save(a){
    const n=a.changes;
    const revision=await rpc("save",{owner:a.owner,revision:a.revision,content:snapshot(a.queue)});
    if(revision!==a.revision+1)throw Error("revision");
    a.revision=revision;a.saved=n;
  }
  async function profile(owner){
    if(profiles.has(owner))return profiles.get(owner);
    const {content,revision}=await rpc("load",{owner});
    const {queue,changed}=restore(content);
    const a={owner,queue,wa:create(queue),revision,changes:0,saved:0,last:now(),deadline:0,until:0,
      checked:0,reason:null,used:false,current:new Set(),wasReady:false};
    const stop=queue.stop.bind(queue);
    queue.stop=n=>{stop(n);a.changes++;};
    const put=queue.put.bind(queue);
    queue.put=c=>{put(c);a.changes++;};
    if(changed)await save(a);
    profiles.set(owner,a);
    return a;
  }
  async function finish(a,reason){
    a.reason=reason;a.wasReady=false;a.used=false;a.deadline=0;a.current.clear();
    await a.wa.disconnect();
  }
  async function discard(a){
    profiles.delete(a.owner);
    try{await finish(a,"expired");}catch{}
    a.queue.db.close();
  }
  async function verify(a){
    if(stopping||lease<=now()||await rpc("check",{owner:a.owner})!==true){
      await finish(a,"disabled");
      throw Error("disabled");
    }
    a.checked=now();return true;
  }
  async function settle(a){
    if(!linked(a))return;
    if(a.until<=now())return finish(a,"expired");
    if(active(a)){a.used=true;a.deadline=0;return;}
    if(a.current.size&&[...a.current].every(id=>["cancelled","done"].includes(a.queue.records.get(id)?.status)))
      return finish(a,"finished");
    if(a.used||(!a.wasReady&&a.wa.status==="ready")){
      a.deadline=now()+15*ms;a.wasReady=true;a.used=false;
    }
    if(a.deadline&&now()>=a.deadline)await finish(a,"idle");
  }
  async function execute(a,p){
    const {wa,queue}=a;
    a.last=now();
    if(linked(a))a.until=now()+23*60*ms;
    const summary=()=>({...wa.summary(p.qr===true||p.op==="connect"),reason:a.reason,idleUntil:a.deadline||null});
    if(p.op==="status")return summary();
    if(p.op==="connect"){
      if(!linked(a)){
        ensure([...profiles.values()].filter(linked).length<5,"As cinco conexões estão em uso. Tente mais tarde.");
        a.until=now()+23*60*ms;a.deadline=now()+3*ms;a.reason=null;a.current.clear();a.wasReady=false;
        wa.start();
      }
      return summary();
    }
    if(p.op==="disconnect"){await finish(a,"manual");return summary();}
    const starts=["activate","resume"].includes(p.op);
    if(starts)ensure(wa.status==="ready"&&p.sender===wa.number&&linked(a),"Conecte o WhatsApp e confira o número.");
    const result=await operation(null,p,a,()=>verify(a));
    if(p.op==="manageList")a.changes++;
    if(starts){a.current.add(result.id||p.id);a.used=true;}
    if(!readOnly.has(p.op))await settle(a);
    return result;
  }
  async function handle({id,owner,request}){
    let a,answer;
    try{
      a=await profile(owner);
      await verify(a);
      const value=await execute(a,request);
      if(a.saved!==a.changes)await save(a);
      answer={ok:true,value};
    }catch(err){
      if(a&&!err.safe)await discard(a);
      answer={ok:false,message:err.safe?err.message:"Operação interrompida. Confira o histórico antes de repetir."};
    }
    await rpc("reply",{id,owner,answer});
  }
  async function take(){
    if(stopping)return false;
    const start=now(),task=await rpc("take");
    if(task.standby){lease=0;return false;}
    lease=start+18000;
    if(!task.id)return false;
    if(!stopping)void serial(task.owner,()=>handle(task)).catch(()=>console.warn("Não foi possível confirmar uma solicitação."));
    return true;
  }
  async function maintain(a){
    try{
      if(!linked(a)&&!active(a)&&a.saved===a.changes){
        if(now()-a.last>2*ms)await discard(a);
        return;
      }
      if(now()>=lease){await finish(a,"expired");}
      else if(now()-a.checked>30000)await verify(a);
      if(active(a)){
        await a.queue.tick({
          sender:()=>linked(a)&&a.wa.status==="ready"?a.wa.number:null,
          check:()=>verify(a),
          beforeSend:async()=>{await save(a);await verify(a);},
          send:(...args)=>a.wa.send(...args)
        },now());
      }
      await settle(a);
      if(a.saved!==a.changes)await save(a);
    }catch{
      if(a.saved!==a.changes)await save(a).catch(()=>{});
      await discard(a);
    }
  }
  async function tick(){
    if(stopping)return;
    await Promise.all([...profiles.values()].filter(a=>!locks.has(a.owner)).map(a=>serial(a.owner,()=>maintain(a))));
  }
  async function close(){
    stopping=true;
    await Promise.allSettled([...locks.values()]);
    await Promise.allSettled([...profiles.values()].map(async a=>{
      await finish(a,"expired");
      if(a.changes!==a.saved)await save(a);
      await discard(a);
    }));
    if(lease>now())await rpc("release").catch(()=>{});
  }
  return {take,tick,close,drain:()=>Promise.all([...locks.values()])};
}
module.exports={daemon};
if(require.main===module){
  const app=daemon(cloudAuth(process.env));
  for(const key of ["CHANNEL_EMAIL","CHANNEL_PASSWORD","SUPABASE_URL","SUPABASE_PUBLISHABLE_KEY"])delete process.env[key];
  let closing=false;
  async function shutdown(){
    if(closing)return;
    closing=true;clearInterval(ticker);
    setTimeout(()=>process.exit(1),27000).unref();
    await app.close();process.exit(0);
  }
  const ticker=setInterval(()=>app.tick().catch(()=>shutdown()),1000);
  process.once("SIGTERM",shutdown);process.once("SIGINT",shutdown);
  (async()=>{
    console.info("Conector de teste iniciado.");
    let nextLog=0,fast=0;
    while(!closing){
      try{
        if(await app.take()){fast=Date.now()+15000;continue;}
        await sleep(Date.now()<fast?600:3500);
      }catch{
        if(nextLog<Date.now()){console.warn("Fila indisponível. Confira o acesso técnico e o banco.");nextLog=Date.now()+60000;}
        await sleep(5000);
      }
    }
  })().catch(()=>shutdown());
}
