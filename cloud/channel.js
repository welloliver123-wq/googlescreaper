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
const titles={disparo:["Disparo","Organize campanhas com os contatos que autorizaram mensagens."],conexao:["Conexão","Vincule um número de WhatsApp à sua conta."],conversas:["Conversas","Acompanhe conversas individuais do WhatsApp conectado."]};
const page=Object.hasOwn(titles,document.body.dataset.area)?document.body.dataset.area:"conexao";
const stageNames={new:"Novo",contact:"Em contato",proposal:"Proposta",won:"Ganho",lost:"Perdido"};
const states={offline:"Desconectado",starting:"Abrindo WhatsApp…",qr:"Escaneie o QR Code",syncing:"Sincronizando…",ready:"Conectado",error:"Conexão interrompida"};
const labels={draft:"Rascunho",running:"Ativa",paused:"Pausada",cancelled:"Cancelada",done:"Concluída",batch:"Lote concluído"};
const date=ms=>new Date(ms).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo",dateStyle:"short",timeStyle:"short"});
const norm=s=>s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
const wizard=$("wizard");
const pictures=window.createChatPictures(api);
let pendingPhone=["conversas","conexao"].includes(page)?(/^#tel=([1-9]\d{7,14})$/.exec(location.hash)?.[1]||""):"";
let opening=false,leadRow=null,lastChange=-1,readNumber=0;
if(pendingPhone&&page==="conexao")$("inbox").href="/conversas#tel="+pendingPhone;
let token="",profileId="",expires=0,renewing,refreshing=false,online=false,status={},campaigns=[],timer,chat="",threads=[],chatVersion="";
$("pageTitle").textContent=titles[page][0];$("intro").textContent=titles[page][1];document.title=titles[page][0]+" · Listas de empresas";
function login(){
  token="";document.body.style.visibility="hidden";
  location.replace("/login.html?"+page+(pendingPhone?"#tel="+pendingPhone:""));
}
function notice(text,ok=false){
  if(actions.open){$("actionError").textContent=text;return;}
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
async function cloud(url,options={}){
  const r=await fetch("/api/jobs?"+url,{cache:"no-store",...options});
  if(r.status===401||r.status===403){login();throw Error("Sessão encerrada.");}
  const data=await r.json();
  if(!r.ok)throw Error(data.message||"Serviço indisponível.");
  return data;
}
async function local(op,data={}){
  let r;
  try{
    r=await fetch("http://127.0.0.1:8794/channel",{method:"POST",cache:"no-store",credentials:"omit",redirect:"error",
      headers:{"Content-Type":"application/json","X-Channel":op==="pair"?"":token},body:JSON.stringify({op,...data}),signal:AbortSignal.timeout(op==="sendAttachment"?90000:35000)});
  }catch{
    if(op==="pair"||op==="status")throw Error("Abra o atalho “Abrir WhatsApp da plataforma.cmd” neste Windows e permita o acesso à rede local no navegador.");
    throw Error("Falha de comunicação com o conector. Se um envio estava em andamento, confira o histórico antes de repetir.");
  }
  if(r.status===401){token="";expires=0;}
  const result=await r.json();
  if(!r.ok)throw Error(result.message||"Falha no conector local.");
  return result;
}
async function pair(){
  const {code}=await cloud("channel=issue",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
  const grant=await local("pair",{code});
  if(profileId&&profileId!==grant.profile){
    document.body.style.visibility="hidden";location.reload();throw Error("A conta ou o conector mudou.");
  }
  profileId=grant.profile;token=grant.token;
  expires=Date.now()+70000;
}
async function api(op,data={}){
  const sender=status.number;
  if(!token||Date.now()>expires){
    if(!renewing)renewing=pair().finally(()=>renewing=null);
    await renewing;
  }
  return local(op,{sender,...data});
}
function connection(s){
  const wasReady=status.status==="ready";
  if(page==="conversas"&&status.number&&s.number!==status.number){
    pictures.clear();leadRow=null;
    drafts.clear();missed.clear();pendingText=null;resetThread();lastList=0;threads=[];$("threads").replaceChildren();
    actions.close();wizard.close();
  }
  status=s;const ready=s.status==="ready",waiting=["starting","syncing","qr"].includes(s.status);
  const label=ready?"WhatsApp +"+s.number:states[s.status]||"Conector indisponível";
  $("state").textContent=label;$("state").classList.toggle("connected",ready);
  $("sender").textContent=label;
  $("connect").hidden=ready||waiting;
  $("disconnect").hidden=!waiting&&!ready;
  $("disconnect").textContent=ready?"Desconectar":"Cancelar conexão";
  $("inbox").hidden=!ready;
  $("qrEmpty").hidden=!!s.qr||ready;
  $("qr").hidden=!s.qr;
  if(s.qr&&$("qr").src!==s.qr)$("qr").src=s.qr;
  else if(!s.qr)$("qr").removeAttribute("src");
  $("qrStatus").textContent=label;
  $("qrHelp").textContent=ready?"Seu número está vinculado a esta conta.":"O QR Code é pessoal. Não compartilhe a imagem.";
  if(page==="conversas"&&ready&&!wasReady){
    $("threads").replaceChildren(el("p","Carregando conversas…","center"));
    $("messages").replaceChildren(el("p","Abra uma conversa para ver as mensagens recentes.","center"));
    $("leadStatus").hidden=true;
  }
  if(!ready&&page==="conversas"){
    if(pendingPhone){
      const connect=el("a","Conectar WhatsApp","secondary");
      connect.href="/conexao#tel="+pendingPhone;
      $("leadStatus").hidden=waiting;$("leadStatus").replaceChildren("Conecte o WhatsApp para conversar com +"+pendingPhone+".",connect);
    }
    const hint=waiting?(s.status==="qr"?"Escaneie o QR Code na área Conexão.":label):"Conecte seu número na área Conexão.";
    resetThread();if(actions.open)actions.close();threads=[];$("threads").replaceChildren(el("p",hint,"center"));
    $("messages").replaceChildren();$("answer").hidden=true;$("chatTitle").textContent="Selecione uma conversa";
    document.querySelector(".chats").classList.remove("selected");
  }
}
async function openLead(){
  if(!pendingPhone||opening)return;
  const number=pendingPhone,panel=$("leadStatus"),sender=status.number;
  opening=true;panel.hidden=false;panel.textContent="Abrindo conversa com +"+number+"…";
  try{
    const row=await api("open",{phone:number});
    if(pendingPhone!==number||sender!==status.number)return;
    leadRow=row;
    const known=threads.find(t=>t.id===row.id);
    if(!known)threads.unshift(row);
    if(row.closed)$("threads").closest(".listPane").querySelector('[data-thread="closed"]').click();
    clearLead();
    await openThread(known||row);
  }catch(error){
    if(!pendingPhone)return report(error);
    panel.replaceChildren(error.message,button("Tentar novamente",openLead),button("Fechar",clearLead,"quiet"));
  }finally{opening=false;}
}
function clearLead(){
  pendingPhone="";$("leadStatus").hidden=true;
  history.replaceState(null,"",location.pathname);
}
let lastList=0,listing=false,lastRead=0,readChange=-1;
async function syncList(s){
  if(listing)return;
  listing=true;
  try{
    const rows=await api("chats");
    if(s.number!==status.number||status.status!=="ready")return;
    threads=rows;lastList=Date.now();lastChange=s.changes;
    if(leadRow&&chat===leadRow.id&&!threads.some(r=>r.id===chat))threads.unshift(leadRow);
    renderChats();
  }catch(e){
    if(s.number===status.number&&!threads.length){
      $("threads").replaceChildren(el("p","Não foi possível carregar a lista. Tentando de novo…","center"));
    }
  }finally{listing=false;}
}
let retryAt=0,retryDelay=5000;
async function refresh(force=false){
  if(refreshing||(!force&&document.hidden))return;
  refreshing=true;
  try{
    const s=await api("status",{qr:page==="conexao"});
    connection(s);online=true;
    $("offline").hidden=true;$(page).hidden=false;
    $("new").hidden=page!=="disparo";
    if(page==="disparo"&&(force||Date.now()-lastList>8000)){
      campaigns=await api("list");lastList=Date.now();renderList();
    }
    if(page==="conversas"&&s.status==="ready"){
      try{
        const openingLead=pendingPhone&&!$("leadStatus").querySelector("button");
        if(openingLead)void openLead();
        if(force||lastChange!==s.changes||Date.now()-lastList>12000)void syncList(s);
        if(!openingLead&&chat&&(force||readChange!==s.changes||Date.now()-lastRead>12000))await readChat(chat);
      }catch(e){report(e);}
    }
    retryDelay=5000;
  }catch(e){
    online=false;connection({number:status.number});$("offline").hidden=false;
    retryAt=Date.now()+retryDelay;retryDelay=Math.min(30000,2*retryDelay);
    $("offlineInfo").textContent=e.message+" Vamos tentar reconectar automaticamente.";
    $(page).hidden=true;$("new").hidden=true;
  }finally{refreshing=false;}
}
$("retry").onclick=act(()=>refresh(true));
$("connect").onclick=act(async()=>connection(await api("connect")));
$("disconnect").onclick=act(async()=>{
  if(confirm("Encerrar a conexão e pausar as campanhas deste número?"))connection(await api("disconnect"));
});
$("logout").onclick=act(async()=>{
  const r=await fetch("/api/jobs?session=end",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
  if(r.ok)login();else throw Error("Não foi possível sair.");
});
window.addEventListener("pageshow",e=>{if(e.persisted)location.reload();});
document.addEventListener("visibilitychange",()=>{if(!document.hidden){expires=0;refresh(true);}});
let filter="open",noteMode=false,info={},sending=false;
const actions=$("actions"),slot=$("actionContent");
const activeChat=()=>threads.find(r=>r.id===chat);
const actionIcon=k=>{const i=el("i");i.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+icons[k]+'"/></svg>';return i;};
const drafts=new Map();
const missed=new Map();
let pendingText=null;
function delivery(){
  const box=$("delivery"),key=chat+noteMode,failed=missed.get(key);
  box.hidden=true;box.replaceChildren();
  if(!chat)return;
  box.classList.toggle("warn",!!failed);
  if(failed){
    const restore=button("Recuperar texto",()=>{
      const field=$("reply");
      const combined=failed+(field.value?"\n"+field.value:"");
      if(combined.length>field.maxLength)return notice("O texto combinado passa do limite. Copie a mensagem anterior antes de dispensá-la.");
      field.value=combined;field.oninput();field.focus();field.setSelectionRange(0,failed.length);
      missed.delete(key);delivery();
    });
    box.append(el("span","Sem confirmação. Confira o histórico antes de repetir.\n"+failed),restore,
      button("Dispensar",()=>{missed.delete(key);delivery();},"quiet"));
  }else if(pendingText?.key===key){
    box.append(el("strong",noteMode?"Salvando…":"Enviando…"),el("span",pendingText.text));
  }else return;
  box.hidden=false;
}
function mode(note){
  noteMode=note;chatVersion="";
  $("writeChat").setAttribute("aria-pressed",String(!note));
  $("noteMode").setAttribute("aria-pressed",String(note));
  $("answer").classList.toggle("internal",note);
  $("inputHint").textContent=note?"Nota privada · Clique em Salvar":"Enter envia · Shift+Enter pula linha";
  $("reply").maxLength=note?1500:3500;
  $("reply").placeholder=note?"Nota privada, visível só neste computador":"Digite uma mensagem ou / para ações";
  $("reply").value=drafts.get(chat+note)||"";
  $("sendReply").replaceChildren(actionIcon(note?"save":"send"),note?"Salvar":"Enviar");
  $("sendReply").setAttribute("aria-label",note?"Salvar":"Enviar");
  delivery();
  if(note)showNotes();
}
$("reply").oninput=()=>drafts.set(chat+noteMode,$("reply").value);
$("reply").addEventListener("keydown",e=>{
  if(e.key!=="Enter"||e.shiftKey||e.altKey||e.ctrlKey||e.metaKey||e.isComposing||e.keyCode===229||noteMode)return;
  e.preventDefault();
  if(!e.repeat&&!sending&&chat&&$("reply").value.trim())$("answer").requestSubmit();
});
$("writeChat").onclick=act(async()=>{mode(false);await readChat(chat);});
$("noteMode").onclick=()=>mode(true);
function showNotes(){
  pictures.detach($("messages"));
  const box=$("messages");box.replaceChildren(el("div","Notas internas · não são enviadas ao WhatsApp","center"));
  for(const item of info.notes||[]){
    const n=el("div",item.text,"bubble note");n.append(el("small",date(item.at)));box.append(n);
  }
}
function renderChats(){
  const q=norm($("chatFind").value.trim());
  pictures.detach($("threads"));
  $("threads").replaceChildren();
  for(const row of threads){
    if((filter==="closed")!==!!row.closed||filter==="waiting"&&row.mine||filter==="unread"&&!row.unread||
      !norm(row.name+" "+row.id.split("@")[0]).includes(q))continue;
    const b=button("",()=>openThread(row),"thread");
    const avatar=el("span","","avatar");pictures.avatar(avatar,row);
    const label=el("div",undefined,"stretch"),meta=el("div",undefined,"threadTime");
    label.append(el("b",row.name),el("small",(row.mine?"Você · ":"")+(row.last||"Mensagem")));
    meta.append(el("small",row.time?date(row.time*1000).slice(-5):"Nova"));
    if(row.unread)meta.append(el("span",row.unread,"unread"));
    b.append(avatar,label,meta);
    if(row.id===chat)b.setAttribute("aria-current","true");$("threads").append(b);
  }
  if(!$("threads").childElementCount)$("threads").append(el("p","Nenhuma conversa neste filtro.","center"));
}
function resetThread(){
  composer?.discard();
  pictures.detach($("messages"));$("chatAvatar").hidden=true;$("chatAvatar").replaceChildren();delete $("chatAvatar").dataset.contact;
  readNumber++;
  chat="";info={};chatVersion="";
  delivery();
  $("chatTitle").textContent="Selecione uma conversa";$("phone").textContent="";
  for(const id of ["answer","modes","finish","crmAction"])$(id).hidden=true;
  $("messages").replaceChildren(el("p","Abra uma conversa para ver as mensagens recentes.","center"));
  document.querySelector(".chats").classList.remove("selected");
}
for(const b of document.querySelectorAll("[data-thread]"))b.onclick=()=>{
  filter=b.dataset.thread;
  for(const opt of document.querySelectorAll("[data-thread]"))opt.setAttribute("aria-pressed",String(opt===b));
  resetThread();renderChats();
};
async function openThread(row){
  if(pendingPhone)clearLead();
  resetThread();chat=row.id;mode(false);
  $("chatAvatar").hidden=false;pictures.avatar($("chatAvatar"),row);
  $("chatTitle").textContent=row.name;
  $("finish").textContent=row.closed?"Reabrir":"Finalizar";
  $("messages").replaceChildren(el("p","Carregando…","center"));
  document.querySelector(".chats").classList.add("selected");
  renderChats();
  const data=await api("chatInfo",{id:row.id});
  if(chat!==row.id)return;
  info=data;
  $("phone").textContent=data.phone?"+"+data.phone:"Conversa individual";
  $("finish").hidden=false;$("crmAction").hidden=!data.phone;
  $("answer").hidden=$("modes").hidden=false;
  await readChat(chat);
}
$("chatFind").oninput=renderChats;
$("back").onclick=()=>{resetThread();renderChats();};
let audioRequest=0;
function voicePlayer(id,m){
  const wrap=el("div",undefined,"voice"),load=el("button");
  const seconds=Math.floor(m.duration||0);
  const duration=seconds?" · "+Math.floor(seconds/60)+":"+String(seconds%60).padStart(2,"0"):"";
  load.type="button";
  load.replaceChildren(actionIcon("play"),"Ouvir "+m.kind.toLowerCase()+duration);
  wrap.append(load);
  function unavailable(){
    load.disabled=false;load.textContent="Áudio indisponível · Tentar novamente";wrap.replaceChildren(load);
  }
  load.onclick=async()=>{
    const requested=++audioRequest;
    load.disabled=true;load.textContent="Carregando áudio…";
    try{
      const {audio}=await api("audio",{id,messageId:m.id});
      if(!wrap.isConnected||id!==chat||noteMode)return;
      if(!/^data:audio\/(ogg|mpeg|wav|mp4|aac|webm|flac);base64,/.test(audio||""))return unavailable();
      const player=el("audio");player.controls=true;
      player.setAttribute("aria-label",m.kind);
      const speed=el("button","1×","speed");speed.type="button";speed.title="Velocidade de reprodução";
      speed.onclick=()=>{
        player.playbackRate=player.playbackRate===1?1.5:player.playbackRate===1.5?2:1;
        speed.textContent=String(player.playbackRate).replace(".",",")+"×";
      };
      player.onerror=unavailable;
      player.onplay=()=>{
        for(const other of $("messages").querySelectorAll("audio"))if(player!==other)other.pause();
      };
      player.src=audio;wrap.replaceChildren(player,speed);
      if(requested===audioRequest&&!document.hidden&&!$("attachmentDialog").open)await player.play().catch(()=>{});
    }catch{unavailable();}
  };
  return wrap;
}
function messageNode(id,m,stamp){
  const node=el("div",undefined,"bubble"+(m.mine?" out":""));
  if(m.audio)node.append(voicePlayer(id,m));
  else if(m.image)node.append(pictures.picture(id,m));
  else if(m.kind)node.append(el("span",m.kind+" indisponível"));
  if(m.text)node.append(el("span",m.text));
  node.append(el("small",stamp.slice(-5)));
  return node;
}
// Preserve o player e sua posição quando chegar uma nova mensagem.
function updateMessages(box,id,rows){
  const old=new Map([...box.children].map(node=>[node.messageKey,node]));
  const next=[];
  const keep=(key,make)=>{
    const node=old.get(key)||make();
    node.messageKey=key;next.push(node);old.delete(key);
  };
  let prev="";
  for(const m of rows){
    const stamp=date(m.time*1000);
    if(stamp.slice(0,10)!==prev){
      prev=stamp.slice(0,10);keep("day-"+prev,()=>el("div",prev,"stamp"));
    }
    keep(JSON.stringify(m),()=>messageNode(id,m,stamp));
  }
  if(!rows.length)keep("empty",()=>el("p","Sem mensagens recentes. Escreva uma mensagem para iniciar a conversa.","center"));
  for(const node of [...box.children]){
    if(!next.includes(node)){pictures.detach(node);node.remove();}
  }
  next.forEach((node,i)=>{if(box.children[i]!==node)box.insertBefore(node,box.children[i]||null);});
}
async function readChat(id){
  if(noteMode||!id)return;
  const request=++readNumber,changes=status.changes;
  const rows=await api("messages",{id});
  if(id!==chat||noteMode||request!==readNumber)return;
  lastRead=Date.now();readChange=changes;
  const key=id+"-"+JSON.stringify(rows);
  if(key===chatVersion)return;
  const first=!chatVersion;chatVersion=key;
  const box=$("messages"),atBottom=box.scrollHeight-box.scrollTop-box.clientHeight<90;
  updateMessages(box,id,rows);
  if(first||atBottom)box.scrollTop=box.scrollHeight;
  $("answer").hidden=$("modes").hidden=false;
}
$("answer").onsubmit=async e=>{
  e.preventDefault();
  const field=$("reply"),raw=field.value,text=raw.trim(),id=chat,note=noteMode,key=id+note;
  if(!text||sending||!id)return;
  if(!note&&text.startsWith("/"))return quick();
  if(missed.has(key))return notice("Recupere ou dispense o texto anterior antes de continuar.");
  sending=true;$("sendReply").disabled=true;
  const attempt=pendingText={key,text};
  drafts.delete(key);field.value="";field.focus();delivery();
  try{
    const result=await api(note?"note":"reply",{id,text});
    if(!note&&!result?.ok)throw Error("Envio sem confirmação.");
    if(pendingText!==attempt)return;
    if(chat===id&&noteMode===note){
      if(note){info.notes=result.notes;showNotes();}
      else{lastList=0;void readChat(id).catch(report);void syncList(status);}
    }
  }catch(e){
    if(pendingText!==attempt)return;
    if(!drafts.get(key)){
      drafts.set(key,raw);
      if(chat===id&&noteMode===note)field.value=raw;
    }else missed.set(key,raw);
    notice(e.message+(note?" Confira a nota.":" Confira a conversa antes de repetir."));
  }finally{
    if(pendingText===attempt)pendingText=null;
    sending=false;$("sendReply").disabled=false;delivery();
  }
};
function panel(title){
  $("actionTitle").textContent=title;slot.replaceChildren();$("actionError").textContent="";
  if(!actions.open)actions.showModal();
}
function insert(text){
  actions.close();
  if(noteMode){mode(false);readChat(chat).catch(report);}
  const field=$("reply");
  field.setRangeText(text,field.selectionStart,field.selectionEnd,"end");
  field.oninput();field.focus();
}
async function snippets(){
  panel("Respostas salvas");
  const saved=await api("snippets");
  const input=el("textarea");input.rows=3;input.placeholder="Escreva uma nova resposta";input.maxLength=3500;
  slot.append(input,button("Salvar resposta",async()=>{
    if(!input.value.trim())throw Error("Escreva uma resposta.");
    await api("snippets",{text:input.value.trim()});await snippets();
  },"primary"));
  for(const item of saved){
    const row=el("div",undefined,"line");
    row.append(button(item.body,()=>insert(item.body),"preset stretch"),button("Excluir",async()=>{
      if(!confirm("Excluir esta resposta salva?"))return;
      await api("snippets",{remove:item.id});await snippets();
    },"quiet"));
    slot.append(row);
  }
  if(!saved.length)slot.append(el("p","Escolha uma resposta para inserir no campo e revisar antes de enviar."));
}
async function finish(){
  const row=activeChat();if(!row)return;
  const op=row.closed?"reopen":"finish";
  await api(op,{id:row.id});row.closed=!row.closed;
  actions.close();resetThread();renderChats();notice(op==="finish"?"Conversa finalizada. Uma nova mensagem vai reabri-la.":"Conversa reaberta.",true);
}
async function contactCRM(){
  if(!info.phone)throw Error("Número indisponível para vincular ao CRM.");
  panel("Etapa do funil");slot.append(el("p","Consultando CRM…"));
  const id=chat;await loadLeads();
  if(chat!==id)return;
  const matches=leads.filter(l=>normalizePhone(l.phone,"55")===info.phone);
  const selection=el("select");selection.setAttribute("aria-label","Negociação");
  matches.forEach(l=>selection.add(new Option(l.company,l.id)));
  const dest=el("select");dest.setAttribute("aria-label","Etapa do funil");
  for(const [k,label] of Object.entries(stageNames))dest.add(new Option(label,k));
  const selectedLead=()=>matches.find(l=>l.id===selection.value);
  const name=$("chatTitle").textContent;
  selection.onchange=()=>dest.value=selectedLead()?.stage||"contact";selection.onchange();
  slot.replaceChildren(el("p",matches.length?"Selecione a negociação e a etapa.":"Criar um lead para "+name+" (+"+info.phone+")"));
  if(matches.length)slot.append(selection);
  slot.append(dest,button(matches.length?"Atualizar etapa":"Criar no CRM",async()=>{
    if(chat!==id)return;
    const lead=selectedLead();
    const payload=lead?{id:lead.id,revision:lead.revision,stage:dest.value}:
      {company:name.slice(0,180),phone:"+"+info.phone,contact:name.slice(0,120),stage:dest.value};
    await cloud("crm="+(lead?"move":"create"),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
    actions.close();notice("Negociação salva no CRM.",true);
  },"primary"));
}
function quick(){
  if(!chat||$("answer").hidden)return;
  panel("Ações rápidas");
  const option=(ic,label,desc,fn)=>{
    const n=button("",fn,"quickOption"),txt=el("div");
    txt.append(el("strong",label),el("small",desc));
    n.append(actionIcon(ic),txt);slot.append(n);
  };
  option("chat","Respostas salvas","Inserir um texto para revisar antes de enviar",snippets);
  option("users","Inserir dados","Nome, primeiro nome, telefone ou data",()=>{
    panel("Inserir dados");
    const name=$("chatTitle").textContent;
    for(const [label,v] of [["Nome",name],["Primeiro nome",name.split(" ")[0]],["Telefone",info.phone],["Data",date(Date.now()).slice(0,10)]])
      if(v)slot.append(button(label+" · "+v,()=>insert(v),"preset"));
  });
  option("edit","Nota interna","Registrar uma observação privada neste computador",()=>{actions.close();mode(true);$("reply").focus();});
  if(info.phone){
    option("save","Agendar mensagem","Escolher uma data e revisar o envio individual",()=>{
      const name=$("chatTitle").textContent;
      actions.close();edit();$("name").value=("Retorno · "+name).slice(0,100);
      addPerson("+"+info.phone,name);changed();
      $("variants").querySelector("textarea").value=drafts.get(chat+"false")||"";
      $("start").value=new Date(Date.now()-10800000+3600000).toISOString().slice(0,16);
      $("batch").value=1;
    });
    option("gear","Mudar etapa do funil","Vincular ou atualizar a negociação no CRM",contactCRM);
  }
  option("check",$("finish").textContent+" conversa","Organizar a lista de atendimentos neste computador",finish);
}
$("crmAction").onclick=act(contactCRM);$("finish").onclick=act(finish);
$("closeActions").onclick=()=>actions.close();$("bolt").onclick=quick;
document.addEventListener("keydown",e=>{
  if(page!=="conversas"||!chat||actions.open||wizard.open||$("attachmentDialog").open||$("photoDialog").open)return;
  if(((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="k")||
    (e.key==="/"&&e.target===$("reply")&&!e.target.value)){e.preventDefault();quick();}
});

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
      (waiting?" · A partir de "+date(c.next):"")+(c.pendingCRM?" · Sincronizando CRM":"")));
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
    const r=c.people[l.index];out.append(el("p",date(l.time)+" · "+(r.name||r.phone)+" · "+map[l.status]+(l.pending?" · CRM pendente":"")));
  }
  $("detail").showModal();
}
$("find").oninput=renderList;$("endDetail").onclick=()=>$("detail").close();

let leads=[],selected=new Map(),step=0,current=null,media=null,saving=false,reading=false;
const tabs=[...document.querySelectorAll(".steps button")];
const sections=[...document.querySelectorAll(".step")];
for(const [key,value] of Object.entries(stageNames)){
  $("dest").add(new Option(value,key));$("leadStage").add(new Option(value,key));
}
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
  const q=norm($("leadSearch").value.trim()),src=$("source").value,stage=$("leadStage").value;
  return leads.filter(l=>(!stage||stage===l.stage)&&(!src||src===(l.source||"Cadastro manual"))&&
    norm([l.company,l.contact,l.phone,...(l.tags||[])].join(" ")).includes(q)&&normalizePhone(l.phone));
}
function renderPeople(){
  const list=matches(),container=$("people");
  container.replaceChildren();
  for(const l of list.slice(0,500)){
    const label=el("label"),check=el("input");
    const phone=normalizePhone(l.phone);
    check.type="checkbox";check.checked=selected.has(phone);
    check.onchange=()=>{
      if(check.checked)addPerson(l.phone,l.contact||l.company,l.company,l.id);
      else selected.delete(phone);
      changed();
    };
    label.append(check,el("span",l.company),el("small",stageNames[l.stage]+" · +"+phone));container.append(label);
  }
  if(!list.length)container.append(el("p","Nenhum lead com número válido para esses filtros."));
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
$("source").onchange=$("leadStage").onchange=$("leadSearch").oninput=renderPeople;
$("selectAll").onclick=()=>{
  for(const l of matches())addPerson(l.phone,l.contact||l.company,l.company,l.id);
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
function parseCSV(text){
  const out=[];let quote=false,row=[],part="";
  const sep=text.split(/\r?\n/,1)[0].includes(";")?";":",";
  for(let i=0;i<=text.length;i++){
    const c=text[i]??"\n";
    if(c==='"'){
      if(quote&&text[i+1]==='"'){part+='"';i++;}else quote=!quote;
    }else if(!quote&&(c===sep||c==="\n")){
      row.push(part.trim());part="";
      if(c==="\n"){if(row.some(Boolean))out.push(row);row=[];}
    }else if(c!=="\r")part+=c;
  }
  if(quote||!out.length)throw Error("Arquivo CSV vazio ou com aspas não fechadas.");
  return out;
}
$("csv").onchange=async e=>{
  const file=e.target.files[0];if(!file)return;
  try{
    if(file.size>2000000)throw Error("Use um CSV de até 2 MB.");
    const rows=parseCSV(await file.text()),head=rows[0].map(norm);
    const phone=head.findIndex(k=>["telefone","phone","numero","whatsapp"].includes(k));
    const name=head.findIndex(k=>["nome","name","empresa","title"].includes(k));
    if(phone>=0)rows.shift();
    let n=0;
    for(const r of rows)if(addPerson(r[phone>=0?phone:r.length===1?0:1],r[name>=0?name:0]||""))n++;
    $("importInfo").textContent=n+" adicionados · "+(rows.length-n)+" inválidos, repetidos ou acima do limite de 5.000 contatos.";
    changed();
  }catch(err){report(err);}finally{e.target.value="";}
};
async function loadLeads(){
  let cursor="",rows=[],part;
  do{
    part=await cloud("crm=list"+cursor);
    rows.push(...part);cursor="&after="+part.at(-1)?.id;
  }while(part.length===200);
  leads=rows.filter(l=>!l.archived&&l.phone);
  $("source").length=1;
  for(const name of new Set(leads.map(l=>l.source||"Cadastro manual")))$("source").add(new Option(name,name));
  renderPeople();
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
const tags=()=>[...new Set($("tags").value.split(",").map(s=>s.trim()).filter(Boolean))];
for(const t of ["Saúde","Varejo","Serviços","Proposta enviada","Reunião marcada","Parceiros","Retorno"]){
  $("tagChoices").append(button(t,()=>{$("tags").value=tags().includes(t)?tags().filter(v=>v!==t).join(", "):[...tags(),t].join(", ");}));
}
$("moveLead").onchange=()=>$("dest").hidden=!$("moveLead").checked;
function showStep(n){
  step=n;notice("");
  tabs.forEach((b,i)=>{if(i===n)b.setAttribute("aria-current","step");else b.removeAttribute("aria-current");sections[i].hidden=i!==n;});
  $("stepCount").textContent="Passo "+(n+1)+" de 5";$("progress").textContent=$("stepCount").textContent+" · "+tabs[n].textContent;
  $("prev").disabled=n===0;$("next").textContent=n===4?"Salvar e ativar":"Próximo →";
  $("wizardBody").scrollTop=0;
  tabs[n].scrollIntoView({block:"nearest",inline:"nearest"});
  if(n===1)renderPeople();
  if(n===2){
    refresh(true);
    const r=Array.from(selected.values())[0];
    $("preview").textContent=(messages()[0]||"Escreva uma mensagem na primeira etapa.")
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

function edit(c=null){
  current=c;
  $("wizardTitle").textContent=c?"Editar campanha":"Nova campanha";
  $("name").value=c?.title||"";$("description").value=c?.description||"";
  $("variants").replaceChildren();(c?.messages||[""]).forEach(variant);
  $("models").hidden=true;setFile(c?.media||null);
  selected=new Map((c?.people||[]).map(r=>[r.phone,r]));
  $("ddi").value=c?.ddi||"55";$("delay").value=c?.delay||60;$("batch").value=c?.batch||20;
  $("start").value=c?.start?new Date(c.start-10800000).toISOString().slice(0,16):"";
  $("business").checked=!!c?.business;$("weekdays").checked=!!c?.weekdays;
  $("consent").checked=false;$("createLead").checked=!!c?.create;$("moveLead").checked=!!c?.stage;
  $("dest").value=c?.stage||"contact";$("dest").hidden=!c?.stage;$("tags").value=c?.tags.join(", ")||"";
  for(const id of ["manualName","manualPhone","leadSearch","source","leadStage"])$(id).value="";
  $("importInfo").textContent="";$("chosen").closest("details").open=false;
  $("sender").textContent=$("state").textContent;wizard.showModal();showStep(0);loadLeads().catch(report);
  if(page==="conversas")api("list").then(items=>campaigns=items).catch(report);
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
  if(tags().length>10||tags().some(t=>t.length>36))return problem(4,"Use até 10 etiquetas com no máximo 36 caracteres cada.");
  const data={id:current?.id,revision:current?.revision,title,description:$("description").value,media,
    messages:messages(),people:Array.from(selected.values()),consent:active&&$("consent").checked,
    delay:Number($("delay").value),batch:Number($("batch").value),start,ddi:$("ddi").value,
    business:$("business").checked,weekdays:$("weekdays").checked,sender:status.number||"",
    create:$("createLead").checked,stage:$("moveLead").checked?$("dest").value:"",tags:tags()};
  if(active){
    showStep(4);
    if(!confirm("Ativar “"+title+"” pelo WhatsApp +"+data.sender+"?\n\n"+summary()+"\n\n"+
      data.messages.map((m,i)=>(i+1)+". "+m.slice(0,160)).join("\n")+(media?"\nAnexo · "+media.name:"")+
      "\n\nO conector poderá continuar enviando com a aba fechada. Esta integração não oficial pode levar a bloqueio do número."))return;
  }
  saving=true;
  try{
    await api(active?"activate":"draft",{data});
    wizard.close();notice(active?"Campanha ativada. Acompanhe os envios em Disparo.":"Rascunho salvo neste computador. Acesse Disparo para editar.",true);
    lastList=0;await refresh(true);
  }catch(e){report(e);}finally{saving=false;}
}
$("draft").onclick=()=>save(false);$("activate").onclick=()=>save(true);
const composer=page==="conversas"?window.createComposer({
  target:()=>!chat||noteMode||status.status!=="ready"||sending?null:
    {id:chat,sender:status.number,name:$("chatTitle").textContent,phone:$("phone").textContent},
  send:async(target,upload,text)=>{
    if(chat!==target.id||status.number!==target.sender||noteMode||sending)throw Error("Abra de novo a conversa antes de enviar.");
    sending=true;
    try{
      const result=await api("sendAttachment",{id:target.id,upload,text});
      if(!result?.ok)throw Error("Envio sem confirmação. Confira a conversa antes de tentar de novo.");
      if(chat===target.id&&target.sender===status.number){
        lastList=0;notice(upload.kind==="voice"?"Áudio enviado.":"Anexo enviado.",true);
        void readChat(chat).catch(report);void syncList(status);
      }
    }finally{sending=false;}
  },report
}):null;
(async()=>{
  try{
    const profile=await cloud("session=profile");
    window.showAdminLink(profile.admin);
    await refresh(true);
    // Somente a leitura de estado é repetida. Nunca repetir envios.
    setInterval(()=>{if(online||Date.now()>=retryAt)refresh();},page==="conexao"?3500:page==="conversas"?3000:6000);
  }catch(e){report(e);}
})();
