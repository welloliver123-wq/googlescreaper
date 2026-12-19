"use strict";
const {ensure}=require("./queue.cjs");
module.exports=async function operation(req,p,a,remote){
  const {wa,queue}=a;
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
};
