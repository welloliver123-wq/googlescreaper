"use strict";
(()=>{
const $=id=>document.getElementById(id),crm=document.body.dataset.area==="crm";
const {api,cloud,login}=window.connectBook(crm?"crm":"listas");
$("engineLink").textContent=window.channelCloud?"Nuvem · teste  /  Acessar dados do Windows":"Windows  /  Acessar dados da nuvem";
const node=(tag,text,css)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(css)e.className=css;return e;};
const norm=s=>String(s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
const date=t=>new Date(t).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo",dateStyle:"short",timeStyle:"short"});
function info(text,bad=false){
  const b=$("banner");b.textContent=text;b.classList.toggle("bad",bad);b.hidden=!text;
}
function report(e){
  info(e.message||"Não foi possível concluir a operação.",true);
  $("banner").append(btn("Atualizar",()=>location.reload(),"soft"));
}
function act(fn){
  return async e=>{
    const target=e.currentTarget;if(target.disabled)return;
    target.disabled=true;
    try{await fn(e);}catch(err){report(err);}finally{target.disabled=false;}
  };
}
function btn(text,fn,css=""){
  const b=node("button",text,css);b.type="button";b.onclick=act(fn);return b;
}
function link(text,href,css=""){
  const a=node("a",text,css);a.href=href;return a;
}
function cell(text,sub=""){
  const d=node("div");d.append(node("strong",text));if(sub)d.append(node("small",sub));return d;
}
function blank(box,title,copy,action){
  const d=node("div",undefined,"blank");d.append(node("h3",title),node("p",copy));if(action)d.append(action);box.replaceChildren(d);
}
function pager(box,n,page,go){
  const max=Math.max(1,Math.ceil(n/50)),prev=btn("Anterior",()=>go(page-1)),next=btn("Próxima",()=>go(page+1));
  prev.disabled=page===1;next.disabled=page>=max;
  box.replaceChildren(node("span",n?(page*50-49)+"–"+Math.min(page*50,n)+" de "+n:"0 registros"),prev,next);box.hidden=!n;
}
function modal(title,content,action,save){
  $("modalTitle").textContent=title;$("fields").replaceChildren(...content);$("formError").textContent="";
  const dialog=$("modal"),ok=$("confirm"),cancel=$("cancel");
  ok.hidden=!action;ok.textContent=action||"";cancel.textContent=action?"Cancelar":"Fechar";
  cancel.onclick=()=>dialog.close();dialog.oncancel=e=>{if(ok.disabled)e.preventDefault();};
  $("editor").onsubmit=async e=>{
    e.preventDefault();if(!save||ok.disabled)return;
    ok.disabled=cancel.disabled=true;
    try{await save();dialog.close();}catch(err){$("formError").textContent=err.message;}
    finally{ok.disabled=cancel.disabled=false;}
  };
  dialog.showModal();
}
function input(label,id,value="",max=80){
  const l=node("label",label),i=node("input");i.id=id;i.value=value;i.maxLength=max;l.append(i);return l;
}
const resultText=r=>r.added+" adicionado(s) em “"+r.title+"”"+(r.skipped?" · "+r.skipped+" repetido(s) ignorado(s)":"");
function download(file,rows){
  const esc=value=>{
    let v=String(value??"").replace(/\0/g,"");
    if(/^\s*[=+@\-＝＋－＠]/u.test(v))v="'"+v;
    return '"'+v.replaceAll('"','""')+'"';
  };
  const csv=rows.map(row=>row.map(esc).join(";")).join("\r\n");
  const url=URL.createObjectURL(new Blob(["\uFEFF",csv],{type:"text/csv;charset=utf-8"}));
  const a=link("",url);a.download=file+".csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
}
$("title").textContent=crm?"CRM de envios":"Minhas listas";
$("intro").textContent=crm?"Confira os destinatários, as mensagens e o resultado de cada tentativa.":"Agrupe os leads por campanha e mantenha os contatos organizados.";
document.title=$("title").textContent+" · Listas de empresas";
$("logout").onclick=act(async()=>{
  const r=await fetch("/api/jobs?session=end",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
  if(!r.ok)throw Error("Não foi possível sair.");login();
});
window.addEventListener("pageshow",e=>{if(e.persisted)location.reload();});

let lists=[],list,archived=false,page=1,sequence=0;
const selected=new Set();
const eligible=r=>r.blocked?"blocked":r.phone?"ok":"missing";
function folders(){
  const results=lists.filter(c=>!!c.archived===archived&&norm(c.title).includes(norm($("searchList").value)));
  $("numLists").textContent=results.length;
  $("folders").replaceChildren();
  for(const r of results){
    const b=btn(r.title,()=>select(r.id));b.append(node("small",r.total));
    b.setAttribute("aria-pressed",String(list?.id===r.id));$("folders").append(b);
  }
  if(!results.length)$("folders").append(node("p","Nenhuma lista encontrada."));
  $("archiveTab").textContent=archived?"Voltar às ativas":"Ver arquivadas";
}
async function update(id){
  lists=await api("lists");
  const available=lists.filter(l=>!!l.archived===archived);
  await select((available.find(r=>r.id===id)||available[0])?.id);
}
async function select(id){
  const seq=++sequence;
  const next=id?await api("contacts",{id}):null;
  if(sequence!==seq)return;
  list=next;selected.clear();page=1;$("find").value=$("eligibility").value="";
  $("none").hidden=!!list;$("contactView").hidden=!list;folders();
  if(!list){
    blank($("none"),archived?"Nenhuma lista arquivada":"Organize sua primeira lista",
      archived?"As listas arquivadas podem ser restauradas aqui.":"Salve os resultados da busca, importe um CSV ou comece com uma lista vazia.",
      archived?null:link("Buscar leads →","/painel#sec-new"));
    return;
  }
  $("listName").textContent=list.title;
  const count=list.people.filter(r=>eligible(r)==="ok").length;
  $("description").textContent=list.people.length+" contatos · "+count+" com telefone disponível";
  const tools=$("contactActions");tools.replaceChildren();
  if(!list.archived)tools.append(btn("+ Contato",manual),btn("Importar CSV",()=>{$("csv").click();}),btn("Renomear",rename));
  tools.append(btn("Exportar CSV",exportList),btn(list.archived?"Restaurar":"Arquivar",archive));
  contacts();
}
async function change(action,extra={}){
  const r=await api("manageList",{action,id:list.id,revision:list.revision,...extra});
  await update(r.id);return r;
}
function create(){return window.saveToBook(api,[],"",r=>{archived=false;$("searchList").value="";update(r.id).catch(report);});}
function manual(){
  modal("Adicionar contato",[input("Nome ou empresa","person","",180),input("Telefone com DDD ou +DDI","phone","",45),input("Categoria","category","",100)],"Adicionar",async()=>{
    const r=await change("add",{people:[{name:$("person").value,phone:$("phone").value,category:$("category").value,source:"Cadastro manual"}]});
    info(resultText(r));
  });
}
function rename(){
  modal("Renomear lista",[input("Nome da lista","newName",list.title)],"Salvar",async()=>{await change("rename",{title:$("newName").value});});
}
async function archive(){
  const on=list.archived;
  if(!on&&!confirm("Arquivar “"+list.title+"”? O histórico e as campanhas já criadas serão preservados."))return;
  await change(on?"restore":"archive");info(on?"Lista restaurada.":"Lista arquivada.");
}
function filtered(){
  const q=norm($("find").value),type=$("eligibility").value;
  return list.people.filter(r=>(!type||eligible(r)===type)&&norm([r.name,r.company,r.phone,r.raw,r.category,r.address].join(" ")).includes(q));
}
function exportList(){
  const rows=filtered();
  if(!rows.length)return info("Não há contatos para exportar.",true);
  download("contatos",[["Nome","Telefone","Empresa","Categoria","Endereço","Origem","Situação"],
    ...rows.map(r=>[r.name,r.phone?"+"+r.phone:r.raw,r.company,r.category,r.address,r.source,r.blocked?"Descadastrado":r.phone?"Com telefone":"Sem telefone válido"])]);
}
function contacts(){
  const rows=filtered(),box=$("contactRows"),bar=$("selection");
  const ready=rows.filter(r=>eligible(r)==="ok"&&(!selected.size||selected.has(r.id)));
  const campaign=$("campaign");
  campaign.hidden=!!list.archived||!ready.length;
  campaign.textContent="Criar campanha ("+ready.length+") →";
  campaign.title=selected.size?"Usar somente os contatos marcados com telefone disponível":"Usar os contatos filtrados com telefone disponível";
  campaign.onclick=act(()=>{
    const key=crypto.randomUUID();
    const selection={key,id:list.id,revision:list.revision,ids:ready.map(r=>r.id),time:Date.now()};
    sessionStorage.setItem("campaignSelection",JSON.stringify(selection));
    location.assign("/disparo#selecao="+key);
  });
  box.replaceChildren();bar.hidden=selected.size===0;
  if(selected.size){
    const keep=list.people.filter(r=>selected.has(r.id)).map(r=>({...r,phone:r.raw}));
    bar.replaceChildren(node("b",selected.size+" selecionado(s)"),btn("Copiar para lista",()=>window.saveToBook(api,keep,"",r=>{
      info(resultText(r));update(list.id).catch(report);
    })),btn("Remover",async()=>{
      if(confirm("Remover "+selected.size+" contato(s) desta lista? As campanhas e o histórico serão preservados."))await change("remove",{contacts:[...selected]});
    }));
  }
  pager($("contactPages"),rows.length,page,n=>{page=n;contacts();});
  if(!rows.length)return blank(box,list.people.length?"Nenhum contato com esses filtros":"Esta lista ainda está vazia",
    list.people.length?"Experimente outro nome ou telefone.":"Adicione contatos ou importe um CSV com as colunas nome e telefone.");
  const head=node("div",undefined,"entry labels"),all=node("input");
  all.type="checkbox";all.title="Selecionar todos os resultados filtrados";all.setAttribute("aria-label",all.title);all.disabled=!!list.archived;
  all.checked=rows.every(r=>selected.has(r.id));all.indeterminate=!all.checked&&rows.some(r=>selected.has(r.id));
  all.onchange=()=>{for(const r of rows)all.checked?selected.add(r.id):selected.delete(r.id);contacts();};
  head.append(all,node("div","Contato"),node("div","Telefone"),node("div","Origem"));box.append(head);
  for(const r of rows.slice((page-1)*50,page*50)){
    const row=node("div",undefined,"entry"),check=node("input");
    check.type="checkbox";check.checked=selected.has(r.id);check.disabled=!!list.archived;
    check.setAttribute("aria-label","Selecionar "+(r.name||r.raw));check.onchange=()=>{check.checked?selected.add(r.id):selected.delete(r.id);contacts();};
    const phone=node("div",r.phone?"+"+r.phone:r.raw||"—");
    if(r.blocked)phone.append(node("small","Descadastrado"));
    else if(r.phone){
      const a=link("Abrir WhatsApp ↗","https://wa.me/"+r.phone);
      a.target="_blank";a.rel="noopener noreferrer";phone.append(node("br"),a);
    }else phone.append(node("small","Sem telefone válido"));
    row.append(check,cell(r.name||r.company||"Sem nome",r.category),phone,node("div",r.source||"—"));box.append(row);
  }
}
$("searchList").oninput=folders;
$("archiveTab").onclick=act(async()=>{archived=!archived;$("searchList").value="";await update();});
$("find").oninput=$("eligibility").onchange=()=>{page=1;selected.clear();contacts();};
$("csv").onchange=act(async e=>{
  const file=e.target.files[0];e.target.value="";if(!file)return;
  if(file.size>2000000)throw Error("Use um CSV de até 2 MB.");
  const original=list.id,rows=window.readTable(await file.text()),head=rows.shift().map(x=>norm(x.trim()));
  const phone=head.findIndex(k=>["telefone","phone","numero","whatsapp"].includes(k)),name=head.findIndex(k=>["nome","name","empresa","title"].includes(k));
  if(phone<0||!rows.length)throw Error("Use um CSV com cabeçalho nome e telefone, separado por vírgula ou ponto e vírgula.");
  const people=rows.filter(r=>r[phone]||r[name]).map(r=>({name:r[name],company:r[head.indexOf("empresa")],phone:r[phone],category:r[head.indexOf("categoria")],address:r[head.indexOf("endereco")],source:"CSV"}));
  if(original!==list?.id||!people.length)return;
  if(!confirm("Adicionar "+people.length+" contato(s) à lista “"+list.title+"”? Números repetidos serão ignorados."))return;
  info(resultText(await change("add",{people})));
});
async function previous(){
  const people=[];let cursor="",part;
  do{
    part=await cloud("crm=list"+cursor);
    for(const l of part)if(!l.archived)people.push({company:l.company,name:l.contact||l.company,phone:l.phone,category:l.category,address:l.address,source:l.source||"Cadastro anterior"});
    cursor="&after="+part.at(-1)?.id;
  }while(part.length===200);
  if(!people.length)return info("Nenhum contato ativo do cadastro anterior.");
  await window.saveToBook(api,people,"Contatos anteriores",r=>{info(resultText(r));archived=false;update(r.id).catch(report);});
}
const labels={sent:"Enviado",blocked:"Descadastrado",invalid:"Número inválido",unknown:"Sem confirmação",sending:"Enviando",skipped:"Ignorado"};
const badge=s=>node("span",labels[s]||"Não enviado","pill "+(s==="sent"?"good":["sending","unknown"].includes(s)?"wait":"bad"));
const filters=()=>({query:$("term").value,id:$("campaignFilter").value,from:$("from").value,to:$("to").value,status:group,page});
let group="",timer;
async function detail(r){
  const data=await api("entry",{id:r.id,index:r.index,ref:r.ref});
  const fields=[badge(data.status),cell(data.name||"Contato","+"+data.phone),node("p",data.title+" · "+date(data.time)),node("small","Remetente +"+data.sender)];
  fields.push(node("div",data.text,"message"));
  if(data.file)fields.push(node("p","Anexo · "+data.file));
  if(data.status==="unknown")fields.push(node("p","Confira no WhatsApp antes de repetir este envio."));
  modal(data.status==="sent"?"Mensagem enviada":"Detalhes da tentativa",fields);
}
async function records(interactive=true){
  const seq=++sequence,p=filters();
  if(p.from&&p.to&&p.from>p.to)return info("A data inicial deve vir antes da data final.",true);
  const data=await api("history",p,interactive!==false);if(seq!==sequence)return;
  info("");page=data.page;
  const t=data.totals,counts=[["","Tentativas",t.sent+t.unknown+t.other],["sent","Enviados",t.sent],["unknown","A confirmar",t.unknown],["other","Não enviados",t.other]];
  $("summary").replaceChildren();
  for(const [key,name,n] of counts){
    const b=btn("",async()=>{group=key;page=1;await records();});
    b.append(node("span",name),node("b",n.toLocaleString("pt-BR")));b.setAttribute("aria-pressed",String(group===key));$("summary").append(b);
  }
  const c=$("campaignFilter");c.length=1;
  for(const campaign of data.campaigns)c.add(new Option(campaign.title,campaign.id));
  c.value=p.id;
  const box=$("records");box.replaceChildren();
  if(!data.rows.length)blank(box,data.campaigns.length?"Nenhum disparo encontrado":"Seu histórico começa no primeiro disparo",
    data.campaigns.length?"Altere a campanha, o período ou o resultado.":"Crie uma campanha com contatos autorizados para acompanhar os envios aqui.",
    data.campaigns.length?null:link("Abrir Disparos →","/disparo"));
  else{
    const header=node("div",undefined,"entry labels");
    for(const label of ["Contato","Campanha e horário","Mensagem","Resultado",""])header.append(node("div",label));
    box.append(header);
    for(const r of data.rows){
      const row=node("div",undefined,"entry");
      const result=node("div");result.append(badge(r.status));
      row.append(cell(r.name||"Sem nome","+"+r.phone),cell(r.title,date(r.time)),node("div",r.text||r.file),result,btn("Detalhes",()=>detail(r),"soft"));box.append(row);
    }
  }
  pager($("recordPages"),data.count,page,async n=>{page=n;await records();});
}
function refilter(){clearTimeout(timer);page=1;timer=setTimeout(()=>records().catch(report),240);}
$("term").oninput=refilter;
for(const id of ["campaignFilter","from","to"])$(id).onchange=refilter;
$("reset").onclick=()=>{for(const id of ["term","campaignFilter","from","to"])$(id).value="";group="";refilter();};
$("reload").onclick=act(records);
async function start(){
  const profile=await cloud("session=profile");window.showAdminLink(profile.admin);
  if(crm){
    $("tools").append(link("Ver campanhas","/disparo","primary"));
    await records();$("ledger").hidden=false;
    setInterval(()=>{if(!document.hidden&&!$("modal").open&&!["INPUT","SELECT"].includes(document.activeElement.tagName))records(false).catch(report);},20000);
  }else{
    $("tools").append(link("Buscar leads","/painel#sec-new","soft"),btn("Importar anteriores",previous,"soft"),btn("+ Nova lista",create,"primary"));
    await update();$("lists").hidden=false;
  }
}
start().catch(report).finally(()=>$("loading").hidden=true);
})();
