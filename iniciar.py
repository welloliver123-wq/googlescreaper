import os, re, subprocess, time, http.client, mimetypes, sys, webbrowser
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from urllib.parse import urlsplit
from urllib.request import urlopen

root=Path(__file__).resolve().parent
os.chdir(root)
local=root/'local'
stop=local/'stop'
url='http://127.0.0.1:8080'
class Handler(BaseHTTPRequestHandler):
    def log_request(self, code="-", size="-"):
        if str(code).startswith(("4","5")):
            self.log_message("HTTP %s %s", self.command, code)

    def do_GET(self):
        host=self.headers.get('Host')
        if host not in ('localhost:8080','127.0.0.1:8080') or self.headers.get('Origin','http://'+host)!='http://'+host:
            return self.send_error(403)
        path=urlsplit(self.path).path
        if self.headers.get("Sec-Fetch-Site") in ("cross-site","same-site") and path not in ("/","/painel","/classic"):
            return self.send_error(403)
        if self.headers.get("Transfer-Encoding"):
            return self.send_error(400)
        asset={'/':'index.html','/painel':'painel.html'}.get(path)
        if path.startswith('/app/'): asset=path[5:]
        if asset:
            if self.command != "GET" or asset not in ("index.html","painel.html","app.js","painel.js","contacts.js","style.css","painel.css","img/logo.png","img/favicon.png"):
                return self.send_error(404)
            folder=root/'frontend'
            file=(folder/asset).resolve()
            if not file.is_relative_to(folder) or not file.is_file(): return self.send_error(404)
            data=file.read_bytes()
            self.send_response(200)
            self.send_header('Content-Type','text/javascript' if file.suffix=='.js' else mimetypes.guess_type(str(file))[0] or 'application/octet-stream')
            self.send_header("X-Frame-Options","DENY")
            self.send_header("X-Content-Type-Options","nosniff")
            self.send_header("Referrer-Policy","strict-origin-when-cross-origin")
            self.send_header("Content-Security-Policy","default-src 'self'; script-src 'self' https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com; font-src https://fonts.gstatic.com; img-src 'self' data: https://tile.openstreetmap.org https://cdnjs.cloudflare.com; connect-src 'self' https://nominatim.openstreetmap.org; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")
        else:
            if not (path in ("/classic","/download","/scrape","/delete","/jobs","/view","/api/docs")
                    or path.startswith("/static/") or re.fullmatch(r"/api/v1/jobs(?:/[a-fA-F0-9-]{36}(?:/download)?)?",path)):
                return self.send_error(404)
            try:
                size=int(self.headers.get("Content-Length",0))
            except ValueError:
                return self.send_error(400)
            if not 0<=size<=1048576: return self.send_error(413)
            con=http.client.HTTPConnection('127.0.0.1',8081,timeout=600)
            try:
                con.request(self.command,'/' if path=='/classic' else self.path,self.rfile.read(size),
                    {k:v for k,v in self.headers.items() if k.lower() in ('content-type','accept','host','cookie') or k.lower().startswith('hx-')})
                resp=con.getresponse()
                data=resp.read()
                if path=='/classic':
                    data=data.replace(b'</head>',b"""<meta name="htmx-config" content='{"useTemplateFragments":true}'></head>""",1)
                self.send_response(resp.status)
                for k,v in resp.getheaders():
                    if k.lower() not in ('content-length','connection','transfer-encoding','server','date'): self.send_header(k,v)
            except OSError: return self.send_error(502)
            finally: con.close()
        self.send_header("Cache-Control","no-store")
        self.send_header('Content-Length',str(len(data)))
        self.end_headers()
        self.wfile.write(data)
    do_POST=do_DELETE=do_GET

if not (local/"scraper.exe").is_file():
    sys.exit("Execute python instalar_windows.py para instalar o motor local.")
if 'serve' in sys.argv:
    os.environ.update(PLAYWRIGHT_DRIVER_PATH=str(local/'driver'),PLAYWRIGHT_BROWSERS_PATH=str(local/'browsers'))
    with ThreadingHTTPServer(('127.0.0.1',8080),Handler) as server:
        server.timeout=.5
        stop.unlink(missing_ok=True)
        proc=subprocess.Popen([local/'scraper.exe','-web','-addr','127.0.0.1:8081','-data-folder','local/data'])
        try:
            while proc.poll() is None and not stop.exists(): server.handle_request()
        finally:
            proc.terminate()
            proc.wait()
            stop.unlink(missing_ok=True)
else:
    def ready():
        try:
            with urlopen(url+'/api/v1/jobs',timeout=2) as r: return r.status==200
        except OSError: return False
    if not ready():
        with open(local/'server.log','ab') as log:
            p=subprocess.Popen([sys.executable,__file__,'serve'],creationflags=subprocess.CREATE_NO_WINDOW,stdin=subprocess.DEVNULL,stdout=log,stderr=log)
        for _ in range(60):
            time.sleep(.5)
            if ready(): break
            if p.poll() is not None: sys.exit('Falha. Consulte local/server.log')
        else: sys.exit('Sem resposta. Consulte local/server.log')
    print(url)
    if 'abrir' in sys.argv and not webbrowser.open(url):
        input("Abra o link acima no navegador. Pressione Enter para fechar.")
