# Layon MultiBrowser — imagem única para o Render.
# Estágio 1: build do frontend (React/Vite, gerado no Google AI Studio).
# Estágio 2: Python + Playwright/Chromium servindo API e painel (dist/)
# no mesmo serviço e na mesma origem (/api/*).

FROM node:22-slim AS frontend
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY index.html tsconfig.json vite.config.ts metadata.json ./
COPY src ./src
RUN npm run build

FROM mcr.microsoft.com/playwright/python:v1.49.0-jammy
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY backend ./backend
COPY --from=frontend /build/dist ./dist
ENV PORT=10000 MAX_SESSIONS=3 PYTHONUNBUFFERED=1
EXPOSE 10000
HEALTHCHECK --interval=30s --timeout=5s CMD python3 -c "import urllib.request,os; urllib.request.urlopen('http://127.0.0.1:'+os.environ.get('PORT','10000')+'/api/health')" || exit 1
# 1 worker: as sessões Chromium vivem na memória do processo.
CMD ["sh","-c","gunicorn --chdir backend --workers 1 --threads 8 --timeout 120 --bind 0.0.0.0:${PORT:-10000} app:app"]
