# Changelog

## Não lançado

## 0.5.0 — Exportação de vídeo confiável (2027-01-01)

- **WebM offline (WebCodecs)**: codifica frame a frame, mais rápido
  que tempo real, sem perder frame se a aba travar, com Duration e
  Cues (seek de verdade) — no editor de animação e no Cinematic
  (sem áudio; o WebM em tempo real continua sendo a rota com áudio).
  Só aparece onde o navegador tem VideoEncoder; VP9/VP8 escolhido por
  `isConfigSupported`. Muxer EBML próprio, zero dependências.
- **Duration consertada** no WebM do MediaRecorder (sobrescreve ou
  insere sem re-codificar; se inserir quebraria SeekHead/Cues, baixa
  o original e não finge conserto).
- **Wake Lock** durante gravação em tempo real e codificação offline.
- **Teto de canvas do celular** (~16,7M px): escala de GIF/WebM é
  reduzida automaticamente com aviso, em vez de exportar em branco.
- **GIF sem acelerar**: delays distribuídos com erro acumulado
  (30 frames a 30fps somam 1,00s, não 0,90s).
- Suíte 205/205; teste real em Chromium headless: WebM offline VP9
  160×90, 60 frames, 2,0s exatos, decodificado pelo ffmpeg;
  MediaRecorder real com Duration inserida e duração 1,0s conferida.

## 0.4.0 — Todas as cores (2027-01-01)

Versão menor nova (0.3.0 → 0.4.0), não patch: é um sistema de cores
completo e uma aba redesenhada — feature maior, não correção.

- Aba Cor redesenhada: seletor HSV (saturação/valor + matiz) com
  sliders RGB e alpha; cor atual translúcida de verdade (`#rrggbbaa`)
  no pincel, balde e dithering, e conta-gotas pegando o alpha do
  pixel. Atual × anterior com troca (X), clique direito manda para
  "anterior", nome da cor mais próxima, hex/HSL e copiar hex.
- 148 cores nomeadas CSS com nome em português e inglês, busca sem
  acento, favoritar/copiar por cor.
- 58 paletas prontas em 11 categorias (consoles retrô, comunidade
  pixel art, natureza, tons de pele, metais, neon, pastel, terra e
  fogo, doces, monocromáticas, diversas), com busca, filtro por
  categoria, favoritas e aplicar como paleta do projeto; favoritos e
  recentes salvos no aparelho.
- Ferramentas: rampa com hue shifting (luz → amarelo, sombra →
  azul-violeta) adicionável à paleta, harmonias (complementar,
  análoga, tríade, tétrade, monocromática), misturador/gradiente,
  contraste WCAG com veredito AA/AAA (ignora alpha, avisado na UI) e
  simulação de daltonismo protan/deutan/tritan.
- Núcleo novo puro e testável: `js/core/color-names.js`,
  `js/core/palettes.js` e matemática de cor ampliada em
  `js/core/color.js`; UI em `js/ui/color-panel.js`. Zero dependências.
- Suíte 197/197; prints da aba Cor desktop/mobile com console limpo.

## 0.3.0 — Cinematic, tilemap, GIF, PRO Tools (2027-01-01)

- Cinematic Studio: cenas/duração, camadas com parallax, câmera com
  keyframes (zoom geométrico, centro em 1/zoom sem deriva, easings
  linear/in/out/inOut/hold), fade sobreposto encurtando o total,
  legenda, partículas determinísticas, 16:9/9:16/1:1, áudio importado
  sincronizado, export WebM/GIF/sequência PNG; filme no projeto.
- Tilemap: fatiar tileset, pintar mapa em camadas, colisão com fusão
  2D de retângulos, JSON ida-e-volta com rejeição de corrompido;
  presets Godot (.tres/.tscn), Unity, GameMaker, Defold com
  hitbox/pivô/origem.
- Importação de GIF animado: decoder próprio (LZW/paletas/disposal/
  interlace/loop), preservar ou converter com paleta compartilhada,
  amostragem com durações somadas, aplicar como animação editável.
- PRO Tools: batch com fila/progresso/cancelamento, biblioteca local
  de assets (5 MB), presets profissionais — gratuitos.
- Blend modes por camada + alpha por pixel; composite otimizado com
  cache/fingerprint e benchmark antes/depois publicado.
- Suíte 161/161; UI headless com console limpo e prints fase3.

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

## 0.2.0 — Sistema híbrido (2027-01-01)

- Pixel Processing Engine completo (`js/core/processing.js`): pipeline
  por etapas, grade, Sobel/contorno, componentes conectados, remoção de
  fundo, rampas, presets 8/16/32/HD; aba Foto com comparador
  original × processado e personalizado salvo.
- Editor: laço, pattern brush, outline, shading, espelhar/girar/copiar/
  colar/escalar seleção, recortar/redimensionar canvas, grupos de
  camadas, aba Studio, topo mobile compacto.
- IA real por padrão: Pollinations gratuito sem chave (logo e rate limit
  avisados, 402 honesto, variações por seed), provedor personalizado
  mantido, local/ONNX não conectado sem fingir. Teste real 1× registrado
  em `docs/research-assets/ai-*`.
- Referências de personagem com paleta/seed/validação numérica de
  consistência, salvas no projeto.
- Animação procedural rotulada (idle/walk/run/jump/fall/attack/hit/death)
  com validação de frames.
- E2E automatizado; suíte 71/71. Detalhes em `docs/DEV-REPORT.md`.
