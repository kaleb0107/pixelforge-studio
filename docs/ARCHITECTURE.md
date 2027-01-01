# Arquitetura — PixelForge Studio

## Visão geral

Aplicativo web vanilla (HTML/CSS/JS, módulos ES), **zero dependências**,
sem build. Lógica pura separada da UI para testar em Node:

```
index.html                  tela inicial + editor (estrutura)
css/style.css               tema escuro/claro, layout, gavetas mobile
js/core/                    lógica pura, sem DOM — testável
  color.js                  cor, paletas GPL/JSON, 20 presets de estilo
  quantize.js               median cut + refinamento k-means
  dither.js                 Floyd–Steinberg, Bayer, Atkinson + foto→pixel
  floodfill.js              balde de tinta
  draw.js                   linha/retângulo/elipse/pincel/simetria
  project.js                modelo, camadas/frames, serialização
  history.js                undo/redo por patches
  spritesheet.js            layout + metadados
  gif.js                    encoder GIF89a (LZW) próprio
js/ui/
  editor.js                 UI completa (ferramentas, painéis, timeline…)
  storage.js                autosave IndexedDB + config de IA local
  ai.js                     provedor OpenAI-compatible (fetch real)
js/workers/convert.worker.js  foto→pixel fora da thread da UI
tests/core.test.js          node --test
```

## Modelo de dados

- **Camada é propriedade global; frame é tempo.** `project.layers` é a
  pilha compartilhada (índice 0 = fundo). Cada frame guarda os pixels de
  cada camada em `frame.cells[layerId]`.
- Pixel = `'#rrggbb'` ou `null` (transparente) num array
  `width*height`. **Os buffers são a fonte da verdade; o canvas é só
  visualização** — nunca lemos pixel de volta do canvas (alpha
  premultiplicado corromperia semitransparência).
- IDs estáveis (`layer-…`, `frame-…`), nunca índice como identidade.
- Opacidade é da camada e do pincel; alpha por pixel não existe na
  Fase 1 (transparência binária, como GIF). Na foto→pixel o alpha é
  binarizado por limiar configurável (`alphaThreshold`, padrão 128).
- JSON nativo com `app` + `version: 1`; a desserialização valida e
  normaliza (campos faltantes ganham padrão, cores inválidas viram
  transparente). Migrações futuras entram em `deserializeProject`.

## Undo/redo

- Traço de desenho = **uma entrada** de patch
  `{frameId, layerId, rect, before, after}` só do retângulo afetado
  (`js/core/history.js`).
- Operações estruturais (camada/frame/foto aplicada) usam snapshot JSON
  na mesma pilha — são raras e o custo é aceitável.
- Limite por bytes estimados (32 MiB), descartando as entradas antigas.

## Render e entrada

- `requestAnimationFrame` com dirty flag; só redesenha quando algo muda.
- Onion skin com cache por versão do projeto.
- Zoom inteiro preferencial, `imageSmoothingEnabled=false`,
  `devicePixelRatio` aplicado na resolução do canvas.
- Pointer Events + `touch-action:none` + `setPointerCapture`;
  interpolação entre eventos (traço rápido sem buraco); **segundo dedo
  cancela e reverte o traço** e vira pinça de zoom; `pointercancel`
  também reverte.
- Opacidade do pincel não acumula no mesmo traço (conjunto de pixels
  já carimbados por traço).
- Formas rasterizadas por Bresenham/matemática de elipse, sem
  antialias, com prévia antes de confirmar.

## Foto → pixel

1. A imagem é **reduzida à resolução final antes** de quantizar
   (canvas 2D), então a quantização trabalha em poucos milhares de
   pixels mesmo vindo de foto de 12 MP.
2. Quantização median cut com refinamento k-means ponderado por
   histograma (`refine` configurável, `0` = clássico).
3. Dithering Floyd–Steinberg, Bayer 4×4 (spread calibrado pela
   densidade da paleta), Atkinson ou nenhum.
4. Roda em **Web Worker** com fallback para a thread principal.

## Exportações

- PNG e spritesheet via canvas (só escrita). Spritesheet limitado a
  4096×4096 com mensagem clara acima disso; metadados JSON com
  posições/durações; nomes de frame duplicados são rejeitados.
- GIF89a com encoder LZW próprio, paleta global ≤255 cores +
  transparente, quantização automática se passar, loop NETSCAPE2.0.
- WebM só aparece se `MediaRecorder.isTypeSupported` confirmar.

## IA

Provedor modular OpenAI-compatible: `POST {endpoint}/images/generations`
com `Authorization: Bearer <chave>`, resposta `b64_json` ou `url`.
Endpoint/modelo/chave ficam só no `localStorage` do aparelho. Sem
configuração completa, o botão fica desabilitado com o motivo —
**nenhuma geração é simulada**. A imagem retornada entra pelo pipeline
foto→pixel como nova camada.

## Autosave

IndexedDB (projeto grande estoura o localStorage), fallback para
localStorage, salvamento em `visibilitychange` (app indo para segundo
plano) e `navigator.storage.persist()` quando disponível. Ao reabrir, a
tela inicial oferece continuar o projeto salvo.

## Limitações honestas da Fase 1

- Pixels como strings hex: simples e corretos, mas mais pesados que
  `Uint8ClampedArray` — projetos enormes (1024×1024 × muitos frames)
  vão pesar na memória e no JSON. Cels são alocados por camada×frame
  ao criar a estrutura (não sob demanda ainda).
- Sem alpha por pixel, sem modos de mesclagem, sem camadas de ajuste.
- Cinematic é prévia de parallax + câmera, não timeline de vídeo.
- Conversão de foto usa a redução do canvas do navegador (qualidade
  varia por aparelho).

## Recomendações do Claude — adotado / adaptado / recusado

As diretrizes abaixo vieram do Claude (a pedido do Kaleb), incluindo
revisão isolada de um ZIP de código dele por outro agente (testes dele
8/8 em sandbox). **Nenhum código do ZIP foi copiado**: o ZIP não trazia
licença, então não presumimos MIT dele. Implementamos com código nosso,
adotando as recomendações e correções, com testes nossos cobrindo cada
ponto. Arquivos de algoritmo têm cabeçalho de proveniência.

| Recomendação | Decisão | Como ficou |
|---|---|---|
| Arquitetura em camadas core/algo/tools/render/input/io/workers/ai/ui | **Adaptado** | Mantivemos a estrutura já iniciada (`js/core` puro + `js/ui` + `js/workers`), equivalente em separação; refatorar só por estética atrasaria a entrega. |
| Camada global, frame = tempo, cel layerId:frameId | **Adotado** | `layers` compartilhadas + `frame.cells[layerId]`; IDs estáveis. |
| Cel em `Uint8ClampedArray`, alocar sob demanda | **Adaptado/adiado** | Buffers hex|null são a fonte da verdade (canvas nunca é storage). Trocar o formato é otimização futura registrada nas limitações. |
| Mutação emitindo `{celKey, rect}` / event bus | **Adaptado** | Dirty flag + contador de versão invalidando caches; sem bus formal na Fase 1. |
| Undo por patches/tiles, um traço = uma entrada, limite por bytes | **Adotado** | Patch por retângulo afetado + snapshot só p/ estrutural; limite 32 MiB. Tiles 32×32 não foram necessários. |
| Canvases separados (composto/prévia/overlay), rAF + dirty | **Adaptado** | Um canvas com rAF + dirty flag e prévia de forma desenhada no mesmo passe; cache de onion skin adotado. |
| Rasterização sem antialias, interpolar ponteiro, pincel sem acumular | **Adotado** | Bresenham/elipse matemática, interpolação por linha, conjunto de carimbos por traço. |
| Median cut falha com cor dominante 90% → k-means no histograma, `refine:0` desliga | **Adotado + corrigido** | K-means ponderado + re-semeadura de centroide duplicado pelo ponto mais distante (sem isso, minoritárias fundiam num centro só — nosso teste pegou). `refine` exposto na UI da foto; testes dos dois casos (dominante variada e dominante exata). |
| Reduzir foto antes de quantizar; Worker | **Adotado** | Redução no canvas à resolução final + Web Worker com fallback. |
| Touch: `touch-action:none`, capture, 2º dedo cancela/reverte, `pointercancel` | **Adotado** | Implementado exatamente assim; pinça faz zoom inteiro. |
| Autosave IndexedDB + `visibilitychange` + `storage.persist()` | **Adotado** | Com fallback localStorage. |
| Spritesheet máx. 4096×4096; nada de canvas por cel | **Adotado** | Limite com mensagem; miniaturas são canvas pequenos temporários por frame, não por cel. |
| GIF LZW próprio, transparência binária, ≤256 cores; WebM só se suportado | **Adotado** | Encoder nosso validado decodificando o arquivo gerado; botão WebM condicional. |
| Flood fill tol=0 em transparente com RGB lixo (bug do ZIP) | **Corrigido por desenho** | Nosso modelo não tem RGB em transparente (`null`), então a região transparente preenche inteira; teste cobre. Validações de dimensão/cor adicionadas com erros claros. |
| Bayer com spread padrão erra a média (cinza 64 → 47,8) | **Corrigido** | Spread calibrado pela densidade da paleta + normalização `(v+0,5)/16`; teste de média em 64/128/192. |
| Atkinson escurece | **Documentado** | Aviso na aba Foto e aqui: é característica do algoritmo (difunde 6/8 do erro). |
| Validações (dimensões, cor, refine negativo/fracionário, nomes duplicados) | **Adotado** | Erros claros + testes. `byteOffset` desalinhado não se aplica (não usamos views sobre buffer externo). |
| Paleta sem perda ordenada por frequência; dedupe pós-refine; alpha binarizado documentado | **Adotado** | Ordenação por frequência, dedupe de centros, `alphaThreshold` + aviso na UI. |
| Módulos do ZIP: quantize/dither/floodfill/spritesheet adaptar, testes como base | **Adaptado** | Implementação nossa incorporando as correções acima; testes nossos (18) cobrem cada correção. |
| demo/bench/package.json do ZIP | **Recusado** | Não se aplica ao nosso repo. |

Código do ZIP em revisão isolada já concluída; integração de trechos
dele, se um dia acontecer, será rodada própria com licença resolvida e
registro de origem aqui.

## Rodada 0.2.0 — três motores

AI Generation (`js/core/ai.js`: Pollinations padrão sem chave, custom
OpenAI-compatível, local-onnx não conectado com erro claro) → Pixel
Processing (`js/core/processing.js`: pipeline puro por etapas, presets,
Sobel/componentes/grade/ramps) → Editor (`js/ui/editor.js` + aba Studio)
→ Animation (timeline + `js/core/animation-assist.js` procedural
rotulado). Consistência em `js/core/consistency.js` (referências salvas
em `project.references[]`, validação numérica). Grupos de camadas são
rótulos com visibilidade/opacidade no composite. Detalhes e limitações
por fase em `docs/DEV-REPORT.md`.

## Rodada 0.3.0 — cinematic, tilemap, GIF, PRO Tools, performance

Módulos novos puros em `js/core/` (cinematic, tilemap, engine-presets,
batch, library, gif-decode, gif-import) com UI montável em `js/ui/`
(cinematic, tilemap, protools, gif-import), integrados por abas no
editor sem duplicar o motor. Filme (`project.film`) e tilemap
(`project.tilemap`) são campos aditivos do projeto: antigo abre com
null e ganha padrão ao abrir a aba; novo salva/reabre os dois.

Decisões conferidas com o Claude (retorno parcial, limite gratuito
cortou antes do ZIP — continuação pendente dele): zoom de câmera
geométrico com centro interpolado em 1/zoom (ponto fixo sem deriva),
transição de entrada sobrepondo o fim da anterior e encurtando o
total com grampo, easings in/out/hold, busca binária de keyframes,
fusão 2D de retângulos de colisão, tilemap JSON sem perda rejeitando
corrompido. **Implementação e testes são nossos** (código dele ficou
no sandbox dele, nada copiado). MediaRecorder/WebM ele não testou;
nosso export avisa quando o navegador não suporta.

Performance: formato salvo continua hex|null; o tipado ficou interno
ao composite (parse cacheado, acumulador premultiplicado Float64,
cache por fingerprint de conteúdo). Benchmark em `benchmarks/`.

## Rodada 0.4.0 — sistema de cores

Três módulos, mesma regra de sempre: matemática no núcleo puro, DOM só
na UI.

- `js/core/color.js` (ampliado): parse/format com alpha
  (`parseColor`/`formatHex`, `#rrggbbaa`), conversões HSV/HSL,
  `colorRamp` com hue shifting (luz puxa para o amarelo 60°, sombra
  para o azul-violeta 255°, máx. 20° nas pontas; difere do
  `colorRamp` antigo de `transform.js`, que segue para o
  shadeBuffer), `harmonies`, `mixColors`/`gradientStops`, contraste
  WCAG (`relativeLuminance`/`contrastRatio`) e
  `simulateColorBlindness` (matrizes de dicromacia de Machado et al.
  aplicadas direto em sRGB — simplificação assumida e documentada no
  código). `normalizeHex` continua devolvendo `#rrggbb` sem alpha por
  compatibilidade: chamadores existentes (paleta do projeto,
  shadeBuffer, cinematic, library) passam o resultado para `hexToRgb`;
  alpha vive no par `parseColor`/`formatHex`.
- `js/core/color-names.js`: as 148 cores nomeadas do CSS Color
  Module Level 4, cada uma `{ name, pt, hex }` (nome CSS em inglês +
  nome em português). Hex repetido é da especificação (aqua = ciano,
  fuchsia = magenta, gray/grey); nomes são únicos.
  `searchNamedColors` busca nos dois idiomas sem exigir acento;
  `nearestNamedColor` nomeia a cor atual ("vara-dourada · perto de
  #daa520").
- `js/core/palettes.js`: 58 paletas prontas
  `{ id, name, category, colors }` em 11 categorias
  (`PALETTE_CATEGORIES`: consoles retrô, comunidade pixel art,
  natureza, tons de pele, metais, neon, pastel, terra e fogo, doces,
  monocromáticas, diversas), além dos 20 presets de estilo que já
  existiam em `color.js`. Paletas famosas levam o nome real (PICO-8,
  Sweetie-16, Endesga-32, DB16, Resurrect 64 resumida, Game Boy, NES,
  C64, ZX Spectrum, MSX, VGA); as demais são seleções próprias.
  `searchPalettes` filtra por texto/categoria.
- `js/ui/color-panel.js`: monta a aba Cor (estrutura em `index.html`,
  `#color-panel-root`) — seletor HSV + sliders RGB/alpha, biblioteca
  nomeada, paletas, favoritos/recentes (`localStorage`:
  `pixelforge:fav-colors` / `pixelforge:fav-palettes`) e ferramentas
  (rampa, harmonias, misturador, contraste, daltonismo). Toda a
  matemática vem do núcleo; aqui só há UI e adaptadores de escala
  detectados uma vez com cores conhecidas.

Contrato com o editor: `mountColorPanel(root, api)`, onde `api` expõe
`getPrimary`/`setPrimary`, `getSecondary`/`setSecondary`, `swap`,
`getPalette`/`setPalette` e `addToPalette`. A cor atual pode ser
`#rrggbbaa`: o alpha vai para pincel/balde/dithering pelo estado do
editor, e o conta-gotas devolve o alpha do pixel. Clique num swatch
aplica como atual; clique direito manda para a anterior/secundária.
Aplicar uma paleta pronta substitui a paleta do projeto via
`setPalette` (o projeto salvo não ganha campo novo nesta rodada).

## Rodada 0.5.0 — exportação de vídeo (continuação da consulta ao Claude)

Em 01/01/2027 às 20:05, com o limite gratuito liberado, a conversa
"PixelForge Studio: Cinematic e tilemap" foi retomada e o Claude
entregou `pixelforge-spikes.zip` (camera/compose/tilemap/gif/webm +
testes). Conferido por nós em sandbox isolado: **11/11 testes dele
passaram**. Ele declarou que **não testou MediaRecorder no navegador**
(ambiente sem browser/WebCodecs) — o ZIP traz saídas `.webm` de um
teste em Chrome, mas o teste de verdade foi feito por nós (abaixo).
**Nenhum código dele foi copiado** (sem licença); ideias adotadas com
implementação e testes nossos:

| Ideia dele | O que fizemos |
|---|---|
| WebCodecs offline como rota principal, MediaRecorder fallback | `js/ui/video-export.js` + muxer EBML nosso `js/core/webm.js` (Duration+Cues); botões no editor e no Cinematic, só com VideoEncoder presente |
| WebM do MediaRecorder sem Duration/seek | `patchWebMDuration`: sobrescreve no lugar ou insere no Info quando não há SeekHead/Cues; senão devolve o original com motivo |
| Nunca guardar todos os frames; gerar→codificar→descartar | loop offline um frame por vez, fila do encoder limitada (≤8), `framesMemoryBytes` para estimar |
| Teto de canvas do iOS ~16,7M px | `js/core/export-guard.js`: clamp de escala GIF/WebM com aviso na UI |
| Wake Lock na exportação; aba em 2º plano para timers | `acquireWakeLock` nas rotas em tempo real e offline |
| Delays de GIF somando a duração certa | `distributeDelayCs` (erro acumulado) no encoder |
| Tile flip flags/autotile, deadzone/lookahead | **não adotado nesta rodada**: tilemap/câmera atuais já cobrem o uso; fica para fase própria com UI |

Armadilhas registradas (dele, conferidas): captureStream/MediaRecorder
é tempo real e perde frame com a aba travada; mimeType/codec varia por
navegador (sempre `isTypeSupported`/`isConfigSupported` + fallback);
compor na resolução lógica e ampliar só na saída; muxer acumulando
chunks copia tudo ao concatenar (vídeos grandes pedem Blob por partes —
nosso muxer monta um Uint8Array único, limitação conhecida para filmes
longos); preview pula frame pelo relógio, exportação nunca; partículas
como função de (seed, t) para scrubbing bater com a exportação (já era
assim no cinematic).

Teste real nosso em Chromium headless (2027-01-01): offline VP9
160×90, 60 frames a 30fps em ~148ms, arquivo de 2.212 bytes com
duração 2,000s no ffprobe e decode limpo no ffmpeg; MediaRecorder
VP9 real de 1s saiu sem Duration, o patch inseriu e o ffprobe leu
1,000s. No S21 FE do Kaleb ainda não foi testado.
