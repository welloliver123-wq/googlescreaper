"use strict";
window.connectBook=(page,getSender=()=>undefined)=>{
  let token="",expires=0,renewing,profileId="";
  const login=()=>{
    const route=page==="map"?"painel":page;
    const hash=page==="disparo"&&/^#(?:lista|selecao)=[0-9a-f-]{36}$/.test(location.hash)?location.hash:"";
    location.replace("/login.html?"+route+hash);
  };
  async function cloud(url,options={}){
    const r=await fetch("/api/jobs?"+url,{cache:"no-store",...options});
    if([401,403].includes(r.status)){login();throw Error("Sessão encerrada.");}
    const data=await r.json();
    if(!r.ok)throw Error(data.message||"Serviço indisponível.");
    return data;
  }
  async function call(op,payload){
    let r;
    try{
      r=await fetch("http://127.0.0.1:8794/channel",{method:"POST",cache:"no-store",credentials:"omit",redirect:"error",
        headers:{"Content-Type":"application/json","X-Channel":op==="pair"?"":token},
        body:JSON.stringify({op,...payload}),signal:AbortSignal.timeout(35000)});
    }catch{
      throw Error("Abra o atalho “Abrir WhatsApp da plataforma.cmd” neste Windows e permita o acesso à rede local no navegador.");
    }
    if(r.status===401){token="";expires=0;}
    const data=await r.json();
    if(!r.ok)throw Error(data.message||"O conector não confirmou a operação.");
    return data;
  }
  async function pair(){
    const {code}=await cloud("channel=issue",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
    const grant=await call("pair",{code});
    if(profileId&&profileId!==grant.profile){
      document.body.style.visibility="hidden";location.reload();throw Error("A conta ou o conector mudou.");
    }
    profileId=grant.profile;token=grant.token;expires=Date.now()+70000;
  }
  async function api(op,data={}){
    const sender=getSender();
    if(!token||Date.now()>expires){
      renewing??=pair().finally(()=>renewing=null);
      await renewing;
    }
    return call(op,{sender,...data});
  }
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)expires=0;});
  return {api,cloud,login};
};
window.saveToBook=async(api,people,title,done,initial=null)=>{
  const dialog=document.createElement("dialog");
  dialog.className="bookDialog";
  dialog.innerHTML='<form><h2>Salvar em lista</h2><p></p><label>Destino<select><option value="">Criar nova lista</option></select></label><label>Nome da lista<input maxlength="80" required autocomplete="off" placeholder="Ex. Restaurantes do centro"></label><small>Números repetidos na mesma lista são ignorados. Salvar um contato não envia mensagens.</small><output role="alert"></output><div><button type="button">Cancelar</button><button type="submit">Salvar</button></div></form>';
  const form=dialog.querySelector("form"),name=form.querySelector("input"),select=form.querySelector("select"),
    error=form.querySelector("output"),submit=form.querySelector('[type="submit"]');
  document.body.append(dialog);dialog.onclose=()=>dialog.remove();
  const lists=(await api("lists").catch(e=>{dialog.remove();throw e;})).filter(l=>!l.archived);
  form.querySelector("p").textContent=people.length===1?(people[0].company||people[0].name||"1 contato"):people.length?people.length+" contatos selecionados":"Organize seus contatos em uma nova lista.";
  if(people.length){
    for(const list of lists)select.add(new Option(list.title+" ("+list.total+")",list.id));
  }else{
    form.querySelector("h2").textContent="Nova lista";select.parentElement.hidden=true;
  }
  select.onchange=()=>{name.disabled=name.parentElement.hidden=!!select.value;error.textContent="";};
  if(initial)select.value=initial;
  select.onchange();name.value=title.slice(0,80);
  let busy=false;
  form.querySelector("button").onclick=()=>dialog.close();
  dialog.oncancel=e=>{if(busy)e.preventDefault();};
  form.onsubmit=async e=>{
    e.preventDefault();if(busy)return;
    busy=true;submit.disabled=form.querySelector("button").disabled=true;
    try{
      const row=lists.find(l=>l.id===select.value);
      const result=await api("manageList",{action:row?"add":"new",id:row?.id,revision:row?.revision,title:name.value,people});
      dialog.close();done(result);
    }catch(e){error.textContent=e.message;}
    finally{busy=false;submit.disabled=form.querySelector("button").disabled=false;}
  };
  dialog.showModal();if(!name.disabled)name.select();
};

window.readTable=function(text){
  text=text.replace(/^\uFEFF/,"");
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
};
