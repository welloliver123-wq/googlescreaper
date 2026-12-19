# Backend de listas de empresas

## O que funciona onde

O Windows já tem o mapa, o painel e o motor v1.18.1 locais. Abra Iniciar.cmd. Esses dados ficam em local/data. O login online é independente e começa sem pesquisas. Evite compartilhar a pasta local ou colocá-la em um diretório sincronizado.

Na versão online o navegador acessa a Vercel por HTTPS. A função api/jobs.js trata a sessão do Supabase Auth e usa a Data API com o token do próprio usuário. O PostgreSQL autoriza cada ação, guarda a fila e os resultados. O processo worker/run.py recebe uma busca por vez, executa o motor oficial com Chromium, reduz os campos e devolve os resultados. Não há rota pública para o motor. A licença e os créditos estão em LICENSE e CREDITS.md. O [código do motor](https://github.com/gosom/google-maps-scraper/tree/v1.18.1) continua no projeto original.

Sem um coletor ligado, as pesquisas ficam na fila. O site e as consultas ao histórico continuam independentes do computador. Para coletar com o PC desligado, mantenha o coletor em um ambiente Linux isolado de execução contínua. A Vercel atende requisições curtas e o banco mantém o estado entre elas. Consulte os [limites de duração das funções](https://vercel.com/docs/functions/limitations).

## 1. Supabase

1. Em um projeto dedicado, abra o SQL Editor. Execute uma vez [001_buscas.sql](supabase/migrations/001_buscas.sql) com o papel administrador do projeto. Não use um projeto que já tenha objetos com os mesmos nomes.
2. Mantenha o cadastro desativado durante a preparação. Desative login anônimo e mantenha a confirmação por e-mail ligada. Crie antes a conta técnica do coletor pelo painel administrativo. Use o UUID da conta técnica para conceder a permissão abaixo.

```sql
insert into maps_private.accounts (uid,kind) values ('UUID-DO-COLETOR','worker');
```

3. Execute [002_cadastro.sql](supabase/migrations/002_cadastro.sql) uma vez. A regra bloqueia novos usuários fora da lista, inclusive pela API direta do Supabase, e mudanças de endereço. Ela só deve ser instalada em um projeto dedicado. Autorize o e-mail do primeiro administrador pelo SQL Editor, substituindo o exemplo abaixo. Nunca publique a lista de e-mails no Git.

```sql
insert into maps_private.invites(email) values (lower(trim('usuario@example.org')));
```

4. Em Authentication, URL Configuration, configure Site URL com a URL HTTPS do site terminada em /login.html. Só depois de testar a regra, ative Allow new users to sign up, mantendo Confirm email ligado. Abra /login.html#criar e escolha uma senha de pelo menos dez caracteres. O link recebido por e-mail confirma o cadastro e libera o acesso às próprias buscas. O [serviço padrão de e-mail do Supabase](https://supabase.com/docs/guides/auth/auth-smtp) só envia para integrantes da equipe e limita a quantidade de mensagens. Para outros endereços configure SMTP próprio. Mantenha apenas os esquemas habituais da Data API com public acessível. Não exponha maps_private. Use a URL HTTPS do projeto Supabase sem barra final nas variáveis.

### Controle de acessos

Para uma instalação nova, conclua a confirmação do titular antes de executar [003_acessos.sql](supabase/migrations/003_acessos.sql). Na cópia aberta no editor privado do banco, insira o bloco abaixo imediatamente antes do último `commit;` e substitua o e-mail pelo endereço confirmado. Execute a migração inteira uma única vez. Em uma instalação com outros clientes já cadastrados em 002, defina também a validade de cada um antes de confirmar a transação. Sem validade, esses clientes perderão o acesso.

```sql
do $bind$
declare chosen uuid;
begin
  select a.uid into strict chosen
    from maps_private.accounts a join auth.users u on u.id=a.uid
    where a.kind='owner' and lower(u.email)='usuario@example.org'
      and u.email_confirmed_at is not null;
  insert into maps_private.administrator(uid) values(chosen);
  if not maps_private.can_search(chosen) then raise exception 'Invalid access'; end if;
end $bind$;
```

- Entre em `/admin` com a conta vinculada. Só esse UUID pode administrar os acessos. O cadastro comum e os metadados da conta não concedem essa permissão.
- Em **Novo acesso**, informe nome, e-mail, plano e data de validade. Use **Criar acesso** e depois **Copiar link de cadastro**. Envie o link ao cliente. Ele usa o endereço autorizado, escolhe a senha e confirma o e-mail. O link sozinho não concede acesso.
- **Gerenciar** permite editar o nome, o plano e a validade, renovar por um período ou suspender. A validade inclui o dia selecionado, no horário de Brasília. A renovação de um plano vencido começa hoje. Um acesso suspenso precisa ser reativado separadamente.
- O banco confere o acesso a cada pedido. A suspensão interrompe buscas pendentes ou em execução e preserva o histórico. O cliente perde acesso ao conteúdo online, mas mantém arquivos que já baixou. Evite excluir uma conta no Supabase, pois a exclusão apaga suas buscas em cascata.
- O último login é o último registro de autenticação do Supabase. A contagem de buscas inclui as buscas ainda salvas. A aba **Atividade** mostra as 100 alterações administrativas mais recentes.
- O plano é um nome para controle manual. As cotas são iguais para todos. Cobrança e confirmação de pagamento ficam fora do sistema. Para vender acessos, configure [SMTP próprio](https://supabase.com/docs/guides/auth/auth-smtp), verifique a entrega e use hospedagem que permita uso comercial conforme os [termos da Vercel](https://vercel.com/legal/terms).

### CRM por usuário

Após configurar o administrador, aplique [004_crm.sql](supabase/migrations/004_crm.sql) uma única vez no SQL Editor do mesmo projeto. Publique em seguida o site. O CRM online usa a mesma sessão da plataforma e não exige novas variáveis de ambiente.

- Use **Meu CRM** no mapa ou painel, ou abra `/crm`. **Novo lead** cadastra uma negociação manual. Nos resultados, **+ CRM** salva a empresa da linha. **Enviar ao CRM** importa a seleção que passou pelos filtros. O servidor usa o identificador da busca e as posições originais das empresas na lista, verifica a conta e copia os dados da própria pesquisa.
- A importação ignora empresas sem nome ou já registradas com o mesmo nome e endereço normalizados. Na falta de endereço, a comparação usa nome e dígitos do telefone. A identificação original de uma empresa importada é preservada após edições. Verifique os arquivados se uma empresa já existir.
- Abra um cartão ou arraste-o entre as etapas. Só as três primeiras etapas entram no valor em aberto. A aba **Agenda** ordena os retornos das negociações abertas, com ou sem data. O horário é de Brasília. Não são enviadas notificações externas.
- As anotações são acrescentadas ao histórico, que exibe as últimas 100 alterações por lead. O arquivamento é reversível. Apagar a pesquisa original não apaga as cópias do CRM. Defina um prazo de retenção para contatos e histórico antes de operar com dados de clientes.
- As tabelas privadas têm RLS e só a função autenticada acessa as linhas do respectivo usuário. O painel de acessos não permite abrir o CRM de outra conta. Suspensão ou expiração bloqueiam os pedidos da conta ao CRM. A remoção de uma conta no banco também apaga seus leads e histórico em cascata.

## 2. GitHub e Vercel

Na conta correta do GitHub, publique apenas o código. Não envie local, .env, arquivos de dados, registros ou credenciais. Na Vercel, confira a conta e a equipe antes de importar. Escolha a raiz do repositório e o preset Other. O vercel.json usa o comando `node cloud/build.js` e publica somente public. A API Node fica em api/jobs.js. Use Node 24.x.

Configure na Vercel, para produção, apenas as duas variáveis a seguir. Use um projeto Supabase separado para prévias ou não configure credenciais em prévias.

| Variável | Valor esperado |
| --- | --- |
| SUPABASE_URL | https://REFERENCIA.supabase.co |
| SUPABASE_PUBLISHABLE_KEY | Chave que começa com sb_publishable_ |

Não configure senha do coletor, chave secreta ou service_role na Vercel. Ative proteções de tráfego para o login, limite solicitações de POST na borda e revise os limites do Supabase Auth. Aplique o deploy e abra /login.html. O mapa fica em / e o painel em /painel. A sessão dura no máximo uma hora neste aplicativo, depois entre de novo. O botão Sair encerra a sessão local do dispositivo. Uma resposta 503 indica configuração ausente ou inválida.

## 3. Coletor

**Windows já instalado**. Copie worker/config.example.json para local/worker.json. Edite apenas a cópia com os dois valores do Supabase e as credenciais da conta worker. Esse arquivo contém senha em texto simples. Mantenha-o em um perfil privado e fora de backups públicos. Para evitar gravar senha em arquivo, forneça os mesmos quatro valores por um gerenciador de segredos nas variáveis de ambiente do processo. Na pasta do projeto, execute no PowerShell e deixe o processo ativo.

```powershell
python -X utf8 -u worker/run.py
```

O coletor executa diretamente o binário de linha de comando. Não depende de Iniciar.cmd e não acessa o histórico local. Use Ctrl+C para encerrar, de preferência com a fila vazia. Uma interrupção abrupta marca a tentativa como falha após o prazo e permite uma nova solicitação manual.

**Linux dedicado com Docker**. Use um host de arquitetura amd64. Crie um arquivo privado fora do repositório com as mesmas quatro variáveis, uma por linha no formato NOME=valor. Restrinja sua leitura ao operador. Na raiz do repositório, no Linux, ajuste o caminho do arquivo e execute após configurar o isolamento de rede.

```sh
docker build -f worker/Dockerfile -t maps-collector:local .
docker run -d --name maps-collector --init --restart unless-stopped --cap-drop ALL --security-opt no-new-privileges --pids-limit 256 --memory 2g --shm-size 512m --env-file /etc/maps-collector.env maps-collector:local
```

Não publique portas, não monte pastas com informações privadas e não use rede do host. Bloqueie no ambiente de hospedagem o acesso do contêiner à rede interna, loopback do host, redes privadas IPv4/IPv6 e endpoints de metadados de nuvem. Libere apenas a saída necessária, incluindo DNS e HTTPS para Supabase, serviços do Maps e instalação de navegador se necessária. Revise a versão e o digest da imagem antes de produção. O contêiner Linux não foi testado neste Windows.

## 4. Contrato da API online

Todos os pedidos usam a mesma origem HTTPS. POST usa application/json. A função retorna 401 sem sessão, 403 para origem ou papel recusado, 404 para dados indisponíveis, 422 para parâmetros recusados e 429 para cotas. Os pedidos do navegador usam cookie Secure, HttpOnly e SameSite=Strict. As rotas privadas não permitem cache.

| Método | Caminho | Ação |
| --- | --- | --- |
| POST | /api/jobs?session=start | Entrar com email e password |
| POST | /api/jobs?session=register | Cadastrar o e-mail autorizado com email e password e solicitar a confirmação |
| POST | /api/jobs?session=end | Sair com corpo {} |
| GET | /api/jobs?session=profile | Indicar se a conta ativa é administradora |
| GET | /api/jobs?admin=list | Listar clientes e alterações recentes, somente para o administrador |
| POST | /api/jobs?admin=OPERAÇÃO | Usar create, edit, renew, pause ou resume. As alterações de clientes existentes exigem id e revision atuais |
| GET | /api/jobs?crm=list | Página com até 200 leads da conta. Para continuar, use after com o último UUID recebido |
| GET | /api/jobs?crm=history&id=UUID | Últimas 100 alterações de um lead |
| POST | /api/jobs?crm=import | Informar job e indexes das linhas selecionadas, começando em zero |
| POST | /api/jobs?crm=OPERAÇÃO | Usar create, update, move, archive ou restore. As alterações exigem id e revision atuais |
| POST | /api/jobs | Criar uma busca |
| GET | /api/jobs | Histórico da conta |
| GET | /api/jobs?id=UUID | Consultar o estado |
| GET | /api/jobs?id=UUID&download=1 | Exportar CSV |
| DELETE | /api/jobs?id=UUID | Apagar uma busca e seus resultados |

Exemplo de pesquisa pelo site após o login, equivalente ao seguinte corpo JSON.

```json
{"name":"Cafeterias · São Paulo","keywords":["cafeterias na Avenida Paulista"],"lat":"-23.5614","lon":"-46.6559","lang":"pt","depth":1,"zoom":15,"radius":5000,"max_time":300,"email":false,"fast_mode":false}
```

A interface recebe dez campos por empresa, incluindo coordenadas, telefone e site. Não envia ao banco avaliações textuais, imagens nem e-mails. Foram definidos até três termos por busca, três buscas abertas e dez por hora por conta, até uma hora por busca e até 600 registros e cerca de 1,95 MB por resultado. Um resultado excessivo falha por inteiro. Cancelar remove a tarefa e o processo verifica o cancelamento aproximadamente a cada dez segundos. A indicação API online mostra a disponibilidade do servidor web. Se a tarefa continuar na fila, verifique o coletor.

## WhatsApp no Windows

Após a migração 004, aplique [005_canal.sql](supabase/migrations/005_canal.sql) uma única vez antes de publicar o novo site. Ela adiciona etiquetas ao CRM e a função `maps_channel`. O papel anônimo não pode executá-la. O navegador pede um código de uso único por `POST /api/jobs?channel=issue` com a sessão ativa. A conta técnica do coletor pode trocar o código em até 90 segundos, verificar a autorização e registrar ações pós-envio limitadas ao CRM desse usuário. O banco guarda resumos dos códigos e das chaves. A função não tem acesso a conversas.

Neste piloto, o navegador e o conector devem rodar na mesma máquina. Use um perfil privado do Windows com Chrome ou Edge, Python do coletor e Node.js 24 com pnpm 11. Se a origem da instalação mudar, ajuste a constante `site` em `connector/server.cjs` para o domínio HTTPS exato antes de iniciar. Não use curingas nem exponha a porta 8794. O conector usa o navegador instalado e LocalAuth. As dependências de extração e armazenamento remoto ficam desativadas.

No PowerShell, a partir da raiz do repositório e com as quatro variáveis do coletor já configuradas no ambiente do processo, execute

```powershell
Set-Location connector
pnpm.cmd install --ignore-scripts --frozen-lockfile
node --test test.cjs
node server.cjs
```

O Windows configurado para o piloto usa a conta técnica protegida pelo Windows em vez de variáveis persistentes. Nunca forneça essa conta aos clientes. A Vercel hospeda a interface. O piloto não oferece hospedagem multiusuário das conexões para outros computadores.

1. Abra `/conexao` e, se o navegador perguntar, autorize a comunicação local apenas para o site da plataforma. Gere o QR Code e use **Dispositivos conectados** no WhatsApp do celular. Não compartilhe o código.
2. Abra `/conversas` ou clique em **Conversar** na busca, no mapa ou no CRM. Abrir um número não envia mensagens. Enter envia a resposta e Shift+Enter quebra a linha. Em notas internas, o Enter apenas quebra a linha. A lista traz até 200 conversas individuais e as últimas 60 mensagens de cada uma. O conector carrega as fotos de perfil permitidas e as imagens comuns de até 12 MB conforme aparecem na tela, sem copiar a mídia para o Supabase. A visualização única fica no WhatsApp. Clique na imagem para ampliar. Mensagens de voz e arquivos de áudio de até 16 MB são carregados ao clicar em **Ouvir**. A reprodução depende do formato aceito pelo navegador. A velocidade pode ser alternada entre 1×, 1,5× e 2×. Use o raio ou Ctrl+K para ações rápidas. O agendamento prepara um envio individual que precisa de revisão e confirmação.
3. Em `/disparo`, crie um rascunho. Selecione somente contatos que autorizaram o envio. Um número público não comprova autorização. Confira o DDI, o remetente, o lote e o horário de Brasília. As variações se alternam entre destinatários. Depois de ativar, acompanhe o andamento e libere cada lote seguinte manualmente.
4. Mantenha a máquina acordada. Fechar a aba ou sair do site não interrompe uma campanha ativa. Use **Pausar** ou **Desconectar** para interromper novos disparos. O conector verifica a autorização antes do envio. Após 23 horas sem renovação pela interface ou ao reiniciar o processo, as campanhas ativas pausam e exigem retomada manual. Confira entregas incertas diretamente no WhatsApp antes de qualquer novo envio.

No Windows, novos perfis do navegador ficam em `%LOCALAPPDATA%\ListasEmpresas\WhatsApp`, separados por usuário. O caminho curto permite que o Chrome crie o banco local mesmo quando a instalação fica dentro de várias subpastas. Perfis antigos com banco já criado, campanhas, anexos, notas e respostas salvas permanecem em `local/whatsapp`. Proteja os dois diretórios e não os compartilhe. O site consulta o histórico do WhatsApp pelo conector local. Vincular um contato e usar ações de CRM envia dados do lead ao Supabase. Desconectar não apaga campanhas e anotações. Em caso de perda da máquina, remova o aparelho no celular.

O [conector não oficial](https://github.com/pedroslopez/whatsapp-web.js) pode parar de funcionar ou levar ao bloqueio do número. Nenhum intervalo elimina esse risco. Observe as [diretrizes de mensagens](https://www.whatsapp.com/legal/messaging-guidelines) e respeite desistências, inclusive as recebidas enquanto o conector estiver desligado.

### Áudio e anexos em Conversas

Na aba **Responder**, o clipe permite escolher uma imagem ou um documento de até 10 MB por envio. É possível colar imagens no campo de resposta. Revise o destinatário, inclua uma legenda opcional e confirme. A interface aceita JPG, PNG, WebP, PDF, DOC/DOCX, XLS/XLSX, PPT/PPTX, ODT, ODS, ODP, TXT e CSV.

O microfone pede permissão ao navegador em `/conversas`. Grave até 5 minutos, pause se precisar e use **Parar e revisar** para ouvir, refazer ou enviar. Ao sair da aba, a gravação para. O conector precisa de FFmpeg com libopus no PATH ou de `FFMPEG_PATH` apontando para o executável. A conversão em Ogg Opus usa memória e o anexo segue do navegador para o conector local e o WhatsApp. A prévia fica no navegador até o envio ou descarte. As notas internas continuam separadas.

Se o conector parar, reabra-o neste Windows. A página visível tenta restabelecer a comunicação com intervalos progressivos, sem repetir envios. Após reiniciar, o conector só tenta retomar o perfil anteriormente vinculado quando a mesma conta se autentica. **Desconectar** desativa essa retomada. Para testar sem enviar mensagens, use `node --test connector/test.cjs`.

## 5. Revisão de segurança e testes

- O projeto original confia na máquina local. Não encaminhe as portas 8080 ou 8081 nem crie túneis para elas. Aplicativos locais podem acessar a API sem login. Na nuvem não existem /classic, a API original nem um proxy genérico.
- O Supabase restringe o acesso direto com esquema privado, revogação de privilégios e RLS sem políticas de acesso direto. As funções com privilégios elevados têm caminho de busca fixo e verificam o UUID, o papel e a propriedade da pesquisa. A conta do coletor pode ler novas tarefas de todas as contas autorizadas. Proteja-a. A chave publicável sozinha não dá acesso às pesquisas. [RLS](https://supabase.com/docs/guides/database/postgres/row-level-security) e [privilégios de funções](https://supabase.com/docs/guides/database/functions).
- O coletor aceita opções limitadas, sem comandos livres, proxies fornecidos pelo cliente ou coleta de e-mails. Visitas a sites externos aumentam o risco de requisições à rede interna. O isolamento de saída continua necessário. [Orientação da OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html).
- Links Web aceitam HTTP e HTTPS. Os botões de exportação e o script Python tratam prefixos de fórmulas. Importar como texto é recomendado, especialmente com o CSV bruto original do modo local. [Riscos em CSV](https://owasp.org/www-community/attacks/CSV_Injection).
- O serviço usa terceiros para mapas, geocodificação e fontes. Endereços consultados podem ser enviados ao Nominatim. O histórico online permanece até exclusão. Apagar uma pesquisa não elimina cópias já baixadas nem backups. Defina retenção e revise termos de uso e privacidade antes de operar.
- Para repetir os testes, execute `node --test tests/api.cjs` e `node cloud/build.js`. O teste `node tests/db.cjs` usa @electric-sql/pglite 0.6.3, disponível como dependência de teste ou via PGLITE_PATH apontando para dist/index.cjs. Ele simula auth.uid() e executa a migração em PostgreSQL temporário.
- Antes de liberar o sistema, teste login, criação de uma busca mínima, conclusão, exportação, saída e isolamento entre contas no projeto real. Os testes locais não substituem a validação do ambiente em produção.
