#!/bin/bash
# AceCommons: liga a ponte do tablet ao lado do ACE Desk (chamado no boot pelo deploy/acedesk-deploy.sh).
# A senha do tablet e a chave do PC chegam como hash, pelo metadado "acecommons" da VM (nunca ficam no GitHub).
cd /opt/ace-desk/acecommons-ponte || exit 0
# registro privado do boot (so root e o Run Command da Oracle leem)
exec > >(tee /var/log/acecommons-ponte.log) 2>&1
echo "inicio $(date -Is) $(git -C /opt/ace-desk log --oneline -1 | cut -c1-70)"
META=$(curl -sf -H 'Authorization: Bearer Oracle' http://169.254.169.254/opc/v2/instance/ 2>/dev/null)
LER='import sys,json
d=json.load(sys.stdin); a=(d.get("extendedMetadata") or {}).get("acecommons") or {}
if isinstance(a,str): a=json.loads(a)
print(a.get(sys.argv[1],""))'
SENHA_HASH=$(printf '%s' "$META" | python3 -c "$LER" senha 2>/dev/null)
PC_HASH=$(printf '%s' "$META" | python3 -c "$LER" pc 2>/dev/null)
[ -n "$SENHA_HASH" ] && [ -n "$PC_HASH" ] || { echo "ACECOMMONS: metadado incompleto"; exit 0; }

ENVF=/opt/acecommons-ponte.env
SEGREDO=$(grep -s '^SEGREDO=' "$ENVF" | cut -d= -f2)
[ -n "$SEGREDO" ] || SEGREDO=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
umask 077
printf 'SENHA_HASH=%s\nPC_HASH=%s\nSEGREDO=%s\nBASE=/commons\nPORTA=8795\n' "$SENHA_HASH" "$PC_HASH" "$SEGREDO" > "$ENVF"
unset SENHA_HASH PC_HASH META

CADDY=acedesk-https
for i in $(seq 1 60); do docker exec "$CADDY" true 2>/dev/null && break; sleep 5; done
REDE=$(docker inspect "$CADDY" --format '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' | awk '{print $1}')
docker build -q -t acecommons-ponte . >/dev/null || { echo "ACECOMMONS: build falhou"; exit 1; }
docker rm -f acecommons-ponte >/dev/null 2>&1
docker run -d --name acecommons-ponte --restart unless-stopped --env-file "$ENVF" --network "$REDE" --memory 160m acecommons-ponte >/dev/null || { echo "ACECOMMONS: run falhou"; exit 1; }

# rota /commons no Caddy (o Caddyfile da VM nao vem do GitHub, entao a ponte se encaixa nele aqui)
CFILE=/opt/ace-desk/acedesk-deploy/Caddyfile
if [ -f "$CFILE" ] && ! grep -q acecommons-ponte "$CFILE"; then
  cp "$CFILE" "$CFILE.antes-acecommons"
  awk 'BEGIN{f=0} {print} f==0 && /\{[[:space:]]*$/ && $0 !~ /^[[:space:]]*\{[[:space:]]*$/ {print "\thandle /commons* {\n\t\treverse_proxy acecommons-ponte:8795\n\t}"; f=1}' "$CFILE.antes-acecommons" > /tmp/Caddyfile.novo
  cat /tmp/Caddyfile.novo > "$CFILE"
  if docker exec "$CADDY" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1; then
    docker exec "$CADDY" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 || docker restart "$CADDY" >/dev/null
  else
    echo "ACECOMMONS: Caddyfile novo invalido, voltando o antigo"; cat "$CFILE.antes-acecommons" > "$CFILE"
    docker exec "$CADDY" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1
  fi
fi
sleep 3
docker exec "$CADDY" wget -qO- http://acecommons-ponte:8795/commons/saude >/dev/null 2>&1 && echo ACECOMMONS-PONTE-OK || echo "ACECOMMONS: ponte nao respondeu (docker logs acecommons-ponte)"
