# V1.12.3 — Diagnóstico explícito do filtro 4H LONG

- Diferencia `4H SHORT` (contrário) de `4H MIXED` (sem direção clara) nos diagnósticos.
- Preserva `structure4h` do snapshot no caminho Confirmed Entry/ARMED até a abertura PAPER.
- O bloqueio continua restrito a LONG com estrutura 4H explicitamente SHORT.
- Registra a estrutura 4H exata nos metadados da posição PAPER.
- Não altera critérios de entrada, score, IA, stops, alvos, alavancagem ou tamanho das posições.
