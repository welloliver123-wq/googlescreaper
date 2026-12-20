"""Verificação somente leitura para o AWS CloudShell. Não cria recursos."""
import datetime as dt
import json
import os
import subprocess
import sys

TIPO = "m7i-flex.large"


def consultar(*args):
    result = subprocess.run(
        ["aws", *args, "--no-cli-pager", "--output", "json"],
        capture_output=True, text=True, timeout=30,
    )
    if result.returncode:
        raise ValueError(f"Não foi possível verificar {args[0]} {args[1]}.")
    return json.loads(result.stdout)


def verificar(regiao, ler=consultar):
    if not regiao:
        raise ValueError("Abra o CloudShell na região do projeto.")
    plano = ler("freetier", "get-account-plan-state", "--region", "us-east-1")
    if plano.get("accountPlanType") != "FREE" or plano.get("accountPlanStatus") != "ACTIVE":
        raise ValueError("O plano gratuito ativo não foi confirmado.")
    credito = plano["accountPlanRemainingCredits"]
    if credito["unit"] != "USD" or not (0 < float(credito["amount"]) < float("inf")):
        raise ValueError("Saldo de créditos indisponível.")
    prazo = dt.datetime.fromisoformat(plano["accountPlanExpirationDate"].replace("Z", "+00:00"))
    if prazo <= dt.datetime.now(dt.timezone.utc):
        raise ValueError("O prazo do teste terminou.")
    resposta = ler("ec2", "describe-instance-types", "--instance-types", TIPO, "--region", regiao)
    tipo, = resposta["InstanceTypes"]
    if tipo["InstanceType"] != TIPO or tipo.get("FreeTierEligible") is not True:
        raise ValueError("A máquina não foi identificada como elegível para o plano.")
    zonas = ler("ec2", "describe-instance-type-offerings", "--location-type", "availability-zone",
                "--filters", "Name=instance-type,Values=" + TIPO, "--region", regiao)
    if not any(r["InstanceType"] == TIPO for r in zonas["InstanceTypeOfferings"]):
        raise ValueError("A região não anuncia essa máquina.")
    return {"regiao": regiao, "tipo": TIPO, "memoria_MiB": tipo["MemoryInfo"]["SizeInMiB"],
            "vCPUs": tipo["VCpuInfo"]["DefaultVCpus"], "credito_USD": credito["amount"],
            "fim_do_teste": prazo.isoformat()}


if __name__ == "__main__":
    try:
        dados = verificar(os.getenv("AWS_REGION") or os.getenv("AWS_DEFAULT_REGION"))
    except (OSError, subprocess.SubprocessError, TypeError, KeyError, ValueError) as erro:
        print("Validação incompleta. Não inicie recursos.", file=sys.stderr)
        if type(erro) is ValueError:
            print(erro, file=sys.stderr)
        sys.exit(1)
    print(json.dumps(dados, ensure_ascii=False, indent=2))
    print("Nenhum recurso criado. A máquina, o disco e a rede consomem créditos.")
