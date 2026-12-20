// Somente arquivos explicitamente permitidos vão para o diretório público.
const fs=require("node:fs");
fs.mkdirSync("public/app/img",{recursive:true});
for(const f of ["crm.html","crm.js","crm.css","pictures.js","composer.js"])fs.rmSync("public/"+f,{force:true});
for (const file of ["img/logo.png","img/favicon.png","style.css","painel.css","app.js","painel.js","contacts.js"])
  fs.copyFileSync("frontend/"+file,"public/app/"+file);
for (const file of ["login.html","login.js","session.js","admin.html","admin.css","admin.js","hub.html","hub.css","hub.js","book.js","book.css","nav.js","nav.css"])
  fs.copyFileSync("cloud/"+file,"public/"+file);
for (const file of ["index.html","painel.html"]) {
  const html=fs.readFileSync("frontend/"+file,"utf8")
    .replace("<body>",'<body style="visibility:hidden">')
    .replace(/<a [^>]*href="\/classic"[^>]*>.*?<\/a>/,'<a id="logout" href="/login.html">Sair</a>')
    .replace(/<script src="\/app\/(app|painel)\.js"/,'<link rel="stylesheet" href="/book.css"><script src="/book.js"></script><script src="/session.js"')
    .replace(/id="(email-chip|email)"/g,'id="$1" disabled')
    .replace(/Visita o site de cada empresa\.[^<]*/g,'Desativado na versão online por segurança.')
    .replace('max="120"','max="60"')
    .replace('Arquivo original do scraper com todas as ~35 colunas','Campos salvos na nuvem')
    .replace('CSV completo','CSV da busca');
  if (!html.includes('id="logout"') || !html.includes('src="/session.js"') || html.includes("/classic")) throw Error(file);
  fs.writeFileSync("public/"+file,html);
}
for(const file of ["channel.html","channel.js","channel.css"])fs.copyFileSync("cloud/"+file,"public/"+file);
for(const file of ["index.html","painel.html","admin.html","hub.html","channel.html"]){
  const html=fs.readFileSync("public/"+file,"utf8")
    .replace("</head>",'<link rel="stylesheet" href="/nav.css"></head>')
    .replace(/<body[^>]*>/,'$&<script src="/nav.js"></script>');
  fs.writeFileSync("public/"+file,html);
}
