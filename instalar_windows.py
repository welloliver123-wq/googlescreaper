"""Instala somente o motor oficial v1.18.1 e o Chromium no diretório local."""
from hashlib import file_digest
from pathlib import Path
from urllib.request import urlopen
import os
import shutil
import subprocess
import sys

SHA256 = "c124fab30f12e4aae25ef52f38eb2bea5422ece708b3171ca0f34be56cf7848f"
URL = "https://github.com/gosom/google-maps-scraper/releases/download/v1.18.1/google_maps_scraper-1.18.1-windows-amd64.exe"
local = Path(__file__).resolve().parent/"local"
if sys.platform != "win32" or os.environ.get("PROCESSOR_ARCHITECTURE","").upper() != "AMD64":
    sys.exit("Instalador para Windows x64.")
local.mkdir(exist_ok=True)
exe = local/"scraper.exe"
candidate = exe if exe.exists() else local/"scraper.part"
if candidate != exe:
    with urlopen(URL,timeout=90) as source, candidate.open("wb") as dest:
        shutil.copyfileobj(source,dest)
with candidate.open("rb") as data:
    if file_digest(data,"sha256").hexdigest() != SHA256:
        sys.exit("O arquivo não confere com o SHA-256 publicado. Instalação interrompida.")
if candidate != exe:
    candidate.rename(exe)
subprocess.run([exe],check=True,cwd=local,env=dict(os.environ,
    PLAYWRIGHT_INSTALL_ONLY="1", PLAYWRIGHT_DRIVER_PATH=str(local/"driver"),
    PLAYWRIGHT_BROWSERS_PATH=str(local/"browsers")))
print("Instalação concluída. Abra Iniciar.cmd.")
