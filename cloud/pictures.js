"use strict";
window.createChatPictures=api=>{
  // Só há imagens da sessão atual em memória. Os links do CDN não chegam à página.
  const cache=new Map(),inFlight=new Map(),jobs=[],pending=new WeakMap();
  let active=0,generation=0,used=0;
  const observer=new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries){
      if(!target.isConnected){observer.unobserve(target);continue;}
      if(!isIntersecting)continue;
      observer.unobserve(target);
      const task=pending.get(target);
      if(task)enqueue(task);
    }
  },{rootMargin:"50px"});
  function clear(){
    generation++;observer.disconnect();jobs.length=0;cache.clear();inFlight.clear();used=0;
    $("photoDialog").close();$("largePhoto").removeAttribute("src");
  }
  const $=id=>document.getElementById(id);
  $("closePhoto").onclick=()=>$("photoDialog").close();
  $("photoDialog").onclose=()=>$("largePhoto").removeAttribute("src");
  function remember(key,image){
    const bytes=image?.length||0;
    cache.set(key,{image,bytes,expires:Date.now()+(image?300000:45000)});used+=bytes;
    while(cache.size>240||used>32*1024*1024){
      const first=cache.keys().next().value;
      used-=cache.get(first).bytes;cache.delete(first);
    }
  }
  function enqueue(task){
    if(task.op==="picture")jobs.unshift(task);else jobs.push(task);
    drain();
  }
  function drain(){
    while(active<3&&jobs.length){
      const task=jobs.shift();
      if(!task.node.isConnected||task.generation!==generation)continue;
      active++;
      load(task).finally(()=>{active--;drain();});
    }
  }
  async function load(task){
    const {op,key,data,node}=task;
    let result;
    try{
      if(!cache.has(key)){
        if(!inFlight.has(key)){
          const request=api(op,data).then(({image})=>{
            if(task.generation!==generation)return;
            remember(key,/^data:image\/(png|jpeg|webp|gif);base64,/.test(image||"")?image:null);
          }).finally(()=>{if(inFlight.get(key)===request)inFlight.delete(key);});
          inFlight.set(key,request);
        }
        await inFlight.get(key);
      }
      result=cache.get(key)?.image;
    }catch{}
    if(node.isConnected&&task.generation===generation)task.show(result);
  }
  function schedule(node,op,data,show){
    const key=[op,data.id,data.messageId].join(":");
    const cached=cache.get(key);
    if(cached&&cached.expires>Date.now())return show(cached.image);
    if(cached){used-=cached.bytes;cache.delete(key);}
    pending.set(node,{node,op,key,data,show,generation});observer.observe(node);
  }
  function avatar(node,row){
    const initials=row.name.trim().split(/\s+/).slice(0,2).map(s=>Array.from(s)[0]).join("").toUpperCase();
    node.textContent=initials;node.dataset.contact=row.id;
    schedule(node,"avatar",{id:row.id},src=>{
      if(!src||node.dataset.contact!==row.id)return;
      const img=new Image();img.alt="Foto de perfil";img.decoding="async";
      img.onload=()=>{if(node.dataset.contact===row.id)node.replaceChildren(img);};
      img.src=src;
    });
  }
  function picture(id,m){
    const btn=document.createElement("button");
    btn.type="button";btn.className="photo";btn.disabled=true;
    btn.textContent="Carregando imagem…";
    function unavailable(){
      btn.classList.remove("loaded");btn.textContent="Imagem indisponível · Tentar novamente";
      btn.disabled=false;
      btn.onclick=()=>{
        btn.disabled=true;btn.textContent="Carregando imagem…";
        const key=["picture",id,m.id].join(":");
        used-=cache.get(key)?.bytes||0;cache.delete(key);start();
      };
    }
    function start(){
      schedule(btn,"picture",{id,messageId:m.id},src=>{
        if(!src)return unavailable();
        const img=new Image();img.alt=m.kind;img.decoding="async";
        img.onerror=unavailable;
        img.onload=()=>{
          if(!btn.isConnected)return;
          const box=$("messages"),bottom=box.scrollHeight-box.scrollTop-box.clientHeight<90;
          btn.replaceChildren(img);
          btn.classList.add("loaded");btn.disabled=false;
          btn.setAttribute("aria-label","Ampliar imagem");
          btn.onclick=()=>{
            $("largePhoto").src=src;$("photoDialog").showModal();
          };
          if(bottom)box.scrollTop=box.scrollHeight;
        };
        img.src=src;
      });
    }
    start();return btn;
  }
  function detach(box){
    for(const player of box.querySelectorAll("audio")){player.pause();player.onerror=null;player.removeAttribute("src");player.load();}
    for(const node of box.querySelectorAll(".avatar,.photo"))observer.unobserve(node);
  }
  return {clear,avatar,picture,detach};
};
