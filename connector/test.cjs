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
test("Agenda, intervalos, lote manual, opt-out e registro de envio",async()=>{
  const io=mock(),q=new Queue(":memory:"),start=Date.now()+60000;
  const {id}=q.save({...config(),start},true,"conta");
  await q.tick(io,start-1);assert.equal(io.sent.length,0);
  await q.tick(io,start);await q.tick(io,start+59999);assert.deepEqual(io.sent,["Oi Sol"]);
  assert.equal(io.receipts.length,0);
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
test("Reabrir o conector só retoma um perfil vinculado, respeitando Desconectar",async t=>{
  const {Channel}=require("./whatsapp.cjs"),fs=require("node:fs"),p=require("node:path");
  const wa=new Channel(null,new Queue(":memory:"));
  const folder=fs.mkdtempSync(p.join(require("node:os").tmpdir(),"listas-local-"));
  t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
  wa.folder=folder;wa.client=null;
  let starts=0;wa.start=()=>{starts++;};
  fs.mkdirSync(p.join(folder,"session","Default","IndexedDB"),{recursive:true});
  wa.restore();assert.equal(starts,0);
  wa.remember(true);wa.restore();assert.equal(starts,1);
  await wa.disconnect();wa.restore();assert.equal(starts,1);
});

const {book,history}=require("./book.cjs");
const dispatch=require("./operations.cjs");
test("Listas por conta, telefones com DDI, duplicatas, descadastro e arquivamento reversível",()=>{
  const q=new Queue(":memory:"),other=new Queue(":memory:");
  const manage=(action,p)=>book(q,{op:"manageList",action,...p});
  const first=manage("new",{title:"Comércio",people:[{phone:"(11) 90000-0000"},{phone:"+5511900000000"},{phone:"+351 211222333"},{name:"Café",address:"Centro"}]});
  const {id}=first;
  assert.equal(first.skipped,1);assert.equal(first.total,3);
  assert.throws(()=>manage("new",{title:"COMERCIO"}),/existe/);
  assert.throws(()=>book(other,{op:"contacts",id}),/encontrada/);
  q.stop("5511900000000");
  const {people}=book(q,{op:"contacts",id});
  assert.equal(people[0].blocked,true);assert.equal(people[1].phone,"351211222333");assert.equal(people[2].phone,"");
  manage("rename",{id,title:"Oficinas",revision:1});
  assert.throws(()=>manage("add",{id,revision:1}),/mudou/);
  manage("archive",{id,revision:2});
  assert.throws(()=>manage("add",{id,revision:3}),/Restaure/);
  manage("restore",{id,revision:3});
  assert.equal(manage("remove",{id,revision:4,contacts:[people[0].id]}).total,2);
  assert.equal(book(q,{op:"lists"})[0].title,"Oficinas");
  assert.equal(book(q,{op:"lists"})[0].archived,0);
});
test("O CRM só registra tentativas da plataforma e preserva o texto de cada destinatário",async()=>{
  const q=new Queue(":memory:"),io=mock(),cfg=config();
  const old=q.save({...cfg,title:"Rascunho"},false);
  const {id}=q.save({...cfg,batch:3},true,"conta"),now=Date.now()+1000;
  assert.equal(history(q,{}).count,0);
  q.stop(cfg.people[1].phone);
  await q.tick(io,now);
  await q.tick(io,now+70000);
  io.send=async()=>{throw Error("interrompido")};
  await q.tick(io,now+71000);
  const h=history(q,{});
  assert.deepEqual(h.totals,{sent:1,unknown:1,other:1});
  assert.equal(h.campaigns.length,1);
  assert.equal(history(q,{id:old.id}).count,0);
  assert.equal(history(q,{query:"(11) 90000-0000"}).count,1);
  assert.equal(history(q,{query:"lua",status:"other"}).rows[0].status,"blocked");
  const sent=history(q,{status:"sent"}).rows[0];
  assert.equal(sent.text,io.sent[0]);assert.equal(sent.text,"Oi Sol");
  assert.equal(history(q,{op:"entry",id,index:sent.index,ref:sent.ref}).text,sent.text);
  assert.throws(()=>history(q,{op:"entry",id,index:2,ref:sent.ref}));
  assert.equal(history(new Queue(":memory:"),{}).count,0);
  const line=q.get(id).log[0];
  delete line.finished;line.time=Date.parse("2026-05-05T01:00:00Z");
  assert.equal(history(q,{from:"2026-05-04",to:"2026-05-04",status:"sent"}).count,1);
});
test("Conector desativa atendimento, protege a ativação e mantém listas sem WhatsApp",async()=>{
  const a={queue:new Queue(":memory:"),wa:{status:"offline"}};
  const call=(op,args)=>dispatch({},{op,...args},a,async()=>true);
  for(const op of ["chats","reply","note","open","messages","attachment","audio","avatar","picture","chatInfo"])await assert.rejects(call(op),/indisponível/);
  await call("manageList",{action:"new",title:"Clientes"});
  assert.equal((await call("lists")).length,1);
  await assert.rejects(call("activate",{data:config()}));
  a.wa={status:"ready",number:"conta"};
  await assert.rejects(call("activate",{data:config(),sender:"outra"}));
  await assert.rejects(call("activate",{data:{...config(),consent:false},sender:"conta"}),/autorização/);
  const {id}=await call("activate",{data:{...config(),create:true},sender:"conta"});
  const saved=a.queue.get(id);
  assert.equal(saved.create,false);assert.equal(saved.stage,"");assert.deepEqual(saved.tags,[]);
});
