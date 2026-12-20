"use strict";
// Diagnóstico opcional. Não exibe nem grava os QR e nunca chama send().
const {SocketChannel}=require("./socket.cjs");
const {setTimeout:wait}=require("node:timers/promises");
const count=Number(process.argv[2]||1);
async function check(){
  if(!Number.isInteger(count)||count<1||count>5)throw Error("Use de 1 a 5.");
  const pool=[];
  const start=Date.now();
  let ok=false;
  try{
    for(let i=0;i<count;i++){
      const c=new SocketChannel({pauseAll(){}});
      pool.push(c);c.start();
      const deadline=Date.now()+28000;
      while(!c.qr&&c.status!=="error"&&Date.now()<deadline)await wait(150);
      if(!c.qr)break;
    }
    const codes=pool.map(c=>c.summary(true).qr).filter(q=>q?.startsWith("data:image/png;base64,"));
    const distinct=new Set(codes).size;
    ok=distinct===count;
    console.info({requested:count,distinct,seconds:Math.round((Date.now()-start)/100)/10,
      processMiB:Math.ceil(process.memoryUsage().rss/1048576)});
  }finally{
    await Promise.all(pool.map(c=>c.disconnect()));
    if(pool.some(c=>c.client||c.session||c.qr))throw Error("Falha ao fechar.");
    console.info("Sessões temporárias encerradas.");
  }
  if(!ok)process.exitCode=1;
}
check().catch(()=>{console.error("Falha na verificação temporária.");process.exitCode=1;});
