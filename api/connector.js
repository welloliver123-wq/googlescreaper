"use strict";
// Chamadas servidor a servidor. A chave opaca só autoriza o canal da própria conta.
module.exports=async(req,res)=>{
  res.setHeader("Cache-Control","private, no-store");
  const {SUPABASE_URL:base,SUPABASE_PUBLISHABLE_KEY:key}=process.env;
  const {action,params}=req.body||{};
  if(req.method!=="POST"||req.headers.origin||req.headers["content-type"]!=="application/json"
     ||!["exchange","check","receipt","revoke"].includes(action)
     ||typeof params?.key!=="string"||params.key.length!==72||JSON.stringify(params).length>4096){
    return res.status(403).json({error:true});
  }
  if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(base)||!key?.startsWith("sb_publishable_"))
    return res.status(503).json({error:true});
  try{
    const r=await fetch(base+"/rest/v1/rpc/maps_channel",{
      method:"POST",headers:{apikey:key,"Content-Type":"application/json"},
      body:JSON.stringify({action,params}),redirect:"error",signal:AbortSignal.timeout(10000)
    });
    if(!r.ok)return res.status([401,403,422].includes(r.status)?403:502).json({error:true});
    return res.status(200).json(await r.json());
  }catch{return res.status(502).json({error:true});}
};
