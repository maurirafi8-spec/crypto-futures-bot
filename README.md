# Crypto & Tokenized Stocks Bot — V2.7 (BloFin Demo/Real + Ações Tokenizadas)

Bot de trading algorítmico com inteligência artificial para futuros perpétuos de Criptomoedas e Ações Tokenizadas na BloFin.

## Principais Atualizações desta Versão:
1. **Executor Oficial BloFin (Modo Demo Sandbox & Real):**
   - Suporte completo a Demo (`https://demo-trading-openapi.blofin.com`) e Conta Real.
   - Autenticação canônica HMAC-SHA256 Base64 com suporte a trailing spaces/quotes no Render.
   - Comandos Telegram: `/blofin` (saldo/status), `/bpos` (posições), `/bexecs` (histórico), `/btest TSLA LONG` (teste imediato), `/bclose <PAR>` (fechar a mercado).
2. **Ações Tokenizadas Perpétuas USDT (Equities):**
   - Opere TSLA, NVDA, AAPL, MSFT, AMZN, META, COIN, AMD, MSTR 24/7 com alavancagem configurável e Stop Loss automático.
3. **Confirmed Entry V2.7 & Fast Entry 1-Candle:**
   - Reteste na EMA20 ou máxima rompida com proteção de falsos rompimentos.
4. **Hard Circuit Breaker do Bitcoin:**
   - Se o BTC estiver em BEARISH no 15m/1h, todos os LONGs em altcoins são sumariamente bloqueados.

## Como Subir no Render ou Servidor VPS:
1. Copie estes arquivos para o seu repositório Git.
2. Copie as variáveis do arquivo `.env.example` e cole na aba Environment do Render.
   - Preencha: `BLOFIN_API_KEY`, `BLOFIN_SECRET_KEY`, `BLOFIN_PASSPHRASE`.
   - Para modo simulado (dinheiro virtual), mantenha: `BLOFIN_DEMO=true`.
3. Execute `npm install` e `npm start`.
4. No Telegram, envie `/blofin` para verificar a conexão e saldo.


## Comandos Telegram — BloFin

- `/mode` ou `/config`: mostra o modo e as configuracoes atuais.
- `/demo` e depois `/confirmdemo`: solicita e confirma a troca para DEMO.
- `/real` e depois `/confirmreal`: solicita e confirma a troca para REAL.
- `/leverage 5`: define a alavancagem das novas ordens BloFin (1 a 50x).
- `/margin 15`: define a margem por nova ordem BloFin (1 a 10000 USDT).
- `/maxpos 3`: define o maximo de posicoes BloFin simultaneas (1 a 20).

A troca de ambiente exige segunda confirmacao, valida as credenciais e consulta as posicoes nas contas atual e destino. A troca e recusada se qualquer conta tiver posicoes abertas ou nao puder ser consultada. O bot nunca fecha posicoes para permitir a troca. `/btest` fica desativado no modo REAL. Os controles afetam somente a execucao BloFin; as configuracoes PAPER permanecem separadas. Os comandos ficam restritos ao `TELEGRAM_CHAT_ID`.

As mesmas tres credenciais `BLOFIN_API_KEY`, `BLOFIN_SECRET_KEY` e `BLOFIN_PASSPHRASE` sao usadas tanto no modo DEMO quanto no REAL (com override opcional via `BLOFIN_DEMO_*` / `BLOFIN_LIVE_*`). Nunca envie arquivos `.env` ao GitHub.
