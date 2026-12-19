"use strict";
const fs=require("node:fs");
const path=require("node:path");
const {Client,LocalAuth,MessageMedia}=require("whatsapp-web.js");
const QR=require("qrcode");
const {ensure}=require("./queue.cjs");
const mediaFiles=require("./media.cjs");
const {prepare}=require("./outgoing.cjs");
const direct=id=>typeof id==="string"&&/^\d+@(c\.us|lid)$/.test(id);
const wid=value=>value?._serialized||value?.$1;
function thread(c){
  const m=c.lastMessage;
  const last=m?.type==="chat"?m.body:mediaFiles.kind(m)||(m?.hasMedia?"Mídia":"");
  return {id:wid(c.id),name:String(c.name||c.id.user||wid(c.id).split("@")[0]),unread:c.unreadCount||0,
    mine:!!m?.fromMe,last:String(last||"").slice(0,100),time:c.timestamp||0};
}
// O Chrome precisa de espaço para os arquivos do IndexedDB abaixo de session/Default.
function profilePath(folder,user,localRoot=process.env.LOCALAPPDATA,platform=process.platform){
  const old=path.join(folder,"profile");
  if(platform!=="win32"||!localRoot)return old;
  ensure(/^[0-9a-f-]{36}$/i.test(user));
  const short=path.join(localRoot,"ListasEmpresas","WhatsApp",user);
  // Preserve instalações antigas que já conseguiram criar o banco do WhatsApp.
  const db=path.join(old,"session","Default","IndexedDB","https_web.whatsapp.com_0.indexeddb.leveldb","CURRENT");
  if(!fs.existsSync(short)&&fs.existsSync(db))return old;
  return short;
}
class Channel{
  constructor(folder,queue){
    this.folder=folder;this.queue=queue;this.status="offline";this.epoch=0;
    this.clearSession();
  }
  clearSession(){
    this.recentMedia=new Map();this.knownChats=new Set();this.opened=new Map();this.changes=0;
  }
  summary(showQR=false){
    return {status:this.status,number:this.number||"",changes:this.changes,qr:showQR&&this.status==="qr"?this.qr:undefined};
  }
  remember(active){
    if(!this.folder)return;
    const marker=path.join(this.folder,"linked");
    try{
      if(active)fs.writeFileSync(marker,"1");
      else fs.rmSync(marker,{force:true});
    }catch{console.warn("Não foi possível atualizar o indicador de conexão.");}
  }
  restore(previouslyActive=false){
    if(!this.folder||(!previouslyActive&&!fs.existsSync(path.join(this.folder,"linked"))))return;
    if(!fs.existsSync(path.join(this.folder,"session","Default","IndexedDB")))return;
    try{this.start();}catch{this.status="error";this.queue.pauseAll();}
  }
  start(retry=true){
    if(this.client||this.status==="starting")return this.summary(true);
    const executablePath=[process.env.CHROME_PATH,
      path.join(process.env.PROGRAMFILES||"","Google/Chrome/Application/chrome.exe"),
      path.join(process.env["PROGRAMFILES(X86)"]||"","Microsoft/Edge/Application/msedge.exe"),
      path.join(process.env.LOCALAPPDATA||"","Google/Chrome/Application/chrome.exe")].find(s=>s&&fs.existsSync(s));
    ensure(executablePath,"Instale o Chrome ou o Edge para conectar.");
    this.status="starting";
    this.clearSession();
    this.number=null;
    const client=this.client=new Client({
      authStrategy:new LocalAuth({dataPath:this.folder}),webVersionCache:{type:"none"},
      puppeteer:{executablePath,headless:true,pipe:true,timeout:65000},qrMaxRetries:6,authTimeoutMs:75000,
      deviceName:"Listas de empresas",browserName:"Chrome"
    });
    const update=(status)=>{
      if(this.client!==client)return;
      this.status=status;this.qr=null;this.epoch++;
    };
    client.on("qr",async raw=>{
      if(this.client!==client)return;
      this.remember(false);
      update("qr");
      const epoch=this.epoch;
      try{
        const image=await QR.toDataURL(raw,{width:320,margin:2,errorCorrectionLevel:"M"});
        if(this.client===client&&this.epoch===epoch)this.qr=image;
      }catch{this.failed(client);}
    });
    client.on("authenticated",()=>update("syncing"));
    client.on("ready",()=>{
      if(this.client!==client)return;
      this.number=client.info?.wid?.user||"";
      update(this.number?"ready":"error");
      this.remember(!!this.number);
      if(this.number)console.info(new Date().toISOString(),"WhatsApp conectado.");
    });
    client.on("auth_failure",()=>this.failed(client,"autenticação"));
    for(const event of ["message_create","message_edit","message_revoke_everyone","unread_count"]){
      client.on(event,()=>{if(this.client===client)this.changes++;});
    }
    client.on("disconnected",reason=>{
      // Uma tentativa anterior sem leitura do QR pode encerrar a sessão ao reabrir.
      if(reason==="LOGOUT"&&retry&&this.status==="starting")return this.reopen(client);
      this.failed(client,reason==="Max qrcode retries reached"?"QR expirado":"desconexão");
    });
    client.on("message",async msg=>{
      if(!direct(msg.from)||! /^(sair|pare|parar|stop|cancelar|remover|descadastrar)[.! ]*$/i.test(msg.body?.trim()))return;
      try{
        const phone=await contactPhone(client,msg.from);
        if(!phone)throw Error();
        this.queue.stop(phone);
      }catch{this.queue.pauseAll();}
    });
    client.initialize().catch(error=>{
      if(retry&&this.status==="starting"&&/detached Frame|Execution context was destroyed|Navigating frame was detached/i.test(error?.message||""))
        return this.reopen(client);
      this.failed(client,"inicialização");
    });
    const timeout=setTimeout(()=>{
      if(this.client===client&&["starting","syncing"].includes(this.status))this.failed(client,"tempo limite");
    },120000);
    timeout.unref();
    return this.summary();
  }
  async reopen(client){
    if(this.client!==client)return;
    const epoch=++this.epoch;
    this.client=null;this.qr=null;
    await client.destroy().catch(()=>{});
    // Aguarde o fechamento do Chrome e a limpeza da sessão inválida pelo LocalAuth.
    await new Promise(resolve=>setTimeout(resolve,1800));
    if(this.epoch!==epoch||this.status!=="starting")return;
    this.status="offline";
    try{this.start(false);}catch{this.status="error";this.queue.pauseAll();}
  }
  failed(client,stage="QR"){
    if(this.client!==client)return;
    this.clearSession();
    console.error(new Date().toISOString(),"Conexão interrompida durante",stage);
    this.status="error";this.qr=null;this.client=null;this.number=null;
    this.queue.pauseAll();client.destroy().catch(()=>{});
  }
  async suspend(){
    // Fechar o processo sem desvincular o aparelho. Desconectar continua fazendo logout.
    const client=this.client;
    this.queue.pauseAll();this.clearSession();
    this.client=null;this.qr=null;this.number=null;this.status="offline";this.epoch++;
    if(client)await client.destroy().catch(()=>{});
  }
  async disconnect(){
    this.remember(false);
    this.clearSession();
    const client=this.client;
    const ready=this.status==="ready";
    this.queue.pauseAll();
    this.client=null;this.qr=null;this.number=null;this.status="offline";this.epoch++;
    if(client){
      if(ready){
        try{await client.logout();}
        catch{await client.destroy().catch(()=>{});ensure(false,"Confira no celular e remova este aparelho em Dispositivos conectados.");}
      }else await client.destroy().catch(()=>{});
    }
    return this.summary();
  }
  online(){
    ensure(this.status==="ready"&&this.client,"Conecte o WhatsApp para continuar.");return this.client;
  }
  async chats(){
    const client=this.online(),chats=await client.getChats();
    ensure(client===this.client);
    const rows=chats.filter(c=>!c.isGroup&&direct(wid(c.id))).map(thread)
      .sort((a,b)=>b.time-a.time).slice(0,200).map(t=>({...t,closed:this.queue.info(this.number,t.id).closed>t.time*1000}));
    this.knownChats=new Set(rows.map(t=>t.id));
    return rows;
  }
  async open(phone){
    ensure(typeof phone==="string"&&/^[1-9]\d{7,14}$/.test(phone),"Confira o telefone com DDI e DDD.");
    const client=this.online();
    const resolved=wid(await client.getNumberId(phone));
    ensure(direct(resolved),"O WhatsApp não confirmou este número. Confira o telefone do lead.");
    const c=await client.getChatById(resolved);
    ensure(client===this.client&&!c?.isGroup&&(!c||direct(wid(c.id))),"Não foi possível abrir a conversa individual.");
    const row=c?thread(c):{id:resolved,name:"+"+phone,time:0,unread:0,last:"",mine:false};
    const canonical=resolved.endsWith("@c.us")?resolved.split("@")[0]:phone;
    if(!row.name||row.name===row.id.split("@")[0])row.name="+"+canonical;
    if(this.opened.size>=200)this.opened.delete(this.opened.keys().next().value);
    this.opened.set(row.id,canonical);
    return {...row,phone:canonical,closed:this.queue.info(this.number,row.id).closed>row.time*1000};
  }
  async avatar(id){
    const client=this.online();
    ensure(direct(id)&&(this.knownChats.has(id)||this.opened.has(id)));
    const image=await mediaFiles.avatar(client,id).catch(()=>null);
    ensure(client===this.client);
    return {image};
  }
  async attachment(id,messageId,audio){
    const client=this.online();
    const m=this.recentMedia.get(id)?.get(messageId);
    ensure(direct(id)&&m&&mediaFiles.audioType(m)===audio,"Mídia indisponível nesta conversa.");
    const data=await mediaFiles.download(m).catch(()=>null);
    ensure(client===this.client&&this.recentMedia.get(id)?.has(messageId));
    return audio?{audio:data}:{image:data};
  }
  picture(id,messageId){return this.attachment(id,messageId,false);}
  audio(id,messageId){return this.attachment(id,messageId,true);}
  async info(id){
    ensure(direct(id));
    const client=this.online();
    const phone=this.opened.get(id)||await contactPhone(client,id).catch(()=>"");
    ensure(client===this.client);
    return {...this.queue.info(this.number,id),phone};
  }
  async messages(id){
    ensure(direct(id));
    const client=this.online(),chat=await client.getChatById(id);
    if(!chat&&this.opened.has(id))return [];
    ensure(chat&&!chat.isGroup&&wid(chat.id)===id,"Abra novamente a conversa.");
    const messages=await chat.fetchMessages({limit:60});
    ensure(client===this.client);
    const files=new Map();
    const result=messages.map(m=>{
      const key=wid(m.id),kind=mediaFiles.kind(m),available=!!key&&mediaFiles.canLoad(m);
      const audio=available&&mediaFiles.audioType(m),image=available&&!audio;
      if(available)files.set(key,m);
      const doc=m.type==="document"&&!kind&&m.hasMedia;
      const text=doc?["Documento · "+String(m.rawData?.filename||"Arquivo").slice(0,180),m.body].filter(Boolean).join("\n"):
        m.type==="chat"?m.body:kind?(m.hasMedia&&m.body||""):(m.hasMedia?"[Mídia]":"[Mensagem do WhatsApp]");
      return {text,mine:m.fromMe,time:m.timestamp,id:key,image,audio,kind,duration:audio?Number(m.duration)||0:0};
    });
    this.recentMedia.delete(id);
    if(this.recentMedia.size>=6)this.recentMedia.delete(this.recentMedia.keys().next().value);
    this.recentMedia.set(id,files);
    return result;
  }
  async verifyChat(c,id){
    ensure(direct(id));
    const chat=await c.getChatById(id);
    ensure(c===this.client&&(chat?!chat.isGroup&&wid(chat.id)===id:this.opened.has(id)),"Abra a conversa novamente.");
  }
  async sendAttachment(id,upload,caption,check){
    const c=this.online();
    ensure(direct(id)&&(this.knownChats.has(id)||this.opened.has(id)||this.recentMedia.has(id)),"Abra a conversa novamente.");
    ensure(!this.uploading,"Aguarde o envio em andamento.");
    this.uploading=true;
    try{
      const {media,options}=await prepare(upload,caption);
      await this.verifyChat(c,id);
      await check();
      ensure(c===this.client&&this.status==="ready","A conexão mudou. Confira o destinatário.");
      const result=await c.sendMessage(id,media,{sendSeen:false,linkPreview:false,...options});
      ensure(result?.id,"Confirmação pendente. Confira a conversa antes de tentar de novo.");
      this.changes++;
      return {ok:true};
    }finally{this.uploading=false;}
  }
  async reply(id,text){
    ensure(typeof text==="string"&&text.trim()&&text.length<=3500);
    const c=this.online();
    await this.verifyChat(c,id);
    const m=await c.sendMessage(id,text.trim(),{sendSeen:false,linkPreview:false});
    ensure(m?.id,"O WhatsApp não confirmou o envio.");return {ok:true};
  }
  async send(phone,text,media,valid){
    const c=this.online();
    const dest=await c.getNumberId(phone);
    if(!direct(wid(dest)))return "invalid";
    if(!valid()||c!==this.client)return "skipped";
    const content=media?new MessageMedia(media.type,media.data,media.name):text;
    const response=await c.sendMessage(wid(dest),content,{
      sendSeen:false,linkPreview:false,...(media?{caption:text,sendMediaAsDocument:!media.type.startsWith("image/")}:{} )
    });
    if(!response?.id)throw Error();
    return "sent";
  }
}
async function contactPhone(client,id){
  const remote=id.endsWith("@lid")?(await client.getContactLidAndPhone([id]))[0]?.pn:id;
  const phone=remote?.split("@")[0]||"";
  return /^[1-9]\d{7,14}$/.test(phone)?phone:"";
}
module.exports={Channel,profilePath};
