# Crypto Futures Bot — V1.12.1

## Atualização
1. Publique o conteúdo deste pacote no serviço do Render.
2. Preserve as variáveis de ambiente que já estão cadastradas no Render; não substitua por valores do `.env.example`.
3. Para validar sem risco de conta real, confirme `BLOFIN_DEMO=true` e mantenha as credenciais DEMO atuais.
4. Após o deploy, confira `/blofin` e `/bpos` no Telegram.

## Como confirmar a sincronização
- A entrada nova precisa ser confirmada na BloFin e vinculada à posição correta.
- Quando o preço atingir +1R no PAPER, a notificação esperada é `PARCIAL 50% EXECUTADA`.
- Depois da parcial, o bot deve confirmar `STOP PROTEGIDO APÓS PARCIAL`.
- Se aparecer `VÍNCULO DA POSIÇÃO PENDENTE`, `PARCIAL AGUARDANDO RECONCILIAÇÃO` ou `STOP PENDENTE`, confira `/bpos` antes de qualquer intervenção manual. O bot não envia outra parcial com um identificador diferente quando o resultado da primeira ordem é ambíguo.

## Cuidados de migração
- Posições abertas antes da V1.12.1 não são associadas retroativamente ao PAPER. Elas mantêm a proteção já existente na corretora, mas não terão a parcial automática sincronizada por esta versão.
- Para evitar misturar posições manuais com posições do bot, a execução BloFin recusa uma nova entrada no mesmo instrumento/lado quando já existe posição correspondente. Em modo NET, recusa nova entrada se já houver qualquer posição nesse instrumento.
- Se o lote mínimo ou a quantidade disponível não permitir fechar a percentagem solicitada, a parcial não é forçada; o bot avisa e mantém a proteção existente.
- As rotas da BloFin foram validadas com testes simulados (mocks). Faça a primeira validação operacional somente na DEMO e confira as notificações e `/bpos`.


## Atualização V1.12.2 — filtro 4H para LONG

O PAPER agora bloqueia novas entradas LONG quando a estrutura de 4H está explicitamente classificada como SHORT. SHORTs não são alterados. Estrutura 4H LONG, MIXED ou indisponível mantém os critérios anteriores. A regra vem ativada por padrão e pode ser desligada com `PAPER_BLOCK_LONG_4H_CONTRARY=false`.


## V1.12.3 — Diagnóstico do filtro 4H

Os diagnósticos agora separam `4H SHORT` (contrário) de `4H MIXED` (sem direção clara). A estrutura 4H também é preservada durante o fluxo ARMED/Confirmed Entry até a abertura PAPER. O bloqueio continua restrito a LONG com 4H explicitamente SHORT. Nenhum parâmetro de estratégia ou risco foi alterado.
