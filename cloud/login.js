const form = document.querySelector("form");
form.addEventListener("submit",async e=>{
  e.preventDefault();
  const submit=form.querySelector("button"), output=form.querySelector("output");
  submit.disabled=true;
  output.textContent="Entrando…";
  try {
    const response=await fetch("/api/jobs?session=start",{
      method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify(Object.fromEntries(new FormData(form)))
    });
    if (response.ok) location.replace(location.search==="?painel"?"/painel":"/");
    else output.textContent=(await response.json()).message;
  } catch { output.textContent="Serviço indisponível. Tente novamente."; }
  finally { submit.disabled=false; }
});
