// PostgreSQL via PGlite. Simula apenas auth.uid(), os papéis e a tabela de usuários do Supabase.
const {PGlite}=require(process.env.PGLITE_PATH || "@electric-sql/pglite");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {randomUUID}=require("node:crypto");
(async()=>{
  const db=new PGlite();
  const alice=randomUUID(),bob=randomUUID(),worker=randomUUID(),unknown=randomUUID();
  await db.exec("create role anon; create role authenticated; create schema auth; create table auth.users(id uuid primary key);"+
    "create function auth.uid() returns uuid language sql stable as $$select current_setting('test.uid')::uuid$$;");
  await db.exec(fs.readFileSync("supabase/migrations/001_buscas.sql","utf8"));
  for(const [id,kind] of [[alice,'owner'],[bob,'owner'],[worker,'worker']]){
    await db.query("insert into auth.users values($1)",[id]);
    await db.query("insert into maps_private.accounts values($1,$2)",[id,kind]);
  }
  const as=uid=>db.exec("set role authenticated; set test.uid='"+uid+"'");
  const rpc=async(sql,args)=>(await db.query("select public."+sql+" as result",args)).rows[0].result;
  const jobs=(action,id=null,data=null)=>rpc("maps_jobs($1,$2,$3)",[action,id,data&&JSON.stringify(data)]);
  const run=(action,id=null,ticket=null,results=null)=>rpc("maps_worker($1,$2,$3,$4)",[action,id,ticket,results&&JSON.stringify(results)]);
  const cfg={keywords:["cafés em Curitiba"],name:"cafés",lat:"-25.4",lon:"-49.3",radius:5000,depth:1,lang:"pt",zoom:14,max_time:300,email:false,fast_mode:false};
  await db.exec("set role anon");
  await assert.rejects(jobs("list"),{code:'42501'});
  await as(unknown);
  await assert.rejects(jobs("list"),{code:'42501'});
  await as(alice);
  await assert.rejects(db.query("select * from maps_private.jobs"),{code:'42501'});
  await assert.rejects(run("claim"),{code:'42501'});
  for(const bad of [{email:true},{proxies:["x"]},{depth:0},{lat:99},{keywords:[]},{keywords:["linha\nnova"]},{max_time:99999}])
    await assert.rejects(jobs("create",null,{...cfg,...bad}),{code:'PT422'});
  const {id}=await jobs("create",null,cfg);
  assert.equal((await jobs("list")).length,1);
  await as(worker);
  await assert.rejects(jobs("list"),{code:'42501'});
  const job=await run("claim");
  assert.equal(job.id,id);
  assert.deepEqual(await run("claim"),{});
  assert.equal(await run("active",id,job.ticket),true);
  assert.equal(await run("finish",id,randomUUID(),[]),false);
  assert.equal(await run("finish",id,job.ticket,[{title:"Teste"}]),true);
  assert.equal(await run("finish",id,job.ticket,[]),false);
  await as(bob);
  assert.deepEqual(await jobs("list"),[]);
  for(const a of ["get","download","delete"]) await assert.rejects(jobs(a,id),{code:'PT404'});
  await as(alice);
  assert.equal((await jobs("download",id))[0].title,"Teste");
  assert.equal((await jobs("get",id)).Status,"ok");
  await jobs("delete",id);
  const ids=[];
  for(let i=0;i<3;i++) ids.push((await jobs("create",null,cfg)).id);
  await assert.rejects(jobs("create",null,cfg),{code:'PT429'});
  await as(worker);
  const next=await run("claim");
  await as(alice);
  for(const key of ids) await jobs("delete",key);
  await as(worker);
  assert.equal(await run("active",next.id,next.ticket),false);
  assert.equal(await run("finish",next.id,next.ticket,[]),false);
  await as(alice);
  for(let i=4;i<10;i++) await jobs("delete",(await jobs("create",null,cfg)).id);
  await assert.rejects(jobs("create",null,cfg),{code:'PT429'});
  await db.close();
  console.log("OK: identidade, isolamento, validação, fila, cancelamento e cotas.");
})().catch(e=>{console.error(e.code,e.message,e.where,e.position);process.exitCode=1;});
