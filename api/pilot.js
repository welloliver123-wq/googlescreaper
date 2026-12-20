"use strict";
// O navegador só fala com a API na mesma origem. Nenhum privilégio técnico aqui.
const {setTimeout:wait}=require("node:timers/promises");
module.exports=async function handler(req,res){
  res.setHeader("Cache-Control","private, no-store");
  res.setHeader("X-Content-Type-Options","nosniff");
  const fail=(status,message)=>res.status(status).json({message});
  const h=req.headers;
  if(req.method!=="POST")return fail(405,"Use POST.");
  if(h.origin!=="https://"+h.host||(h["sec-fetch-site"]&&h["sec-fetch-site"]!=="same-origin"))
    return fail(403,"Origem inválida.");
  const token=h.cookie?.match(/(?:^|;\s*)__Host-maps=([a-zA-Z0-9._-]+)(?:;|$)/)?.[1];
  if(!token)return fail(401,"Entre novamente.");
  const {SUPABASE_URL:base,SUPABASE_PUBLISHABLE_KEY:key}=process.env;
  if(!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(base)||!key?.startsWith("sb_publishable_"))
    return fail(503,"Piloto indisponível.");
  const {action,params}=req.body||{};
  if(h["content-type"]?.split(";")[0]!=="application/json"||!["push","read","status"].includes(action)||
      !params||typeof params!=="object"||Array.isArray(params)||Buffer.byteLength(JSON.stringify(params))>3000000)
    return fail(400,"Pedido inválido.");
  try{
    const call=async(op,args)=>{
      const r=await fetch(base+"/rest/v1/rpc/maps_pilot",{
        method:"POST",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(10000),
        headers:{apikey:key,Authorization:"Bearer "+token,"Content-Type":"application/json"},
        body:JSON.stringify({action:op,params:args})
      });
      if(!r.ok)throw Object.assign(Error(),{status:r.status});
      return r.json();
    };
    let result=await call(action,params);
    if(action==="push"&&params.last===true){
      const deadline=Date.now()+22500;
      for(let delay=250;Date.now()<deadline;delay=Math.min(1500,delay+200)){
        await wait(delay);
        result=await call("read",{id:params.id,part:0});
        if(!result.waiting)break;
      }
      if(result.waiting)return fail(504,"O conector demorou a responder. Confira a campanha antes de repetir.");
    }
    return res.status(200).json(result);
  }catch(e){
    const errors={401:"Entre novamente.",403:"Confira seu acesso.",409:"Esta operação expirou. Confira o histórico.",
      413:"O arquivo ultrapassa o limite do teste.",422:"Pedido inválido.",429:"Aguarde as operações em andamento.",
      503:"O conector na Vercel está parado ou iniciando. Aguarde alguns segundos e tente novamente."};
    return fail(errors[e.status]?e.status:502,errors[e.status]||"O conector não confirmou a operação. Confira o histórico antes de repetir.");
  }
};
