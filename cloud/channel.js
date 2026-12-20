"use strict";
const $=id=>document.getElementById(id);
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
const icons={
  clip:"M20 11.5 11.4 20a6 6 0 0 1-8.5-8.5L12 2.6a4 4 0 1 1 5.7 5.6l-9 9a2 2 0 0 1-2.8-2.8L14.5 6",
  mic:"M9 5a3 3 0 0 1 6 0v6a3 3 0 1 1-6 0zM5 10v1a7 7 0 0 0 14 0v-1M12 18v4m-4 0h8",
  stop:"M6 6h12v12H6z",
  link:"M9 15l6-6M8 10l-3 3a4.24 4.24 0 1 0 6 6l3-3M16 14l3-3a4.24 4.24 0 0 0-6-6l-3 3",
  chat:"M3 4h18v13H10l-6 4V4M8 9h8M8 13h5",x:"M6 6l12 12M18 6 6 18",
  plus:"M12 5v14M5 12h14",send:"M3 10L21 3l-7 18-3-8zM11 13 21 3",
  check:"M8 12l3 3 5-6M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0",
  search:"M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6",
  edit:"M4 15L16 3l5 5L9 20H4zM13 6l5 5",play:"M7 4l13 8-13 8z",
  save:"M4 3h13l4 4v14H4zM8 3v6h8V3M8 21v-8h9v8",
  file:"M5 3h10l5 5v13H5zM14 3v6h6M9 14h6M9 17h4",
  users:"M13 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M2 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2m0-17a4 4 0 0 1 0 8m2 3a5 5 0 0 1 4 5v1",
  gear:"M12 8a4 4 0 1 1 0 8 4 4 0 1 1 0-8M4 7l3-3 3 1 2-3 3 3h3l2 4-1 3 2 3-3 4-3-1-3 4-3-3H6l-3-4 2-3z",
  bolt:"M14 2L4 14h7l-1 8 10-12h-7z",qr:"M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h4v4M14 18v3h3M21 13v1"
};
for(const item of document.querySelectorAll("[data-ic]"))item.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+icons[item.dataset.ic]+'"/></svg>';
const titles={disparo:["Disparos","Selecione uma lista, prepare a mensagem e acompanhe os envios."],conexao:["Conexão","Vincule o WhatsApp usado nas suas campanhas."]};
const page=Object.hasOwn(titles,document.body.dataset.area)?document.body.dataset.area:"conexao";
const states={offline:"Desconectado",starting:"Abrindo WhatsApp…",qr:"Escaneie o QR Code",syncing:"Sincronizando…",ready:"Conectado",error:"Conexão interrompida"};
const labels={draft:"Rascunho",running:"Ativa",paused:"Pausada",cancelled:"Cancelada",done:"Concluída",batch:"Lote concluído"};
const date=ms=>new Date(ms).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo",dateStyle:"short",timeStyle:"short"});
const norm=s=>s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
const wizard=$("wizard");
let refreshing=false,online=false,status={},campaigns=[],timer,lastList=0;
let initialList=/^#(lista|selecao)=([0-9a-f-]{36})$/.exec(location.hash);
const {api,cloud,login,hosted}=window.connectBook(page,()=>status.number);
$("pageTitle").textContent=titles[page][0];$("intro").textContent=titles[page][1];document.title=titles[page][0]+" · Listas de empresas";
$("engineCloud").setAttribute("aria-pressed",String(hosted));
$("engineLocal").setAttribute("aria-pressed",String(!hosted));
$("engineTitle").textContent=hosted?"Nuvem · teste":"Conector do Windows";
$("engineHint").textContent=hosted?"Para ver suas listas e campanhas antigas, selecione Windows. Confira os descadastros antes do primeiro disparo.":"Suas listas e campanhas locais ficam neste computador.";
if(hosted){
  $("offlineTitle").textContent="Conector da nuvem indisponível";
  $("engineInfo").querySelector("b").textContent="Conexão temporária";
  $("engineInfo").querySelector("p").textContent="Escaneie o QR a cada sessão. O WhatsApp será desconectado após a última campanha ou 15 minutos sem campanha ativa. Esta integração é não oficial e o número pode sofrer restrições.";
  $("engineCampaign").textContent="Recomendamos manter o computador ligado e acompanhar os envios. Ao encerrar a última campanha o número será desconectado. Libere o próximo lote em até 15 minutos ou escaneie um novo QR.";
  $("engineSender").textContent="WhatsApp · sessão temporária na Vercel";
}
function chooseEngine(next){
  if(next===hosted)return;
  if(!confirm("Cada ambiente tem listas, bloqueios e histórico próprios. Trocar de ambiente não interrompe disparos em andamento. Continuar?"))return;
  try{localStorage.setItem("wa-location",next?"vercel":"windows");location.replace(location.pathname);}
  catch{notice("Permita o armazenamento de preferências no navegador.");}
}
$("engineCloud").onclick=()=>chooseEngine(true);
$("engineLocal").onclick=()=>chooseEngine(false);
function notice(text,ok=false){
  if(wizard.open){$("problem").hidden=!text;$("problem").textContent=text;return;}
  $("notice").hidden=!text;$("notice").textContent=text;$("notice").classList.toggle("ok",ok);
  clearTimeout(timer);if(ok)timer=setTimeout(()=>$("notice").hidden=true,6500);
}
const report=e=>notice(e.message||"Ocorreu um erro. Tente novamente.");
const act=fn=>async e=>{
  const node=e.currentTarget;if(node.disabled)return;
  node.disabled=true;
  try{await fn(e);}catch(err){report(err);}finally{node.disabled=false;}
};
function button(text,fn,cls="secondary"){
  const b=el("button",text,cls);b.type="button";b.onclick=act(fn);return b;
}
function connection(s){
  status=s;const ready=s.status==="ready",waiting=["starting","syncing","qr"].includes(s.status);
  const reasons={finished:"Disparos finalizados. Número desconectado.",idle:"Sessão encerrada por inatividade.",expired:"Sessão expirada. Conecte novamente."};
  const label=s.ending?"Desconectando…":ready?"WhatsApp +"+s.number:states[s.status]||"Conector indisponível";
  $("state").textContent=label;$("state").classList.toggle("connected",ready);
  $("sender").textContent=label;
  $("connect").hidden=ready||waiting||s.ending===true;
  $("disconnect").hidden=!waiting&&!ready;
  $("disconnect").textContent=ready?"Desconectar":"Cancelar conexão";
  $("inbox").hidden=!ready;
  $("qrEmpty").hidden=!!s.qr||ready;
  $("qr").hidden=!s.qr;
  if(s.qr&&$("qr").src!==s.qr)$("qr").src=s.qr;
  else if(!s.qr)$("qr").removeAttribute("src");
  const end=s.temporary&&s.status==="offline"&&!s.ending?reasons[s.reason]:"";
  $("qrStatus").textContent=end||label;
  const message=s.warning?"Confira no celular se o dispositivo foi desvinculado.":end||"";
  $("sessionInfo").textContent=message;$("sessionInfo").hidden=!message;
  $("qrHelp").textContent=s.asleep?"Clique em Gerar QR Code para iniciar o servidor de teste.":ready?(s.temporary?"A sessão termina ao concluir os disparos.":"Seu número está vinculado a esta conta."):"O QR Code é pessoal. Não compartilhe a imagem.";
}
let retryAt=0,retryDelay=5000;
async function refresh(force=false,interactive=false){
  if(refreshing||(!force&&document.hidden))return;
  refreshing=true;
  try{
    const s=await api("status",{qr:page==="conexao"},interactive);
    connection(s);online=true;
    $("offline").hidden=true;$(page).hidden=false;
    $("new").hidden=page!=="disparo";
    if(page==="disparo"&&(force||Date.now()-lastList>8000)){
      campaigns=await api("list",{},interactive);lastList=Date.now();renderList();
    }
    if(page==="disparo"&&initialList){
      const [,kind,key]=initialList;initialList=null;history.replaceState(null,"",location.pathname);
      if(kind==="lista")edit(null,{id:key});
      else{
        let pick;
        try{
          pick=JSON.parse(sessionStorage.getItem("campaignSelection"));
          if(pick?.key===key)sessionStorage.removeItem("campaignSelection");
        }catch{}
        if(pick?.key===key&&Array.isArray(pick.ids)&&Date.now()-pick.time<900000)edit(null,pick);
        else notice("Seleção expirada. Volte a Minhas listas e escolha os contatos novamente.");
      }
    }
    retryDelay=5000;
  }catch(e){
    online=false;connection({number:status.number});$("offline").hidden=false;
    retryAt=Date.now()+retryDelay;retryDelay=Math.min(30000,2*retryDelay);
    $("offlineInfo").textContent=e.message+(hosted?"":" Vamos tentar reconectar automaticamente.");
    $(page).hidden=true;$("new").hidden=true;
  }finally{refreshing=false;}
}
$("retry").onclick=act(()=>refresh(true,true));
$("connect").onclick=act(async()=>connection(await api("connect")));
$("disconnect").onclick=act(async()=>{
  if(confirm("Encerrar a conexão e pausar as campanhas deste número?"))connection(await api("disconnect"));
});
$("logout").onclick=act(async()=>{
  const r=await fetch("/api/jobs?session=end",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
  if(r.ok)login();else throw Error("Não foi possível sair.");
});
window.addEventListener("pageshow",e=>{if(e.persisted)location.reload();});
document.addEventListener("visibilitychange",()=>{if(!document.hidden)refresh(true);});
function renderList(){
  $("total").textContent=campaigns.length;
  $("running").textContent=campaigns.filter(c=>c.status==="running").length;
  $("drafts").textContent=campaigns.filter(c=>c.status==="draft").length;
  $("sent").textContent=campaigns.reduce((n,c)=>n+c.sent,0);
  const wrap=$("campaigns");wrap.replaceChildren();
  const rows=campaigns.filter(c=>norm(c.title).includes(norm($("find").value)));
  if(!rows.length){
    const empty=el("div",undefined,"empty");
    empty.append(el("h3",campaigns.length?"Nenhum resultado":"Nenhuma campanha criada"));
    if(!campaigns.length)empty.append(el("p","Escolha os destinatários, escreva a mensagem e defina o intervalo de envio."),button("Criar primeira campanha",()=>edit()));
    wrap.append(empty);
  }
  for(const c of rows){
    const row=el("div",undefined,"campaign"),info=el("div",undefined,"stretch");
    const waiting=c.status==="running"&&c.next>Date.now();
    info.append(el("b",c.title),el("p",c.sent+" enviadas · "+c.processed+" de "+c.count+" processados · "+c.delay+" s entre envios"+
      (waiting?" · A partir de "+date(c.next):"")));
    row.append(info,el("span",waiting?"Agendada":labels[c.status],"badge "+c.status));
    if(c.status==="draft")row.append(button("Editar",async()=>edit(await api("get",{id:c.id}))));
    else row.append(button("Detalhes",async()=>details(await api("get",{id:c.id}))));
    const control=async(op,label)=>{
      if(op!=="pause"&&!confirm(label+" “"+c.title+"”?"))return;
      await api(op,{id:c.id});await refresh(true);
    };
    if(c.status==="running")row.append(button("Pausar",()=>control("pause")));
    if(["paused","batch"].includes(c.status)){
      const label=c.status==="batch"?"Liberar próximo lote":"Retomar";
      row.append(button(label,()=>control("resume",label)),button("Cancelar",()=>control("cancel","Cancelar campanha"),"quiet"));
    }
    wrap.append(row);
  }
}
function details(c){
  const map={sending:"Enviando",unknown:"Sem confirmação. Confira no WhatsApp.",blocked:"Pediu para sair",invalid:"Número indisponível",sent:"Enviada",skipped:"Ignorada"};
  const out=$("report");out.replaceChildren(el("h3",c.title),el("p",labels[c.status]+" · "+c.people.length+" contatos · Lote de "+c.batch+" · "+c.delay+" s"));
  for(const l of c.log){
    const r=c.people[l.index];out.append(el("p",date(l.time)+" · "+(r.name||r.phone)+" · "+map[l.status]));
  }
  $("detail").showModal();
}
$("find").oninput=renderList;$("endDetail").onclick=()=>$("detail").close();

let leads=[],selected=new Map(),step=0,current=null,media=null,saving=false,reading=false;
const tabs=[...document.querySelectorAll(".steps button")];
const sections=[...document.querySelectorAll(".step")];
function normalizePhone(raw,ddi=$("ddi").value){
  let s=String(raw||"").replace(/^'/,"").trim();
  if(!/^\+?[\d\s().-]+$/.test(s))return "";
  let d=s.replace(/\D/g,"");
  if(s.startsWith("00"))d=d.slice(2);
  else if(!s.startsWith("+")){
    if(ddi==="55"&&[10,11].includes(d.length))d="55"+d;
    else if(ddi==="55"&&!/^55\d{10,11}$/.test(d))return "";
    else if(ddi!=="55"&&!(d.startsWith(ddi)&&d.length>=11))d=ddi+d;
  }
  return /^[1-9]\d{7,14}$/.test(d)?d:"";
}
function addPerson(raw,name="",company="",lead=""){
  const phone=normalizePhone(raw);
  if(!phone||selected.has(phone)||selected.size>=5000)return false;
  selected.set(phone,{phone,name:name.trim().slice(0,180),company:company.slice(0,180),lead,raw:String(raw).slice(0,45)});
  return true;
}
function matches(){
  const q=norm($("leadSearch").value.trim());
  return leads.filter(l=>l.phone&&!l.blocked&&norm([l.company,l.name,l.phone].join(" ")).includes(q));
}
function renderPeople(){
  const list=matches(),container=$("people");
  container.replaceChildren();
  for(const l of list.slice(0,500)){
    const label=el("label"),check=el("input");
    const phone=l.phone;
    check.type="checkbox";check.checked=selected.has(phone);
    check.onchange=()=>{
      if(check.checked)addPerson("+"+l.phone,l.name||l.company,l.company);
      else selected.delete(phone);
      changed();
    };
    label.append(check,el("span",l.company||l.name||"Contato"),el("small","+"+phone));container.append(label);
  }
  if(!list.length)container.append(el("p",$("source").value?"Nenhum contato disponível para esse filtro.":"Escolha uma lista ou adicione números abaixo."));
  $("available").textContent=leads.length?list.length+" disponíveis de "+leads.length+" · Pedidos de saída e contatos sem telefone válido ficam de fora."+(list.length>500?" Exibindo os primeiros 500.":""):"";
  $("selectAll").textContent="Adicionar filtrados ("+list.length+")";
  $("selected").textContent=selected.size===1?"1 selecionado":selected.size+" selecionados";
  $("chosen").replaceChildren();
  for(const r of selected.values()){
    const line=el("div",undefined,"line");
    line.append(el("span",(r.name||"Sem nome")+" · +"+r.phone),button("Remover",()=>{selected.delete(r.phone);changed();},"quiet"));
    $("chosen").append(line);
  }
}
function changed(){$("consent").checked=false;renderPeople();}
$("leadSearch").oninput=renderPeople;
$("source").onchange=()=>readSource().catch(report);
$("selectAll").onclick=()=>{
  for(const l of matches())addPerson("+"+l.phone,l.name||l.company,l.company);
  changed();
};
$("clear").onclick=()=>{selected.clear();changed();};
$("add").onclick=()=>{
  if(!addPerson($("manualPhone").value,$("manualName").value))return notice("Confira o número, o DDI e se o contato já está na seleção.");
  $("manualPhone").value=$("manualName").value="";notice("");changed();
};
$("ddi").onchange=()=>{
  const prev=[...selected.values()];selected.clear();
  for(const p of prev)addPerson(p.raw||"+"+p.phone,p.name,p.company,p.lead);
  changed();if(prev.length)notice("Confira os números com o novo DDI e confirme de novo a autorização na etapa Destinatários.");
};
$("csv").onchange=async e=>{
  const file=e.target.files[0];if(!file)return;
  try{
    if(file.size>2000000)throw Error("Use um CSV de até 2 MB.");
    const rows=window.readTable(await file.text()),head=rows[0].map(norm);
    const phone=head.findIndex(k=>["telefone","phone","numero","whatsapp"].includes(k));
    const name=head.findIndex(k=>["nome","name","empresa","title"].includes(k));
    if(phone>=0)rows.shift();
    let n=0;
    for(const r of rows)if(addPerson(r[phone>=0?phone:r.length===1?0:1],r[name>=0?name:0]||""))n++;
    $("importInfo").textContent=n+" adicionados · "+(rows.length-n)+" inválidos, repetidos ou acima do limite de 5.000 contatos.";
    changed();
  }catch(err){report(err);}finally{e.target.value="";}
};
let version=0;
async function readSource(preselect=null){
  const seq=++version,id=$("source").value;
  leads=[];$("leadSearch").value="";renderPeople();
  if(!id)return;
  const list=await api("contacts",{id});
  if(seq!==version||!wizard.open)return;
  if(list.archived)throw Error("Restaure essa lista antes de usá-la.");
  leads=list.people;
  if(preselect){
    if(preselect.ids&&preselect.revision!==list.revision)throw Error("A lista mudou. Volte a Minhas listas e confira a seleção.");
    const ids=preselect.ids?new Set(preselect.ids):null;
    for(const r of matches())if(!ids||ids.has(r.id))addPerson("+"+r.phone,r.name||r.company,r.company);
    if(!$("name").value)$("name").value=list.title.slice(0,100);
    $("consent").checked=false;
    $("progress").textContent="Passo 1 de 5 · "+selected.size+" contatos selecionados";
  }
  renderPeople();
}
async function loadLeads(pick){
  const id=pick?.id;
  const seq=++version;leads=[];$("source").length=1;renderPeople();
  const rows=await api("lists");
  if(seq!==version||!wizard.open)return;
  for(const r of rows)if(!r.archived)$("source").add(new Option(r.title+" ("+r.total+")",r.id));
  if(id){$("source").value=id;if(!$("source").value)throw Error("Lista indisponível.");await readSource(pick);}
}
function variant(text=""){
  if($("variants").childElementCount>=12)return notice("Use até 12 variações.");
  const card=el("div",undefined,"variant"),line=el("div",undefined,"line"),input=el("textarea");
  input.rows=3;input.value=text;input.placeholder="Oi {{primeiro_nome_lead}}, tudo bem?";input.maxLength=3500;
  input.setAttribute("aria-label","Mensagem da campanha");
  const vars=el("select");vars.setAttribute("aria-label","Inserir variável");
  vars.add(new Option("Variáveis",""));
  for(const tag of ["primeiro_nome_lead","nome","empresa","numero"])vars.add(new Option(tag.replaceAll("_"," "),tag));
  vars.onchange=()=>{if(vars.value)input.setRangeText("{{"+vars.value+"}}",input.selectionStart,input.selectionEnd,"end");vars.value="";input.focus();};
  line.append(el("span","Mensagem","stretch"),vars,button("Remover",()=>{
    if($("variants").childElementCount>1)card.remove();else input.value="";
  },"quiet"));
  card.append(line,input);$("variants").append(card);
}
$("variation").onclick=()=>variant();
$("write").onclick=()=>$("models").hidden=true;
$("templates").onclick=()=>{
  $("models").hidden=false;$("models").replaceChildren();
  if(!campaigns.length)$("models").append(el("p","Salve uma campanha como rascunho para reutilizar seus textos."));
  for(const c of campaigns)$("models").append(button(c.title,async()=>{
    const data=await api("get",{id:c.id});
    $("variants").replaceChildren();data.messages.forEach(variant);$("models").hidden=true;
  }));
};
function setFile(f){media=f;$("fileName").textContent=f?.name||"";$("removeFile").hidden=!f;}
$("removeFile").onclick=()=>setFile(null);
$("attachment").onchange=e=>{
  const f=e.target.files[0];if(!f)return;e.target.value="";
  if(!f.size||f.size>8*1024*1024)return notice("Escolha um anexo de até 8 MB.");
  const r=new FileReader();reading=true;
  r.onload=()=>setFile({name:f.name.slice(-128),type:f.type,data:r.result.split(",")[1]});
  r.onerror=()=>notice("Não foi possível ler o arquivo.");r.onloadend=()=>reading=false;r.readAsDataURL(f);
};
const messages=()=>[...$("variants").querySelectorAll("textarea")].map(n=>n.value.trim());
function showStep(n){
  step=n;notice("");
  tabs.forEach((b,i)=>{if(i===n)b.setAttribute("aria-current","step");else b.removeAttribute("aria-current");sections[i].hidden=i!==n;});
  $("stepCount").textContent="Passo "+(n+1)+" de 5";$("progress").textContent=$("stepCount").textContent+" · "+tabs[n].textContent;
  $("prev").disabled=n===0;$("next").textContent=n===4?"Salvar e ativar":"Próximo →";
  $("wizardBody").scrollTop=0;
  tabs[n].scrollIntoView({block:"nearest",inline:"nearest"});
  if(n===1)renderPeople();
  if(n===2||n===4){
    if(n===2)refresh(true);
    const r=Array.from(selected.values())[0];
    $(n===4?"sample":"preview").textContent=(messages()[0]||"Escreva uma mensagem na primeira etapa.")
      .replaceAll("{{primeiro_nome_lead}}",r?.name.split(/\s+/)[0]||"").replaceAll("{{nome}}",r?.name||"")
      .replaceAll("{{numero}}",r?.phone||"").replaceAll("{{empresa}}",r?.company||r?.name||"")+(media?"\nAnexo · "+media.name:"");
  }
  if(n===4)$("review").textContent=summary();
}
function summary(){
  return (selected.size===1?"1 destinatário":selected.size+" destinatários")+" · "+(messages().length===1?"1 mensagem":messages().length+" variações")+" · "+$("delay").value+" s entre envios · lotes de "+$("batch").value+
    " · "+($("start").value?$("start").value.replace("T"," ")+" (Brasília)":"Início após confirmação")+
    ($("business").checked?" · Das 9h às 18h":"")+($("weekdays").checked?" · Dias úteis":"");
}
tabs.forEach((b,i)=>b.onclick=()=>showStep(i));
$("prev").onclick=()=>showStep(Math.max(0,step-1));
$("next").onclick=()=>step===4?save(true):showStep(step+1);

function edit(c=null,pick=null){
  current=c;
  $("wizardTitle").textContent=c?"Editar campanha":"Nova campanha";
  $("name").value=c?.title||"";$("description").value=c?.description||"";
  $("variants").replaceChildren();(c?.messages||[""]).forEach(variant);
  $("models").hidden=true;setFile(c?.media||null);
  selected=new Map((c?.people||[]).map(r=>[r.phone,r]));
  $("ddi").value=c?.ddi||"55";$("delay").value=c?.delay||60;$("batch").value=c?.batch||20;
  $("start").value=c?.start?new Date(c.start-10800000).toISOString().slice(0,16):"";
  $("business").checked=!!c?.business;$("weekdays").checked=!!c?.weekdays;
  $("consent").checked=false;
  for(const id of ["manualName","manualPhone","leadSearch","source"])$(id).value="";
  $("importInfo").textContent="";$("chosen").closest("details").open=false;
  $("sender").textContent=$("state").textContent;wizard.showModal();showStep(0);loadLeads(pick).catch(report);
}
$("new").onclick=()=>edit();
function closeWizard(){
  if(!saving&&!reading&&confirm("Fechar sem salvar as alterações?"))wizard.close();
}
$("close").onclick=closeWizard;wizard.oncancel=e=>{e.preventDefault();closeWizard();};
async function save(active){
  if(saving||reading)return;
  const title=$("name").value.trim(),start=$("start").value?Date.parse($("start").value+":00-03:00"):0;
  function problem(n,text){showStep(n);notice(text);}
  if(!title)return problem(0,"Informe o nome da campanha.");
  if(active&&messages().some(m=>!m))return problem(0,"Escreva o texto de cada variação.");
  if(active&&(!selected.size||!$("consent").checked))return problem(1,"Selecione os contatos e confirme que autorizaram os envios.");
  if(active&&status.status!=="ready")return problem(2,"Conecte o número de WhatsApp antes de ativar.");
  if(!$("delay").checkValidity()||!$("delay").value||!$("batch").checkValidity()||!$("batch").value||!Number.isFinite(start))
    return problem(3,"Confira o intervalo, o lote e o agendamento.");
  if(active&&start&&start<Date.now()-60000)return problem(3,"Escolha uma data futura ou deixe o agendamento vazio.");
  const data={id:current?.id,revision:current?.revision,title,description:$("description").value,media,
    messages:messages(),people:Array.from(selected.values()),consent:active&&$("consent").checked,
    delay:Number($("delay").value),batch:Number($("batch").value),start,ddi:$("ddi").value,
    business:$("business").checked,weekdays:$("weekdays").checked,sender:status.number||"",
    create:false,stage:"",tags:[]};
  if(active){
    showStep(4);
    if(!confirm("Ativar “"+title+"” pelo WhatsApp +"+data.sender+"?\n\n"+summary()+"\n\n"+
      data.messages.map((m,i)=>(i+1)+". "+m.slice(0,160)).join("\n")+(media?"\nAnexo · "+media.name:"")+
      "\n\nO conector poderá continuar enviando com a aba fechada. Esta integração não oficial pode levar a bloqueio do número."))return;
  }
  saving=true;
  try{
    await api(active?"activate":"draft",{data});
    wizard.close();notice(active?"Campanha ativada. Acompanhe os envios em Disparos.":"Rascunho salvo. Acesse Disparos para editar.",true);
    lastList=0;await refresh(true);
  }catch(e){report(e);}finally{saving=false;}
}
$("draft").onclick=()=>save(false);$("activate").onclick=()=>save(true);
(async()=>{
  try{
    const profile=await cloud("session=profile");
    window.showAdminLink(profile.admin);
    await refresh(true,true);
    // Somente a leitura de estado é repetida. Nunca repetir envios.
    setInterval(()=>{if(online||Date.now()>=retryAt)refresh();},page==="conexao"?3500:6000);
  }catch(e){report(e);}
})();
