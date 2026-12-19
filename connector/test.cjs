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
