# V1.12.1 — Profit Recovery Sync Fixes

## Mantido sem alterações
- Critérios FAST ENTRY, pontuações, confirmação e filtros de entrada.
- Parâmetros de risco, alavancagem e tamanho de posição.
- Bloqueios dinâmicos continuam inativos por padrão; esta versão não adiciona bloqueios.
- Quick partial continua em 50% no +1R no PAPER, com stop protegido no restante.

## Correções
- Corrigido o R:R Quick: o risco líquido negativo agora é convertido em valor absoluto antes da divisão (ex.: 1,65 / 1,05 = 1,57x).
- Formatação dinâmica de preços em sinais e comandos, preservando até 12 casas decimais para ativos de preço muito baixo.
- Parcial Quick agora é enviada à BloFin usando tamanho real de contratos, lote mínimo e lado/positionId corretos.
- A parcial e o fechamento final usam clientOrderId estável e consulta order-detail antes de repetir; resposta ambígua fica em reconciliação, sem reenviar uma nova ordem.
- O fechamento total usa o endpoint dedicado close-position, com suporte explícito a positionId no modo Multi-Position.
- Após parcial confirmada, o stop é alterado pelo endpoint oficial adequado ao tipo de proteção: amend-algo para TP/SL anexado à ordem e amend-tpsl para TP/SL standalone, preservando a outra perna (ex.: take-profit).
- A fila de sincronização da parcial fica persistida no estado PAPER e sobrevive a reinícios.
- O bot registra o vínculo da ordem BloFin com a posição PAPER antes de permitir uma parcial; se o vínculo não for confirmado, a parcial não toca nenhuma posição.
- Novas entradas BloFin não são misturadas a posições preexistentes do mesmo instrumento/lado (ou qualquer posição no modo NET).
- Fechamentos automáticos agora selecionam por lado e positionId; se houver mais de uma posição candidata sem ID, o bot falha com segurança em vez de fechar uma posição aleatória.
- O processamento de parcial, atualização do stop e fechamento final passou a ser sequencial para evitar ordens concorrentes.

## Limitações operacionais
- O bot continua usando o PAPER como referência de gestão; a sincronização na BloFin depende da conta, dos lotes mínimos, da disponibilidade de posição e da API da corretora.
- Em caso de posição ambígua, lote insuficiente ou erro definitivo da corretora, a operação não é forçada; o bot registra/avisa a falha.
- Testes automatizados cobrem cálculo de R:R, precisão, arredondamento de lote e seleção hedge-safe; não substituem validação na conta DEMO.


## V1.12.2 — Filtro direcional 4H para LONG (PAPER)
- Adicionado `PAPER_BLOCK_LONG_4H_CONTRARY=true` por padrão.
- Bloqueia a abertura PAPER de LONG somente quando a estrutura 4H está explicitamente classificada como `SHORT`.
- SHORT permanece inalterado.
- Estrutura 4H `LONG`, `MIXED`, ausente ou indisponível não é bloqueada por esta regra; nos casos neutros/indefinidos, os critérios anteriores continuam valendo.
- O bloqueio ocorre antes da avaliação de setup/Quick/Runner e retorna o motivo `LONG BLOQUEADO: 4H CONTRÁRIO (estrutura 4H SHORT)`.
- Para desativar o filtro, configurar `PAPER_BLOCK_LONG_4H_CONTRARY=false`.
