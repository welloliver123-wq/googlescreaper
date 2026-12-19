"use strict";
const fs=require("node:fs"),path=require("node:path");
const {spawn}=require("node:child_process");
const {MessageMedia}=require("whatsapp-web.js");
const {ensure}=require("./queue.cjs");

const limit=10*1024*1024;
const types={
  jpg:"image/jpeg",jpeg:"image/jpeg",png:"image/png",webp:"image/webp",
  pdf:"application/pdf",txt:"text/plain",csv:"text/csv",
  doc:"application/msword",xls:"application/vnd.ms-excel",ppt:"application/vnd.ms-powerpoint",
  docx:"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx:"application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odt:"application/vnd.oasis.opendocument.text",ods:"application/vnd.oasis.opendocument.spreadsheet",
  odp:"application/vnd.oasis.opendocument.presentation"
};
const prefix=(b,s)=>b.subarray(0,s.length).toString("latin1")===s;
function matches(b,ext){
  switch(ext){
    case "jpg":case "jpeg":return prefix(b,"\xff\xd8\xff");
    case "png":return prefix(b,"\x89PNG\r\n\x1a\n");
    case "webp":return prefix(b,"RIFF")&&b.toString("latin1",8,12)==="WEBP";
    case "pdf":return prefix(b,"%PDF-");
    case "txt":case "csv":return !b.includes(0)&&!prefix(b,"MZ");
    case "doc":case "ppt":case "xls":return prefix(b,"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1");
    case "docx":case "pptx":case "xlsx":
      return prefix(b,"PK\x03\x04")&&b.includes("[Content_Types].xml")&&
        b.includes(({docx:"word/",pptx:"ppt/",xlsx:"xl/"})[ext]);
    case "odt":case "ods":case "odp":return prefix(b,"PK\x03\x04")&&b.includes(types[ext]);
    default:return false;
  }
}
function ffmpeg(){
  const exe=process.platform==="win32"?"ffmpeg.exe":"ffmpeg";
  const paths=(process.env.PATH||"").split(path.delimiter).filter(d=>path.isAbsolute(d)).map(d=>path.join(d,exe));
  return [process.env.FFMPEG_PATH,...paths].find(file=>file&&path.isAbsolute(file)&&fs.existsSync(file));
}
async function opus(bytes){
  const format=prefix(bytes,"\x1a\x45\xdf\xa3")?"matroska":prefix(bytes,"OggS")?"ogg":
    bytes.toString("latin1",4,8)==="ftyp"?"mov":"";
  ensure(format,"Gravação inválida. Grave o áudio novamente.");
  const executable=ffmpeg();
  ensure(executable,"O conector precisa do FFmpeg para preparar a mensagem de voz.");
  // Apenas áudio em memória, com formato de entrada fixo e sem acesso a arquivos ou rede.
  const output=await new Promise(resolve=>{
    const proc=spawn(executable,["-nostdin","-hide_banner","-loglevel","error","-protocol_whitelist","pipe",
      "-f",format,"-threads","1","-i","pipe:0","-map","0:a:0","-vn","-sn","-dn","-map_metadata","-1",
      "-t","301","-ac","1","-ar","48000","-c:a","libopus","-application","voip","-b:a","40k","-f","ogg","pipe:1"],
      {windowsHide:true,timeout:20000,stdio:["pipe","pipe","ignore"]});
    const parts=[];let size=0;
    proc.on("error",()=>resolve(null));
    proc.stdin.on("error",()=>{});
    proc.stdout.on("data",chunk=>{
      size+=chunk.length;
      if(size>limit)proc.kill();else parts.push(chunk);
    });
    proc.on("close",code=>resolve(code===0&&size<=limit?Buffer.concat(parts):null));
    proc.stdin.end(bytes);
  });
  ensure(output&&output.length>128&&prefix(output,"OggS")&&output.includes("OpusHead"),
    "Não foi possível converter o áudio. Grave novamente.");
  return output;
}
async function prepare(upload,caption){
  ensure(typeof caption==="string"&&caption.length<=1024,"A legenda aceita até 1.024 caracteres.");
  ensure(upload&&typeof upload.data==="string"&&upload.data.length>0&&upload.data.length<=Math.ceil(limit/3)*4,
    "Selecione um arquivo de até 10 MB.");
  const bytes=Buffer.from(upload.data,"base64");
  ensure(bytes.length>0&&bytes.length<=limit&&bytes.toString("base64")===upload.data,"Arquivo incompleto ou inválido.");
  if(upload.kind==="voice"){
    ensure(!caption,"Envie a mensagem de voz sem legenda.");
    const ogg=await opus(bytes);
    return {media:new MessageMedia("audio/ogg; codecs=opus",ogg.toString("base64"),"voz.ogg",ogg.length),
      options:{sendAudioAsVoice:true}};
  }
  const name=upload.name;
  ensure(typeof name==="string"&&name.length<=180&&!/[<>:"/\\|?*\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(name),
    "Use um nome de arquivo simples, com até 180 caracteres.");
  const ext=path.extname(name).slice(1).toLowerCase();
  ensure(Object.hasOwn(types,ext)&&matches(bytes,ext),"O conteúdo não corresponde a um formato de arquivo aceito.");
  const doc=!types[ext].startsWith("image/");
  ensure(upload.kind===(doc?"document":"image"),"Confira o tipo do arquivo.");
  return {media:new MessageMedia(types[ext],upload.data,name,bytes.length),
    options:{sendMediaAsDocument:doc,caption:caption.trim()}};
}
module.exports={prepare,ffmpeg};
