#!/bin/bash
# ACE Desk: aplica a versao do GitHub no container (chamado no boot da VM)
cd /opt/ace-desk || exit 1
for i in $(seq 1 60); do docker exec acedesk true 2>/dev/null && break; sleep 5; done
for d in app routes resources/views lang public; do
  [ -d "$d" ] && docker cp "$d/." "acedesk:/app/$d/"
done
docker exec acedesk sh -c 'cd /app && php artisan optimize:clear'
docker restart acedesk
echo ACE-DEPLOY-OK $(git log --oneline -1)

# Acesso novo "matt" (admin) com a senha que o Matt digitou no metadado ace-novo-acesso da VM do Google.
# A senha nunca fica no GitHub. Depois de usar, o metadado e apagado.
SENHA=$(curl -sf -H 'Metadata-Flavor: Google' 'http://metadata.google.internal/computeMetadata/v1/instance/attributes/ace-novo-acesso' 2>/dev/null)
if [ -n "$SENHA" ]; then
  for i in $(seq 1 60); do docker exec acedesk true 2>/dev/null && break; sleep 5; done
  sleep 15
  docker exec -u www-data -e ACE_NOVA="$SENHA" acedesk php -r '
    require "/app/vendor/autoload.php"; $app = require "/app/bootstrap/app.php";
    $app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
    App\Models\User::updateOrCreate(["username" => "matt"], ["name" => "Matt", "password" => getenv("ACE_NOVA"), "is_admin" => true, "is_active" => true]);
    echo "ACE-NOVO-ACESSO-OK\n";'
fi
unset SENHA

# Manutencao pelo painel da Oracle (Run Command): agente da Oracle instalado e com permissao de administrador
command -v oracle-cloud-agent >/dev/null 2>&1 || [ -d /snap/oracle-cloud-agent ] || snap install oracle-cloud-agent --classic >/dev/null 2>&1
[ -f /etc/sudoers.d/101-ocarun ] || { echo 'ocarun ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/101-ocarun; chmod 440 /etc/sudoers.d/101-ocarun; }

# AceCommons: ponte do tablet (app das fotos do canal) ao lado do ACE Desk, em /commons
bash /opt/ace-desk/acecommons-ponte/subir.sh || echo ACECOMMONS-PONTE-ERRO
