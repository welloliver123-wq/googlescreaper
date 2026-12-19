"use strict";
window.createComposer=({target,send,report})=>{
  const $=id=>document.getElementById(id);
  const dialog=$("attachmentDialog"),picker=$("chatFile"),preview=$("uploadPreview");
  const info=$("uploadInfo"),error=$("uploadError"),confirm=$("sendUpload"),label=confirm.querySelector("span");
  const limit=10*1024*1024;
  const same=dest=>{
    const now=target();
    return !!dest&&now?.id===dest.id&&now.sender===dest.sender;
  };
  let current,chosen;
  function release(s){
    clearInterval(s.timer);
    if(s.rec&&s.rec.state!=="inactive")s.rec.stop();
    s.stream?.getTracks().forEach(t=>t.stop());
    s.stream=null;
  }
  function discard(){
    const old=current;
    current=chosen=null;
    if(old)release(old);
    preview.querySelector("audio")?.pause();
    preview.replaceChildren();
    picker.value=$("uploadCaption").value="";
    $("uploadName").textContent=$("uploadTo").textContent="";
    if(dialog.open)dialog.close();
  }
  function lock(busy){
    for(const id of ["closeUpload","cancelUpload","restartVoice","uploadCaption"])$(id).disabled=busy;
    confirm.disabled=busy||!current?.upload;
    label.textContent=busy?"Enviando…":current?.label||"Enviar";
  }
  function open(dest,kind){
    if(!same(dest)||current)return;
    const voice=kind==="voice";
    const s=current={dest,kind,label:"Enviar "+({image:"imagem",document:"documento",voice:"áudio"})[kind]};
    $("uploadTitle").textContent=voice?"Mensagem de voz":kind==="image"?"Enviar imagem":"Enviar documento";
    $("uploadTo").textContent="Para "+[dest.name,dest.phone].filter(Boolean).join(" · ");
    for(const id of ["recording","uploadPreview","uploadDetails","captionField","restartVoice","uploadError"])$(id).hidden=true;
    info.textContent=voice?"Permita o acesso ao microfone no navegador para começar.":"Preparando arquivo…";
    for(const audio of $("messages").querySelectorAll("audio"))audio.pause();
    lock(false);
    dialog.showModal();
    return s;
  }
  function fail(s,text){
    if(current!==s)return;
    s.failed=true;
    release(s);
    $("recording").hidden=true;
    $("restartVoice").hidden=s.kind!=="voice";
    info.textContent="";
    error.textContent=text;error.hidden=false;
    lock(false);
  }
  const cancel=()=>{if(!current?.busy)discard();};
  $("closeUpload").onclick=$("cancelUpload").onclick=cancel;
  dialog.oncancel=e=>{e.preventDefault();cancel();};
  dialog.onclose=()=>{if(!dialog.open&&current)discard();};
  window.addEventListener("pagehide",discard);
  function base64(file){
    return new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(reader.result.split(",")[1]);
      reader.onerror=()=>reject(Error("Arquivo indisponível."));
      reader.readAsDataURL(file);
    });
  }
  async function attach(dest,file){
    if(!same(dest))return report(Error("A conversa mudou. Escolha o arquivo novamente."));
    const ext=file.name.split(".").pop().toLowerCase();
    const image=/^(jpg|jpeg|png|webp)$/.test(ext);
    const s=open(dest,image?"image":"document");
    if(!s)return;
    if(!picker.accept.split(",").includes("."+ext))return fail(s,"Escolha uma imagem JPG, PNG ou WebP, um PDF, arquivo do Office, OpenDocument, CSV ou TXT.");
    if(!file.size||file.size>limit)return fail(s,"Selecione um arquivo com conteúdo e até 10 MB.");
    $("uploadName").textContent=file.name;
    $("uploadSize").textContent=ext.toUpperCase()+" · "+(file.size<1048576?Math.ceil(file.size/1024)+" KB":
      (file.size/1048576).toLocaleString("pt-BR",{maximumFractionDigits:2})+" MB");
    $("uploadDetails").hidden=false;
    try{
      const data=await base64(file);
      if(current!==s)return;
      if(image){
        const img=new Image();
        img.alt="Prévia da imagem";
        img.src="data:image/"+(ext==="jpg"?"jpeg":ext)+";base64,"+data;
        await img.decode();
        if(current!==s)return;
        preview.replaceChildren(img);preview.hidden=false;
      }
      s.upload={kind:s.kind,name:file.name,data};
      $("captionField").hidden=false;
      info.textContent="Um arquivo por vez, até 10 MB.";
      lock(false);
    }catch{fail(s,"Não foi possível abrir o arquivo. Selecione outro.");}
  }
  $("attachChat").onclick=()=>{
    chosen=target();
    if(!chosen)return report(Error("Aguarde até a conversa estar disponível."));
    picker.value="";picker.click();
  };
  picker.onchange=()=>{
    const dest=chosen,file=picker.files[0];
    chosen=null;picker.value="";
    if(file)void attach(dest,file);
  };
  $("reply").addEventListener("paste",e=>{
    const file=e.clipboardData?.files[0],dest=target();
    if(!file||!dest||!file.type.startsWith("image/"))return;
    e.preventDefault();void attach(dest,file);
  });
  const elapsed=s=>s.duration+(s.rec.state==="recording"?performance.now()-s.start:0);
  const clock=ms=>new Date(Math.min(ms,300000)).toISOString().slice(14,19);
  function stop(){
    const s=current;
    if(!s?.rec||s.rec.state==="inactive")return;
    s.duration=elapsed(s);
    $("recording").hidden=true;
    info.textContent="Preparando prévia…";
    release(s);
  }
  async function review(s,chunks){
    if(current!==s||s.failed)return;
    release(s);
    $("recording").hidden=true;
    const blob=new Blob(chunks,{type:s.rec.mimeType.split(";")[0]});
    if(!blob.size||blob.size>limit||s.duration<250)return fail(s,"Grave pelo menos um segundo e tente novamente.");
    try{
      const data=await base64(blob);
      if(current!==s)return;
      const audio=document.createElement("audio");
      audio.controls=true;audio.preload="metadata";audio.setAttribute("aria-label","Ouvir gravação");
      audio.onerror=()=>{if(current===s&&!s.busy){s.upload=null;fail(s,"Não foi possível reproduzir o áudio. Grave novamente.");}};
      audio.src="data:"+blob.type+";base64,"+data;
      preview.replaceChildren(audio);preview.hidden=false;
      s.upload={kind:"voice",data};
      info.textContent=clock(s.duration)+" · Ouça a gravação antes de enviar.";
      $("restartVoice").hidden=false;
      lock(false);
    }catch{fail(s,"Não foi possível ler o áudio. Grave novamente.");}
  }
  async function record(){
    const s=open(target(),"voice");
    if(!s)return report(Error("Aguarde até a conversa estar disponível."));
    if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)
      return fail(s,"Use um navegador com gravação de áudio e abra a página em HTTPS.");
    try{
      const mimeType=["audio/webm;codecs=opus","audio/ogg;codecs=opus","audio/mp4"].find(t=>MediaRecorder.isTypeSupported(t));
      if(!mimeType)return fail(s,"O navegador não oferece um formato de gravação compatível.");
      const stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,noiseSuppression:true,echoCancellation:true},video:false});
      if(current!==s||!same(s.dest)||document.hidden){
        stream.getTracks().forEach(t=>t.stop());
        if(current===s)discard();
        return;
      }
      s.stream=stream;
      const rec=s.rec=new MediaRecorder(stream,{mimeType,audioBitsPerSecond:48000}),chunks=[];
      rec.ondataavailable=e=>{if(e.data.size&&current===s)chunks.push(e.data);};
      rec.onstop=()=>review(s,chunks);
      rec.onerror=()=>fail(s,"Gravação interrompida. Confira o microfone.");
      stream.getAudioTracks()[0].onended=()=>{if(current===s)stop();};
      rec.start();
      s.start=performance.now();s.duration=0;
      $("recordStatus").textContent="Gravando";
      $("pauseVoice").textContent="Pausar";
      $("elapsed").textContent="00:00";
      $("recording").classList.remove("paused");
      $("recording").hidden=false;
      info.textContent="A gravação para ao sair da aba ou ao atingir 5 minutos.";
      s.timer=setInterval(()=>{
        const ms=elapsed(s);
        $("elapsed").textContent=clock(ms);
        if(ms>=300000)stop();
      },200);
    }catch(e){
      const denied=e.name==="NotAllowedError";
      fail(s,denied?"Microfone bloqueado. Permita o uso nas configurações do site e tente de novo.":
        "Não foi possível iniciar o microfone. Confira se ele está conectado e disponível.");
    }
  }
  $("pauseVoice").onclick=()=>{
    const s=current;
    if(!s?.rec||s.rec.state==="inactive")return;
    const pause=s.rec.state==="recording";
    if(pause){s.duration=elapsed(s);s.rec.pause();}
    else{s.start=performance.now();s.rec.resume();}
    $("recording").classList.toggle("paused",pause);
    $("pauseVoice").textContent=pause?"Continuar":"Pausar";
    $("recordStatus").textContent=pause?"Gravação pausada":"Gravando";
  };
  $("stopVoice").onclick=stop;
  $("recordVoice").onclick=record;
  $("restartVoice").onclick=()=>{if(same(current?.dest)){discard();void record();}};
  document.addEventListener("visibilitychange",()=>{if(document.hidden)stop();});
  confirm.onclick=async()=>{
    const s=current;
    if(!s?.upload||s.busy)return;
    if(!same(s.dest)){discard();return report(Error("A conversa mudou. Confira o destinatário."));}
    s.busy=true;lock(true);error.hidden=true;
    preview.querySelector("audio")?.pause();
    info.textContent="Enviando pelo WhatsApp…";
    try{
      await send(s.dest,s.upload,s.kind==="voice"?"":$("uploadCaption").value.trim());
      if(current===s)discard();
    }catch(e){
      if(current!==s)return;
      s.busy=false;
      fail(s,e.message||"Envio sem confirmação. Confira a conversa antes de repetir.");
    }
  };
  return {discard};
};
