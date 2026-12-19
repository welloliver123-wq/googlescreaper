// O HTML estático não traz dados. Só montar a interface após validar a sessão.
const goLogin = () => {
  for (const k of Object.keys(sessionStorage)) if (k.startsWith("ms:")) sessionStorage.removeItem(k);
  location.replace("/login.html"+(location.pathname.startsWith("/painel")?"?painel":""));
};
window.mapsCloud = {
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
  if ((await response.json()).admin) {
    const link=document.createElement("a");
    link.href="/admin";
    link.textContent="Administrar acessos";
    link.style.cssText="display:flex;align-items:center;justify-content:center;gap:6px;padding:10px 12px;margin:6px 0;border-radius:12px;background:#e8f1ff;color:#155dba;font:600 13px system-ui;text-decoration:none";
    const parent=document.querySelector(".app-head") || document.querySelector(".mode-switch");
    parent.after(link);
  }
  const script=document.createElement("script");
  script.src=location.pathname.startsWith("/painel")?"/app/painel.js":"/app/app.js";
  script.onload=()=>{ document.body.style.visibility="visible"; };
  document.body.append(script);
})().catch(()=>{
  document.body.textContent="API indisponível. Confira a configuração do Supabase e recarregue a página.";
  document.body.style.visibility="visible";
});
