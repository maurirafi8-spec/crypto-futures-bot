# V1.12.5 — Controles de modo e execução BloFin

- Mantidos os comandos de bloqueio/liberação LONG e SHORT da V1.12.4.
- Adicionados `/mode`, `/config`, `/demo`, `/confirmdemo`, `/real` e `/confirmreal`.
- Troca de ambiente exige confirmação em duas etapas, valida credenciais e consulta posições nas contas atual e destino.
- Troca é bloqueada se não for possível verificar as contas ou se qualquer uma tiver posições abertas.
- As mesmas três credenciais `BLOFIN_API_KEY`, `BLOFIN_SECRET_KEY` e `BLOFIN_PASSPHRASE` agora podem ser usadas tanto em DEMO quanto em REAL (com override opcional por `BLOFIN_DEMO_*` e `BLOFIN_LIVE_*`), mantendo a confirmação em duas etapas antes de mudar para REAL.
- Adicionados `/leverage`, `/margin` e `/maxpos`, persistidos em `blofin-runtime-state.json`.
- Alterações de alavancagem, margem e limite valem para novas ordens BloFin; não modificam posições abertas nem configurações PAPER.
- Comandos de configuração protegidos pelo TELEGRAM_CHAT_ID.
- `/btest` bloqueado em modo REAL.
- Removidos arquivos de ambiente e credenciais do pacote de distribuição.
