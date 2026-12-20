"use strict";
const QR=require("qrcode");
const {ensure}=require("../queue.cjs");

// As chaves do dispositivo ficam somente no SQLite em memória de um vínculo.
// Não registrar eventos do protocolo, credenciais, números, mensagens ou QR.
const silent={level:"silent",child(){return this;},debug(){},trace(){},info(){},warn(){},error(){},fatal(){}};
const library=()=>import("@whiskeysockets/baileys");
const phone=jid=>typeof jid==="string"&&jid.match(/^([1-9]\d{7,14})(?::\d+)?@s\.whatsapp\.net$/)?.[1];
const direct=jid=>!!phone(jid)||typeof jid==="string"&&/^\d+(?::\d+)?@lid$/.test(jid);

function content(text,media){
  if(!media)return {text,linkPreview:null};
  const data=Buffer.from(media.data,"base64");
  const type=media.type.startsWith("image/")?"image":"document";
  return {[type]:data,mimetype:media.type,fileName:media.name,caption:text};
}
async function bounded(work,ms){
  let timer;
  try{
    return await Promise.race([work,new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error("Tempo esgotado.")),ms);
    })]);
  }finally{clearTimeout(timer);}
}
class SocketChannel{
  constructor(queue,load=library){
    this.queue=queue;this.load=load;this.status="offline";this.warning=false;
    this.client=null;this.qr=null;this.number="";this.session=null;
  }
  summary(showQR=false){
    return {status:this.status,temporary:true,warning:this.warning,number:this.number,changes:0,
      qr:showQR&&this.status==="qr"?this.qr:undefined};
  }
  start(){
    if(this.session)return this.summary(true);
    const s=this.session={generation:0,restarted:false};
    this.status="starting";
    this.open(s).catch(()=>this.fail(s));
    return this.summary();
  }
  async open(s){
    const lib=s.lib=await this.load();
    if(this.session!==s)return;
    s.auth=await lib.useSqliteAuthState({dbPath:":memory:",driver:"node:sqlite"});
    if(this.session!==s){s.auth.close();return;}
    this.attach(s);
  }
  attach(s){
    const socket=this.client=s.lib.makeWASocket({
      auth:s.auth.state,logger:silent,markOnlineOnConnect:false,
      syncFullHistory:false,shouldSyncHistoryMessage:()=>false,fireInitQueries:false,
      autoImportGroupHistory:false,emitOwnEvents:false,enableRecentMessageCache:false,
      getMessage:async()=>undefined,connectTimeoutMs:30000,defaultQueryTimeoutMs:20000,
      shouldIgnoreJid:jid=>!direct(jid)
    });
    const live=()=>this.session===s&&this.client===socket;
    socket.ev.on("creds.update",()=>{
      if(live())s.auth.saveCreds().catch(()=>{if(live())this.fail(s);});
    });
    socket.ev.on("connection.update",update=>{
      if(!live())return;
      if(update.connection==="close"){
        const reason=update.lastDisconnect?.error?.output?.statusCode;
        // Única reabertura permitida, exigida pelo protocolo logo após ler o QR.
        if(reason===s.lib.DisconnectReason.restartRequired&&!s.restarted&&s.auth.state.creds.me?.id){
          this.client=null;this.qr=null;s.generation++;s.restarted=true;this.status="syncing";
          try{this.attach(s);}catch{this.fail(s);}
        }else this.fail(s,reason===s.lib.DisconnectReason.loggedOut);
      }else if(update.connection==="open"){
        this.number=phone(socket.user?.id);
        if(!this.number)return this.fail(s);
        s.generation++;this.status="ready";this.qr=null;this.warning=false;
      }else if(update.isNewLogin){
        s.generation++;this.status="syncing";this.qr=null;
      }else if(update.qr&&this.status!=="ready"){
        const generation=++s.generation;
        this.qr=null;this.status="qr";
        QR.toDataURL(update.qr,{width:320,margin:2,errorCorrectionLevel:"M"}).then(url=>{
          if(live()&&generation===s.generation)this.qr=url;
        }).catch(()=>{if(live())this.fail(s);});
      }
    });
    socket.ev.on("messages.upsert",({messages,type})=>{
      if(!live()||type!=="notify")return;
      for(const {key,message} of messages){
        if(key?.fromMe||!direct(key?.remoteJid))continue;
        const text=message?.conversation||message?.extendedTextMessage?.text;
        if(typeof text!=="string"||!/^(sair|pare|parar|stop|cancelar|remover|descadastrar)[.! ]*$/i.test(text.trim()))continue;
        this.stop(socket,key,live).catch(()=>{if(live())this.queue.pauseAll();});
      }
    });
  }
  async stop(socket,key,live){
    const n=phone(key.remoteJid)||phone(key.remoteJidAlt)||
      phone(await socket.signalRepository.lidMapping.getPNForLID(key.remoteJid));
    if(!live())return;
    if(!n)this.queue.pauseAll();
    else this.queue.stop(n);
  }
  fail(s,loggedOut=false){
    if(this.session!==s)return;
    if(!loggedOut&&s.auth?.state.creds.me)this.warning=true;
    void this.release("error",false);
  }
  async release(status,logout){
    const s=this.session,socket=this.client;
    this.session=null;this.client=null;this.status=status;
    this.qr=null;this.number="";this.queue.pauseAll();
    if(!s)return;
    try{
      if(logout&&s.auth?.state.creds.me){
        if(!socket)throw Error("Vínculo interrompido.");
        await bounded(socket.logout(),10000);
      }
    }catch{this.warning=true;}
    finally{
      try{if(socket)await bounded(socket.end(undefined),3000);}catch{this.warning=true;}
      s.auth?.close();
    }
  }
  async disconnect(){
    await this.release("offline",true);
    return this.summary();
  }
  async send(number,text,media,valid){
    const socket=this.client,s=this.session;
    ensure(this.status==="ready"&&socket&&s);
    const matches=await socket.onWhatsApp(number);
    if(!Array.isArray(matches))throw Error("Consulta sem resposta.");
    const [to]=matches;
    if(!to?.exists||!phone(to.jid))return "invalid";
    if(this.client!==socket||this.status!=="ready"||!valid())return "skipped";
    // A geração de um ID local não confirma que o servidor aceitou a mensagem.
    const messageId=s.lib.generateMessageIDV2(socket.user.id);
    const ack=socket.waitForMessage(messageId,45000).catch(()=>null);
    const sent=await bounded(socket.sendMessage(to.jid,content(text,media),{messageId}),45000);
    const frame=await ack;
    if(sent?.key?.id!==messageId||frame?.tag!=="ack"||frame.attrs?.class!=="message"||
      frame.attrs.id!==messageId||frame.attrs.error)throw Error("Envio sem confirmação.");
    return "sent";
  }
}
module.exports={SocketChannel};
