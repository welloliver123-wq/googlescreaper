"use strict";
const http=require("node:http");
const fs=require("node:fs"),path=require("node:path");
const {randomBytes}=require("node:crypto");
const {Queue,ensure}=require("./queue.cjs");
const {Channel}=require("./whatsapp.cjs");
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
function hosted({base,site,endpoint,remote,createChannel=(folder,q)=>new Channel(folder,q),now=Date.now}){
  if(!base||!path.isAbsolute(base)||!fs.statSync(base).isDirectory())throw Error("Use um diretório persistente absoluto.");
  const host=origin(endpoint).host;
  origin(site);
  if(site===endpoint)throw Error("O conector precisa de uma origem exclusiva.");
  const accounts=new Map(),sessions=new Map(),rates=new Map();
  let closing=false,checking=false,requests=0;
  function load(user){
    if(!uuid.test(user))throw error(403);
    if(accounts.has(user))return accounts.get(user);
    const dir=path.join(base,user);
    fs.mkdirSync(dir,{recursive:true,mode:0o700});
    if(fs.lstatSync(dir).isSymbolicLink())throw error(403);
    const queue=new Queue(path.join(dir,"campaigns.sqlite"));
    const wa=createChannel(path.join(dir,"profile"),queue);
    const a={user,dir,queue,wa,profile:random(),key:null,since:0,until:0,enabled:true};
    accounts.set(user,a);
    return a;
  }
  function linked(a){return fs.existsSync(path.join(a.dir,"profile","linked"));}
  function running(a){return !!a.wa.client||["starting","syncing","qr","ready"].includes(a.wa.status);}
  function space(a){return running(a)||[...accounts.values()].filter(running).length<maxActive;}
  function resume(a){
    if(!closing&&a.enabled&&!running(a)&&space(a)&&linked(a))a.wa.restore();
  }
  async function suspend(a){
    a.enabled=false;a.until=0;a.key=null;
    for(const [token,s] of sessions)if(s.account===a)sessions.delete(token);
    await a.wa.suspend();
  }
  async function pair(code){
    if(typeof code!=="string"||code.length!==72||!uuid.test(code.slice(0,36))||!uuid.test(code.slice(36)))throw error(401);
    const {user,key}=await remote("exchange",{key:code});
    if(closing||!uuid.test(user)||typeof key!=="string"||key.length!==72)throw error(403);
    const a=load(user),previous=a.key;
    a.key=key;a.since=now();a.enabled=true;a.until=0;a.lastPermission=a.since;
    if(previous)void remote("revoke",{key:previous}).catch(()=>{});
    resume(a);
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
    const read=["status","chats","messages","chatInfo","picture","avatar","audio","get","list"].includes(p.op);
    // O envio de anexo ainda precisa validar a conta depois da conversão.
    const finalCheck=["reply","sendAttachment","activate"].includes(p.op);
    await authorize(a,(!finalCheck&&!read)||(p.qr===true&&a.wa.status==="qr"));
    if(closing||!a.enabled||session.expires<=now()||req.socket.destroyed)throw error(401);
    if(p.op==="connect")ensure(space(a),"Os cinco números disponíveis já estão em uso. Fale com o administrador.");
    // Ignorar IDs de conta enviados pelo navegador. O token seleciona a única fila e o único perfil acessíveis.
    return operation(req,p,a,async action=>{
      if(action!=="check")throw error(403);
      await authorize(a,true);
      if(!a.enabled||closing||req.socket.destroyed)throw error(401);
      return true;
    });
  }
  async function audit(){
    if(checking||closing)return;
    checking=true;
    try{
      for(const entry of fs.readdirSync(base,{withFileTypes:true})){
        if(!entry.isDirectory()||!uuid.test(entry.name)||!fs.existsSync(path.join(base,entry.name,"profile","linked")))continue;
        if(closing)return;
        const a=load(entry.name),since=a.since;
        if(!space(a))continue;
        try{
          const allowed=await remote("cloud_active",{user:a.user});
          if(closing||a.since!==since)continue;
          if(allowed!==true){if(a.enabled)await suspend(a);continue;}
          a.enabled=true;a.lastPermission=now();resume(a);
        }catch{
          if(a.enabled&&a.since===since&&(!a.lastPermission||now()-a.lastPermission>120000))await suspend(a);
        }
      }
    }finally{checking=false;}
  }
  async function tick(){
    for(const [t,s] of sessions)if(s.expires<=now())sessions.delete(t);
    for(const [k,r] of rates)if(r.end<=now())rates.delete(k);
    const tasks=[];
    for(const a of accounts.values()){
      const {wa,queue}=a;
      if(!a.enabled||!a.key||now()-a.since>23*3600000){queue.pauseAll();continue;}
      tasks.push(queue.tick({
        sender:()=>a.enabled&&wa.status==="ready"?wa.number:null,
        check:()=>authorize(a,true),
        send:(...args)=>wa.send(...args),
        receipt:data=>remote("receipt",{key:a.key,...data})
      },now()).catch(()=>queue.pauseAll()));
    }
    await Promise.all(tasks);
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
    if(req.url==="/healthz"&&req.method==="GET")return reply(closing?503:200,{ok:!closing});
    if(closing||requests>=48)return reply(503,{});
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
      if(s&&["reply","sendAttachment"].includes(p.op))rate("out:"+s.account.user,60);
      reply(200,await dispatch(req,p,s));
    }catch(e){
      const status=e.safe?422:[401,403].includes(e.status)?401:[400,413,429].includes(e.status)?e.status:502;
      const message={400:"Pedido inválido.",401:"Renove sua sessão.",413:"Arquivo muito grande.",429:"Aguarde um instante."};
      reply(status,{message:e.safe?e.message:message[status]||"Conector indisponível. Confira a conversa antes de repetir um envio."});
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
module.exports={hosted};
if(require.main===module){
  process.umask(0o077);
  const remote=cloudAuth(process.env);
  for(const name of ["CHANNEL_EMAIL","CHANNEL_PASSWORD","SUPABASE_PUBLISHABLE_KEY","SUPABASE_URL"])delete process.env[name];
  const app=hosted({remote,site:process.env.SITE_ORIGIN,endpoint:process.env.CHANNEL_ORIGIN,base:process.env.CHANNEL_DATA});
  const port=Number(process.env.PORT||8795);
  const audit=()=>app.audit().catch(()=>console.error("Verificação de contas indisponível."));
  const timers=[];
  app.server.listen(port,"127.0.0.1",()=>{
    console.info("Conector de nuvem ativo.");
    void audit();timers.push(setInterval(audit,60000),setInterval(()=>app.tick().catch(shutdown),1500));
  });
  let stopping=false;
  async function shutdown(){
    if(stopping)return;
    stopping=true;
    timers.forEach(clearInterval);
    setTimeout(()=>process.exit(1),30000).unref();
    await app.close();
    process.exit(0);
  }
  process.once("SIGTERM",shutdown);process.once("SIGINT",shutdown);
}
