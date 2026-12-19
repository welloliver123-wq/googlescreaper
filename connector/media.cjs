"use strict";
const KiB=1024;
const maxBytes=12*1024*KiB;
function audioType(m){
  return m?.type==="ptt"||m?.type==="audio"||(m?.type==="document"&&/^audio\//i.test(m.rawData?.mimetype||""));
}
function kind(m){
  const raw=m?.rawData;
  if(!m||m.isStatus||m.isViewOnce||raw?.isViewOnce||raw?.isViewOnceV2||raw?.viewOnce)return "";
  if(audioType(m))return m.type==="ptt"?"Mensagem de voz":"Áudio";
  if(m.type==="image"||m.type==="sticker"||m.type==="document"&&/^image\/(png|jpeg|gif|webp)$/i.test(raw?.mimetype||""))
    return m.type==="sticker"?"Figurinha":"Imagem";
  return "";
}
function canLoad(m){
  return !!(kind(m)&&m.hasMedia&&m.downloadMediaStream&&!(m.rawData?.size>limitFor(m)));
}
const limitFor=m=>audioType(m)?16*1024*KiB:maxBytes;
function soundURL(b){
  const head=b.toString("latin1",0,4);
  let mime;
  if(head==="OggS")mime="ogg";
  else if(head==="RIFF"&&b.toString("latin1",8,12)==="WAVE")mime="wav";
  else if(head==="fLaC")mime="flac";
  else if(b.toString("latin1",4,8)==="ftyp")mime="mp4";
  else if(b.readUInt32BE(0)===0x1a45dfa3)mime="webm";
  else if(b[0]===255&&(b[1]&246)===240)mime="aac";
  else if(head.startsWith("ID3")||b[0]===255&&(b[1]&224)===224)mime="mpeg";
  return mime?"data:audio/"+mime+";base64,"+b.toString("base64"):null;
}
function toDataURL(b){
  let mime;
  if(b.readUIntBE(0,3)===0xffd8ff)mime="jpeg";
  else if(b.subarray(0,8).equals(Buffer.from("89504e470d0a1a0a","hex")))mime="png";
  else if(b.toString("ascii",0,4)==="RIFF"&&b.toString("ascii",8,12)==="WEBP")mime="webp";
  else if(/^GIF8[79]a$/.test(b.toString("ascii",0,6)))mime="gif";
  if(!mime)return null;
  return "data:image/"+mime+";base64,"+b.toString("base64");
}
async function read(stream,limit,encode=toDataURL){
  const chunks=[];let length=0;
  for await(const part of stream){
    length+=part.byteLength;
    if(length>limit)return null;
    chunks.push(part);
  }
  return length>12?encode(Buffer.concat(chunks)):null;
}
async function download(m){
  if(!canLoad(m))return null;
  const download=await m.downloadMediaStream({chunkSize:512*KiB});
  if(!download?.stream)return null;
  return read(download.stream,limitFor(m),audioType(m)?soundURL:toDataURL);
}
async function avatar(client,id){
  const value=await client.getProfilePicUrl(id);
  if(!value)return null;
  const url=new URL(value);
  if(url.protocol!=="https:"||url.username||url.password||url.port||
     !/\.(whatsapp\.net|whatsapp\.com|fbcdn\.net)$/.test(url.hostname))return null;
  const response=await fetch(url,{signal:AbortSignal.timeout(9000),redirect:"error",credentials:"omit"});
  const limit=1024*KiB;
  if(!response.ok||Number(response.headers.get("content-length"))>limit){
    await response.body?.cancel();return null;
  }
  return read(response.body,limit);
}
module.exports={kind,canLoad,audioType,download,avatar};
