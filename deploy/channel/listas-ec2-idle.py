"""Exclusivo da VM EC2 dedicada. Nunca executado pelo servidor web."""
import os
from pathlib import Path
import re
import subprocess


def permitido(env, instance):
    expected = env.get("CHANNEL_EC2_ID", "")
    return (
        env.get("CHANNEL_EC2_IDLE") == "1"
        and env.get("SERVICE_RESULT") == "success"
        and env.get("EXIT_CODE") == "exited"
        and env.get("EXIT_STATUS") == "75"
        and re.fullmatch(r"i-[0-9a-f]{17}", expected) is not None
        and expected == instance.strip()
    )


if __name__ == "__main__" and os.environ.get("EXIT_STATUS") == "75":
    machine = Path("/sys/devices/virtual/dmi/id/board_asset_tag").read_text("ascii")
    if not permitido(os.environ, machine):
        raise SystemExit("A identidade da instância não confere. Parada recusada.")
    subprocess.run(["/usr/bin/systemctl", "--no-block", "poweroff"], check=True)
