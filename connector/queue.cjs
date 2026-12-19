"use strict";
const {randomUUID}=require("node:crypto");
const {DatabaseSync}=require("node:sqlite");
const number=/^[1-9][0-9]{7,14}$/;
const stages=["","new","contact","proposal","won","lost"];
function ensure(ok,message="Confira os dados da campanha."){
  if(!ok)throw Object.assign(Error(message),{safe:true});
}
function hours(c,now){
  const date=new Date(now);
  const stamp=new Intl.DateTimeFormat("en-US",{timeZone:"America/Sao_Paulo",weekday:"short",hour:"2-digit",hourCycle:"h23"}).formatToParts(date);
  const part=k=>stamp.find(p=>p.type===k).value;
  return !(c.weekdays&&["Sat","Sun"].includes(part("weekday")))&&(!c.business||(+part("hour")>=9&&+part("hour")<18));
}
function personalize(text,r){
  const values={nome:r.name||"",primeiro_nome_lead:r.name?.split(/\s+/)[0]||"",empresa:r.company||r.name||"",numero:r.phone};
  return text.replace(/{{(nome|primeiro_nome_lead|empresa|numero)}}/g,(_,key)=>values[key]).trim();
}
function validate(p,active){
  ensure(p&&typeof p.title==="string"&&p.title.trim()&&p.title.length<=100,"Informe o nome da campanha.");
  ensure(Array.isArray(p.messages)&&p.messages.length<=12&&p.messages.every(m=>typeof m==="string"&&m.length<=3500));
  ensure(Array.isArray(p.people)&&p.people.length<=5000&&p.people.every(r=>number.test(r.phone)&&
    typeof r.name==="string"&&r.name.length<=180&&typeof r.company==="string"&&r.company.length<=180&&
    (!r.lead||/^[\da-f-]{36}$/i.test(r.lead))));
  ensure(new Set(p.people.map(r=>r.phone)).size===p.people.length,"Há números repetidos.");
  ensure(Number.isInteger(p.delay)&&p.delay>=15&&p.delay<=86400,"Informe um intervalo de 15 a 86.400 segundos.");
  ensure(Number.isInteger(p.batch)&&p.batch>=1&&p.batch<=500,"Use de 1 a 500 contatos por lote.");
  ensure(!p.start||(Number.isSafeInteger(p.start)&&p.start>0));
  ensure(stages.includes(p.stage)&&Array.isArray(p.tags)&&p.tags.length<=10&&p.tags.every(t=>typeof t==="string"&&t.length<=36));
  if(p.media)ensure(["image/png","image/jpeg","application/pdf","video/mp4","audio/mpeg","audio/ogg"].includes(p.media.type)
    &&typeof p.media.name==="string"&&p.media.name.length<=128&&typeof p.media.data==="string"
    &&p.media.data.length<=11200000&&/^[a-zA-Z0-9+/]+=*$/.test(p.media.data),"Anexo inválido ou maior que 8 MB.");
  if(active){
    ensure(p.consent===true,"Confirme a autorização dos contatos antes de ativar.");
    ensure(p.people.length&&p.messages.length&&p.messages.every(m=>m.trim()),"Confira a mensagem e os destinatários.");
    ensure(p.people.every((r,i)=>personalize(p.messages[i%p.messages.length],r)),"Uma das mensagens ficaria vazia.");
  }
}
class Queue{
  constructor(file){
    this.db=new DatabaseSync(file);
    this.db.exec("create table if not exists chat_info(account text,chat text,closed integer default 0,notes text default '[]',primary key(account,chat));create table if not exists snippets(account text,id text,body text,primary key(account,id))");
    this.db.exec("create table if not exists campaigns(id text primary key, data text not null);create table if not exists denied(phone text primary key);");
    this.records=new Map();
    this.next=0;
    for(const {data} of this.db.prepare("select data from campaigns order by rowid desc").all()){
      const c=JSON.parse(data);
      // Um desligamento inesperado exige revisão, sem repetir um envio incerto.
      if(c.status==="running")c.status="paused";
      for(const r of c.log)if(r.status==="sending")r.status="unknown";
      this.put(c);
    }
  }
  info(account,id){
    const row=this.db.prepare("select * from chat_info where account=? and chat=?").get(account,id);
    return {closed:row?.closed||0,notes:JSON.parse(row?.notes||"[]")};
  }
  annotate(account,id,action,text){
    ensure(account&&/^\d+@(c\.us|lid)$/.test(id));
    const data=this.info(account,id);
    if(action==="note"){
      ensure(typeof text==="string"&&text.trim()&&text.length<=1500,"A nota precisa ter de 1 a 1.500 caracteres.");
      data.notes.unshift({at:Date.now(),text:text.trim()});
    }else data.closed=action==="finish"?Date.now():0;
    this.db.prepare("insert or replace into chat_info values (?,?,?,?)").run(account,id,data.closed,JSON.stringify(data.notes));
    return data;
  }
  snippets(account,text,remove){
    ensure(account);
    if(remove!==undefined){
      ensure(typeof remove==="string"&&remove.length===36);
      this.db.prepare("delete from snippets where account=? and id=?").run(account,remove);
    }
    if(text!==undefined){
      ensure(typeof text==="string"&&text.trim()&&text.length<=3500);
      this.db.prepare("insert into snippets values(?,?,?)").run(account,randomUUID(),text.trim());
    }
    return this.db.prepare("select id,body from snippets where account=? order by rowid desc limit 100").all(account);
  }
  put(c){
    this.db.prepare("insert or replace into campaigns(id,data) values(?,?)").run(c.id,JSON.stringify(c));
    this.records.set(c.id,c);
  }
  stop(phone){if(number.test(phone))this.db.prepare("insert or ignore into denied values (?)").run(phone);}
  blocked(phone){return !!this.db.prepare("select 1 from denied where phone=?").get(phone);}
  get(id){const c=this.records.get(id);ensure(c,"Campanha não encontrada.");return c;}
  list(){
    return [...this.records.values()].sort((a,b)=>b.created-a.created).map(c=>({
      id:c.id,title:c.title,status:c.status,count:c.people.length,delay:c.delay,batch:c.batch,next:c.next,
      sent:c.log.filter(l=>l.status==="sent").length,processed:c.log.length,scheduled:c.start,
      pendingCRM:c.log.filter(l=>l.pending).length,revision:c.revision
    }));
  }
  save(p,active,sender){
    validate(p,active);
    const old=p.id?this.get(p.id):null;
    ensure(!old||old.status==="draft"&&p.revision===old.revision,"Este rascunho já foi alterado.");
    if(active)ensure(sender&&sender===p.sender,"Confirme o WhatsApp conectado.");
    const c={...p,id:old?.id||randomUUID(),created:old?.created||Date.now(),log:[],revision:(old?.revision||0)+1,
      next:p.start||Date.now(),status:active?"running":"draft",sender:active?sender:"",remaining:p.batch};
    this.put(c);return {id:c.id};
  }
  control(id,action,sender){
    const c=this.get(id);
    if(action==="pause"&&c.status==="running")c.status="paused";
    else if(action==="cancel"&&["paused","running","batch"].includes(c.status))c.status="cancelled";
    else if(action==="resume"&&["paused","batch"].includes(c.status)){
      ensure(c.sender===sender&&sender,"Reconecte o número utilizado na campanha.");
      if(c.status==="batch")c.remaining=c.batch;
      c.status="running";
    }else ensure(false,"Atualize a lista de campanhas.");
    this.put(c);return {ok:true};
  }
  pauseAll(){for(const c of this.records.values())if(c.status==="running")this.control(c.id,"pause");}
  async tick(io,now=Date.now()){
    if(this.busy)return;
    this.busy=true;
    try{
      for(const c of this.records.values()){
        const pending=c.log.find(r=>r.pending&&(!r.retry||now>=r.retry));
        if(pending){
          const r=c.people[pending.index];
          try{
            await io.receipt({ref:pending.ref,name:r.company||r.name,phone:r.phone,lead:r.lead||"",stage:c.stage,
              create:!!c.create,tags:c.tags,campaign:c.title});
            pending.pending=false;
          }catch{pending.retry=now+60000;}
          this.put(c);
        }
        if(c.status!=="running"||now<c.next||now<this.next||!hours(c,now))continue;
        if(!io.sender()||c.sender!==io.sender()){this.control(c.id,"pause");continue;}
        if(c.log.length>=c.people.length){c.status="done";this.put(c);continue;}
        if(c.remaining<=0){c.status="batch";this.put(c);continue;}
        const i=c.log.length,r=c.people[i],ref=randomUUID();
        const line={index:i,ref,status:"sending",time:now};
        if(this.blocked(r.phone)){line.status="blocked";c.log.push(line);this.put(c);continue;}
        await io.check();
        if(c.status!=="running"||c.sender!==io.sender()||this.blocked(r.phone))return;
        c.log.push(line);c.remaining--;this.put(c);
        try{
          const result=await io.send(r.phone,personalize(c.messages[i%c.messages.length],r),c.media,
            ()=>c.status==="running"&&io.sender()===c.sender&&!this.blocked(r.phone));
          line.status=result;
          line.pending=result==="sent"&&!!(r.lead||c.create||c.stage||c.tags.length);
        }catch{
          line.status="unknown";if(c.status==="running")c.status="paused";
        }
        c.next=this.next=Math.max(Date.now(),now)+c.delay*1000;
        if(c.status==="running"&&c.log.length===c.people.length)c.status="done";
        if(c.status==="running"&&c.remaining===0)c.status="batch";
        this.put(c);
        break;
      }
    }finally{this.busy=false;}
  }
}
module.exports={Queue,hours,personalize,validate,ensure};
