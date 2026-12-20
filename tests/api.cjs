const assert = require("node:assert/strict");
const {test} = require("node:test");
const handler = require("../api/jobs");
const id="00000000-0000-0000-0000-000000000001";
const settings=()=>{
  process.env.SUPABASE_URL="https://example.supabase.co";
  process.env.SUPABASE_PUBLISHABLE_KEY="sb_publishable_test";
};
async function request({method="GET",query={},body={},headers={}}={}) {
  const res={
    headers:{},setHeader(k,v){this.headers[k]=v;},
    status(n){this.code=n;return this;}, json(data){this.body=data;}, end(data){this.body=data;}
  };
  await handler({method,query,body,headers:{host:"app.example",origin:"https://app.example","content-type":"application/json",...headers}},res);
  return res;
}
test("Sem configuração, sem login ou com outra origem: recusar",async()=>{
  delete process.env.SUPABASE_URL;
  assert.equal((await request()).code,503);
  settings();
  assert.equal((await request()).code,401);
  assert.equal((await request({method:"DELETE",headers:{origin:"https://elsewhere.example"}})).code,403);
  assert.equal((await request({method:"POST",headers:{"content-type":"text/plain"}})).code,400);
});
test("Cadastro exige origem válida e senha longa, sem encaminhar papéis ou retornar tokens",async t=>{
  settings();
  let calls=0;
  t.mock.method(global,"fetch",async (url,options)=>{
    calls++;
    assert.equal(url,"https://example.supabase.co/auth/v1/signup");
    assert.deepEqual(JSON.parse(options.body),{email:"teste@example.org",password:"uma senha ficticia"});
    return Response.json({access_token:"not-for-client"});
  });
  const input={method:"POST",query:{session:"register"},body:{email:" Teste@Example.org ",password:"uma senha ficticia",kind:"worker",redirect_to:"https://other.example.org"}};
  assert.equal((await request({...input,headers:{origin:"https://other.example.org"}})).code,403);
  assert.equal((await request({...input,body:{email:"teste@example.org",password:"curta"}})).code,400);
  const r=await request(input);
  assert.equal(r.code,202);
  assert.deepEqual(r.body,{sent:true});
  assert.equal(r.headers["Set-Cookie"],undefined);
  assert.equal(calls,1);
});
test("Acesso só com papel confirmado e cookie protegido",async t=>{
  settings();
  let allowed=false;
  t.mock.method(global,"fetch",async (url,options)=>{
    if (url.endsWith("/auth/v1/token?grant_type=password")) return Response.json({access_token:"demo",expires_in:7200});
    assert.equal(options.headers.Authorization,"Bearer demo");
    return Response.json(allowed,{status:allowed?200:403});
  });
  const input={method:"POST",query:{session:"start"},body:{email:"a@example.com",password:"test"}};
  assert.equal((await request(input)).code,403);
  allowed=true;
  const login=await request(input);
  assert.equal(login.code,204);
  assert.match(login.headers["Set-Cookie"],/__Host-maps=demo; Secure; HttpOnly; Path=\/; SameSite=Strict; Max-Age=3600/);
  assert.equal(login.body,undefined);
  const logout=await request({method:"POST",query:{session:"end"},headers:{cookie:"__Host-maps=demo"}});
  assert.match(logout.headers["Set-Cookie"],/Max-Age=0/);
});
test("Fluxo HTTP, campos do CSV e erros sem dados privados",async t=>{
  settings();
  const headers={cookie:"__Host-maps=demo"};
  t.mock.method(global,"fetch",async (url,options)=>{
    assert.equal(url,"https://example.supabase.co/rest/v1/rpc/maps_jobs");
    const data=JSON.parse(options.body);
    switch (data.action) {
      case "create": return Response.json({id});
      case "list": return Response.json([{ID:id}]);
      case "get": return Response.json({message:"internal"},{status:404});
      case "download": return Response.json([{title:"=1+1",phone:"+55",latitude:"-23.1",private:"internal"}]);
      case "delete": return Response.json(true);
      default: throw Error();
    }
  });
  assert.equal((await request({method:"POST",headers})).code,201);
  assert.deepEqual((await request({headers})).body,[{ID:id}]);
  const get=await request({headers,query:{id}});
  assert.equal(get.code,404);
  assert.doesNotMatch(get.body.message,/internal/);
  const csv=await request({headers,query:{id,download:"1"}});
  assert.equal(csv.headers["Cache-Control"],"private, no-store");
  assert.match(csv.body,/"'=1\+1"/);
  assert.match(csv.body,/"-23.1"/);
  assert.doesNotMatch(csv.body,/internal/);
  assert.equal((await request({method:"DELETE",headers,query:{id}})).code,200);
});

test("Perfil mostra o atalho administrativo somente com autorização da sessão",async t=>{
  settings();
  const query={session:"profile"};
  const req={query,headers:{cookie:"__Host-maps=demo"}};
  assert.equal((await request({query})).code,401);
  let status=403,admin=false;
  t.mock.method(global,"fetch",async (url,options)=>{
    assert.equal(url,"https://example.supabase.co/rest/v1/rpc/maps_jobs");
    assert.deepEqual(JSON.parse(options.body),{action:"profile"});
    assert.equal(options.headers.Authorization,"Bearer demo");
    return Response.json({admin,email:"never-return@example.org"},{status});
  });
  assert.equal((await request(req)).code,403);
  status=200;
  assert.deepEqual((await request(req)).body,{admin:false});
  admin=true;
  assert.deepEqual((await request(req)).body,{admin:true});
});

test("Cadastro anterior permite somente leitura por conta e paginação",async t=>{
  settings();
  const headers={cookie:"__Host-maps=demo"};
  const input={method:"POST",query:{crm:"import"},headers,body:{job:id,indexes:[0,3],owner_id:"other"}};
  assert.equal((await request({query:{crm:"list"}})).code,401);
  assert.equal((await request({...input,method:"GET"})).code,405);
  assert.equal((await request({...input,headers:{...headers,origin:"https://other.example"}})).code,403);
  t.mock.method(global,"fetch",async(url,options)=>{
    assert.equal(url,"https://example.supabase.co/rest/v1/rpc/maps_crm");
    assert.equal(options.headers.Authorization,"Bearer demo");
    const data=JSON.parse(options.body);
    assert.deepEqual(data,{action:"list",params:{after:id}});
    return Response.json([]);
  });
  assert.equal((await request(input)).code,405);
  const listing=await request({headers,query:{crm:"list",owner_id:"other",after:id}});
  assert.deepEqual(listing.body,[]);
  assert.equal(listing.headers["Cache-Control"],"private, no-store");
  const hidden=await request({headers,query:{crm:"history",id}});
  assert.equal(hidden.code,405);
  assert.doesNotMatch(hidden.body.message,/interno/);
});

test("Controle administrativo requer sessão, origem e autorização do banco",async t=>{
  settings();
  const h={cookie:"__Host-maps=demo"};
  const req={method:"POST",query:{admin:"create"},headers:h,body:{name:"Conta",role:"admin",actor:"other"}};
  assert.equal((await request({query:{admin:"list"}})).code,401);
  assert.equal((await request({...req,headers:{...h,origin:"https://elsewhere.example"}})).code,403);
  assert.equal((await request({...req,method:"GET"})).code,405);
  assert.equal((await request({...req,query:{admin:"promote"}})).code,405);
  let isAdmin=false;
  t.mock.method(global,"fetch",async (url,options)=>{
    assert.equal(url,"https://example.supabase.co/rest/v1/rpc/maps_admin");
    assert.equal(options.headers.Authorization,"Bearer demo");
    const data=JSON.parse(options.body);
    if(!isAdmin)return Response.json({message:"internal"},{status:403});
    if(data.action==="list")return Response.json({clients:[],events:[]});
    assert.deepEqual(data.params,{name:"Conta"});
    return Response.json({id});
  });
  assert.equal((await request(req)).code,403);
  isAdmin=true;
  const result=await request({headers:h,query:{admin:"list"}});
  assert.equal(result.code,200);
  assert.equal(result.headers["Cache-Control"],"private, no-store");
  assert.deepEqual((await request(req)).body,{id});
});
test("Código de conexão exige conta autenticada, POST e origem da plataforma",async t=>{
  settings();
  const headers={cookie:"__Host-maps=demo"};
  const req={method:"POST",query:{channel:"issue"},headers,body:{action:"exchange",owner:"outro"}};
  assert.equal((await request({...req,headers:{}})).code,401);
  assert.equal((await request({...req,method:"GET"})).code,405);
  assert.equal((await request({...req,headers:{...headers,origin:"https://other.example"}})).code,403);
  t.mock.method(global,"fetch",async(url,options)=>{
    assert.equal(url,"https://example.supabase.co/rest/v1/rpc/maps_channel");
    assert.equal(options.headers.Authorization,"Bearer demo");
    const expected=require("../cloud/target.json").origin?"issue_cloud":"issue";
    assert.deepEqual(JSON.parse(options.body),{action:expected,params:{}});
    return Response.json({code:"teste"});
  });
  const result=await request(req);
  assert.deepEqual(result.body,{code:"teste"});
  assert.equal(result.headers["Cache-Control"],"private, no-store");
});

test("Somente usuário autorizado pode pedir partida e o navegador não escolhe a máquina",async t=>{
  settings();
  const target=require("../cloud/target.json"),old={...target};
  t.after(()=>{delete target.provider;Object.assign(target,old);});
  const req={method:"POST",query:{channel:"wake"},headers:{cookie:"__Host-maps=demo"},body:{instanceId:"outra"}};
  const aws=t.mock.method(require("../cloud/wake.cjs"),"wake",async(...args)=>{assert.equal(args.length,0);return {starting:true};});
  target.origin="";
  assert.equal((await request(req)).code,404);
  target.origin="https://canal.example.org";
  target.provider="guara";
  assert.equal((await request(req)).code,404);assert.equal(aws.mock.callCount(),0);
  delete target.provider;
  assert.equal((await request({...req,headers:{}})).code,401);
  assert.equal((await request({...req,headers:{...req.headers,origin:"https://outra.example.org"}})).code,403);
  assert.equal((await request({...req,method:"GET"})).code,405);
  let enabled=false;
  t.mock.method(global,"fetch",async(url,opts)=>{
    assert.equal(url,"https://example.supabase.co/rest/v1/rpc/maps_jobs");
    assert.deepEqual(JSON.parse(opts.body),{action:"profile"});
    return enabled?Response.json({admin:false}):Response.json({},{status:403});
  });
  assert.equal((await request(req)).code,403);assert.equal(aws.mock.callCount(),0);
  enabled=true;
  assert.equal((await request(req)).code,202);assert.equal(aws.mock.callCount(),1);
});
