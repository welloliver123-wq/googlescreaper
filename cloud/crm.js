"use strict";
const $=id=>document.getElementById(id);
const el=(tag,text,cls)=>{
  const node=document.createElement(tag);
  if(text!==undefined)node.textContent=text;
  if(cls)node.className=cls;
  return node;
};
const icons={
  exit:"M10 3H5v18h5M9 12h12m-4-4 4 4-4 4",
  import:"M3 15v5h18v-5M12 3v12m-5-5 5 5 5-5",
  plus:"M12 5v14M5 12h14",close:"M6 6l12 12M18 6 6 18",
  check:"M8 12l3 3 5-6M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0",
  people:"M13 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M2 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2m0-17a4 4 0 0 1 0 8m2 3a5 5 0 0 1 4 5v1",
  calendar:"M4 5h16v16H4zM8 3v4M16 3v4M4 10h16M8 14h2m4 0h2M8 17h2",
  chart:"M3 3v18h18M7 15l5-5 3 3 6-8m-5 0h5v5",
  search:"M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6",
  refresh:"M20 10a8 8 0 1 0-1 7M20 4v6h-6",
  board:"M3 4h18v16H3zM9 4v16M15 4v16",
  archive:"M3 4h18v5H3zM5 9v11h14V9M10 13h4"
};
function icon(name){
  const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
  const path=document.createElementNS(svg.namespaceURI,"path");
  svg.setAttribute("viewBox","0 0 24 24");svg.setAttribute("aria-hidden","true");
  path.setAttribute("d",icons[name]);svg.append(path);return svg;
}
for(const n of document.querySelectorAll("[data-icon]"))n.append(icon(n.dataset.icon));
const stages={new:"Novo",contact:"Em contato",proposal:"Proposta",won:"Ganho",lost:"Perdido"};
const events={create:"Lead criado",import:"Importado da busca",update:"Dados atualizados",move:"Etapa alterada",archive:"Arquivado",restore:"Restaurado",whatsapp:"Campanha"};
for(const [id,name] of Object.entries(stages)){
  $("stage").add(new Option(name,id));
  $("filter").add(new Option(name,id));
}
const zone="America/Sao_Paulo";
const today=()=>new Date().toLocaleDateString("sv-SE",{timeZone:zone});
const isoDay=n=>new Date(Date.parse(today()+"T12:00:00Z")+n*86400000).toISOString().slice(0,10);
const dateLabel=s=>s.split("-").reverse().join("/");
const when=s=>new Date(s).toLocaleString("pt-BR",{timeZone:zone,dateStyle:"short",timeStyle:"short"});
const money=v=>v.toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
const sum=rows=>money(rows.reduce((a,l)=>a+Math.round(l.amount*100),0)/100);
const normal=s=>s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
const openLead=l=>l.stage!=="lost" && l.stage!=="won";
const due=l=>openLead(l)&&l.follow_up&&l.follow_up<=day;
const active=()=>leads.filter(l=>!l.archived);
const form=$("form"), fields=form.elements, drawer=$("drawer");
let leads=[],day=today(),current=null,view="board",busy=false,loading=false,notice,dragged=null,limits={};
const button=(text,cls,fn)=>{
  const b=el("button",text,cls);b.type="button";b.onclick=fn;return b;
};
function toast(msg){
  $("toast").hidden=false;$("toast").textContent=msg;
  clearTimeout(notice);notice=setTimeout(()=>$("toast").hidden=true,5000);
}
function login(){
  for(const k of Object.keys(sessionStorage))if(k.startsWith("ms:"))sessionStorage.removeItem(k);
  location.replace("/login.html?crm");
}
async function api(action,p={}){
  const read=["list","history"].includes(action);
  const query=new URLSearchParams({crm:action,...(read?p:{})});
  const r=await fetch("/api/jobs?"+query,read?{cache:"no-store"}:
    {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(p)});
  if(r.status===401||r.status===403){drawer.close();$("content").hidden=true;login();throw Error("Entre novamente.");}
  const data=await r.json().catch(()=>null);
  if(!r.ok||!data)throw Error(data?.message||"O CRM está indisponível. Tente novamente.");
  return data;
}
async function load(){
  if(busy||loading||drawer.open)return;
  loading=true;$("refresh").disabled=true;
  try{
    let cursor={},rows=[],page;
    do{
      page=await api("list",cursor);
      rows.push(...page);
      if(page.length)cursor={after:page.at(-1).id};
    }while(page.length===200);
    leads=rows;render();
    $("content").hidden=false;$("loading").hidden=true;
  }catch(e){
    if(!$("loading").hidden)$("loading").replaceChildren(e.message," ",button("Tentar de novo","secondary",load));
    else toast(e.message);
  }finally{loading=false;$("refresh").disabled=false;}
}
function switchView(mode,filter="all"){
  view=mode;$("filter").value=filter;$("search").value="";limits={};render();
}
function matches(l,f){
  switch(f){
    case "all":return true;
    case "open":return openLead(l);
    case "due":return due(l);
    case "late":return due(l)&&l.follow_up<day;
    case "today":return due(l)&&l.follow_up===day;
    case "unset":return !l.follow_up&&openLead(l);
    default:return l.stage===f;
  }
}
function render(){
  day=today();
  const rows=active(),open=rows.filter(openLead);
  $("subtitle").textContent=!rows.length?"Cadastre um lead ou use + CRM nos resultados de uma busca.":rows.length===1?"1 lead no seu CRM":rows.length+" leads no seu CRM";
  $("count").textContent=open.length;$("due").textContent=open.filter(due).length;
  $("value").textContent=sum(open);$("won").textContent=sum(rows.filter(l=>l.stage==="won"));
  for(const b of document.querySelectorAll("[data-view]"))b.setAttribute("aria-pressed",b.dataset.view===view);
  const q=normal($("search").value.trim()),f=$("filter").value;
  for(const opt of $("filter").options)opt.hidden=view==="schedule"&&["won","lost"].includes(opt.value);
  const filtered=leads.filter(l=>l.archived===(view==="archive") && (view!=="schedule"||openLead(l))
    && matches(l,f) && normal([l.company,l.contact,l.category,l.email,l.phone,l.address,l.next_action,l.source,...(l.tags||[])].join(" ")).includes(q));
  filtered.sort((a,b)=>(a.follow_up||"9999-12-31").localeCompare(b.follow_up||"9999-12-31")||b.updated_at.localeCompare(a.updated_at));
  $("board").replaceChildren();$("agenda").replaceChildren();
  const emptyBoard=view==="board"&&!rows.length&&!q&&f==="all";
  $("empty").hidden=!!filtered.length||emptyBoard;
  $("board").hidden=view!=="board"||(!filtered.length&&!emptyBoard);
  $("agenda").hidden=view==="board"||!filtered.length;
  if(!filtered.length&&!emptyBoard){
    const clear=q||f!=="all";
    const empty={
      schedule:["Nenhum retorno pendente","Defina a próxima ação e a data de retorno ao editar uma negociação em aberto.","Abrir funil"],
      archive:["Nenhum lead arquivado","As negociações arquivadas ficam aqui e podem ser restauradas.","Abrir funil"]
    };
    const [title,help,act]=clear?["Nenhum resultado","Experimente outro nome ou remova os filtros.","Limpar filtros"]:empty[view];
    $("emptyTitle").textContent=title;$("prompt").textContent=help;$("first").textContent=act;
    $("first").onclick=()=>switchView(clear?view:"board");
  }else if(view==="board"){
    for(const [id,name] of Object.entries(stages))column(id,name,filtered.filter(l=>l.stage===id));
  }else schedule(filtered);
}
function badge(l){
  const d=l.follow_up;
  const tag=el("span",undefined,"due");
  if(!d){tag.textContent="Sem data";return tag;}
  tag.append(icon("calendar"));
  if(due(l))tag.classList.add(d===day?"today":"late");
  tag.append(d===day?"Hoje":d===isoDay(1)?"Amanhã":dateLabel(d));
  return tag;
}
function column(id,name,rows){
  const col=el("section",undefined,"column"),head=el("div",undefined,"colhead");
  col.dataset.stage=id;
  const add=button("","add",()=>edit(null,id));add.append(icon("plus"));
  add.setAttribute("aria-label","Adicionar em "+name);
  head.append(el("span","","dot"),name,el("span",rows.length,"qty"),add);
  col.append(head,el("div",sum(rows),"summary"));
  const max=limits[id]||20;
  for(const l of rows.slice(0,max)){
    const card=el("article",undefined,"card"),body=el("div",undefined,"cardHead"),info=el("div",undefined,"detail");
    const short=l.company.trim().split(/\s+/).slice(0,2).map(s=>s.slice(0,1)).join("").toUpperCase();
    const title=button(l.company,"company",()=>edit(l));
    info.append(title,el("small",l.contact||l.category||l.phone||"Sem contato"));
    body.append(el("span",short,"initial"),info);card.append(body);
    if(l.tags?.length)card.append(el("small",l.tags.join(" · ")));
    if(l.next_action&&openLead(l))card.append(el("p",l.next_action,"next"));
    const bottom=el("div",undefined,"bottom");
    bottom.append(el("strong",money(l.amount)));
    if(openLead(l))bottom.append(badge(l));
    card.append(bottom);card.draggable=true;
    card.onclick=e=>{if(!e.target.closest("button"))edit(l);};
    card.ondragstart=e=>{dragged=l;e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain",l.id);};
    card.ondragend=()=>{dragged=null;document.querySelectorAll(".over").forEach(n=>n.classList.remove("over"));};
    col.append(card);
  }
  if(!rows.length)col.append(button("+ Adicionar lead","noitems",()=>edit(null,id)));
  if(rows.length>max)col.append(button("Ver mais ("+(rows.length-max)+")","more",()=>{limits[id]=max+30;render();}));
  col.ondragover=e=>{if(dragged){e.preventDefault();col.classList.add("over");}};
  col.ondragleave=e=>{if(!col.contains(e.relatedTarget))col.classList.remove("over");};
  col.ondrop=e=>{
    e.preventDefault();col.classList.remove("over");
    if(dragged&&dragged.stage!==id)save("move",{stage:id},dragged);
    dragged=null;
  };
  $("board").append(col);
}
function schedule(rows){
  let last;
  const max=limits.list||50;
  for(const l of rows.slice(0,max)){
    const d=l.follow_up;
    const label=view==="archive"?"Leads arquivados":!d?"Sem data definida":d<day?"Em atraso":d===day?"Hoje":"Próximos retornos";
    if(last!==label)$("agenda").append(el("h2",label,"group"));
    last=label;
    const row=el("div",undefined,"entry"),info=el("div",undefined,"details");
    row.dataset.stage=l.stage;
    info.append(button(l.company,"company",()=>edit(l)),el("small",[l.contact,l.phone].filter(Boolean).join(" · ")));
    row.append(badge(l),info,el("span",l.next_action||"Sem ação definida","details"),el("span",stages[l.stage],"phase"),
      button(view==="archive"?"Detalhes":"Abrir","secondary",()=>edit(l)));
    $("agenda").append(row);
  }
  if(rows.length>max)$("agenda").append(button("Ver mais","more",()=>{limits.list=max+50;render();}));
}

function links(l){
  const bar=$("shortcuts");bar.replaceChildren();
  function link(name,href,internal=false){
    const a=el("a",name);a.href=href;
    if(!internal){a.rel="noopener noreferrer";a.target="_blank";}
    bar.append(a);
  }
  const digits=l.phone.replace(/\D/g,"");
  if(digits)link("Ligar","tel:"+(l.phone.startsWith("+")?"+":"")+digits);
  const contact=window.contactLinks.conversation(l.phone);
  if(contact)link("Conversar",contact,true);
  if(l.email)link("E-mail","mailto:"+encodeURIComponent(l.email).replace("%40","@"));
  for(const [name,url] of [["Site",l.website],["Google Maps",l.maps_link]]){
    const wa=window.contactLinks.whatsappURL(url,l.phone);
    if(wa){if(wa!==contact)link("Conversar pelo site",wa,true);continue;}
    try{const u=new URL(url);if(["http:","https:"].includes(u.protocol)&&!u.username&&!u.password)link(name,u.href);}catch{}
  }
}
async function historyFor(l){
  const list=$("events");list.replaceChildren("Carregando…");
  try{
    const entries=await api("history",{id:l.id});
    if(current!==l)return;
    list.replaceChildren();
    for(const e of entries){
      const li=el("li");
      li.append(el("strong",events[e.event]+" · "+stages[e.stage]),el("time",when(e.happened_at)));
      if(e.note)li.append(el("p",e.note));
      list.append(li);
    }
  }catch(e){if(current===l)list.textContent=e.message;}
}
function edit(l=null,stage="new"){
  if(busy)return;
  current=l;
  form.reset();$("message").textContent="";$("extra").open=false;
  $("title").textContent=!l?"Novo lead":l.archived?"Lead arquivado":"Editar negociação";
  $("source").textContent=l?[l.source?"Busca de origem · "+l.source:"Cadastro manual",...(l.tags||[])].join(" · "):"";
  $("shortcuts").replaceChildren();
  $("fields").disabled=!!l?.archived;
  $("archive").hidden=!l;$("archive").textContent=l?.archived?"Restaurar lead":"Arquivar";
  $("save").hidden=!!l?.archived;$("save").textContent=l?"Salvar alterações":"Salvar lead";
  $("history").hidden=!l;
  $("stage").value=stage;
  if(l){
    for(const input of form.querySelectorAll("[name]"))input.value=l[input.name]??"";
    fields.amount.value=l.amount.toFixed(2).replace(".",",");
    links(l);historyFor(l);
  }
  for(const n of form.querySelectorAll("[name]"))n.dataset.initial=n.value;
  drawer.showModal();drawer.scrollTop=0;
  if(!l)fields.company.focus();
}
function closeForm(){
  if(busy)return;
  if([...form.querySelectorAll("[name]")].some(n=>n.value!==n.dataset.initial)&&!confirm("Descartar as alterações não salvas?"))return;
  drawer.close();
}
async function save(action,p,l=current){
  if(busy)return;
  if(loading){
    const msg="Aguarde a atualização do CRM e tente novamente.";
    if(drawer.open)$("message").textContent=msg;else toast(msg);
    return;
  }
  busy=true;
  $("message").textContent="";
  const controls=[...form.querySelectorAll("button")];controls.forEach(b=>b.disabled=true);
  try{
    const row=await api(action,{...p,id:l?.id,revision:l?.revision});
    leads=[row,...leads.filter(other=>other.id!==row.id)];
    if(drawer.open)drawer.close();
    current=null;
    if(action==="create"||action==="restore")switchView("board");
    else render();
    toast(({archive:"Lead arquivado.",restore:"Lead restaurado.",move:"Movido para "+stages[row.stage]+".",update:"Alterações salvas.",create:"Lead criado."})[action]);
  }catch(e){
    if(drawer.open){$("message").textContent=e.message;$("message").scrollIntoView({block:"nearest"});}
    else toast(e.message);
  }finally{busy=false;controls.forEach(b=>b.disabled=false);}
}
form.onsubmit=e=>{
  e.preventDefault();
  const p=Object.fromEntries(new FormData(form));
  p.amount=p.amount.trim()||"0";
  if(/^(\d{1,3}\.)+\d{3}(,\d{1,2})?$/.test(p.amount))p.amount=p.amount.replaceAll(".","");
  p.amount=p.amount.replace(",",".");
  if(!/^\d{1,12}(\.\d{1,2})?$/.test(p.amount)){
    $("message").textContent="Informe um valor em reais, como 1.250,00.";fields.amount.focus();return;
  }
  p.website=p.website.trim();
  if(p.website&&!/^[a-z][a-z0-9+.-]*:/i.test(p.website))p.website="https://"+p.website;
  save(current?"update":"create",p);
};
$("archive").onclick=()=>{
  if(!current)return;
  if(!confirm((current.archived?"Restaurar ":"Arquivar ")+current.company+"? Alterações não salvas serão descartadas."))return;
  save(current.archived?"restore":"archive",{});
};
$("close").onclick=closeForm;
drawer.oncancel=e=>{e.preventDefault();closeForm();};
$("create").onclick=()=>edit();
$("refresh").onclick=load;
$("search").oninput=$("filter").onchange=()=>{limits={};render();};
for(const b of document.querySelectorAll("[data-days]"))b.onclick=()=>fields.follow_up.value=b.dataset.days?isoDay(Number(b.dataset.days)):"";
for(const b of document.querySelectorAll("[data-view]"))b.onclick=()=>switchView(b.dataset.view);
for(const b of document.querySelectorAll("[data-metric]"))b.onclick=()=>{
  const f=b.dataset.metric;
  if(f==="due")switchView("schedule","due");
  else switchView("board",f==="won"?"won":"open");
};
$("logout").onclick=async()=>{
  try{
    const r=await fetch("/api/jobs?session=end",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
    if(!r.ok)throw Error();
    login();
  }catch{toast("Não foi possível sair. Tente novamente.");}
};
window.addEventListener("pageshow",e=>{if(e.persisted)location.reload();});
document.addEventListener("visibilitychange",()=>{if(!document.hidden)load();});
setInterval(()=>{if(!document.hidden&&!drawer.open)load();},120000);
load();
