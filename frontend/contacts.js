"use strict";
(()=>{
  // A versão local usa a mesma caixa de entrada protegida que a versão web.
  const base=document.body.dataset.area?location.origin:"https://googlescreaper.vercel.app";
  function phone(value,international=false){
    const raw=String(value||"").replace(/^'/,"").trim();
    if(!/^\+?[\d\s().-]+$/.test(raw))return "";
    let digits=raw.replace(/\D/g,"");
    if(digits.startsWith("00"))digits=digits.slice(2);
    else if(!raw.startsWith("+")&&!international){
      if(/^[1-9]\d{9,10}$/.test(digits))digits="55"+digits;
      else if(!/^55[1-9]\d{9,10}$/.test(digits))return "";
    }
    return /^[1-9]\d{7,14}$/.test(digits)?digits:"";
  }
  function conversation(value,international=false){
    const n=phone(value,international);
    return n?base+"/conversas#tel="+n:"";
  }
  function whatsappURL(value,fallback=""){
    let u;
    try{u=new URL(value);}catch{return "";}
    if(!["https:","http:","whatsapp:"].includes(u.protocol)||u.username||u.password)return "";
    const host=u.hostname.replace(/\.$/,"");
    if(u.protocol!=="whatsapp:"&&!["wa.me","www.wa.me","api.whatsapp.com","web.whatsapp.com","whatsapp.com","www.whatsapp.com"].includes(host))return "";
    const part=/^\/(\+?\d{8,15})\/?$/.exec(u.pathname)?.[1];
    const n=u.searchParams.get("phone")||part;
    if(n)return conversation(n,true)||base+"/conversas";
    if(u.protocol==="whatsapp:"||/^(www\.)?wa\.me$/.test(host)||/^\/send\/?$/.test(u.pathname)||host==="web.whatsapp.com")
      return conversation(fallback)||base+"/conversas";
    return "";
  }
  window.contactLinks={conversation,whatsappURL};
})();
