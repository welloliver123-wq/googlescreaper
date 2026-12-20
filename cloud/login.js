"use strict";
const form=document.querySelector("form");
const submit=form.querySelector("button"), output=form.querySelector("output");
const {email,password,confirmation}=form.elements;
const signin=document.querySelector("#signin"), register=document.querySelector("#register");
const params=new URLSearchParams(location.hash.slice(1));
const fromEmail=params.has("access_token") || params.has("error") || params.has("error_code");
const failedLink=params.has("error") || params.has("error_code");
const toPanel=location.search==="?painel";
const toAdmin=location.search==="?admin";
const toCRM=location.search==="?crm";
const channel=["disparo","listas","conexao"].find(path=>location.search==="?"+path);
const contactHash=channel==="disparo"&&/^#(?:lista|selecao)=[0-9a-f-]{36}$/.test(location.hash)?location.hash:"";
// Não armazenar tokens do link de confirmação na URL ou na sessão do navegador.
if(fromEmail || location.search.includes("code=")) history.replaceState(null,"",location.pathname);
function message(value,ok=false){
  output.classList.toggle("success",ok);
  output.textContent=value;
}
function render(){
  const creating=location.hash==="#criar";
  for(const link of [signin,register])link.removeAttribute("aria-current");
  (creating?register:signin).setAttribute("aria-current","page");
  submit.textContent=creating?"Criar acesso":"Entrar";
  document.title=submit.textContent+" · Listas de empresas";
  document.querySelector("#hint").textContent=creating
    ?"Use o e-mail autorizado. Você receberá um link para confirmar o cadastro."
    :toAdmin?"Entre com a conta de administrador para gerenciar os acessos."
    :channel==="listas"?"Entre para organizar suas listas.":channel?"Entre para acessar sua área de WhatsApp.":toCRM?"Entre para acessar seu histórico de envios.":"Entre para pesquisar empresas e acessar suas listas.";
  document.querySelector("#repeat").hidden=document.querySelector("#rule").hidden=!creating;
  confirmation.required=creating;
  confirmation.disabled=!creating;
  password.autocomplete=creating?"new-password":"current-password";
  password.minLength=creating?10:1;
  password.value=confirmation.value="";
  message("");
}
window.addEventListener("hashchange",render);
render();
if(fromEmail) message(failedLink?"O link expirou ou já foi usado. Tente entrar ou solicite novo cadastro.":"Confirmação recebida. Entre com o e-mail e a senha que você escolheu.",!failedLink);
form.addEventListener("submit",async event=>{
  event.preventDefault();
  if(submit.disabled)return;
  const creating=location.hash==="#criar";
  if(creating && password.value!==confirmation.value){
    message("As senhas não coincidem. Digite a mesma senha nos dois campos.");
    confirmation.focus();
    return;
  }
  if(creating && new TextEncoder().encode(password.value).length>72){
    message("A senha é muito longa. Use até 72 bytes.");
    return;
  }
  submit.disabled=true;
  message(creating?"Solicitando confirmação…":"Entrando…",true);
  try {
    const response=await fetch("/api/jobs?session="+(creating?"register":"start"),{
      method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({email:email.value.trim(),password:password.value})
    });
    if(!response.ok){
      const data=await response.json().catch(()=>({}));
      message(data.message||"Não foi possível concluir. Tente novamente.");
    }else if(creating){
      history.replaceState(null,"",location.pathname+location.search+"#entrar");
      render();
      message("Confira sua caixa de entrada e o spam. Se o endereço estiver autorizado, abra o link recebido e depois entre com sua senha. Se já tiver uma conta, entre normalmente.",true);
    }else {
      for(const k of Object.keys(sessionStorage))if(k.startsWith("ms:"))sessionStorage.removeItem(k);
      location.replace(channel?"/"+channel+contactHash:toAdmin?"/admin":toCRM?"/crm":"/painel#sec-new");
    }
  }catch{message("Serviço indisponível. Tente novamente.");}
  finally{submit.disabled=false;}
});
