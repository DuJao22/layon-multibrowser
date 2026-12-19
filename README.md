# Layon MultiBrowser — MultiBrowser Cloud

Central de navegadores na nuvem: crie, abra automaticamente, navegue e
encerre múltiplos navegadores reais com um comando.

## Origem e divergência registrada

- **Frontend**: gerado no **Google AI Studio** (técnicas de componentes
  do 21st.dev — Dashboard Shell e Glow Card Grid, códigos copiados e
  adaptados à identidade do app) e commitado pelo próprio AI Studio
  neste repositório público.
- **Backend Python + deploy**: mesclados depois, com autorização do
  dono, para o app rodar de verdade no Render. O frontend do AI Studio
  foi preservado como interface; ele já consumia a API em `/api/*` na
  mesma origem.

## Arquitetura

- **Frontend** (raiz do repo, React + Vite): painel profissional
  responsivo (celular primeiro), grade de navegadores com status real,
  screenshot da página atual, controles principais, modal de
  confirmação, toasts e logs de eventos.
- **Backend Python** (`backend/app.py`, Flask + Playwright): um Chromium
  headless compartilhado com **contextos isolados** por sessão. Status
  "Online" só existe quando a página abriu de verdade; erro de navegação
  aparece como "Erro" com a mensagem real. Nenhum navegador de
  demonstração fingindo estar online.
- **Hospedagem**: Render (Docker multi-stage: build do Vite → imagem
  oficial do Playwright servindo API + `dist/` no mesmo serviço).

## API

| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/health` | saúde, limite e sessões ativas |
| GET | `/api/sessions` | lista navegadores reais |
| POST | `/api/sessions` | cria 1 navegador (`{"url": "..."}`) |
| POST | `/api/sessions/open-all` | abre N automaticamente (`{"url","count"}`) |
| POST | `/api/sessions/<id>/navigate` | navega para nova URL |
| GET | `/api/sessions/<id>/screenshot` | PNG da tela atual |
| DELETE | `/api/sessions/<id>` | encerra 1 navegador |
| POST | `/api/sessions/close-all` | encerra todos com um comando |
| GET | `/api/logs` | últimos eventos |
| GET | `/api/agent/status` | estado do agente de IA e das chaves (mascaradas) |
| POST | `/api/agent/command` | comando em português para o agente comandar os navegadores |
| POST | `/api/agent/confirm` | confirma ação sensível que o agente pausou |
| POST | `/api/agent/keys` | salva chave Gemini colada na engrenagem (slot 1 ou 2, validada, só memória) |
| POST | `/api/agent/keys/test` | testa uma chave (digitada ou já salva) |
| DELETE | `/api/agent/keys/<slot>` | remove a chave do slot |
| GET | `/api/agent/history` | histórico persistido de comandos do agente |

## Agente de IA gratuita (Gemini)

Na seção **Agente de IA** do painel, você comanda todos os navegadores
por texto em português: *"abre 3 navegadores e pesquisa X"*, *"entra no
site Y e me traz o título"*, *"fecha todos"*. O agente usa o Gemini
(gratuito) para planejar e executa com ferramentas reais do backend:
criar/abrir navegadores, navegar, clicar, digitar, rolar, extrair texto
da página, screenshot, listar e encerrar — com limite de passos e log
de cada ação. Ele só afirma o que as ferramentas retornaram.

### Chaves: engrenagem do painel (até 2)

1. Abra o **Google AI Studio** → **Get API key** → crie uma chave gratuita.
2. No painel do MultiBrowser, clique na **engrenagem ⚙️** da seção
   Agente de IA, cole a chave em **Chave 1** (e uma segunda em
   **Chave 2**, se quiser reserva) e clique em **Salvar**. A chave é
   validada com uma chamada real antes de guardar; o status aparece
   mascarado (`••••1234`) e o valor nunca volta ao navegador.
3. O agente tenta a **Chave 1**; se ela bater limite de cota ou erro de
   autenticação, tenta automaticamente a **Chave 2** (os logs dizem só
   "Chave 1/Chave 2", sem expor valor).

**Onde as chaves ficam:** no **banco SQLite3 do servidor,
criptografadas em repouso** (Fernet/AES; material derivado de
`ENCRYPTION_KEY`/`APP_SECRET` do ambiente quando existir, senão de um
segredo gerado em arquivo separado do banco com permissão restrita
`0600` — quem tiver acesso ao disco inteiro consegue decifrar, a
proteção é contra vazamento do arquivo do banco isolado e contra texto
puro). Nunca no repo, nunca em log, nunca no frontend, status sempre
mascarado. No Render gratuito o disco é **efêmero**: o banco sobrevive
à hibernação comum, mas pode zerar em redeploy/reinício do serviço e
aí é preciso colar de novo na engrenagem. Persistência definitiva
exigiria disco pago do Render ou banco externo. Alternativa persistente: definir `GEMINI_API_KEY`
no painel do Render (Environment), que entra como reserva depois das
duas chaves do painel. `GEMINI_MODEL` troca o modelo (padrão
`gemini-2.5-flash`, com camada gratuita).

Sem nenhuma chave, o painel mostra **"Aguardando chave gratuita"** e o
agente não finge resposta de IA: aceita só comandos diretos simples
("abre 3 navegadores", "listar navegadores", "fechar todos"), rotulados
como comando direto, e os controles manuais seguem normais.

### Segurança do agente

- **Login é seu:** o agente nunca pede nem digita senha/código. Se a
  página tiver campo de senha, CAPTCHA, código de e-mail/SMS ou
  verificação de identidade, ele **para e te chama** para concluir na
  tela — sem burlar verificação, sem criar contas falsas/em massa.
- **Confirmação humana:** clicar/digitar em algo de pagar, comprar,
  publicar, enviar ou excluir pausa e pede confirmação no painel.
- URLs seguem validadas (só http/https público); texto digitado nunca
  vai para os logs; endpoints do agente têm rate limit e respeitam o
  `ADMIN_TOKEN` opcional.
- Limites gratuitos: a cota da API do Gemini e a memória/hibernação do
  Render free continuam valendo; erros de cota aparecem como erro real.

## Deploy no Render (Blueprint)

1. No Render: **New → Blueprint**, conecte este repositório
   (`DuJao22/layon-multibrowser`, branch `main`).
2. O `render.yaml` cria o serviço web **layon-multibrowser**
   (runtime Docker, plano free, health check `/api/health`,
   `autoDeploy: true`).
3. Variáveis já definidas no Blueprint: `MAX_SESSIONS=3` e
   `DEFAULT_URL=https://example.com`.
4. Opcional: defina `ADMIN_TOKEN` **somente no painel do Render**
   (Environment). Nunca grave o valor neste repo.
5. Após o deploy, confira `https://<serviço>.onrender.com/api/health`
   e teste criar/abrir URL/screenshot/encerrar no painel.

## Banco de dados SQLite3

Persistência local em **SQLite3** (`backend/db.py`, arquivo em
`DATABASE_PATH`, padrão `data/multibrowser.db`), com criação/migração
automática das tabelas na subida, sem apagar dados existentes:

- `settings` — configurações e as até 2 chaves Gemini, **criptografadas
  em repouso** (nunca texto puro);
- `agent_history` — histórico de comandos, status e respostas do agente
  (últimos 200; leitura em `GET /api/agent/history`);
- `event_logs` — logs de eventos persistidos (últimos 1000; a API
  `GET /api/logs` lê do banco, com a memória como reserva).

**Backup simples:** com o serviço parado ou em momento calmo, copie o
arquivo do banco (e o `.app_secret` ao lado dele, se você não usa
`ENCRYPTION_KEY`/`APP_SECRET` do ambiente — sem o segredo, as chaves
criptografadas não abrem):

```bash
cp data/multibrowser.db backup-multibrowser.db
cp data/.app_secret backup-app-secret  # se existir; guarde em local seguro
```

**Limite honesto no Render gratuito:** o disco é efêmero. O SQLite3
sobrevive à hibernação comum do serviço, mas pode zerar em
redeploy/reinício — nesse caso, cole as chaves de novo na engrenagem.
Para persistência definitiva: disco pago do Render (montado no caminho
do `DATABASE_PATH`) ou banco externo.

## Rodar local

```bash
npm install && npm run build
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/playwright install chromium
PORT=5000 .venv/bin/python backend/app.py
# abra http://127.0.0.1:5000
```

## Variáveis de ambiente (sem valores secretos no repo)

- `PORT` — porta HTTP (o Render injeta).
- `MAX_SESSIONS` — limite de navegadores simultâneos (padrão `3`).
- `DEFAULT_URL` — URL inicial sugerida (padrão `https://example.com`).
- `NAV_TIMEOUT_MS` — timeout de navegação (padrão `30000`).
- `ADMIN_TOKEN` — opcional; se definido **no painel do Render**, ações de
  escrita exigem o header `X-Admin-Token`. Nunca grave o valor no repo.
- `GEMINI_API_KEY` — opcional; chave gratuita do Gemini como reserva do
  agente (o caminho principal é colar até 2 chaves na engrenagem do
  painel, guardadas criptografadas no SQLite3). Defina só no painel do Render.
- `DATABASE_PATH` — caminho do arquivo SQLite3 (padrão
  `data/multibrowser.db` na raiz do serviço).
- `ENCRYPTION_KEY` (ou `APP_SECRET`) — opcional; material para
  criptografar as chaves no banco. Sem ele, um segredo é gerado em
  arquivo separado (`.app_secret`, permissão `0600`) ao lado do banco.
  Defina só no painel do Render, nunca no repo.
- `GEMINI_MODEL` — modelo do agente (padrão `gemini-2.5-flash`).
- `AGENT_MAX_STEPS` — limite de passos por comando (padrão `12`).

## Limites reais do Render gratuito

- 512 MB de RAM e CPU compartilhada: cada contexto Chromium consome
  memória de verdade. O padrão `MAX_SESSIONS=3` é o teto seguro inicial;
  subir o limite sem subir o plano pode derrubar o serviço por OOM.
- O serviço **hiberna** sem tráfego: a primeira visita pode demorar
  ~1 minuto e as sessões abertas não sobrevivem à hibernação/redeploy
  (estado em memória, 1 worker por desenho).
- Sites com anti-bot podem bloquear navegação headless; o app reporta o
  erro real em vez de fingir sucesso. Não burla login, CAPTCHA nem
  limites de sites.

## Segurança

- Somente URLs `http/https` públicas; hosts internos, rede privada,
  metadata e URLs com credenciais embutidas são bloqueados.
- Sessões isoladas; cookies/credenciais nunca aparecem na API ou logs.
- Sem execução de código arbitrário do usuário.
