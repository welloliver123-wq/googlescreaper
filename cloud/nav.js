"use strict";
(()=>{
  const path=location.pathname.replace(/\.html$/,"").replace(/\/index$/,"/");
  const page=path==="/"?"map":path.slice(1);
  document.body.dataset.area=page;
  const icons={
    search:"M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6",
    send:"M3 10L21 3l-7 18-3-8zM11 13 21 3",
    chat:"M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H10l-6 4v-4H3V5a1 1 0 0 1 1-1zM7 9h10M7 13h6",
    crm:"M3 4h18v16H3zM9 4v16M15 4v16",
    connect:"M9 15l6-6M8 10l-3 3a4.24 4.24 0 1 0 6 6l3-3M16 14l3-3a4.24 4.24 0 0 0-6-6l-3 3",
    shield:"M12 2l8 3v6c0 5-4 9-8 11-4-2-8-6-8-11V5zM8 12l3 3 5-6",
    exit:"M10 3H5v18h5M9 12h12m-4-4 4 4-4 4",
    bar:"M3 4h18v16H3zM10 4v16",
    menu:"M3 6h18M3 12h18M3 18h18",close:"M6 6l12 12M18 6 6 18"
  };
  const svg=k=>'<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+icons[k]+'"/></svg>';
  const actions=[
    ["painel","search","Busca de leads"],
    ["disparo","send","Disparo"],
    ["conversas","chat","Conversas"],
    ["crm","crm","Funil / CRM"],
    ["conexao","connect","Conexão"],
    ["admin","shield","Administrar acessos"]
  ];
  const current=page==="map"?"painel":page;
  const links=actions.map(([id,key,label],i)=>
    (i===4?'<div class="rail-divider"></div>':'')+
    '<a class="rail-link" href="/'+id+(id==="painel"?"#sec-new":"")+'" title="'+label+'" aria-label="'+label+'"'+
    (id==="admin"?' id="railAdmin" hidden':'')+(id===current?' aria-current="page"':'')+'>'+
    svg(key)+'<span>'+label+'</span></a>').join("");
  const rail=document.createElement("aside");
  rail.id="rail";rail.setAttribute("aria-label","Menu da plataforma");
  rail.innerHTML='<div class="rail-top"><a href="/painel" title="Listas de empresas"><img src="/app/img/logo.png" alt="" width="30" height="33"><span>Listas de<br>empresas</span></a>'+
    '<button id="railClose" aria-label="Fechar menu">'+svg("close")+'</button></div>'+
    '<nav aria-label="Áreas da plataforma">'+links+'</nav>'+
    '<div class="rail-end"><button id="railToggle" class="rail-link">'+svg("bar")+'<span>Recolher menu</span></button>'+
    '<button id="railExit" class="rail-link" title="Sair" aria-label="Sair">'+svg("exit")+'<span>Sair</span></button></div>';
  const bar=document.createElement("div");
  bar.id="railMobile";
  bar.innerHTML='<button aria-label="Abrir menu" id="railOpen" aria-controls="rail" aria-expanded="false">'+svg("menu")+'</button><b>'+
    (actions.find(([id])=>id===current)?.[2]||"Listas de empresas")+'</b>';
  const shade=document.createElement("div");shade.id="railShade";shade.hidden=true;
  document.body.prepend(bar,shade,rail);
  const get=id=>document.getElementById(id);
  const small=matchMedia("(max-width: 800px)");
  const toggle=get("railToggle");
  function compact(flag){
    document.body.classList.toggle("railSmall",flag);
    toggle.title=flag?"Expandir menu":"Recolher menu";
    toggle.setAttribute("aria-label",toggle.title);
    toggle.setAttribute("aria-expanded",String(!flag));
  }
  let size;
  try{size=localStorage.getItem("rail-size");}catch{}
  compact(size===null||size===undefined?window.innerWidth<1160:size==="small");
  toggle.onclick=()=>{
    compact(!document.body.classList.contains("railSmall"));
    try{localStorage.setItem("rail-size",document.body.classList.contains("railSmall")?"small":"large");}catch{}
    window.dispatchEvent(new Event("resize"));
  };
  function mobile(open){
    document.body.classList.toggle("railOpen",open);
    shade.hidden=!open;rail.inert=small.matches&&!open;
    get("railOpen").setAttribute("aria-expanded",String(open));
    if(open)get("railClose").focus();
    else if(small.matches&&rail.contains(document.activeElement))get("railOpen").focus();
  }
  small.addEventListener("change",()=>mobile(false));mobile(false);
  get("railOpen").onclick=()=>mobile(true);
  rail.querySelector("nav").addEventListener("click",e=>{if(e.target.closest("a")&&small.matches)mobile(false);});
  shade.onclick=get("railClose").onclick=()=>mobile(false);
  document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!shade.hidden)mobile(false);});
  get("railExit").onclick=()=>get("logout").click();
  window.showAdminLink=flag=>{get("railAdmin").hidden=flag!==true;};
  if(["admin","crm"].includes(page)){
    fetch("/api/jobs?session=profile",{cache:"no-store"}).then(r=>r.ok?r.json():{}).then(data=>window.showAdminLink(data.admin)).catch(()=>{});
  }
})();
