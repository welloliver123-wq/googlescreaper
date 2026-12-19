"use strict";
const fs=require("node:fs");
const path=require("node:path");
const {Client,LocalAuth,MessageMedia}=require("whatsapp-web.js");
const QR=require("qrcode");
const {ensure}=require("./queue.cjs");
const direct=id=>typeof id==="string"&&/^\d+@(c\.us|lid)$/.test(id);
class Channel{
  constructor(folder,queue){this.folder=folder;this.queue=queue;this.status="offline";this.epoch=0;}
  summary(showQR=false){
    return {status:this.status,number:this.number||"",qr:showQR&&this.status==="qr"?this.qr:undefined};
  }
  start(){
    if(this.client||this.status==="starting")return this.summary(true);
    const executablePath=[process.env.CHROME_PATH,
      path.join(process.env.PROGRAMFILES||"","Google/Chrome/Application/chrome.exe"),
      path.join(process.env["PROGRAMFILES(X86)"]||"","Microsoft/Edge/Application/msedge.exe"),
      path.join(process.env.LOCALAPPDATA||"","Google/Chrome/Application/chrome.exe")].find(s=>s&&fs.existsSync(s));
    ensure(executablePath,"Instale o Chrome ou o Edge para conectar.");
    this.status="starting";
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
    });
    client.on("auth_failure",()=>this.failed(client));
    client.on("disconnected",()=>this.failed(client));
    client.on("message",async msg=>{
      if(!direct(msg.from)||! /^(sair|pare|parar|stop|cancelar|remover|descadastrar)[.! ]*$/i.test(msg.body?.trim()))return;
      try{
        const phone=await contactPhone(client,msg.from);
        if(!phone)throw Error();
        this.queue.stop(phone);
      }catch{this.queue.pauseAll();}
    });
    client.initialize().catch(()=>this.failed(client));
    const timeout=setTimeout(()=>{
      if(this.client===client&&["starting","syncing"].includes(this.status))this.failed(client);
    },120000);
    timeout.unref();
    return this.summary();
  }
  failed(client){
    if(this.client!==client)return;
    this.status="error";this.qr=null;this.client=null;this.number=null;
    this.queue.pauseAll();client.destroy().catch(()=>{});
  }
  async disconnect(){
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
    return (await this.online().getChats()).filter(c=>!c.isGroup&&direct(c.id._serialized))
      .map(c=>({id:c.id._serialized,name:c.name||c.id.user,unread:c.unreadCount||0,mine:!!c.lastMessage?.fromMe,
        last:c.lastMessage?.type==="chat"?c.lastMessage.body.slice(0,100):"",time:c.timestamp||0}))
      .sort((a,b)=>b.time-a.time).slice(0,200).map(t=>({...t,closed:this.queue.info(this.number,t.id).closed>t.time*1000}));
  }
  async info(id){
    ensure(direct(id));
    const client=this.online();
    const phone=await contactPhone(client,id).catch(()=>"");
    ensure(client===this.client);
    return {...this.queue.info(this.number,id),phone};
  }
  async messages(id){
    ensure(direct(id));
    const chat=await this.online().getChatById(id);
    return (await chat.fetchMessages({limit:60})).map(m=>({
      text:m.type==="chat"?m.body:(m.hasMedia?"[Mídia]":"[Mensagem do WhatsApp]"),
      mine:m.fromMe,time:m.timestamp,id:m.id._serialized
    }));
  }
  async reply(id,text){
    ensure(direct(id)&&typeof text==="string"&&text.trim()&&text.length<=3500);
    const c=this.online();
    const chat=await c.getChatById(id);
    ensure(!chat.isGroup&&chat.id?._serialized===id,"Abra uma conversa existente.");
    const m=await c.sendMessage(id,text.trim(),{sendSeen:false,linkPreview:false});
    ensure(m?.id,"O WhatsApp não confirmou o envio.");return {ok:true};
  }
  async send(phone,text,media,valid){
    const c=this.online();
    const dest=await c.getNumberId(phone);
    if(!dest||!direct(dest._serialized))return "invalid";
    if(!valid()||c!==this.client)return "skipped";
    const content=media?new MessageMedia(media.type,media.data,media.name):text;
    const response=await c.sendMessage(dest._serialized,content,{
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
module.exports={Channel};
