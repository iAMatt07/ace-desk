# Ponte do AceCommons

Deixa o tablet usar o AceCommons do PC do estúdio pela internet, em `https://desk.aaccessbr.com/commons`.

- O PC (app AceCommons aberto) se conecta aqui por WebSocket de saída.
- O tablet entra com senha; os pedidos dele vão pro PC, que responde com a mesma tela do app.
- A senha do tablet e a chave do PC ficam só como hash no metadado `acecommons` da VM da Oracle (nunca no GitHub).
- Sobe no boot da VM pelo `deploy/acedesk-deploy.sh` → `acecommons-ponte/subir.sh` (container `acecommons-ponte` + rota `/commons` no Caddy).
