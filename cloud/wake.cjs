"use strict";
const {awsCredentialsProvider}=require("@vercel/oidc-aws-credentials-provider");
const {FreeTierClient,GetAccountPlanStateCommand}=require("@aws-sdk/client-freetier");
const {EC2Client,StartInstancesCommand,DescribeInstanceAttributeCommand}=require("@aws-sdk/client-ec2");

function clients(region,roleArn){
  const credentials=awsCredentialsProvider({roleArn,clientConfig:{region},durationSeconds:900});
  const options={credentials,maxAttempts:2};
  return {budget:new FreeTierClient({...options,region:"us-east-1"}),vm:new EC2Client({...options,region})};
}
async function start(env=process.env,make=clients){
  const {CHANNEL_INSTANCE_ID:id,CHANNEL_AWS_REGION:region,CHANNEL_AWS_ROLE_ARN:role}=env;
  if(!/^i-[0-9a-f]{17}$/.test(id)||!/^[a-z]{2}-[a-z]+-\d$/.test(region)||
     !/^arn:aws:iam::[0-9]{12}:role\/[a-zA-Z0-9_/-]+$/.test(role))throw Error("config");
  const {budget,vm}=make(region,role);
  const options={abortSignal:AbortSignal.timeout(16000)};
  try{
    const plan=await budget.send(new GetAccountPlanStateCommand({}),options);
    const credit=plan.accountPlanRemainingCredits;
    if(plan.accountPlanType!=="FREE"||plan.accountPlanStatus!=="ACTIVE"||
       !(plan.accountPlanExpirationDate?.getTime()>Date.now())||
       credit?.unit!=="USD"||!Number.isFinite(credit.amount)||credit.amount<=0)throw Error("budget");
    const read=Attribute=>vm.send(new DescribeInstanceAttributeCommand({InstanceId:id,Attribute}),options);
    const [shutdown,shape]=await Promise.all([read("instanceInitiatedShutdownBehavior"),read("instanceType")]);
    if(shutdown.InstanceInitiatedShutdownBehavior?.Value!=="stop"||
       shape.InstanceType?.Value!=="m7i-flex.large")throw Error("machine");
    const result=await vm.send(new StartInstancesCommand({InstanceIds:[id]}),options);
    const state=result.StartingInstances?.find(r=>r.InstanceId===id)?.CurrentState?.Name;
    if(!["pending","running"].includes(state))throw Error("state");
    return {starting:true};
  }finally{vm.destroy();budget.destroy();}
}
// Limita chamadas simultâneas na mesma instância da função. A AWS continua
// validando a identidade e o escopo mesmo em execuções paralelas na Vercel.
let pending,cooldown=0;
async function wake(){
  if(pending)return pending;
  if(Date.now()<cooldown)return {starting:true};
  pending=start().then(result=>{cooldown=Date.now()+18000;return result;}).finally(()=>{pending=null;});
  return pending;
}
module.exports={start,wake};
