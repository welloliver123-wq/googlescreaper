"use strict";
const {ensure}=require("./queue.cjs");
const {book,history}=require("./book.cjs");
// O perfil vem exclusivamente da sessão validada pelo servidor.
module.exports=async function operation(req,p,a,remote){
  const {wa,queue}=a;
  switch(p.op){
    case "status":return wa.summary(p.qr===true);
    case "connect":return wa.start();
    case "disconnect":return wa.disconnect();
    case "lists":case "contacts":case "manageList":return book(queue,p);
    case "history":case "entry":return history(queue,p);
    case "list":return queue.list();
    case "get":return queue.get(p.id);
    case "draft":case "activate":{
      if(p.op==="activate"){
        await remote("check",{key:a.key});
        ensure(wa.status==="ready"&&wa.number===p.sender,"Confira o WhatsApp conectado.");
      }
      return queue.save({...p.data,stage:"",tags:[],create:false},p.op==="activate",wa.number);
    }
    case "pause":case "cancel":case "resume":return queue.control(p.id,p.op,wa.number);
    default:ensure(false,"Operação indisponível. Atualize a página.");
  }
};
