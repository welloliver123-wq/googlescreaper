"use strict";
const http=require("node:http");
const {spawn}=require("node:child_process");
const readline=require("node:readline");
const fs=require("node:fs"),path=require("node:path");
const {randomBytes}=require("node:crypto");
const {Queue,ensure}=require("./queue.cjs");
const {Channel,profilePath}=require("./whatsapp.cjs");
const site="https://googlescreaper.vercel.app";
const port=8794;
const accounts=new Map(),sessions=new Map();
const base=path.resolve(__dirname,"..","local","whatsapp");
// Na atualização local, retomar uma vez o perfil já ativo, após validar o dono.
const resumeProfile=process.env.LISTAS_RESTORE_PROFILE;
delete process.env.LISTAS_RESTORE_PROFILE;
const pending=[];
// O WhatsApp Web pode rejeitar eventos tardios de uma aba que acabou de fechar.
process.on("unhandledRejection",error=>{
  if(/detached Frame|Target closed|Session closed|Execution context was destroyed|Navigating frame was detached/i.test(error?.message||""))return;
  for(const a of accounts.values())a.queue.pauseAll();
  console.error("O conector pausou as campanhas por uma falha inesperada.");
});
let child;
function remote(action,params){
  if(!child){
    const python=path.join(process.env.LOCALAPPDATA||"","Programs/Python/Python314/python.exe");
    const proc=child=spawn(fs.existsSync(python)?python:"python",["-X","utf8","-u",path.join(__dirname,"auth.py")],
      {windowsHide:true,stdio:["pipe","pipe","ignore"]});
    const reset=()=>{
      if(child!==proc)return;
      child=null;
      while(pending.length)pending.shift().reject(Error("auth"));
    };
    proc.on("exit",reset);proc.on("error",reset);proc.stdin.on("error",reset);
    readline.createInterface({input:proc.stdout}).on("line",line=>{
      const request=pending.shift();
      if(!request)return;
      try{
        const result=JSON.parse(line);
        if(result.error)request.reject(Object.assign(Error("auth"),{status:result.error}));
        else request.resolve(result.ok);
      }catch{request.reject(Error("auth"));}
    });
  }
  return new Promise((resolve,reject)=>{
    pending.push({resolve,reject});child.stdin.write(JSON.stringify({action,params})+"\n");
  });
}
async function pair(code){
  ensure(typeof code==="string"&&code.length===72);
  const {user,key}=await remote("exchange",{key:code});
  ensure(/^[0-9a-f-]{36}$/.test(user));
  let a=accounts.get(user);
  if(!a){
    const folder=path.join(base,user);
    fs.mkdirSync(folder,{recursive:true});
    const queue=new Queue(path.join(folder,"campaigns.sqlite"));
    const wa=new Channel(profilePath(folder,user),queue);
    a={queue,wa,profile:randomBytes(16).toString("hex")};accounts.set(user,a);
    // Só após o exchange autenticado e apenas para o perfil deste usuário.
    wa.restore(resumeProfile===user);
  }
  const previous=a.key;
  a.key=key;a.since=Date.now();
  if(previous)remote("revoke",{key:previous}).catch(()=>{});
  const token=randomBytes(32).toString("hex");
  sessions.set(token,{account:a,expires:Date.now()+95000});
  return {token,profile:a.profile};
}
async function dispatch(req,p){
  if(p.op==="pair")return pair(p.code);
  const s=sessions.get(req.headers["x-channel"]);
  if(!s||s.expires<Date.now())throw Object.assign(Error("unauthorized"),{status:401});
  const a=s.account,{wa,queue}=a;
  if(["chats","messages","chatInfo","snippets","note","finish","reopen","reply","open","avatar","picture","audio","sendAttachment"].includes(p.op)){
    ensure(wa.status==="ready"&&wa.number&&wa.number===p.sender,"O número conectado mudou. Atualize a página.");
  }
  switch(p.op){
    case "status":return wa.summary(p.qr===true);
    case "connect":return wa.start();
    case "disconnect":return wa.disconnect();
    case "chats":return wa.chats();
    case "open":return wa.open(p.phone);
    case "avatar":return wa.avatar(p.id);
    case "picture":return wa.picture(p.id,p.messageId);
    case "audio":return wa.audio(p.id,p.messageId);
    case "chatInfo":return wa.info(p.id);
    case "note":case "finish":case "reopen":return queue.annotate(wa.number,p.id,p.op,p.text);
    case "snippets":return queue.snippets(wa.number,p.text,p.remove);
    case "messages":return wa.messages(p.id);
    case "reply":
      await remote("check",{key:a.key});
      ensure(wa.number===p.sender,"O número conectado mudou. Atualize a página.");
      return wa.reply(p.id,p.text);
    case "sendAttachment":
      return wa.sendAttachment(p.id,p.upload,p.text,async()=>{
        await remote("check",{key:a.key});
        ensure(wa.number===p.sender&&!req.socket.destroyed,"O envio foi interrompido. Confira a conexão.");
      });
    case "list":return queue.list();
    case "get":return queue.get(p.id);
    case "draft":case "activate":
      if(p.op==="activate")await remote("check",{key:a.key});
      return queue.save(p.data,p.op==="activate",wa.number);
    case "pause":case "cancel":case "resume":return queue.control(p.id,p.op,wa.number);
    default:ensure(false);
  }
}
const server=http.createServer(async(req,res)=>{
  const reply=(status,data)=>{res.writeHead(status,{"Content-Type":"application/json","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});res.end(JSON.stringify(data));};
  if(req.headers.host!=="127.0.0.1:"+port||req.headers.origin!==site||req.url!=="/channel")return reply(403,{});
  res.setHeader("Access-Control-Allow-Origin",site);
  res.setHeader("Vary","Origin");
  if(req.method==="OPTIONS"){
    res.setHeader("Access-Control-Allow-Methods","POST");
    res.setHeader("Access-Control-Allow-Headers","Content-Type, X-Channel");
    res.setHeader("Access-Control-Allow-Private-Network","true");
    res.setHeader("Access-Control-Max-Age","300");
    res.writeHead(204);res.end();return;
  }
  if(req.method!=="POST"||req.headers["content-type"]!=="application/json")return reply(403,{});
  try{
    const chunks=[];let n=0;
    for await(const chunk of req){
      n+=chunk.length;if(n>15000000)return reply(413,{message:"Arquivo ou campanha muito grande."});
      chunks.push(chunk);
    }
    const p=JSON.parse(Buffer.concat(chunks).toString("utf8"));
    reply(200,await dispatch(req,p));
  }catch(e){
    const status=[401,403].includes(e.status)?401:e.safe?422:502;
    reply(status,{message:e.safe?e.message:status===401?"Renove sua sessão.":"O conector não confirmou a operação. Confira a conexão antes de tentar novamente."});
  }
});
server.on("error",e=>{console.error(e.code==="EADDRINUSE"?"Porta 8794 em uso.":"Falha ao iniciar o conector.");process.exit(1);});
server.listen(port,"127.0.0.1",()=>console.log("Conector local ativo em 127.0.0.1:"+port));
setInterval(()=>{
  for(const [t,s] of sessions)if(s.expires<Date.now())sessions.delete(t);
  for(const a of accounts.values()){
    const {wa,queue}=a;
    if(Date.now()-a.since>23*3600000){queue.pauseAll();continue;}
    queue.tick({
      sender:()=>wa.status==="ready"?wa.number:null,
      check:()=>remote("check",{key:a.key}),
      send:(...args)=>wa.send(...args),
      receipt:data=>remote("receipt",{key:a.key,...data})
    }).catch(()=>queue.pauseAll());
  }
},1500);
