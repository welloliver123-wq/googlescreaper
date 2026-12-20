"use strict";
const http=require("node:http");
const fs=require("node:fs"),path=require("node:path");
const {randomBytes}=require("node:crypto");
const {Queue,ensure}=require("./queue.cjs");
const operation=require("./operations.cjs");
const {cloudAuth}=require("./cloud-auth.cjs");
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const random=()=>randomBytes(32).toString("hex");
const error=status=>Object.assign(Error("channel"),{status});
const maxActive=5;
function origin(value){
  const url=new URL(value);
  if(url.protocol!=="https:"||url.origin!==value||url.port||!url.hostname.includes("."))throw Error("Use uma origem HTTPS sem caminho.");
  return url;
}
function channelFactory(engine="chrome"){
  if(engine==="socket"){
    const {SocketChannel}=require("./pilot/socket.cjs");
    return (_,queue)=>new SocketChannel(queue);
  }
  if(engine!=="chrome")throw Error("Motor de conexão inválido.");
  const {Channel}=require("./whatsapp.cjs");
  return (folder,queue)=>new Channel(folder,queue,{temporary:true});
}
function hosted({base,site,endpoint,remote,createChannel=channelFactory(),now=Date.now,onIdle=null}){
  if(!base||!path.isAbsolute(base)||!fs.statSync(base).isDirectory())throw Error("Use um diretório persistente absoluto.");
  const host=origin(endpoint).host;
  origin(site);
  if(site===endpoint)throw Error("O conector precisa de uma origem exclusiva.");
  const accounts=new Map(),sessions=new Map(),rates=new Map();
  let closing=false,checking=false,requests=0,lastUse=now(),stopping=false;
  const idleMs=10*60000,sessionGrace=15*60000;
  function load(user){
    if(!uuid.test(user))throw error(403);
    if(accounts.has(user))return accounts.get(user);
    const dir=path.join(base,user);
    fs.mkdirSync(dir,{recursive:true,mode:0o700});
    if(fs.lstatSync(dir).isSymbolicLink())throw error(403);
    const queue=new Queue(path.join(dir,"campaigns.sqlite"));
    const wa=createChannel(path.join(dir,"profile"),queue);
    const a={user,dir,queue,wa,profile:random(),key:null,since:0,until:0,enabled:true,ending:null,used:false,current:new Set(),deadline:0,reason:null};
    accounts.set(user,a);
    return a;
  }
  function running(a){return !!a.ending||!!a.wa.client||["starting","syncing","qr","ready"].includes(a.wa.status);}
  function space(a){return running(a)||[...accounts.values()].filter(running).length<maxActive;}
  const active=a=>[...a.queue.records.values()].some(c=>c.status==="running");
  async function finish(a,reason){
    if(a.ending)return a.ending;
    a.used=false;a.reason=reason;a.deadline=0;a.connected=false;
    a.ending=(async()=>{
      try{await a.wa.disconnect();}
      catch{a.wa.warning=true;}
    })().finally(()=>{a.ending=null;lastUse=now();});
    return a.ending;
  }
  async function settle(a){
    if(a.ending||a.queue.busy||a.activating||!running(a))return;
    if(active(a)){a.used=true;a.deadline=0;return;}
    if(a.used){
      a.used=false;
      if([...a.current].some(id=>["batch","paused"].includes(a.queue.records.get(id)?.status))){
        a.deadline=now()+sessionGrace;
      }else return finish(a,"finished");
    }
    if(a.current?.size&&[...a.current].every(id=>["done","cancelled"].includes(a.queue.records.get(id)?.status)))
      return finish(a,"finished");
    if(a.wa.status==="ready"&&!a.connected){a.connected=true;a.deadline=now()+sessionGrace;}
    if(a.deadline&&now()>=a.deadline)await finish(a,"idle");
  }
  async function suspend(a){
    a.enabled=false;a.until=0;a.key=null;
    for(const [token,s] of sessions)if(s.account===a)sessions.delete(token);
    a.queue.pauseAll();
    if(running(a))await finish(a,"disabled");
  }
  async function pair(code){
    if(typeof code!=="string"||code.length!==72||!uuid.test(code.slice(0,36))||!uuid.test(code.slice(36)))throw error(401);
    const {user,key}=await remote("exchange",{key:code});
    if(closing||!uuid.test(user)||typeof key!=="string"||key.length!==72)throw error(403);
    const a=load(user),previous=a.key;
    a.key=key;a.since=now();a.enabled=true;a.until=0;a.lastPermission=a.since;
    if(previous)void remote("revoke",{key:previous}).catch(()=>{});

    const token=random();
    sessions.set(token,{account:a,expires:now()+95000});
    return {token,profile:a.profile};
  }
  async function authorize(a,force){
    if(!a.enabled||!a.key)throw error(401);
    if(!force&&a.until>now())return;
    if(!a.validation){
      const key=a.key;
      a.validation=(async()=>{
        try{
          if(await remote("check",{key})!==true)throw error(403);
          if(a.key===key)a.until=now()+8000;
        }catch(e){
          if(e.status===403&&a.key===key)await suspend(a);
          throw e;
        }
      })().finally(()=>{a.validation=null;});
    }
    await a.validation;
  }
  async function dispatch(req,p,session){
    if(!session){
      if(p.op!=="pair")throw error(401);
      return pair(p.code);
    }
    const a=session.account;
    const read=["status","get","list","lists","contacts","history","entry"].includes(p.op);
    const finalCheck=p.op==="activate";
    await authorize(a,(!finalCheck&&!read)||(p.qr===true&&a.wa.status==="qr"));
    if(closing||!a.enabled||session.expires<=now()||req.socket.destroyed)throw error(401);
    if(!["status","list","history"].includes(p.op)||p.interactive===true)lastUse=now();
    const summary=()=>({...a.wa.summary(p.qr===true||p.op==="connect"),temporary:true,reason:a.reason,
      ending:!!a.ending,idleUntil:a.deadline||null});
    if(p.op==="status")return summary();
    if(p.op==="connect"){
      ensure(!a.ending,"Aguarde o encerramento da sessão anterior.");
      ensure(space(a),"Os cinco números disponíveis já estão em uso. Fale com o administrador.");
      if(!running(a)){
        a.current.clear();a.used=false;a.connected=false;a.reason=null;a.deadline=now()+180000;
        a.wa.start();
      }
      return summary();
    }
    if(p.op==="disconnect"){
      a.queue.pauseAll();await finish(a,"manual");return summary();
    }
    const starts=["activate","resume"].includes(p.op);
    if(starts){
      ensure(!a.ending&&a.wa.status==="ready"&&a.wa.number===p.sender,"Confira o WhatsApp conectado.");
      a.activating=(a.activating||0)+1;
    }
    try{
      const result=await operation(req,p,a,async action=>{
        if(action!=="check")throw error(403);
        await authorize(a,true);
        if(!a.enabled||closing||req.socket.destroyed||a.ending)throw error(401);
        return true;
      });
      if(starts){
        a.current.add(result.id||p.id);a.used=true;a.deadline=0;
      }
      return result;
    }finally{
      if(starts)a.activating--;
      if(["pause","cancel"].includes(p.op))await settle(a);
    }
  }
  async function audit(){
    if(checking||closing)return;
    checking=true;
    try{
      for(const a of accounts.values()){
        if(!running(a)||!a.enabled||a.ending||closing)continue;
        const since=a.since;
        try{
          const allowed=await remote("cloud_active",{user:a.user});
          if(closing||a.since!==since)continue;
          if(allowed!==true)await suspend(a);
          else a.lastPermission=now();
        }catch{
          if(a.enabled&&a.since===since&&now()-a.lastPermission>120000)await suspend(a);
        }
      }
    }finally{checking=false;}
  }
  async function runAccount(a){
    const {wa,queue}=a;
    if(!a.enabled||!a.key||now()-a.since>23*3600000){
      queue.pauseAll();
      if(running(a))await finish(a,"expired");
      return;
    }
    if(!a.ending&&active(a)){
      a.used=true;
      await queue.tick({
        sender:()=>a.enabled&&wa.status==="ready"?wa.number:null,
        check:()=>authorize(a,true),
        send:(...args)=>wa.send(...args)
      },now()).catch(()=>queue.pauseAll());
    }
    await settle(a);
  }
  async function tick(){
    if(closing||stopping)return;
    for(const [t,s] of sessions)if(s.expires<=now())sessions.delete(t);
    for(const [k,r] of rates)if(r.end<=now())rates.delete(k);
    await Promise.all([...accounts.values()].map(runAccount));
    if(!onIdle||closing||stopping||requests||checking||now()-lastUse<idleMs)return;
    if([...accounts.values()].some(a=>running(a)||a.queue.busy||active(a)))return;
    stopping=true;await onIdle();
  }
  function rate(key,max){
    let r=rates.get(key);
    if(!r||r.end<=now()){
      if(rates.size>=5000)throw error(429);
      rates.set(key,r={n:0,end:now()+60000});
    }
    if(++r.n>max)throw error(429);
  }
  const server=http.createServer({requestTimeout:45000,headersTimeout:10000},async(req,res)=>{
    const reply=(status,body)=>{
      res.writeHead(status,{"Content-Type":"application/json","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"});
      res.end(JSON.stringify(body));
    };
    if(req.url==="/healthz"&&req.method==="GET"){
      if(req.headers.origin===site)res.setHeader("Access-Control-Allow-Origin",site);
      return reply(closing||stopping?503:200,{ok:!closing&&!stopping});
    }
    if(closing||stopping||requests>=48)return reply(503,{});
    if(req.headers.host!==host||req.headers.origin!==site||req.url!=="/channel"||
      req.headers["x-forwarded-proto"]!=="https")return reply(403,{});
    res.setHeader("Access-Control-Allow-Origin",site);
    res.setHeader("Vary","Origin");
    if(req.method==="OPTIONS"){
      res.setHeader("Access-Control-Allow-Methods","POST");
      res.setHeader("Access-Control-Allow-Headers","Content-Type, X-Channel");
      res.setHeader("Access-Control-Max-Age","300");
      res.writeHead(204);res.end();return;
    }
    if(req.method!=="POST"||req.headers["content-type"]!=="application/json")return reply(403,{});
    requests++;
    try{
      const token=req.headers["x-channel"],s=sessions.get(token);
      if(token&&(!s||s.expires<=now()))throw error(401);
      if(s)rate("u:"+s.account.user,600);
      else rate("ip:"+(req.headers["x-forwarded-for"]||req.socket.remoteAddress),30);
      const max=s?15000000:512;
      if(Number(req.headers["content-length"])>max)throw error(413);
      const chunks=[];let length=0;
      for await(const part of req){
        length+=part.length;if(length>max)throw error(413);
        chunks.push(part);
      }
      let p;
      try{p=JSON.parse(Buffer.concat(chunks).toString("utf8"));}catch{throw error(400);}
      if(!p||typeof p.op!=="string"||p.op.length>24)throw error(400);
      if(s&&p.op==="pair")throw error(400);
      reply(200,await dispatch(req,p,s));
    }catch(e){
      const status=e.safe?422:[401,403].includes(e.status)?401:[400,413,429].includes(e.status)?e.status:502;
      const message={400:"Pedido inválido.",401:"Renove sua sessão.",413:"Arquivo muito grande.",429:"Aguarde um instante."};
      reply(status,{message:e.safe?e.message:message[status]||"Conector indisponível. Confira o histórico antes de repetir um envio."});
    }finally{requests--;}
  });
  async function close(){
    closing=true;
    if(server.listening)await new Promise(resolve=>server.close(resolve));
    await Promise.all([...accounts.values()].map(async a=>{
      await suspend(a);
      if(!a.queue.busy)a.queue.db.close();
    }));
  }
  return {server,audit,tick,close};
}
module.exports={hosted,channelFactory};
if(require.main===module){
  process.umask(0o077);
  const remote=cloudAuth(process.env);
  for(const name of ["CHANNEL_EMAIL","CHANNEL_PASSWORD","SUPABASE_PUBLISHABLE_KEY","SUPABASE_URL"])delete process.env[name];
  const container=process.env.CHANNEL_INGRESS==="container";
  if(container&&process.env.CHANNEL_EC2_IDLE==="1")throw Error("Desligamento EC2 incompatível com o contêiner.");
  const app=hosted({remote,site:process.env.SITE_ORIGIN,endpoint:process.env.CHANNEL_ORIGIN,base:process.env.CHANNEL_DATA,
    createChannel:channelFactory(process.env.CHANNEL_ENGINE),
    onIdle:process.env.CHANNEL_EC2_IDLE==="1"?()=>shutdown(75):null});
  const port=Number(process.env.PORT||8795);
  const audit=()=>app.audit().catch(()=>console.error("Verificação de contas indisponível."));
  const timers=[];
  app.server.listen(port,container?"0.0.0.0":"127.0.0.1",()=>{
    console.info("Conector de nuvem ativo.");
    void audit();timers.push(setInterval(audit,60000),setInterval(()=>app.tick().catch(()=>shutdown(1)),1500));
  });
  let stopping=false;
  async function shutdown(code=0){
    if(stopping)return;
    stopping=true;
    timers.forEach(clearInterval);
    setTimeout(()=>process.exit(1),30000).unref();
    await app.close();
    process.exit(code===75?75:code===1?1:0);
  }
  process.once("SIGTERM",shutdown);process.once("SIGINT",shutdown);
}
