"""Consumidor da fila Supabase. Só ligações de saída, sem servidor HTTP."""
import csv
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import tempfile
import time
import urllib.request
import urllib.error

ROOT = Path(__file__).resolve().parents[1]
FIELDS = ("title", "category", "phone", "address", "review_rating", "review_count",
          "latitude", "longitude", "website", "link")


class Database:
    def __init__(self):
        self.url = os.environ["SUPABASE_URL"]
        self.key = os.environ["SUPABASE_PUBLISHABLE_KEY"]
        if not re.fullmatch(r"https://[a-z0-9-]+\.supabase\.co", self.url) or not self.key.startswith("sb_publishable_"):
            raise ValueError("Confira o projeto e a chave publicável.")
        self.token = None
        self.refresh = None
        self.expires = 0

    def post(self, path, data, token=None):
        headers = {"apikey": self.key, "Content-Type": "application/json"}
        if token:
            headers["Authorization"] = "Bearer " + token
        req = urllib.request.Request(self.url + path, json.dumps(data, ensure_ascii=False).encode(), headers)
        with urllib.request.urlopen(req, timeout=15) as resp:
            return json.load(resp)

    def rpc(self, action, **fields):
        if time.monotonic() >= self.expires:
            if self.refresh:
                try:
                    session = self.post("/auth/v1/token?grant_type=refresh_token", {"refresh_token": self.refresh})
                except urllib.error.HTTPError:
                    self.refresh = None
                    raise
            else:
                session = self.post("/auth/v1/token?grant_type=password",
                                    {"email": os.environ["WORKER_EMAIL"], "password": os.environ["WORKER_PASSWORD"]})
            self.expires = time.monotonic() + int(session["expires_in"]) - 60
            self.token, self.refresh = session["access_token"], session["refresh_token"]
        try:
            return self.post("/rest/v1/rpc/maps_worker", {"action": action, **fields}, self.token)
        except urllib.error.HTTPError as err:
            if err.code == 401:
                self.expires = 0
            raise


def read_results(path):
    csv.field_size_limit(8_000_000)
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        if not set(FIELDS).issubset(reader.fieldnames or []):
            raise ValueError("CSV ausente ou incompatível.")
        rows = []
        for r in reader:
            if not r.get("title"):
                continue
            if len(rows) >= 600:
                raise ValueError("Limite de registros excedido.")
            row = {k: (r.get(k) or "").replace("\0", "")[:1000] for k in FIELDS}
            for key in ("website", "link"):
                if not row[key].lower().startswith(("http://", "https://")):
                    row[key] = ""
            rows.append(row)
        if len(json.dumps(rows, ensure_ascii=False).encode()) > 1950000:
            raise ValueError("Limite de tamanho excedido.")
        return rows


def scrape(cfg, active):
    terms = cfg["keywords"]
    if not isinstance(terms, list) or not 1 <= len(terms) <= 3 or any(
        not isinstance(t, str) or not 2 <= len(t.strip()) <= 160 or re.search(r'[\x00-\x1f]|://|^\s*-', t)
        for t in terms
    ):
        raise ValueError("Termos inválidos.")
    lat, lon = float(cfg["lat"]), float(cfg["lon"])
    radius, seconds = int(cfg["radius"]), int(cfg["max_time"])
    zoom, depth = int(cfg["zoom"]), int(cfg["depth"])
    if not (abs(lat) <= 90 and abs(lon) <= 180 and 100 <= radius <= 20000
            and 120 <= seconds <= 3600 and 1 <= zoom <= 21 and depth in (1,5,10,20)
            and cfg["lang"] in ("pt","en","es")) or cfg.get("email") or cfg.get("proxies"):
        raise ValueError("Parâmetros inválidos.")
    binary = os.environ.get("MAPS_BIN", str(ROOT/"local"/"scraper.exe"))
    allowed = ("PATH","SystemRoot","SYSTEMROOT","TMP","TEMP","HOME","USERPROFILE","APPDATA",
               "LOCALAPPDATA","PLAYWRIGHT_DRIVER_PATH","PLAYWRIGHT_BROWSERS_PATH","LANG","WINDIR","COMSPEC")
    env = {k: os.environ[k] for k in allowed if k in os.environ}
    if os.name == "nt":
        env.setdefault("PLAYWRIGHT_DRIVER_PATH", str(ROOT/"local"/"driver"))
        env.setdefault("PLAYWRIGHT_BROWSERS_PATH", str(ROOT/"local"/"browsers"))
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        (folder/"query.txt").write_text("\n".join(terms)+"\n", encoding="utf-8")
        args = [binary, "-input", "query.txt", "-results", "results.csv", "-geo", f"{lat},{lon}",
                "-radius", str(radius), "-lang", cfg["lang"], "-depth", str(depth), "-zoom", str(zoom),
                "-c", "1", "-exit-on-inactivity", "90s"]
        proc = subprocess.Popen(args, cwd=tmp, env=env, start_new_session=os.name!="nt",
                                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        limit = time.monotonic() + seconds
        try:
            while proc.poll() is None:
                try:
                    proc.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    if time.monotonic() >= limit or not active():
                        raise TimeoutError("Busca encerrada.")
            if proc.returncode:
                raise RuntimeError("Falha no processo.")
            return read_results(folder/"results.csv")
        finally:
            if proc.poll() is None:
                if os.name == "nt":
                    subprocess.run(["taskkill.exe", "/PID", str(proc.pid), "/T", "/F"], stdout=subprocess.DEVNULL)
                else:
                    os.killpg(proc.pid, signal.SIGKILL)
                proc.wait(timeout=10)


def once(db):
    job = db.rpc("claim")
    if not job:
        return False
    ids = {"job_id": job["id"], "ticket": job["ticket"]}
    try:
        rows = scrape(job["config"], lambda: db.rpc("active", **ids) is True)
        accepted = db.rpc("finish", rows_data=rows, **ids)
        print(f"Concluída com {len(rows)} resultados." if accepted else "Busca cancelada ou expirada.")
    except Exception as exc:
        print("Falha na busca:", type(exc).__name__)
        db.rpc("fail", **ids)
    return True


if __name__ == "__main__":
    if os.name == "nt" and (ROOT/"local"/"worker.json").is_file():
        settings = json.loads((ROOT/"local"/"worker.json").read_text(encoding="utf-8-sig"))
        for field in ("SUPABASE_URL","SUPABASE_PUBLISHABLE_KEY","WORKER_EMAIL","WORKER_PASSWORD"):
            os.environ.setdefault(field, settings[field])
    db = Database()
    while True:
        try:
            if not once(db):
                time.sleep(20)
        except Exception as err:
            print("Fila indisponível:", type(err).__name__, getattr(err,"code",""))
            time.sleep(60)
