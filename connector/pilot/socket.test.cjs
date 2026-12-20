"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {EventEmitter,once}=require("node:events");
const {setImmediate:next}=require("node:timers/promises");
const {SocketChannel}=require("./socket.cjs");
const {channelFactory}=require("../hosted.cjs");
const {Queue}=require("../queue.cjs");
const {randomUUID}=require("node:crypto");
const sender="5500000000001",number="5500000000002",jid=number+"@s.whatsapp.net";
async function fake(t){
  const b=await import("@whiskeysockets/baileys");
  const queue=new Queue(":memory:"),sockets=[],created=new EventEmitter();
  let closes=0;
  const lib={...b,
    useSqliteAuthState:async options=>{
      assert.deepEqual(options,{driver:"node:sqlite",dbPath:":memory:"});
      const a=await b.useSqliteAuthState(options);
      return {...a,close:()=>{a.close();closes++;}};
    },
    makeWASocket:options=>{
      const sock={ev:new EventEmitter(),options,logouts:0,sent:[],
        onWhatsApp:async n=>[{jid:n+"@s.whatsapp.net",exists:true}],
        waitForMessage:async id=>({tag:"ack",attrs:{class:"message",id}}),
        sendMessage:async (dest,data,{messageId})=>{sock.sent.push({dest,data});return {key:{id:messageId}};},
        end:async()=>{},logout:async()=>{sock.logouts++;},
        change:patch=>sock.ev.emit("connection.update",patch),
        login:()=>{sock.user=options.auth.creds.me={id:sender+":2@s.whatsapp.net"};}
      };
      sockets.push(sock);created.emit("socket");return sock;
    }
  };
  const wa=new SocketChannel(queue,async()=>lib);
  const open=async()=>{
    const ready=once(created,"socket");
    assert.equal(wa.start().status,"starting");await ready;
    return sockets.at(-1);
  };
  t.after(async()=>{await wa.disconnect();queue.db.close();});
  const sock=await open();
  return {sock,wa,queue,sockets,open,closes:()=>closes};
}
test("O contêiner seleciona o motor leve sem carregar o Chrome",()=>{
  assert.ok(channelFactory("socket")("",{}) instanceof SocketChannel);
  assert.throws(()=>channelFactory("outro"));
  assert.equal(Object.keys(require.cache).some(p=>p.includes("whatsapp-web.js")),false);
});
test("Após ler o QR a reabertura usa só o vínculo atual e ao encerrar elimina a sessão",async t=>{
  const {wa,sock,sockets,open,closes}=await fake(t);
  assert.equal(sock.options.shouldSyncHistoryMessage({}),false);
  assert.equal(sock.options.markOnlineOnConnect,false);
  sock.change({qr:randomUUID()});
  assert.equal(wa.summary().qr,undefined);
  sock.login();sock.change({isNewLogin:true});sock.change({connection:"close",lastDisconnect:{error:{output:{statusCode:515}}}});
  assert.equal(wa.status,"syncing");assert.equal(sockets.length,2);
  const live=sockets[1];
  assert.equal(live.options.auth,sock.options.auth);
  live.login();live.change({connection:"open"});
  sock.change({connection:"close"});await next();
  assert.equal(wa.summary(true).qr,undefined);assert.equal(wa.number,sender);
  await wa.disconnect();
  assert.equal(wa.session,null);assert.equal(wa.client,null);assert.equal(live.logouts,1);assert.equal(closes(),1);
  const fresh=await open();
  assert.notEqual(fresh.options.auth,sock.options.auth);
  assert.equal(fresh.options.auth.creds.me,undefined);
  live.change({connection:"open"});assert.equal(wa.status,"starting");
});
test("Bloqueios valem para mensagens individuais em tempo real, inclusive com LID",async t=>{
  const {wa,sock,queue}=await fake(t);
  sock.login();sock.change({connection:"open"});
  const report=(key,type="notify")=>sock.ev.emit("messages.upsert",{type,messages:[{key,message:{conversation:" Pare! "}}]});
  report({remoteJid:jid,fromMe:true});report({remoteJid:jid},"append");report({remoteJid:"123@g.us",remoteJidAlt:jid});
  assert.equal(queue.blocked(number),false);
  report({remoteJid:"123@lid",remoteJidAlt:jid});
  assert.equal(queue.blocked(number),true);
  await wa.disconnect();
  report({remoteJid:sender+"@s.whatsapp.net"});assert.equal(queue.blocked(sender),false);
});
test("Só registra envio com confirmação do servidor e autorização ainda válida",async t=>{
  const {wa,sock,queue}=await fake(t);
  sock.login();sock.change({connection:"open"});
  assert.equal(await wa.send(number,"teste",null,()=>false),"skipped");
  assert.equal(sock.sent.length,0);
  assert.equal(await wa.send(number,"teste",null,()=>true),"sent");
  assert.deepEqual(sock.sent[0],{dest:jid,data:{text:"teste",linkPreview:null}});
  const image={type:"image/png",name:"teste.png",data:"YWJj"};
  assert.equal(await wa.send(number,"foto",image,()=>true),"sent");
  assert.equal(sock.sent[1].data.image.toString(),"abc");
  sock.waitForMessage=async id=>({tag:"ack",attrs:{id,class:"message",error:"403"}});
  await assert.rejects(wa.send(number,"teste",null,()=>true));
  sock.waitForMessage=async()=>null;
  const {id}=queue.save({title:"Piloto",stage:"",tags:[],consent:true,messages:["Teste"],sender,
    people:[{name:"Teste",company:"",phone:number}],delay:60,batch:1},true,sender);
  const io={sender:()=>wa.number,check:async()=>true,send:(...args)=>wa.send(...args)};
  await queue.tick(io);await queue.tick(io,Date.now()+90000);
  assert.equal(queue.get(id).status,"paused");assert.equal(queue.get(id).log[0].status,"unknown");
  assert.equal(sock.sent.length,4);
});
test("Falha ao desvincular pede conferência no celular e não guarda a conta",async t=>{
  const {wa,sock,closes}=await fake(t);
  sock.login();sock.change({connection:"open"});
  sock.logout=async()=>{throw Error("rede");};
  assert.equal((await wa.disconnect()).warning,true);assert.equal(closes(),1);
  assert.equal(wa.number,"");assert.equal(wa.client,null);assert.equal(wa.session,null);
});
