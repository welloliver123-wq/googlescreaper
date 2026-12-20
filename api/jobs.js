// Vercel Node.js. A autorização de cada operação também é conferida no PostgreSQL.
const cookieName = "__Host-maps";
const fields = ["title","category","phone","website","address","review_rating","review_count","latitude","longitude","link"];
const fail = (res, status, message) => res.status(status).json({message});
const cell = (value, key) => {
  let s = String(value ?? "").replace(/[\0\r\n\t]/g, " ");
  if (key === "latitude" || key === "longitude") s = Number.isFinite(Number(s)) ? String(Number(s)) : "";
  else if (/^\s*[=+@\-＝＋－＠]/u.test(s)) s = "'" + s;
  return '"' + s.replaceAll('"','""') + '"';
};
function csv(rows) {
  return [fields.join(","), ...rows.map(r => fields.map(k => cell(r[k],k)).join(","))].join("\r\n");
}
async function handler(req,res) {
  res.setHeader("Cache-Control","private, no-store");
  res.setHeader("X-Content-Type-Options","nosniff");
  const { SUPABASE_URL: base, SUPABASE_PUBLISHABLE_KEY: key } = process.env;
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(base) || !key?.startsWith("sb_publishable_"))
    return fail(res,503,"Configure o Supabase.");
  const {method,headers,query} = req;
  if (!["GET","POST","DELETE"].includes(method)) return fail(res,405,"Método inválido.");
  if ((method !== "GET" && headers.origin !== "https://" + headers.host) ||
      (headers["sec-fetch-site"] && !["same-origin","none"].includes(headers["sec-fetch-site"])))
    return fail(res,403,"Origem inválida.");
  if (method === "POST" && (headers["content-type"]?.split(";")[0] !== "application/json" ||
      !req.body || typeof req.body !== "object" || JSON.stringify(req.body).length > 4096))
    return fail(res,400,"Corpo inválido.");
  const send = (path, data, token) => fetch(base + path,{
    method:"POST", redirect:"error", signal:AbortSignal.timeout(12000),
    headers:{apikey:key,"Content-Type":"application/json",...(token ? {Authorization:"Bearer "+token} : {})},
    body: JSON.stringify(data)
  });
  const setSession = (value, ttl) => res.setHeader("Set-Cookie",
    cookieName+"="+value+"; Secure; HttpOnly; Path=/; SameSite=Strict; Max-Age="+ttl);
  let token = headers.cookie?.match(/(?:^|;\s*)__Host-maps=([a-zA-Z0-9._-]+)(?:;|$)/)?.[1];
  const rpc = body => send("/rest/v1/rpc/maps_jobs",body,token);
  if (query.channel==="wake") {
    if(!token)return fail(res,401,"Entre para continuar.");
    if(method!=="POST")return fail(res,405,"Operação inválida.");
    const target=require("../cloud/target.json");
    if(!target.origin||target.provider==="guara")return fail(res,404,"Partida EC2 desativada.");
    const user=await rpc({action:"profile"});
    if(!user.ok)return fail(res,[401,403].includes(user.status)?user.status:502,"Confira sua sessão.");
    try{
      return res.status(202).json(await require("../cloud/wake.cjs").wake());
    }catch(e){
      if(e.message==="budget")return fail(res,503,"O teste gratuito está indisponível. Confira o plano e os créditos.");
      if(e.message==="machine"||e.message==="config")return fail(res,503,"Confira a configuração do servidor de teste.");
      return fail(res,503,"O servidor não iniciou. Aguarde e tente novamente.");
    }
  }
  if (query.channel==="issue") {
    if (!token) return fail(res,401,"Entre para continuar.");
    if (method!=="POST") return fail(res,405,"Operação inválida.");
    const action=require("../cloud/target.json").origin?"issue_cloud":"issue";
    const r=await send("/rest/v1/rpc/maps_channel",{action,params:{}},token);
    if(!r.ok)return fail(res,[401,403,429].includes(r.status)?r.status:502,"Confira a sessão e tente novamente.");
    return res.status(200).json(await r.json());
  }
  if (query.crm !== undefined) {
    if (!token) return fail(res,401,"Entre para continuar.");
    // Somente leitura para copiar os contatos antigos para Minhas listas.
    if(method!=="GET"||query.crm!=="list")return fail(res,405,"Operação indisponível.");
    const params=query.after?{after:query.after}:{};
    const r=await send("/rest/v1/rpc/maps_crm",{action:"list",params},token);
    if(!r.ok){
      const messages={401:"Entre novamente.",403:"Acesso suspenso ou vencido.",422:"Confira o filtro.",429:"Aguarde e tente novamente."};
      return fail(res,messages[r.status]?r.status:502,messages[r.status]||"Os contatos anteriores estão indisponíveis.");
    }
    return res.status(200).json(await r.json());
  }
  if (query.admin !== undefined) {
    if (!token) return fail(res,401,"Entre para continuar.");
    const action=query.admin;
    if (!(method==="GET" && action==="list") &&
        !(method==="POST" && ["create","edit","renew","pause","resume"].includes(action)))
      return fail(res,405,"Operação inválida.");
    const params={};
    for(const k of ["id","revision","name","email","plan","until","days"])
      if (method==="POST" && Object.hasOwn(req.body,k)) params[k]=req.body[k];
    const r=await send("/rest/v1/rpc/maps_admin",{action,params},token);
    if (!r.ok) {
      const adminErrors={
        401:"Entre novamente para continuar.",403:"Apenas o administrador pode acessar esta área.",
        404:"Cliente não localizado.",409:action==="create"?"Este e-mail já foi cadastrado.":"O acesso mudou. Atualize a lista.",
        422:"Confira o nome, o e-mail, o plano e a validade.",429:"Aguarde um pouco e tente novamente."
      };
      return fail(res,adminErrors[r.status]?r.status:502,adminErrors[r.status]||"Não foi possível consultar os acessos.");
    }
    return res.status(200).json(await r.json());
  }
  if (method === "POST" && query.session === "register") {
    const {email, password} = req.body;
    if (typeof email !== "string" || email.length>254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
        typeof password !== "string" || password.length<10 || Buffer.byteLength(password)>72)
      return fail(res,400,"Confira o e-mail e use uma senha de pelo menos 10 caracteres e até 72 bytes.");
    // Nunca encaminhar campos de permissão, metadados ou URLs enviados pelo navegador.
    const result = await send("/auth/v1/signup",{email:email.trim().toLowerCase(),password});
    if (result.status===429) return fail(res,429,"Limite de envios atingido. Confira o e-mail antes de tentar novamente mais tarde.");
    if (!result.ok) {
      const detail = await result.json().catch(()=>({}));
      if (detail.code==="weak_password") return fail(res,422,"Escolha uma senha mais forte.");
      if (detail.code==="signup_disabled") return fail(res,503,"Cadastro temporariamente indisponível.");
      if (detail.code==="user_already_exists") return res.status(202).json({sent:true});
      return fail(res,400,"Não foi possível iniciar o cadastro. Confira se usou o e-mail autorizado ou tente entrar.");
    }
    return res.status(202).json({sent:true});
  }
  if (method === "POST" && query.session === "end") {
    setSession("",0);
    if (token) await send("/auth/v1/logout?scope=local",{},token).catch(()=>{});
    return res.status(204).end();
  }
  if (method === "POST" && query.session === "start") {
    const {email,password} = req.body;
    if (typeof email !== "string" || typeof password !== "string" || !password || email.length>254)
      return fail(res,400,"Informe seu e-mail e senha.");
    const login = await send("/auth/v1/token?grant_type=password",{email,password});
    if (login.status===429) return fail(res,429,"Aguarde antes de tentar novamente.");
    if (!login.ok) {
      const detail = await login.json().catch(()=>({}));
      if (detail.code==="email_not_confirmed") return fail(res,401,"Confirme o e-mail pelo link recebido antes de entrar.");
      return fail(res,401,"Confira o e-mail e a senha. Se for a primeira vez, escolha Criar acesso.");
    }
    const session=await login.json();
    token=session.access_token;
    if (!token) return fail(res,401,"Entre novamente.");
    const access=await rpc({action:"session"});
    if (!access.ok) {
      await send("/auth/v1/logout?scope=local",{},token).catch(()=>{});
      if(access.status===403) return fail(res,403,"Acesso suspenso ou vencido. Fale com o administrador.");
      return fail(res,502,"Serviço indisponível. Tente novamente.");
    }
    setSession(token,Math.min(3600,Number(session.expires_in)||1800));
    return res.status(204).end();
  }
  if (!token) return fail(res,401,"Entre para continuar.");
  if (method==="GET" && query.session==="profile") {
    const r=await rpc({action:"profile"});
    if(!r.ok) return fail(res,r.status===403?403:r.status===401?401:502,"Não foi possível validar a conta.");
    return res.status(200).json({admin:(await r.json()).admin===true});
  }
  const id=query.id;
  if (id!==undefined && (typeof id!=="string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)))
    return fail(res,400,"Identificador inválido.");
  if ((method==="DELETE" || query.download) && !id) return fail(res,400,"Informe a busca.");
  const action=method==="POST" ? "create" : method==="DELETE" ? "delete" :
    query.download==="1" ? "download" : id ? "get" : "list";
  const r=await rpc({action,job_id:id,params:action==="create"?req.body:undefined});
  if (!r.ok) {
    const errors={400:"Confira os dados.",401:"Sessão expirada.",403:"Acesso negado.",404:"Busca indisponível.",
      422:"Use até três termos, sem URLs, e limite o tempo a 60 minutos.",429:"Limite de 3 buscas em aberto ou 10 por hora."};
    return fail(res,errors[r.status]?r.status:502,errors[r.status]||"Falha ao consultar o serviço.");
  }
  const data=await r.json();
  if (action==="download") {
    const output=csv(data);
    if (Buffer.byteLength(output)>4000000) return fail(res,413,"Arquivo muito grande.");
    res.setHeader("Content-Type","text/csv; charset=utf-8");
    res.setHeader("Content-Disposition",'attachment; filename="empresas.csv"');
    return res.status(200).end(output);
  }
  return res.status(action==="create"?201:200).json(data);
}
module.exports = async (req,res) => {
  try { await handler(req,res); }
  catch { return fail(res,502,"Não foi possível concluir a operação."); }
};
