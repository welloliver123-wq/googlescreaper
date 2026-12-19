"""Valida os códigos sem entregar senha ou JWT ao processo do WhatsApp."""
import os
import sys
import json
import time
import urllib.error
from pathlib import Path

root = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(root), str(root / "local")]
from worker.run import Database
if sys.platform == "win32" and (root / "local" / "nuvem.py").exists():
    from nuvem import read_local
    os.environ.update(json.loads(read_local("coletor")))

db = Database()

def call(action, params):
    if action not in ("exchange", "check", "receipt", "revoke"):
        raise ValueError()
    if time.monotonic() >= db.expires:
        if db.refresh:
            try:
                session = db.post("/auth/v1/token?grant_type=refresh_token", {"refresh_token": db.refresh})
            except urllib.error.HTTPError:
                db.refresh = None
        if not db.refresh:
            session = db.post("/auth/v1/token?grant_type=password",
                              {"email": os.environ["WORKER_EMAIL"], "password": os.environ["WORKER_PASSWORD"]})
        db.token = session["access_token"]
        db.refresh = session["refresh_token"]
        db.expires = time.monotonic() + int(session["expires_in"]) - 60
    return db.post("/rest/v1/rpc/maps_channel", {"action": action, "params": params}, db.token)

for line in sys.stdin:
    try:
        req = json.loads(line)
        result = {"ok": call(req["action"], req["params"])}
    except urllib.error.HTTPError as err:
        if err.code == 401:
            db.expires = 0
        result = {"error": err.code}
    except Exception:
        result = {"error": 503}
    print(json.dumps(result), flush=True)
