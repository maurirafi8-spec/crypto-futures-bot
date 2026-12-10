# V1.12.4 — Controle manual LONG/SHORT

- Adicionados comandos Telegram `/offlong`, `/onlong`, `/offshort` e `/onshort`.
- Bloqueio aplicado somente a novas entradas PAPER da direção selecionada.
- Posições já abertas continuam com o gerenciamento normal de stop, alvo, parcial e sincronização.
- Preferências LONG/SHORT gravadas no mesmo `paper-state.json` já usado pelo PAPER.
- Estado padrão em instalações novas: LONG ON e SHORT ON.
- Nenhuma alteração nos critérios de entrada, score, IA, stops, alvos, tamanho ou alavancagem.
