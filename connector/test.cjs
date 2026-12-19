const {test}=require("node:test");
const assert=require("node:assert/strict");
const {Queue,hours,personalize}=require("./queue.cjs");
const config=()=>({
  title:"Agenda de teste",sender:"conta",delay:60,batch:2,consent:true,messages:["Oi {{primeiro_nome_lead}}","Olá {{empresa}}"],
  tags:["Demonstração"],stage:"contact",people:["Sol Lima","Lua","Ar"].map((name,i)=>({phone:"551190000000"+i,name,company:name}))
});
const mock=()=>({
  sent:[],receipts:[],sender:()=>"conta",check:async()=>true,
  async send(phone,text){this.sent.push(text);return "sent";},
  async receipt(r){this.receipts.push(r);}
});
test("Exige confirmação, remetente correto, intervalo e telefones distintos",()=>{
  const q=new Queue(":memory:"),cfg=config();
  for(const extra of [{consent:false},{delay:0},{sender:"outro"},{people:[cfg.people[0],cfg.people[0]]}])
    assert.throws(()=>q.save({...cfg,...extra},true,"conta"));
  assert.equal(personalize(cfg.messages[0],cfg.people[0]),"Oi Sol");
  assert.equal(hours({business:true},Date.parse("2026-12-18T11:59:00Z")),false);
  assert.equal(hours({business:true},Date.parse("2026-12-18T12:00:00Z")),true);
  assert.equal(hours({weekdays:true},Date.parse("2026-12-19T13:00:00Z")),false);
});
test("Agenda, intervalos, lote manual, opt-out e ação no CRM",async()=>{
  const io=mock(),q=new Queue(":memory:"),start=Date.now()+60000;
  const {id}=q.save({...config(),start},true,"conta");
  await q.tick(io,start-1);assert.equal(io.sent.length,0);
  await q.tick(io,start);await q.tick(io,start+59999);assert.deepEqual(io.sent,["Oi Sol"]);
  assert.equal(io.receipts.length,1);
  await q.tick(io,start+60000);assert.equal(q.get(id).status,"batch");
  await q.tick(io,start+120000);assert.deepEqual(io.sent,["Oi Sol","Olá Lua"]);
  q.stop(config().people[2].phone);
  q.control(id,"resume","conta");
  await q.tick(io,start+120000);await q.tick(io,start+121000);
  assert.equal(q.get(id).status,"done");assert.equal(q.get(id).log[2].status,"blocked");assert.equal(io.sent.length,2);
});
test("Pausa e cancelamento impedem novos envios, falha ambígua não se repete",async()=>{
  const io=mock(),q=new Queue(":memory:"),{id}=q.save(config(),true,"conta");
  q.control(id,"pause");await q.tick(io);assert.equal(io.sent.length,0);
  q.control(id,"resume","conta");io.send=async()=>{throw Error()};
  await q.tick(io);assert.equal(q.get(id).log[0].status,"unknown");assert.equal(q.get(id).status,"paused");
  q.control(id,"cancel");await q.tick(io,Date.now()+120000);assert.equal(q.get(id).log.length,1);
});
test("Notas, encerramento e respostas ficam separados por número e conversa",()=>{
  const q=new Queue(":memory:"),id="101@lid";
  assert.equal(q.annotate("a",id,"note","Privada").notes[0].text,"Privada");
  assert.ok(q.annotate("a",id,"finish").closed);
  assert.deepEqual(q.info("b",id),{notes:[],closed:0});
  assert.deepEqual(q.info("a","102@lid").notes,[]);
  assert.equal(q.annotate("a",id,"reopen").closed,0);
  assert.equal(q.info("a",id).notes.length,1);
  const [item]=q.snippets("a","Olá");
  assert.deepEqual(q.snippets("b",undefined,item.id),[]);
  assert.equal(q.snippets("a")[0].body,"Olá");
  assert.deepEqual(q.snippets("a",undefined,item.id),[]);
  assert.throws(()=>q.annotate("a","30@g.us","note","nota"));
});
test("Identificador local usa pn no WhatsApp Web e não confunde o LID com um telefone",async()=>{
  const {Channel}=require("./whatsapp.cjs");
  const wa=new Channel(null,new Queue(":memory:"));
  wa.number="a";wa.status="ready";wa.client={getContactLidAndPhone:async()=>[{lid:"101@lid",pn:"5511900000000@c.us"}]};
  assert.equal((await wa.info("101@lid")).phone,"5511900000000");
  wa.client.getContactLidAndPhone=async()=>[];
  assert.equal((await wa.info("101@lid")).phone,"");
  assert.equal((await wa.info("5511900000001@c.us")).phone,"5511900000001");
});
test("No Windows o perfil do Chrome usa um caminho curto e separado por usuário",()=>{
  const {profilePath}=require("./whatsapp.cjs"),path=require("node:path");
  const user="00000000-0000-0000-0000-000000000001",other=user.replace(/1$/,"2");
  const base=path.resolve("p".repeat(135),user),root=path.resolve("test-local");
  const profile=profilePath(base,user,root,"win32");
  assert.equal(profile,path.join(root,"ListasEmpresas","WhatsApp",user));
  assert.notEqual(profile,profilePath(base,other,root,"win32"));
  assert.throws(()=>profilePath(base,"../teste",root,"win32"));
  assert.equal(profilePath(base,user,root,"linux"),path.join(base,"profile"));
});
test("Cancelar a conexão durante uma nova tentativa impede reabertura",async()=>{
  const {Channel}=require("./whatsapp.cjs");
  const wa=new Channel(null,new Queue(":memory:"));
  wa.status="starting";wa.client={destroy:async()=>{}};
  let count=0;wa.start=()=>{count++;};
  const pending=wa.reopen(wa.client);
  await wa.disconnect();await pending;
  assert.equal(count,0);assert.equal(wa.status,"offline");
});
test("Abrir o telefone do lead resolve a conversa correta sem enviar nada",async()=>{
  const {Channel}=require("./whatsapp.cjs");
  const wa=new Channel(null,new Queue(":memory:"));let sent=0;
  wa.number="a";wa.status="ready";
  wa.client={getNumberId:async number=>({$1:number+"@c.us"}),
    getChatById:async()=>({id:{_serialized:"123@lid"},name:"Empresa",timestamp:100}),
    sendMessage:async()=>sent++};
  const row=await wa.open("5511911111111");
  assert.equal(row.id,"123@lid");assert.equal((await wa.info(row.id)).phone,"5511911111111");
  wa.client.getChatById=async()=>undefined;
  const fresh=await wa.open("5511922222222");
  assert.deepEqual(await wa.messages(fresh.id),[]);
  await assert.rejects(wa.open("12@g.us"));
  wa.client.getNumberId=async()=>null;
  await assert.rejects(wa.open("5511933333333"));
  assert.equal(sent,0);
});
test("Imagem sob demanda só na conversa de origem, sem códigos de mídia nem imagens de visualização única",async()=>{
  const {Channel}=require("./whatsapp.cjs"),{Readable}=require("node:stream");
  const wa=new Channel(null,new Queue(":memory:"));
  const png=require("node:fs").readFileSync(require("node:path").join(__dirname,"../frontend/img/logo.png"));
  let reads=0;
  const m={type:"image",id:{_serialized:"a"},body:"Foto com legenda",hasMedia:true,
    downloadMediaStream:async()=>{reads++;return {stream:Readable.from([png])};}};
  const restricted={...m,id:{_serialized:"b"},rawData:{isViewOnce:true}};
  wa.number="a";wa.status="ready";
  wa.client={getChatById:async id=>({id:{_serialized:id},fetchMessages:async()=>[m,restricted]})};
  const result=await wa.messages("101@lid");
  assert.equal(result[0].text,"Foto com legenda");assert.equal(result[0].image,true);
  assert.equal(result[1].image,false);assert.equal(reads,0);
  await assert.rejects(wa.picture("101@lid","b"));
  await assert.rejects(wa.picture("102@lid","a"));
  assert.match((await wa.picture("101@lid","a")).image,/^data:image\/png;base64,/);
  assert.equal(reads,1);
  wa.clearSession();
  await assert.rejects(wa.picture("101@lid","a"));
});
test("Avatar só de contato visível, com URL da rede do WhatsApp e formato de imagem permitido",async t=>{
  const {Channel}=require("./whatsapp.cjs");
  const wa=new Channel(null,new Queue(":memory:"));
  wa.number="a";wa.status="ready";const id="111@lid";
  let url="https://other.example/image",calls=0;
  wa.client={getChats:async()=>[{id:{_serialized:id},name:"Teste"}],getProfilePicUrl:async()=>url};
  t.mock.method(global,"fetch",async(u,options)=>{
    calls++;assert.equal(options.redirect,"error");
    return new Response(calls===1?require("node:fs").readFileSync(require("node:path").join(__dirname,"../frontend/img/logo.png")):"<svg onload='test'/>");
  });
  await assert.rejects(wa.avatar(id));
  await wa.chats();
  for(url of ["https://other.example/image","https://pps.whatsapp.net.other.example/img","http://pps.whatsapp.net/test","https://127.0.0.1/abc"]){
    assert.equal((await wa.avatar(id)).image,null);
  }
  assert.equal(calls,0);url="https://pps.whatsapp.net/test";
  assert.match((await wa.avatar(id)).image,/^data:image\/png;base64,/);
  assert.equal((await wa.avatar(id)).image,null);
});
test("Voz e áudio carregam ao clicar, respeitam a origem e o limite e não abrem visualização única",async()=>{
  const {Channel}=require("./whatsapp.cjs"),{Readable}=require("node:stream");
  const wa=new Channel(null,new Queue(":memory:"));let reads=0;
  const voice={type:"ptt",hasMedia:true,duration:"16",id:{_serialized:"voice"},downloadMediaStream:async()=>{
    reads++;return {stream:Readable.from([Buffer.from("OggS"),Buffer.alloc(128)])};
  }};
  const audio={...voice,type:"audio",id:{_serialized:"audio"},downloadMediaStream:async()=>({stream:Readable.from([Buffer.from("ID3"),Buffer.alloc(80)])})};
  const rows=[voice,audio,{...voice,id:{_serialized:"restricted"},rawData:{isViewOnce:true}},
    {...audio,id:{_serialized:"huge"},rawData:{size:17*1024*1024}}];
  wa.number="a";wa.status="ready";
  wa.client={getChatById:async id=>({id:{_serialized:id},fetchMessages:async()=>rows})};
  const [v,a,restricted,huge]=await wa.messages("1@lid");
  assert.equal(reads,0);assert.equal(v.duration,16);assert.equal(v.audio,true);assert.equal(v.image,false);
  assert.equal(a.kind,"Áudio");assert.equal(restricted.audio,false);assert.equal(huge.audio,false);
  await assert.rejects(wa.audio("2@lid","voice"));
  await assert.rejects(wa.picture("1@lid","voice"));
  await assert.rejects(wa.audio("1@lid","restricted"));
  assert.match((await wa.audio("1@lid","voice")).audio,/^data:audio\/ogg;base64,/);
  assert.match((await wa.audio("1@lid","audio")).audio,/^data:audio\/mpeg;base64,/);
  assert.equal(reads,1);
});

function demoChat(){
  const {Channel}=require("./whatsapp.cjs");
  const wa=new Channel(null,new Queue(":memory:")),calls=[];
  wa.status="ready";wa.number="conta";wa.knownChats.add("1@lid");
  wa.client={
    getChatById:async id=>({id:{_serialized:id}}),
    sendMessage:async(...args)=>{calls.push(args);return {id:"ok"};}
  };
  return {wa,calls};
}
test("Anexos exigem conversa individual, autorização atual e formato permitido",async()=>{
  const {wa,calls}=demoChat(),ok=async()=>{};
  const file={kind:"document",name:"guia.pdf",data:Buffer.from("%PDF-1.7\n").toString("base64")};
  const send=(upload,check=ok)=>wa.sendAttachment("1@lid",upload,"  Receba o guia  ",check);
  await assert.rejects(wa.sendAttachment("1@g.us",file,"",ok));
  await assert.rejects(wa.sendAttachment("2@lid",file,"",ok));
  for(const change of [{name:"x.exe"},{name:"../guia.pdf"},{name:"foto.png",kind:"image"},
    {kind:"image"},{data:""},{data:"%%%"},{data:"a".repeat(14000000)}])
    await assert.rejects(send({...file,...change}));
  await assert.rejects(send(file,async()=>{throw Error("sem permissão");}));
  assert.equal(calls.length,0);
  assert.deepEqual(await send(file),{ok:true});
  assert.equal(calls[0][0],"1@lid");assert.equal(calls[0][1].mimetype,"application/pdf");
  assert.equal(calls[0][1].filename,"guia.pdf");assert.equal(calls[0][2].sendMediaAsDocument,true);
  assert.equal(calls[0][2].caption,"Receba o guia");
  const png=require("node:fs").readFileSync(require("node:path").join(__dirname,"../frontend/img/logo.png"));
  await send({kind:"image",name:"foto.PNG",data:png.toString("base64")});
  assert.equal(calls[1][1].mimetype,"image/png");assert.equal(calls[1][2].sendMediaAsDocument,false);
  await assert.rejects(send(file,async()=>{wa.client=null;}));
  assert.equal(calls.length,2);
});
test("Bloqueia envio duplicado enquanto um anexo está em andamento",async()=>{
  const {wa,calls}=demoChat();
  const file={kind:"document",name:"texto.txt",data:"T2k="};
  const first=wa.sendAttachment("1@lid",file,"",async()=>{});
  await assert.rejects(wa.sendAttachment("1@lid",file,"",async()=>{}),/andamento/);
  await first;
  assert.equal(calls.length,1);
});
test("Converte gravação WebM em voz Ogg Opus e rejeita áudio inválido",async t=>{
  const {wa,calls}=demoChat();
  const send=data=>wa.sendAttachment("1@lid",{kind:"voice",data:data.toString("base64")},"",async()=>{});
  await assert.rejects(send(Buffer.from("arquivo estranho")));assert.equal(calls.length,0);
  const exe=require("./outgoing.cjs").ffmpeg();
  if(!exe)return t.skip("FFmpeg ausente");
  const demo=require("node:child_process").execFileSync(exe,["-loglevel","error","-f","lavfi","-i",
    "sine=duration=1","-c:a","libopus","-f","webm","pipe:1"],{windowsHide:true});
  await send(demo);
  const [,voice,options]=calls[0],bytes=Buffer.from(voice.data,"base64");
  assert.equal(voice.mimetype,"audio/ogg; codecs=opus");assert.equal(options.sendAudioAsVoice,true);
  assert.equal(bytes.toString("ascii",0,4),"OggS");assert.ok(bytes.includes("OpusHead"));
});
test("Reabrir o conector só retoma um perfil vinculado, respeitando Desconectar",async t=>{
  const {wa}=demoChat(),fs=require("node:fs"),p=require("node:path");
  const folder=fs.mkdtempSync(p.join(require("node:os").tmpdir(),"listas-local-"));
  t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
  wa.folder=folder;wa.client=null;
  let starts=0;wa.start=()=>{starts++;};
  fs.mkdirSync(p.join(folder,"session","Default","IndexedDB"),{recursive:true});
  wa.restore();assert.equal(starts,0);
  wa.remember(true);wa.restore();assert.equal(starts,1);
  await wa.disconnect();wa.restore();assert.equal(starts,1);
});
