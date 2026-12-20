// O HTML estático não traz dados. Só montar a interface após validar a sessão.
const goLogin = () => {
  for (const k of Object.keys(sessionStorage)) if (k.startsWith("ms:")) sessionStorage.removeItem(k);
  location.replace("/login.html"+(location.pathname.startsWith("/painel")?"?painel":""));
};
window.mapsCloud = {
  bindLists(state,toast){
    const {api}=window.connectBook(document.body.dataset.area);
    for(const group of document.querySelectorAll(".export-actions,.export-buttons")){
      const b=document.createElement("button");
      b.type="button";b.textContent="Salvar em lista";b.title="Salvar os contatos filtrados";b.dataset.book="all";
      b.className=group.classList.contains("export-buttons")?"btn":"pill-btn";
      b.style.cssText="background:#e3f4ec;color:#086345;font-weight:600";group.prepend(b);
    }
    document.addEventListener("click",async e=>{
      const b=e.target.closest("button[data-book]");
      if(!b||!state.current||b.disabled)return;
      const rows=b.dataset.book==="all"?state.visible:[state.visible[Number(b.dataset.book)]];
      if(!rows.length||!rows[0])return toast("Nenhuma empresa selecionada pelos filtros.");
      const source=state.jobs.find(j=>j.id===state.current)?.name||"Busca de leads";
      const people=rows.map(r=>({company:r.title,name:r.title,phone:r.phone,address:r.address,category:r.category,source}));
      b.disabled=true;
      try{await window.saveToBook(api,people,source,result=>toast(result.added+" adicionado(s) em "+result.title+" · "+result.skipped+" repetido(s). Acesse Minhas listas.",5000));}
      catch(e){toast(e.message,6000);}finally{b.disabled=false;}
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
  window.showAdminLink((await response.json()).admin);
  const script=document.createElement("script");
  script.src=location.pathname.startsWith("/painel")?"/app/painel.js":"/app/app.js";
  script.onload=()=>{ document.body.style.visibility="visible"; };
  document.body.append(script);
})().catch(()=>{
  document.body.textContent="API indisponível. Confira a configuração do Supabase e recarregue a página.";
  document.body.style.visibility="visible";
});
