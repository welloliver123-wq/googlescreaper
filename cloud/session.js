// O HTML estático não traz dados. Só montar a interface após validar a sessão.
const goLogin = () => {
  for (const k of Object.keys(sessionStorage)) if (k.startsWith("ms:")) sessionStorage.removeItem(k);
  location.replace("/login.html"+(location.pathname.startsWith("/painel")?"?painel":""));
};
window.mapsCloud = {
  bindCRM(state,toast) {
    let importing=false;
    const groups=document.querySelectorAll(".export-actions,.export-buttons");
    for(const group of groups){
      const button=document.createElement("button");
      button.type="button";
      button.textContent="Enviar ao CRM";
      button.title="Importar apenas as empresas filtradas";
      button.className=group.classList.contains("export-buttons")?"btn":"pill-btn";
      button.style.cssText="background:#e3f4ec;color:#086345;font-weight:600";
      button.dataset.crm="all";
      group.prepend(button);
    }
    document.addEventListener("click",async e=>{
      const button=e.target.closest("button[data-crm]");
      if(!button || importing || !state.current)return;
      const job=state.current;
      const all=button.dataset.crm==="all";
      const items=all?state.visible:[state.visible[Number(button.dataset.crm)]];
      if(!items.length || !items[0])return toast("Nenhuma empresa selecionada pelos filtros.");
      if(all && !confirm("Enviar "+items.length+" empresa(s) exibida(s) ao seu CRM? As negociações já cadastradas serão preservadas."))return;
      const indexes=items.map(row=>state.rows.indexOf(row));
      importing=true;
      const previous=button.textContent;
      button.disabled=true;button.textContent="Salvando…";
      try {
        const r=await window.mapsCloud.request("/api/jobs?crm=import",{
          method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({job,indexes})
        });
        const data=await r.json();
        if(!r.ok)throw Error(data.message||"Não foi possível salvar no CRM.");
        button.textContent=all?previous:"No CRM";
        toast((data.added===1?"1 empresa adicionada":data.added+" empresas adicionadas")+" ao CRM."+
          (data.skipped?" "+data.skipped+" já cadastrada(s) ou sem nome.":"")+" Abra Meu CRM para acompanhar.",6000);
      }catch(error){button.textContent=previous;toast(error.message);}
      finally{importing=false;button.disabled=false;}
    });
  },
  async request(url, options) {
    const r = await fetch(url,options);
    if (r.status===401 || r.status===403) goLogin();
    return r;
  }
};
window.addEventListener("pageshow", e=>{ if(e.persisted) location.reload(); });
document.querySelector("#logout").addEventListener("click",async e=>{
  e.preventDefault();
  const result = await fetch("/api/jobs?session=end",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
  if (result.ok) goLogin();
  else alert("Não foi possível sair. Tente novamente.");
});
(async()=>{
  const response=await window.mapsCloud.request("/api/jobs?session=profile",{cache:"no-store"});
  if (!response.ok) throw Error("offline");
  const admin=(await response.json()).admin;
  const shortcuts=document.createElement("div");
  shortcuts.style.cssText="display:flex;gap:6px;flex-wrap:wrap;flex:none;margin:4px 0 8px";
  for(const [url,name] of [["/crm","Meu CRM"],...(admin?[["/admin","Administrar acessos"]]:[])]) {
    const link=document.createElement("a");
    link.href=url;
    link.textContent=name;
    link.style.cssText="flex:auto;text-align:center;padding:9px 8px;border-radius:11px;background:#e8f1ff;color:#155dba;font:600 13px system-ui;text-decoration:none";
    shortcuts.append(link);
  }
  (document.querySelector(".app-head") || document.querySelector(".mode-switch")).after(shortcuts);
  const script=document.createElement("script");
  script.src=location.pathname.startsWith("/painel")?"/app/painel.js":"/app/app.js";
  script.onload=()=>{ document.body.style.visibility="visible"; };
  document.body.append(script);
})().catch(()=>{
  document.body.textContent="API indisponível. Confira a configuração do Supabase e recarregue a página.";
  document.body.style.visibility="visible";
});
