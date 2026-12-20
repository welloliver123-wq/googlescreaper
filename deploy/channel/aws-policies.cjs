"use strict";
// Produz apenas os documentos de permissão, sem alterar a conta AWS.
function policies(account,region,instance,team,project){
  const slug=/^[a-z0-9][a-z0-9-]{0,99}$/;
  if(![account,region,instance,team,project].every(v=>typeof v==="string")||
    !/^\d{12}$/.test(account)||!/^[a-z]{2}-[a-z]+-\d$/.test(region)||!/^i-[a-f0-9]{17}$/.test(instance)||
    !slug.test(team)||!slug.test(project))throw Error("Confira a conta, região, instância, equipe e projeto.");
  const provider="oidc.vercel.com/"+team;
  const trust={Version:"2012-10-17",Statement:[{Effect:"Allow",
    Principal:{Federated:"arn:aws:iam::"+account+":oidc-provider/"+provider},
    Action:"sts:AssumeRoleWithWebIdentity",Condition:{StringEquals:{
      [provider+":aud"]:"https://vercel.com/"+team,
      [provider+":sub"]:"owner:"+team+":project:"+project+":environment:production"
    }}}]};
  const permissions={Version:"2012-10-17",Statement:[
    {Effect:"Allow",Action:"freetier:GetAccountPlanState",Resource:"*"},
    {Effect:"Allow",Action:["ec2:DescribeInstanceAttribute","ec2:StartInstances"],
      Resource:"arn:aws:ec2:"+region+":"+account+":instance/"+instance,
      Condition:{StringEquals:{"aws:ResourceTag/ListasChannel":"pilot"}}}
  ]};
  return {trust,permissions};
}
module.exports=policies;
if(require.main===module)console.log(JSON.stringify(policies(...process.argv.slice(2)),null,2));
