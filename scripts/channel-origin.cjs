"use strict";
const fs=require("node:fs"),path=require("node:path");
const root=path.join(__dirname,"..");
const config=path.join(root,"cloud","target.json"),routes=path.join(root,"vercel.json");
const loopback="http://127.0.0.1:8794";
function validate(origin){
  if(!origin||origin==="local")return "";
  const u=new URL(origin);
  if(u.origin!==origin||u.protocol!=="https:"||u.port||!u.hostname.includes(".")||u.hostname==="googlescreaper.vercel.app")
    throw Error("Informe a origem HTTPS exclusiva do conector, sem barra final.");
  return origin;
}
function configure(arg,provider="aws"){
  if(!arg)throw Error("Use local ou a origem HTTPS do conector.");
  if(!["aws","guara"].includes(provider))throw Error("Provedor do piloto inválido.");
  const origin=validate(arg);
  const before=validate(JSON.parse(fs.readFileSync(config,"utf8")).origin)||loopback;
  const raw=fs.readFileSync(routes,"utf8");
  if(raw.split(" "+before+" ").length!==2)throw Error("Confira connect-src em vercel.json.");
  fs.writeFileSync(routes,raw.replace(" "+before+" "," "+(origin||loopback)+" "));
  fs.writeFileSync(config,JSON.stringify(origin&&provider==="guara"?{origin,provider}:{origin})+"\n");
}
module.exports={configure,validate,loopback};
if(require.main===module)configure(process.argv[2],process.argv[3]);
