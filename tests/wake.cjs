"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {start}=require("../cloud/wake.cjs");
const id="i-0123456789abcdef0";
const env={CHANNEL_INSTANCE_ID:id,CHANNEL_AWS_REGION:"us-east-1",CHANNEL_AWS_ROLE_ARN:"arn:aws:iam::111111111111:role/Conector"};
function simulate(changes={},shape="m7i-flex.large",shutdown="stop"){
  const issued=[];
  const make=()=>({
    budget:{destroy(){},async send(cmd){
      assert.equal(cmd.constructor.name,"GetAccountPlanStateCommand");
      return {accountPlanType:"FREE",accountPlanStatus:"ACTIVE",accountPlanExpirationDate:new Date(Date.now()+86400000),
        accountPlanRemainingCredits:{amount:5,unit:"USD"},...changes};
    }},
    vm:{destroy(){},async send(cmd){
      if(cmd.constructor.name==="DescribeInstanceAttributeCommand"){
        assert.equal(cmd.input.InstanceId,id);
        return cmd.input.Attribute==="instanceType"?{InstanceType:{Value:shape}}:{InstanceInitiatedShutdownBehavior:{Value:shutdown}};
      }
      assert.equal(cmd.constructor.name,"StartInstancesCommand");
      issued.push(cmd.input);
      return {StartingInstances:[{InstanceId:id,CurrentState:{Name:"pending"}}]};
    }}
  });
  return {make,issued};
}
test("Partida condicional só para a instância do piloto, com crédito ativo e parada segura",async()=>{
  const ok=simulate();
  assert.deepEqual(await start(env,ok.make),{starting:true});
  assert.deepEqual(ok.issued,[{InstanceIds:[id]}]);
  for(const sim of [simulate({accountPlanStatus:"EXPIRED"}),simulate({accountPlanType:"PAID"}),
    simulate({accountPlanRemainingCredits:{amount:0,unit:"USD"}}),simulate({accountPlanExpirationDate:new Date(0)}),
    simulate({accountPlanRemainingCredits:null}),simulate({},"outro"),simulate({},undefined,"terminate")]){
    await assert.rejects(start(env,sim.make));assert.deepEqual(sim.issued,[]);
  }
  await assert.rejects(start({...env,CHANNEL_INSTANCE_ID:""},ok.make));
});

test("Acesso da Vercel limitado a produção e a uma instância com a etiqueta do piloto",()=>{
  const policies=require("../deploy/channel/aws-policies.cjs");
  const {trust,permissions}=policies("111111111111","us-east-1",id,"equipe","piloto");
  assert.equal(trust.Statement[0].Condition.StringEquals["oidc.vercel.com/equipe:sub"],"owner:equipe:project:piloto:environment:production");
  const ec2=permissions.Statement[1];
  assert.deepEqual(ec2.Action,["ec2:DescribeInstanceAttribute","ec2:StartInstances"]);
  assert.ok(ec2.Resource.endsWith("/"+id));
  assert.equal(ec2.Condition.StringEquals["aws:ResourceTag/ListasChannel"],"pilot");
  assert.throws(()=>policies("111111111111","us-east-1","*","equipe","piloto"));
});
test("A página pede partida apenas por ação do usuário e espera o servidor antes de gerar o código",async()=>{
  const fs=require("node:fs"),vm=require("node:vm");
  const src=fs.readFileSync(require.resolve("../cloud/book.js"),"utf8").replace("http://127.0.0.1:8794","https://canal.example.org");
  const steps=[],window={};
  let ready=false;
  const document={addEventListener(){},body:{append(){}},createElement:()=>({setAttribute(){},remove(){}})};
  const fetch=async(url,options)=>{
    if(url.endsWith("/healthz"))return Response.json({ok:ready});
    if(url.endsWith("=wake")){steps.push("wake");ready=true;return Response.json({starting:true});}
    if(url.endsWith("=issue")){steps.push("issue");return Response.json({code:"teste"});}
    const {op}=JSON.parse(options.body);steps.push(op);
    if(op==="pair")return Response.json({token:"tmp",profile:"A"});
    assert.equal(options.headers["X-Channel"],"tmp");
    if(op==="activate")throw Error("quebra");
    return Response.json({status:"qr"});
  };
  vm.runInNewContext(src,{window,document,fetch,AbortSignal,setTimeout:fn=>fn()});
  const {api}=window.connectBook("conexao");
  assert.equal((await api("status",{qr:true},true)).asleep,true);
  await assert.rejects(window.connectBook("crm").api("history",{},false),/repouso/);
  assert.deepEqual(steps,[]);
  assert.equal((await api("connect")).status,"qr");
  assert.deepEqual(steps,["wake","issue","pair","connect"]);
  await assert.rejects(api("activate"));
  assert.equal(steps.filter(s=>s==="activate").length,1);
});
