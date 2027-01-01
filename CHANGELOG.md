# Changelog

## Não lançado

## 0.1.0 — Fase 1 (2027-01-01)

Primeira versão funcional completa:

- Tela inicial com 4 modalidades (Game Asset, Animation, Cinematic,
  Free Canvas) e tamanho personalizado.
- Editor com pincel, borracha, dithering, linha, retângulo/elipse,
  balde, conta-gotas, seleção+mover, pan/pinça, simetria, atalhos,
  undo/redo por patches.
- Camadas compartilhadas entre frames (criar/excluir/duplicar/renomear/
  ocultar/bloquear/opacidade/reordenar/mesclar).
- Animação com onion skin, play/pause, loop, FPS e duração por frame.
- 20 estilos com paletas próprias; paleta GPL/JSON; histórico de cores.
- Foto→pixel com median cut + k-means, Floyd–Steinberg/Bayer/Atkinson,
  contraste/saturação/contorno, em Web Worker.
- Projeto JSON nativo + autosave em IndexedDB com recuperação.
- Exportações: PNG com escala, spritesheet PNG+JSON, GIF89a próprio,
  WebM quando o navegador suporta.
- Painel de IA modular (OpenAI-compatible), sem simulação.
- Tema escuro/claro, layout responsivo com gavetas no celular.
- Testes automatizados da lógica pura (`node --test`).
