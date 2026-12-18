# Google Maps Scraper no Windows

Em uma nova instalação do Windows x64 com Python 3.11 ou superior, execute `python instalar_windows.py` no PowerShell da pasta do projeto. Neste computador essa etapa já foi concluída.

Abra **Iniciar.cmd** para iniciar o serviço e abrir o mapa. Se já estiver ativo, o mesmo arquivo reabre o mapa.

- [Mapa](http://127.0.0.1:8080/)
- [Painel](http://127.0.0.1:8080/painel)
- [Interface clássica](http://127.0.0.1:8080/classic)

Digite **cafeterias** e **Avenida Paulista, São Paulo, SP**. Selecione **20**, deixe a busca de e-mails desligada e clique em **Pesquisar**. A quantidade é aproximada. Abra a pesquisa no histórico e clique em **Excel** para baixar um CSV.

## PowerShell na pasta do projeto

```powershell
python iniciar.py
python -X utf8 scripts/scrape.py "cafeterias na Avenida Paulista" -23.5614 -46.6559 --lang pt --depth 1 --no-email
```

Para mudar de cidade sem procurar coordenadas, use a geocodificação do script. Ela depende do serviço externo Nominatim.

```powershell
python -X utf8 scripts/scrape.py "padarias em Curitiba" --city "Curitiba, PR, Brasil" --lang pt --depth 1 --no-email
```

O script salva results-<id>.csv na pasta de execução. Aguarde o fim da coleta antes de usar **Parar.cmd**. Fechar a guia mantém o serviço ativo. Depois de reiniciar o Windows, use **Iniciar.cmd** novamente.

## Instalação local

O iniciador personalizado iniciar.py usa Python 3.14 e serve a interface do kit na porta 8080. O executável oficial gosom v1.18.1 atende em 127.0.0.1 na porta 8081. Esta instalação dispensa Docker e nginx. Mantenha a pasta local, que contém o executável, o Playwright, o histórico em local/data e o log local/server.log. O histórico e os CSVs podem conter dados pessoais. Evite compartilhar a pasta.

O README alerta que a coleta pode contrariar os termos do Google e gerar bloqueios temporários. Faça uma pesquisa pequena por vez.
