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
