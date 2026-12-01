# V1.12.0 PROFIT RECOVERY

## PAPER — estratégia e saídas
- Mantém os critérios atuais de entrada FAST ENTRY; não adiciona bloqueios por direção ou setup.
- Performance Guard, Side Probation, Setup Probation e Loss Brake ficam desligados por padrão; não são ligados nesta versão.
- Elite Quick realiza 50% em +1.00R.
- O stop do restante é recalculado para proteger o lucro líquido já realizado, considerando taxas e slippage.
- O alvo final fica em pelo menos +1.50R; se o alvo NET já configurado for mais distante, ele é preservado.
- Aos 90 minutos, o sistema só faz saída temporal quando o PnL líquido estimado é positivo, o progresso atual é baixo e há deterioração confirmada da estrutura. Caso contrário, mantém a posição e deixa stop/alvo normais ativos.
- O gerenciamento Quick continua isolado do TP1/TP2/TP3 do High Accuracy.

## BloFin Executor V1.4
- Usa o endpoint Futures Balance e os campos `available`, `availableEquity`, `frozen` e `orderFrozen`.
- Mostra margem inicial somada das posições, em vez de chamar `frozen` de margem de posição.
- Identifica LONG/SHORT por `positionSide`; só usa o sinal da quantidade no modo `net`.
- Arredonda contratos para baixo conforme `lotSize`, sem elevar automaticamente para o mínimo.
- Consulta margem disponível e reduz automaticamente o tamanho da ordem quando necessário, respeitando o lote mínimo e uma reserva; só recusa quando nem o lote mínimo cabe.
- Não repete ordem em falta de margem, timeout ou resposta ambígua; retentativas ficam limitadas a rejeições explícitas de compatibilidade.
- Fecha posição com `positionSide` e `positionId` quando disponíveis.

## Deploy
1. Substitua o projeto pelo conteúdo deste ZIP.
2. Não envie `.env` ao repositório nem ao ZIP; mantenha tokens e chaves somente nas variáveis seguras do Render.
3. Preserve os valores atuais de API, Telegram, Google Sync e scanner no Render.
4. Confirme no Render que `PAPER_PERFORMANCE_GUARD_ENABLED`, `PAPER_SIDE_PROBATION_ENABLED`, `PAPER_SETUP_PROBATION_ENABLED` e `PAPER_LOSS_BRAKE_ENABLED` não estão como `true` se a intenção é deixar o fluxo de entradas sem esses bloqueios dinâmicos.
5. Primeiro acompanhe o PAPER e a BloFin DEMO; não migre para LIVE com base apenas neste teste.

> As mudanças de saída são uma hipótese de melhoria a validar com novas amostras. Não garantem aumento do Profit Factor.
