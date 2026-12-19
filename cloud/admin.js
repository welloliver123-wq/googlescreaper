"use strict";
const $=id=>document.getElementById(id);
const icons={
  map:"M3 5l6-2 6 2 6-2v16l-6 2-6-2-6 2zM9 3v16m6-14v16",
  logout:"M10 3H5v18h5M9 12h12m-4-4 4 4-4 4",
  plus:"M12 4v16M4 12h16", check:"M8 12l3 3 5-6M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0",
  mail:"M3 5h18v14H3zM3 6l9 7 9-7",clock:"M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0",
  lock:"M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 5v2",reload:"M20 10a8 8 0 1 0-1 7M20 4v6h-6",
  search:"M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6",left:"M14 6l-6 6 6 6",right:"M10 6l6 6-6 6",
  users:"M13 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M2 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2m0-17a4 4 0 0 1 0 8m2 3a5 5 0 0 1 4 5v1",
  x:"M6 6l12 12M18 6 6 18",copy:"M9 8h11v13H9zM5 16H4V3h11v1"
};
for(const i of document.querySelectorAll("[data-icon]")){
  const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
  const path=document.createElementNS(svg.namespaceURI,"path");
  svg.setAttribute("viewBox","0 0 24 24");svg.setAttribute("aria-hidden","true");
  path.setAttribute("d",icons[i.dataset.icon]);svg.append(path);i.append(svg);
}
const statusText={active:"Ativo",expired:"Vencido",paused:"Suspenso",pending:"Aguardando cadastro",removed:"Conta removida"};
const eventText={create:"Acesso cadastrado",edit:"Dados alterados",renew:"Validade renovada",pause:"Acesso suspenso",resume:"Acesso reativado"};
const day=(date,n)=>new Date(Date.parse(date+"T12:00:00Z")+n*86400000).toISOString().slice(0,10);
const format=d=>d?d.split("-").reverse().join("/"):"—";
const hour=d=>d?new Date(d).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo",dateStyle:"short",timeStyle:"short"}):"Sem login";
const norm=s=>s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
const el=(type,text,cls)=>{const item=document.createElement(type);if(text!==undefined)item.textContent=text;if(cls)item.className=cls;return item;};
let model=null,current=null,page=0,busy=false,refreshSeq=0,notice;
const size=10;
const login=()=>location.replace("/login.html?admin");
function toast(text){
  $("toast").textContent=text;$("toast").hidden=false;
  clearTimeout(notice);notice=setTimeout(()=>$("toast").hidden=true,4200);
}
async function api(action,body){
  const r=await fetch("/api/jobs?admin="+action,body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{cache:"no-store"});
  if(r.status===401)login();
  if(r.status===403){
    model=null;current=null;
    $("drawer").close();$("content").hidden=true;$("loading").hidden=false;
    $("loading").textContent="Esta página é exclusiva do administrador.";
  }
  const data=await r.json().catch(()=>({}));
  if(!r.ok)throw Error(data.message||"Serviço indisponível. Tente novamente.");
  return data;
}
function matches(c,s){
  if(s==="soon")return c.status==="active" && c.until<=day(model.today,7);
  if(s==="blocked")return ["expired","paused","removed"].includes(c.status);
  return s==="all"||c.status===s;
}
function render(){
  const {clients,events}=model;
  $("identity").textContent=model.adminEmail;
  $("total").textContent=clients.length;
  const status=$("status").value;
  for(const card of document.querySelectorAll("[data-filter]")){
    const key=card.dataset.filter;
    card.querySelector("b").textContent=clients.filter(c=>matches(c,key)).length;
    card.setAttribute("aria-pressed",status===key);
  }
  const q=norm($("search").value.trim());
  const list=clients.filter(c=>matches(c,status)&&norm([c.name,c.email,c.plan].join(" ")).includes(q));
  page=Math.max(0,Math.min(page,Math.ceil(list.length/size)-1));
  $("rows").replaceChildren();
  for(const c of list.slice(page*size,(page+1)*size)){
    const r=el("tr");
    const add=(value,label)=>{const td=el("td");if(label)td.dataset.label=label;td.append(value);r.append(td);return td;};
    add(el("strong",c.name||c.email)).append(el("small",c.email));
    add(el("span",statusText[c.status],"pill "+c.status));
    add(c.plan,"Plano");add(format(c.until),"Validade");add(hour(c.login),"Último login");add(String(c.jobs),"Buscas");
    const manage=el("button","Gerenciar","secondary");manage.onclick=()=>edit(c);add(manage);
    $("rows").append(r);
  }
  $("grid").hidden=!list.length;
  $("empty").hidden=!!list.length;
  $("empty").querySelector("h2").textContent=clients.length?"Nenhum resultado":"Nenhum cliente cadastrado";
  $("empty").querySelector("p").textContent=clients.length?"Experimente outro termo ou limpe os filtros.":"Cadastre o e-mail, o plano e a validade do primeiro acesso.";
  $("first").textContent=clients.length?"Limpar filtros":"Cadastrar cliente";
  $("range").textContent=list.length?(page*size+1)+"–"+Math.min((page+1)*size,list.length)+" de "+list.length:"0 clientes";
  $("prev").disabled=!page;$("next").disabled=(page+1)*size>=list.length;
  $("log").replaceChildren();
  for(const item of events){
    const li=el("li"),desc=el("div");
    desc.append(el("strong",eventText[item.event]),el("small",item.email+" · "+item.plan+" · até "+format(item.until)));
    li.append(desc,el("time",hour(item.time)));$("log").append(li);
  }
  if(!events.length)$("log").append(el("li","Ainda não houve alterações de acesso."));
}
function view(tab){
  for(const b of document.querySelectorAll("[data-view]"))b.setAttribute("aria-pressed",b.dataset.view===tab);
  $("clients").hidden=tab!=="clients";$("events").hidden=tab!=="events";
}
function filter(s){
  view("clients");$("status").value=s;$("search").value="";page=0;render();
}
function edit(c){
  current=c||null;
  $("form").reset();$("message").textContent="";
  $("title").textContent=c?"Gerenciar cliente":"Novo acesso";
  $("badge").replaceChildren();
  if(c)$("badge").append(el("span",statusText[c.status],"pill "+c.status));
  $("name").value=c?.name||"";$("email").value=c?.email||"";$("email").readOnly=!!c;
  $("plan").value=c?.plan||"Mensal";$("until").value=c?.until||day(model.today,29);
  $("until").min=c?"":model.today;$("until").max=day(model.today,3650);
  $("periods").hidden=!!c;$("manage").hidden=!c;
  $("tip").textContent=c?"A renovação soma dias à validade atual ou começa hoje se o prazo já acabou. Um acesso suspenso exige reativação.":"Após salvar, copie o link para enviar ao cliente. O cliente define a própria senha. Para e-mails externos, configure o SMTP do Supabase.";
  $("save").textContent=c?"Salvar alterações":"Criar acesso";
  $("block").textContent=c?.paused?"Reativar acesso":"Suspender acesso";
  $("block").classList.toggle("resume",!!c?.paused);
  $("copy").hidden=c?.status!=="pending";
  if(!$("drawer").open)$("drawer").showModal();
}
function message(text,ok=false){$("message").textContent=text;$("message").classList.toggle("ok",ok);}
async function refresh(){
  const seq=++refreshSeq;
  $("refresh").disabled=true;
  try{
    const data=await api("list");
    if(seq!==refreshSeq)return;
    model=data;render();$("loading").hidden=true;$("content").hidden=false;
  }finally{if(seq===refreshSeq)$("refresh").disabled=false;}
}
async function change(action,extras={}){
  if(busy)return;
  busy=true;
  const buttons=[...$("form").querySelectorAll("button")];
  buttons.forEach(b=>b.disabled=true);
  message("Salvando…",true);
  let saved=false;
  try{
    const result=await api(action,{...extras,id:current?.id,revision:current?.revision});
    saved=true;
    await refresh();
    filter("all");
    if(action==="create"){
      edit(model.clients.find(c=>c.id===result.id));
      message("Acesso criado. Copie o link e envie ao cliente pelo canal de sua preferência.",true);
    }else{
      $("drawer").close();toast(eventText[action]+".");
    }
  }catch(e){message(saved?"Alteração salva. Atualize a lista antes de continuar.":e.message);}
  finally{buttons.forEach(b=>b.disabled=false);busy=false;}
}
$("form").onsubmit=e=>{
  e.preventDefault();
  if(current&&$("until").value<model.today&&!confirm("Esta data já passou. O cliente perderá o acesso. Continuar?"))return;
  change(current?"edit":"create",{name:$("name").value.trim(),email:$("email").value.trim(),plan:$("plan").value.trim(),until:$("until").value});
};
$("renew").onclick=()=>{
  const days=Number($("duration").value);
  if(confirm("Renovar o acesso de "+current.email+" por mais "+days+" dias?"))change("renew",{days});
};
$("block").onclick=()=>{
  if(!current.paused&&!confirm("Suspender "+current.email+"? Buscas em andamento serão interrompidas. O histórico será preservado."))return;
  change(current.paused?"resume":"pause");
};
$("copy").onclick=async()=>{
  const link=location.origin+"/login.html#criar";
  try{await navigator.clipboard.writeText(link);message("Link copiado. Peça ao cliente que use o e-mail cadastrado.",true);}
  catch{message("Copie este endereço: "+link,true);}
};
$("create").onclick=()=>edit();
$("first").onclick=()=>model.clients.length?filter("all"):edit();
$("close").onclick=()=>$("drawer").close();
$("drawer").oncancel=e=>{if(busy)e.preventDefault();};
$("refresh").onclick=()=>refresh().catch(e=>toast(e.message));
$("status").onchange=$("search").oninput=()=>{page=0;render();};
$("prev").onclick=()=>{page--;render();};$("next").onclick=()=>{page++;render();};
for(const b of document.querySelectorAll("[data-filter]"))b.onclick=()=>filter($("status").value===b.dataset.filter?"all":b.dataset.filter);
for(const b of document.querySelectorAll("[data-view]"))b.onclick=()=>view(b.dataset.view);
for(const b of document.querySelectorAll("[data-days]"))b.onclick=()=>$("until").value=day(model.today,Number(b.dataset.days)-1);
$("logout").onclick=async()=>{
  try{
    const result=await fetch("/api/jobs?session=end",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
    if(!result.ok)throw Error();
    for(const k of Object.keys(sessionStorage))if(k.startsWith("ms:"))sessionStorage.removeItem(k);
    login();
  }catch{toast("Não foi possível sair. Tente novamente.");}
};
window.addEventListener("pageshow",e=>{if(e.persisted)location.reload();});
document.addEventListener("visibilitychange",()=>{
  if(!document.hidden&&model&&!busy)refresh().catch(e=>toast(e.message));
});
refresh().catch(e=>{$("loading").textContent=e.message;});
setInterval(()=>{if(!document.hidden&&!busy&&!$("drawer").open&&model)refresh().catch(()=>{});},60000);
