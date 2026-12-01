# 🚀 Lançamento: passo a passo depois de comprar o domínio

O código está pronto: não é preciso mudar nada nele para ir ao ar. Tudo o que depende do domínio
é configuração. Este guia segue um caminho só, do começo ao fim:

- **Servidor:** um VPS com Ubuntu 24.04 (Hetzner, DigitalOcean, Vultr...), ~US$ 5/mês;
- **HTTPS:** Caddy, que emite e renova o certificado sozinho;
- **Backup contínuo:** Litestream enviando o banco para o Cloudflare R2 (centavos por mês).

Troque `comptrivia.com` pelo seu domínio em todos os comandos. Onde aparece `SEU_IP`, use o IP
do servidor.

> ⏰ O jogo abre em **1º de janeiro de 2027 às 00:00 GMT** (21:00 de 31/12 no horário de
> Brasília). Até lá o site mostra a contagem regressiva sozinho. Deixe tudo no ar alguns dias
> antes para testar com calma.

---

## 1. Comprar o domínio

- `.com`: Cloudflare Registrar (preço de custo), Porkbun ou Namecheap.
- `.com.br`: registro.br.

## 2. Criar o servidor

1. Crie um VPS com **Ubuntu 24.04**, pelo menos **2 GB de RAM** (o build do Next.js precisa) e
   20 GB de disco. Ex.: Hetzner CX22.
2. Adicione sua chave SSH na criação (mais seguro que senha).
3. Anote o **IP público** (`SEU_IP`).

## 3. Apontar o domínio para o servidor (DNS)

No painel onde o domínio está, crie:

| Tipo | Nome | Valor |
| --- | --- | --- |
| `A` | `@` | `SEU_IP` |
| `A` | `www` | `SEU_IP` |

> ⚠️ Se o DNS estiver na Cloudflare, deixe a nuvem **cinza ("DNS only")**, não laranja. Com o
> proxy da Cloudflare ligado, todos os jogadores chegariam com o IP da Cloudflare e os limites de
> tentativas (login, sugestões...) valeriam para todo mundo junto.

A propagação leva de minutos a algumas horas. Teste com `ping comptrivia.com`.

## 4. Preparar o servidor

Entre no servidor (`ssh root@SEU_IP`) e rode:

```bash
# Sistema atualizado e firewall: só SSH, HTTP e HTTPS
apt update && apt upgrade -y
apt install -y git python3 curl ufw debian-keyring debian-archive-keyring apt-transport-https
ufw allow OpenSSH && ufw allow 80 && ufw allow 443 && ufw --force enable

# Node.js 22 (o jogo precisa do 22.13+)
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt install -y nodejs
node -v

# Caddy (HTTPS automático)
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list
apt update && apt install -y caddy

# Litestream (backup contínuo): pegue o link do .deb mais recente em
# https://github.com/benbjohnson/litestream/releases (arquivo ...-linux-amd64.deb)
curl -fsSLO <LINK_DO_DEB_DO_LITESTREAM>
dpkg -i litestream-*.deb
litestream version

# Um usuário só para o jogo e a pasta do banco
useradd --system --create-home --shell /usr/sbin/nologin comptrivia
mkdir -p /var/lib/comptrivia && chown comptrivia:comptrivia /var/lib/comptrivia
```

## 5. Baixar o jogo no servidor

São dois repositórios: o **código** (público, `CompTrivia`) e as **perguntas** (privado,
`CompTrivia-data`), que fica dentro do jogo como a pasta `data/`. Sem ela, o jogo roda só com as
perguntas de demonstração.

O repositório das perguntas é privado, então o servidor precisa de uma **deploy key** (chave só
de leitura) para ele:

```bash
sudo -u comptrivia ssh-keygen -t ed25519 -N "" -f /home/comptrivia/.ssh/id_ed25519
cat /home/comptrivia/.ssh/id_ed25519.pub
```

No GitHub: repositório **CompTrivia-data → Settings → Deploy keys → Add deploy key**, cole a
chave pública, **sem** marcar "Allow write access". Depois:

```bash
mkdir -p /opt/comptrivia && chown comptrivia:comptrivia /opt/comptrivia
sudo -u comptrivia git clone https://github.com/matheusmmeneses/CompTrivia.git /opt/comptrivia
sudo -u comptrivia git clone git@github.com:matheusmmeneses/CompTrivia-data.git /opt/comptrivia/data
cd /opt/comptrivia
ls data/schedule.json                  # as perguntas reais estão no lugar
sudo -u comptrivia npm ci
sudo -u comptrivia npm run build
```

## 6. Google: liberar o login no domínio real

No [Google Cloud Console](https://console.cloud.google.com/) → **APIs e serviços → Credenciais**
→ o seu cliente OAuth:

1. **Origens JavaScript autorizadas:** adicione `https://comptrivia.com`.
2. **URIs de redirecionamento autorizados:** adicione
   `https://comptrivia.com/api/auth/google/callback`.
3. **Tela de consentimento OAuth → Publicar app** (sair de *Testing*). Sem isso, só as contas
   de teste conseguem entrar. O jogo só pede nome e ID da conta, sem escopos sensíveis.

Pode manter as entradas de `localhost`: assim o login continua funcionando no seu computador.

## 7. Backup contínuo: Cloudflare R2

1. Na Cloudflare: **R2 → Create bucket**, nome `comptrivia-backup`.
2. **R2 → Manage API tokens → Create API token** com permissão *Object Read & Write* só nesse
   bucket. Anote o **Access Key ID**, o **Secret Access Key** e o endpoint
   (`https://<ID_DA_CONTA>.r2.cloudflarestorage.com`).

## 8. Variáveis de ambiente (os segredos)

Crie `/etc/comptrivia.env`. Copie `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` e
`CREATOR_GOOGLE_SUB` do seu `.env.local`:

```bash
NODE_ENV=production
PUBLIC_URL=https://comptrivia.com
COMPTRIVIA_DB=/var/lib/comptrivia/comptrivia.db

GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
CREATOR_GOOGLE_SUB=...

# Opcional: as sugestões chegam num canal do Discord
FEEDBACK_WEBHOOK_URL=https://discord.com/api/webhooks/...

LITESTREAM_REPLICA_URL=s3://comptrivia-backup/comptrivia
LITESTREAM_ENDPOINT=https://<ID_DA_CONTA>.r2.cloudflarestorage.com
LITESTREAM_ACCESS_KEY_ID=...
LITESTREAM_SECRET_ACCESS_KEY=...
```

```bash
chown root:comptrivia /etc/comptrivia.env && chmod 640 /etc/comptrivia.env
```

> 🚫 **Não** coloque `NEXT_PUBLIC_COMPTRIVIA_TEST_MODE` no servidor: isso liberaria a edição de
> teste para os jogadores. `TRUST_PROXY` também fica de fora (o Caddy é o proxy).

## 9. Rodar o jogo como serviço

Crie `/etc/systemd/system/comptrivia.service`:

```ini
[Unit]
Description=CompTrivia
After=network-online.target
Wants=network-online.target

[Service]
User=comptrivia
WorkingDirectory=/opt/comptrivia
EnvironmentFile=/etc/comptrivia.env
# Litestream sobe o jogo e faz o backup contínuo do banco enquanto ele roda.
# O jogo só escuta em 127.0.0.1: de fora, só se chega a ele pelo Caddy (HTTPS).
ExecStart=/usr/bin/litestream replicate -config /opt/comptrivia/litestream.yml -exec "/opt/comptrivia/node_modules/.bin/next start -H 127.0.0.1 -p 3000"
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```bash
systemctl daemon-reload
systemctl enable --now comptrivia
systemctl status comptrivia          # deve estar "active (running)"
journalctl -u comptrivia -f          # logs ao vivo (Ctrl+C para sair)
```

## 10. HTTPS com o Caddy

Troque o conteúdo de `/etc/caddy/Caddyfile` por:

```caddy
comptrivia.com {
	encode zstd gzip
	reverse_proxy 127.0.0.1:3000
}

www.comptrivia.com {
	redir https://comptrivia.com{uri} permanent
}
```

```bash
systemctl reload caddy
```

O Caddy emite o certificado HTTPS na primeira visita (leva alguns segundos).

## 11. Conferir que está tudo certo

- [ ] `https://comptrivia.com` abre com o cadeado e mostra a contagem regressiva.
- [ ] `http://comptrivia.com` e `https://www.comptrivia.com` levam para `https://comptrivia.com`.
- [ ] **Entre com o Google.** Você recebe `@matheus_mendonca` e a badge dourada **Criador do Jogo**.
      Se aparecer `player_...`, faltou o `CREATOR_GOOGLE_SUB`: corrija, rode
      `systemctl restart comptrivia` e troque o nome em **Conta → Alterar nome de usuário**.
- [ ] Mande uma sugestão de teste e veja com
      `python3 /opt/comptrivia/scripts/db.py --db /var/lib/comptrivia/comptrivia.db feedback`
      (e no Discord, se configurou).
- [ ] Os cabeçalhos de segurança estão ativos: `curl -sI https://comptrivia.com | grep -i strict-transport`.
- [ ] **Teste de restauração do backup** (faça uma vez, antes de precisar):

```bash
cd /opt/comptrivia
set -a && . /etc/comptrivia.env && set +a
litestream restore -config litestream.yml -o /tmp/restore-test.db "$COMPTRIVIA_DB"
python3 scripts/db.py --db /tmp/restore-test.db users     # sua conta aparece
rm /tmp/restore-test.db
```

## 12. Segunda camada de backup (snapshots)

Além do Litestream, um snapshot a cada 6 horas no próprio servidor:

```bash
crontab -u comptrivia -e
```

```cron
0 */6 * * *  cd /opt/comptrivia && COMPTRIVIA_DB=/var/lib/comptrivia/comptrivia.db python3 scripts/backup.py --keep 28
```

Os snapshots ficam em `/opt/comptrivia/.data/backups/`. De vez em quando, baixe um para o seu
computador: `scp root@SEU_IP:/opt/comptrivia/.data/backups/<arquivo>.db.gz .`

## 13. O commit final

Nenhum código precisa mudar: o domínio entra pelo `PUBLIC_URL` e as chaves do Google ficam só no
servidor. O commit final é só de divulgação, no seu computador:

1. No `README.md`, coloque o link do jogo no topo (ex.: `**▶ Play now: https://comptrivia.com**`).
2. Commit e push:
   ```bash
   git commit -am "Live at https://comptrivia.com" && git push origin main
   ```

## 14. Atualizar o jogo depois do lançamento

Sempre que mudar algo e der push para a `main` (código) ou para o `CompTrivia-data` (perguntas):

```bash
cd /opt/comptrivia
sudo -u comptrivia git pull
sudo -u comptrivia git -C data pull
sudo -u comptrivia npm ci
sudo -u comptrivia npm run build
systemctl restart comptrivia
```

O jogo fica fora do ar por poucos segundos no restart. Evite fazer isso perto da meia-noite GMT
(21:00 em Brasília), quando abre a edição nova.

## 15. Se algo der errado

| Problema | O que fazer |
| --- | --- |
| Site não abre | `systemctl status comptrivia caddy` e `journalctl -u comptrivia -n 50` |
| Certificado HTTPS não sai | O DNS ainda não propagou, ou a nuvem da Cloudflare está laranja |
| Login do Google falha | A URI de redirecionamento no Google tem que ser exatamente `https://comptrivia.com/api/auth/google/callback` |
| "Server unavailable" no jogo | O serviço caiu: `journalctl -u comptrivia -n 50` |
| Perdeu o banco | `systemctl stop comptrivia`, `litestream restore -config litestream.yml "$COMPTRIVIA_DB"` (com as variáveis carregadas), `systemctl start comptrivia` |

---

### Resumo do que você precisa ter em mãos

- [ ] Domínio comprado e DNS apontando para o servidor (nuvem cinza)
- [ ] VPS Ubuntu 24.04 com 2 GB+ de RAM
- [ ] Deploy key adicionada no repositório `CompTrivia-data`
- [ ] Google OAuth com o domínio novo e o app publicado
- [ ] Bucket R2 + chave de acesso
- [ ] `/etc/comptrivia.env` preenchido (copiando do seu `.env.local`)
- [ ] Serviço `comptrivia` e Caddy rodando
- [ ] Checklist do passo 11 completo, incluindo o teste de restauração
