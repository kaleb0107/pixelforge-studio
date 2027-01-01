# PixelForge Studio

Estúdio **open source** de pixel art e animação que roda no navegador —
feito para funcionar bem no celular, sem conta, sem servidor e sem
dependências. Interface em português.

## Como rodar

Não precisa instalar nada. Sirva a pasta com qualquer servidor estático:

```bash
cd pixelforge-studio
python3 -m http.server 8765
# abra http://localhost:8765
```

(No celular, sirva na rede local e abra o IP do computador, ou hospede a
pasta em qualquer hospedagem estática — é só HTML/CSS/JS.)

Testes da lógica pura (Node ≥ 18, sem instalar pacotes):

```bash
node --test "tests/*.test.js"
```

## O que funciona de verdade (0.5.0)

- **4 modalidades** com presets reais: Game Asset (64×64), Animation
  (48×48, 4 frames), Cinematic (256×144 + Cinematic Studio completo),
  Free Canvas (128×128) e tamanho personalizado.
- **Editor**: pincel, borracha, pincel de dithering (duas cores), linha,
  retângulo/elipse (contorno e preenchido), balde, conta-gotas, seleção
  com mover, mover tela; tamanho e opacidade de pincel (sem acumular no
  mesmo traço), simetria horizontal/vertical, grade, zoom inteiro, pan,
  pinça para zoom (segundo dedo cancela o traço, não risca), atalhos de
  teclado, desfazer/refazer por patches.
- **Camadas compartilhadas entre frames**: criar, excluir, duplicar,
  renomear, ocultar, bloquear, opacidade, reordenar, mesclar para baixo.
- **Animação**: frames adicionar/duplicar/excluir/reordenar, onion skin
  (anterior vermelho, próximo azul), play/pause, loop, FPS e duração por
  frame, miniaturas.
- **20 estilos** com paleta própria e configuração (tamanho sugerido,
  dithering, pincel): 8-bit Classic, 16-bit Retro RPG, 32-bit Detailed,
  HD, JRPG, Medieval Fantasy, Dark Fantasy, Cyberpunk, Sci-fi, Cozy,
  Pixel Horror, Isometric, Top-down RPG, Platformer, Tactical RPG,
  SNES-inspired, GBA-inspired, Arcade, Cinematic, Realistic.
  Cor personalizada, histórico de cores, paleta GPL/JSON (importar/exportar).
- **Todas as cores (aba Cor)**: seletor HSV (quadrado saturação/valor +
  matiz) com sliders RGB e **alpha de verdade** (`#rrggbbaa` no pincel,
  balde, dithering e conta-gotas), hex/HSL, cor atual × anterior,
  **148 cores nomeadas** (nome em português e inglês, busca sem acento),
  **58 paletas prontas em 11 categorias** (consoles retrô, comunidade
  pixel art, natureza, tons de pele, metais, neon, pastel…), favoritos
  e recentes salvos no aparelho, rampas com hue shifting, harmonias,
  misturador/gradiente, contraste WCAG e simulação de daltonismo
  (protan/deutan/tritan).
- **Foto → pixel real**: importar imagem, resolução final, número de cores
  com quantização median cut + refinamento k-means, dithering
  Floyd–Steinberg / Bayer / Atkinson / nenhum, contraste, saturação,
  contorno de bordas, usar paleta do estilo; roda em Web Worker.
- **Projeto**: novo, salvar/abrir JSON nativo (camadas + frames + paleta +
  config), autosave em IndexedDB com recuperação ao reabrir.
- **Exportações reais**: PNG com escala; spritesheet PNG + JSON de
  metadados (colunas, espaçamento, borda, escala configuráveis); GIF
  animado com encoder próprio (GIF89a + LZW, transparência, loop); WebM
  via MediaRecorder quando o navegador confirma suporte.
- **IA real sem chave por padrão**: Pollinations Classic gratuito
  (logo no canto e limite ~1 imagem/45s avisados na tela, recorte de
  borda ligável, variações por seed, erro 402 com espera honesta).
  Provedor personalizado OpenAI-compatível opcional (chave só no
  aparelho); modelo local/ONNX marcado não conectado — **sem IA
  simulada**. A imagem gerada passa pelo pipeline de processamento e
  vira camada editável.
- **Pixel Processing Engine**: pipeline por etapas ligáveis (grade,
  remoção de fundo, alpha, ajustes, quantização, dithering com
  intensidade, artefatos, contorno), presets 8/16/32/HD + personalizado,
  comparador original × processado.
- **Editor completo**: laço, pattern brush, outline, shading, grupos de
  camadas, transformações de seleção/canvas, aba Studio.
- **Personagem/referência**: paleta vinculada, seed base, validação
  numérica de consistência (mede, não promete identidade perfeita).
- **Animação assistida procedural** (rotulada, não é IA): idle/walk/run/
  jump/fall/attack/hit/death + validação de frames.
- **Responsivo**: painéis laterais no desktop; gavetas + barra inferior
  no celular, desenho por toque (Pointer Events).
- **Tema escuro (padrão) e claro.**

## O que NÃO é (fases futuras, sem botão fingindo)

- Timeline de vídeo/cinematic completa (a prévia de parallax + câmera é
  o que existe; edição de vídeo é fase futura).
- Modelo de IA local embutido (ONNX) — provedor gratuito/personalizado já funciona.
- Tilemap, plugins, colaboração em tempo real, conta/nuvem.
- Pincéis texturizados, camadas de ajuste, modos de mesclagem além de
  opacidade normal.

Veja `docs/DEV-REPORT.md` para o estado por fase, `docs/ARCHITECTURE.md`
para modelo de dados/decisões/limitações e `docs/RESEARCH.md` para a
pesquisa técnica.

## Licença

MIT — veja `LICENSE`. Escolhida por ser curta, permissiva e compatível
com uso comercial e com a maioria das licenças de ferramentas de arte;
quem usar o PixelForge pode fechar o próprio jogo/asset sem medo.

## Novidades 0.5.0

- **Exportar WebM offline (rápido)**: codifica frame a frame com
  WebCodecs — não precisa esperar o tempo do filme, não perde frame
  se a aba travar e o arquivo sai com duração/seek certos. No editor
  de animação e no Cinematic (sem áudio; com áudio continua o WebM
  em tempo real). Só aparece em navegador com suporte de verdade.
- WebM em tempo real com duração consertada, tela mantida acesa
  durante a exportação, escala de GIF/WebM reduzida automaticamente
  com aviso quando passaria do teto de canvas do celular, e GIF sem
  acelerar (delays somam a duração certa).

## Novidades 0.4.0

- **Sistema de cores completo** (aba Cor redesenhada): seletor HSV +
  RGB + alpha, com a cor atual podendo ser translúcida de verdade
  (`#rrggbbaa`) — pincel, balde e dithering respeitam e o conta-gotas
  (I) pega o alpha do pixel. Cor atual × anterior com troca (X),
  clique direito num swatch manda a cor para "anterior", nome da cor
  mais próxima e hex copiável.
- **148 cores nomeadas** (as cores CSS padrão, com nome em português e
  em inglês), pesquisáveis sem precisar de acento, com favoritar e
  copiar hex em cada uma.
- **58 paletas prontas em 11 categorias** — consoles retrô (Game Boy,
  NES, C64, ZX Spectrum, MSX, VGA), comunidade pixel art (PICO-8,
  Sweetie-16, Endesga-32, DB16, Resurrect 64 resumida), natureza, tons
  de pele, metais, neon, pastel, terra e fogo, doces, monocromáticas e
  diversas — com busca, filtro por categoria, favoritas e aplicar como
  paleta do projeto. Favoritos e recentes ficam salvos no aparelho.
- **Ferramentas de cor**: rampa da cor atual com hue shifting (sombra
  esfria, luz esquenta) e adicionar a rampa à paleta, harmonias
  (complementar, análoga, tríade, tétrade, monocromática),
  misturador com gradiente entre duas cores, contraste WCAG com
  veredito AA/AAA (ignora alpha, avisado na tela) e simulação de
  daltonismo protan/deutan/tritan da cor e da paleta do projeto.

## Novidades 0.3.0

- **Cinematic Studio de verdade** (aba Cine): timeline de cenas com
  duração, camadas fundo/personagem/overlay com parallax, câmera
  pan/zoom com keyframes (zoom geométrico, ponto fixo sem deriva),
  transições fade sobrepostas/corte, legenda por cena, partículas
  chuva/neve/poeira determinísticas, formatos 16:9, 9:16 e 1:1,
  preview com play/loop, áudio importado sincronizado no preview e
  exportação WebM (com áudio quando o navegador permite; aviso honesto
  quando não), GIF e sequência PNG. O filme salva dentro do projeto.
- **Tilemap + presets de engine** (aba Mapa): fatiar tileset, pintar
  mapa em camadas, colisão por tile com fusão de retângulos, exportar
  mapa JSON + tileset PNG e importar de volta; presets Godot
  (.tres SpriteFrames + .tscn), Unity, GameMaker e Defold com
  hitbox/pivô/origem configuráveis (Unity/GameMaker/Defold são
  JSON/manifesto para importador, dito na tela).
- **Importar GIF animado** (aba Foto): decoder GIF próprio (LZW,
  paletas, transparência, disposal, interlace, loop). Cada frame vira
  frame do projeto com a duração original, editável e reexportável.
  Modo preservar (pixels/paleta originais, redução por grade exata) ou
  converter com **paleta compartilhada** entre todos os frames;
  amostragem/limite de frames com aviso.
- **PRO Tools gratuitos** (aba Pro): processamento em lote com fila e
  progresso, biblioteca de assets local (sprite/paleta/personagem/
  preset, teto honesto de 5 MB) e presets profissionais. Sem paywall.
- **Blend modes e alpha por pixel**: normal/multiply/screen/overlay
  por camada, `#rrggbbaa` compondo corretamente; projeto antigo migra.
- **Performance medida**: composite 3,6–5,9× mais rápido frio e
  11–14× repetido (cache), deserialize 4,2× — números e ressalvas em
  `benchmarks/results-0.3.0.json` e `docs/DEV-REPORT.md`.
