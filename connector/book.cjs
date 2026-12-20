"use strict";
const {randomUUID}=require("node:crypto");
const {personalize,ensure}=require("./queue.cjs");
const clean=(s,n=180)=>typeof s==="string"?s.trim().slice(0,n):"";
const norm=s=>s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
const day=new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Sao_Paulo"});
function number(raw){
  let s=clean(raw,45).replace(/^'/,"");
  if(!/^\+?[\d ().-]+$/.test(s))return "";
  let d=s.replace(/\D/g,"");
  if(d.startsWith("00"))d=d.slice(2);
  else if(!s.startsWith("+")){
    if(/^[1-9]\d{9,10}$/.test(d))d="55"+d;
    else if(!/^55[1-9]\d{9,10}$/.test(d))return "";
  }
  return /^[1-9]\d{7,14}$/.test(d)?d:"";
}
function contact(r){
  ensure(r&&typeof r==="object");
  const name=clean(r.name)||clean(r.company),company=clean(r.company)||name,phone=number(r.phone);
  ensure(name||phone,"Informe um nome ou um número.");
  const address=clean(r.address,350);
  return {id:randomUUID(),name,company,phone,address,category:clean(r.category,100),
    source:clean(r.source,160),raw:phone?"+"+phone:clean(r.phone,45),
    identity:phone||norm(company+"|"+address)};
}
function book(q,p){
  const db=q.db;
  db.exec("CREATE TABLE IF NOT EXISTS contact_lists(id TEXT PRIMARY KEY, title TEXT NOT NULL, label TEXT UNIQUE, updated INTEGER, archived INTEGER DEFAULT 0, revision INTEGER DEFAULT 1, people TEXT NOT NULL)");
  if(p.op==="lists"){
    return db.prepare("SELECT id,title,updated,archived,revision,json_array_length(people) AS total FROM contact_lists ORDER BY updated DESC,rowid DESC").all();
  }
  const row=p.id?db.prepare("SELECT * FROM contact_lists WHERE id=?").get(p.id):null;
  if(p.id)ensure(row,"Lista não encontrada.");
  let people=row?JSON.parse(row.people):[];
  if(p.op==="contacts"){
    ensure(row,"Selecione uma lista.");
    return {id:row.id,title:row.title,revision:row.revision,archived:row.archived,
      people:people.map(({identity,...r})=>({...r,blocked:!!r.phone&&q.blocked(r.phone)}))};
  }
  ensure(p.op==="manageList"&&["new","add","rename","remove","archive","restore"].includes(p.action),"Opção inválida.");
  const action=p.action;
  ensure(action==="new"?!row:!!row,"Confira a lista.");
  if(row){
    ensure(row.revision===p.revision,"Esta lista mudou. Atualize antes de continuar.");
    ensure(!row.archived||action==="restore","Restaure a lista antes de alterar.");
  }
  const id=row?.id||randomUUID();
  const title=["new","rename"].includes(action)?clean(p.title,81):row.title;
  ensure(title&&title.length<=80,"Use um nome com até 80 caracteres.");
  ensure(!db.prepare("SELECT 1 FROM contact_lists WHERE label=? AND id<>?").get(norm(title),id),"Já existe uma lista com esse nome.");
  let added=0,skipped=0;
  if(action==="new"||action==="add"){
    const incoming=p.people??[];
    ensure(Array.isArray(incoming)&&incoming.length<=5000,"Importe até 5.000 contatos por vez.");
    const seen=new Set(people.map(r=>r.identity));
    for(const raw of incoming){
      const r=contact(raw);
      if(seen.has(r.identity)){skipped++;continue;}
      seen.add(r.identity);people.push(r);added++;
    }
    ensure(people.length<=5000,"Esta lista comporta até 5.000 contatos. Crie outra lista para os demais.");
  }
  if(action==="remove"){
    ensure(Array.isArray(p.contacts)&&p.contacts.length,"Selecione os contatos a remover.");
    const selected=new Set(p.contacts);people=people.filter(r=>!selected.has(r.id));
  }
  const revision=(row?.revision||0)+1;
  db.prepare("INSERT INTO contact_lists (id,title,label,updated,archived,revision,people) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,label=excluded.label,updated=excluded.updated,archived=excluded.archived,revision=excluded.revision,people=excluded.people")
    .run(id,title,norm(title),Date.now(),Number(action==="archive"),revision,JSON.stringify(people));
  return {id,title,revision,added,skipped,total:people.length};
}
function item(c,l,detailed=false){
  const r=c.people[l.index],text=personalize(c.messages[l.index%c.messages.length],r);
  return {id:c.id,ref:l.ref,index:l.index,title:c.title,sender:c.sender,
    phone:r.phone,name:r.name||r.company||"",time:l.finished||l.time,status:l.status,
    file:c.media?.name||"",text:detailed?text:text.slice(0,96)+(text.length>96?"…":"")};
}
function history(q,p){
  if(p.op==="entry"){
    const c=q.get(p.id),l=c.log.find(row=>row.ref===p.ref&&row.index===p.index);
    ensure(l,"Registro não encontrado.");return item(c,l,true);
  }
  const query=norm(clean(p.query,120)),rows=[],totals={sent:0,unknown:0,other:0};
  const filter=clean(p.status),from=clean(p.from,10),to=clean(p.to,10);
  const campaigns=[];
  for(const c of q.records.values()){
    if(!c.log.length)continue;
    campaigns.push({id:c.id,title:c.title});
    if(p.id&&c.id!==p.id)continue;
    for(const l of c.log){
      const r=c.people[l.index],time=l.finished||l.time;
      if(from&&day.format(time)<from||to&&day.format(time)>to)continue;
      if(query&&!norm([c.title,r.name,r.company,r.phone,c.sender].join(" ")).includes(query)&&
        !(/^[+\d\s().-]+$/.test(query)&&query.replace(/\D/g,"")&&r.phone.includes(query.replace(/\D/g,""))))continue;
      const group=l.status==="sent"?"sent":["sending","unknown"].includes(l.status)?"unknown":"other";
      totals[group]++;
      if(!filter||filter===group)rows.push({c,l,time});
    }
  }
  rows.sort((a,b)=>b.time-a.time||b.l.index-a.l.index||b.c.id.localeCompare(a.c.id));
  const page=Math.min(Math.max(1,Math.trunc(Number(p.page)||1)),Math.max(1,Math.ceil(rows.length/50)));
  return {totals,campaigns,count:rows.length,page,rows:rows.slice((page-1)*50,page*50).map(({c,l})=>item(c,l))};
}
module.exports={book,history,number};
