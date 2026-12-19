// Somente arquivos explicitamente permitidos vão para o diretório público.
const fs=require("node:fs");
fs.mkdirSync("public/app/img",{recursive:true});
for (const file of ["img/logo.png","img/favicon.png","style.css","painel.css","app.js","painel.js","contacts.js"])
  fs.copyFileSync("frontend/"+file,"public/app/"+file);
for (const file of ["login.html","login.js","session.js","admin.html","admin.css","admin.js","crm.html","crm.css","crm.js","nav.js","nav.css"])
  fs.copyFileSync("cloud/"+file,"public/"+file);
for (const file of ["index.html","painel.html"]) {
  const html=fs.readFileSync("frontend/"+file,"utf8")
    .replace("<body>",'<body style="visibility:hidden">')
    .replace(/<a [^>]*href="\/classic"[^>]*>.*?<\/a>/,'<a id="logout" href="/login.html">Sair</a>')
    .replace(/<script src="\/app\/(app|painel)\.js"/,'<script src="/session.js"')
    .replace(/id="(email-chip|email)"/g,'id="$1" disabled')
    .replace(/Visita o site de cada empresa\.[^<]*/g,'Desativado na versão online por segurança.')
    .replace('max="120"','max="60"')
    .replace('Arquivo original do scraper com todas as ~35 colunas','Campos salvos na nuvem')
    .replace('CSV completo','CSV da busca');
  if (!html.includes('id="logout"') || !html.includes('src="/session.js"') || html.includes("/classic")) throw Error(file);
  fs.writeFileSync("public/"+file,html);
}
for(const file of ["channel.html","channel.js","channel.css","pictures.js","composer.js"])fs.copyFileSync("cloud/"+file,"public/"+file);
const target=require("./target.json").origin;
const policy=require("../vercel.json").headers[0].headers.find(h=>h.key==="Content-Security-Policy").value;
if(!policy.includes(" "+(target||"http://127.0.0.1:8794")+" ")||(target&&policy.includes("127.0.0.1")))
  throw Error("Endereço do conector incompatível com a política de rede.");
if(target){
  if(!/^https:\/\/[a-z0-9.-]+\.[a-z0-9-]+$/.test(target)||new URL(target).origin!==target)throw Error("Origem inválida.");
  const script=fs.readFileSync("cloud/channel.js","utf8").replace("http://127.0.0.1:8794",target)
    .replace("Abra o atalho “Abrir WhatsApp da plataforma.cmd” neste Windows e permita o acesso à rede local no navegador.","O servidor do WhatsApp não respondeu.")
    .replaceAll("neste computador","na sua conta").replace("Nota privada, visível só na sua conta","Nota interna da sua conta")
    .replace("Falha no conector local.","Falha no conector da nuvem.");
  const page=fs.readFileSync("cloud/channel.html","utf8")
    .replace("Conector local indisponível","Conector da nuvem indisponível")
    .replace("Teste local neste Windows","WhatsApp na nuvem")
    .replace("A sessão, os contatos das campanhas e os arquivos ficam neste computador. Use apenas um perfil de Windows de confiança.",
      "A plataforma usa um perfil de WhatsApp Web por conta. O servidor mantém a sessão e os dados das campanhas. Use Desconectar para desvincular o aparelho.")
    .replace("Mantenha este Windows ligado e o conector em execução.","O servidor mantém o WhatsApp conectado. Após 23 horas sem renovar o acesso, as campanhas pausam.")
    .replace("conector deste computador","conector da nuvem");
  fs.writeFileSync("public/channel.js",script);
  fs.writeFileSync("public/channel.html",page);
}
for(const file of ["index.html","painel.html","admin.html","crm.html","channel.html"]){
  const html=fs.readFileSync("public/"+file,"utf8")
    .replace("</head>",'<link rel="stylesheet" href="/nav.css"></head>')
    .replace(/<body[^>]*>/,'$&<script src="/nav.js"></script>');
  fs.writeFileSync("public/"+file,html);
}
