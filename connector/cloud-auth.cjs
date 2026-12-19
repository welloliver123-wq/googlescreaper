"use strict";
// Credenciais de uma conta exclusiva do canal, nunca de um administrador ou coletor.
function cloudAuth(env,request=fetch){
  const {SUPABASE_URL:base,SUPABASE_PUBLISHABLE_KEY:publishable,CHANNEL_EMAIL:email,CHANNEL_PASSWORD:password}=env;
  if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(base)||!publishable?.startsWith("sb_publishable_")||!email||!password)
    throw Error("Configure o acesso da conta técnica do canal.");
  let session,expires=0,login;
  async function post(route,body,token){
    const response=await request(base+route,{
      method:"POST",redirect:"error",signal:AbortSignal.timeout(12000),
      headers:{apikey:publishable,"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{})},
      body:JSON.stringify(body)
    });
    if(!response.ok)throw Object.assign(Error("Autorização indisponível"),{status:response.status});
    return response.json();
  }
  async function authenticate(){
    const refresh=session?.refresh_token;
    let result;
    if(refresh){
      try{result=await post("/auth/v1/token?grant_type=refresh_token",{refresh_token:refresh});}
      catch(e){if(e.status!==400&&e.status!==401)throw e;}
    }
    if(!result)result=await post("/auth/v1/token?grant_type=password",{email,password});
    if(!result.access_token||!result.expires_in)throw Error("Sessão técnica inválida.");
    session=result;expires=Date.now()+(result.expires_in-60)*1000;
  }
  return async(action,params)=>{
    if(!["exchange","cloud_active","check","revoke","receipt"].includes(action))throw Error("Ação inválida.");
    if(Date.now()>=expires){
      login??=authenticate().finally(()=>{login=null;});
      await login;
    }
    const token=session.access_token;
    try{
      return await post("/rest/v1/rpc/maps_channel",{action,params},token);
    }catch(e){
      if(e.status===401&&session.access_token===token)expires=0;
      throw e;
    }
  };
}
module.exports={cloudAuth};
