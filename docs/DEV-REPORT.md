# Relatório de desenvolvimento — PixelForge Studio

Atualizado a cada fase. Regra do projeto: nada é declarado concluído sem
ter sido executado e testado; limitação é escrita, não escondida.

## 0.2.0 — Sistema híbrido (2027-01-01)

Ordem do Kaleb: seguir sempre as fases, publicar em link atualizável a
cada fase e não perguntar se quer seguir. Publicação/link é cuidada fora
deste repo; aqui fica o código testado de cada fase.

### Fase híbrida 1 — Pixel Processing Engine ✅
`js/core/processing.js` puro/testável: pipeline por etapas ligáveis
(análise/transparência → grade/resize nearest/área → remoção de fundo por
flood das bordas + alpha masking → contraste/saturação/sombras →
quantização median cut + refinamento k-means / trava de paleta →
dithering Floyd/Bayer/Atkinson com intensidade → redução de artefatos por
componentes conectados → contorno externo com espessura). Sobel,
estimativa/recuperação de grade, extração de paleta, substituição de cor
e rampas de cor incluídos. Presets 8/16/32/HD realmente diferentes.
Experimento visual + métricas em `docs/research-assets/comparison-fase2.png`
e `metrics-fase2.json` (grade ×8 recuperada com confiança 0,871).
Limitações: intensidade de dither <1 gera cores fora da paleta (mistura
pedida); grade pressupõe célula quadrada alinhada; remoção de fundo
pressupõe fundo razoavelmente uniforme nas bordas; contorno não expande
o canvas.

### Fase híbrida 2 — Integração ao editor ✅
Aba Foto virou pipeline com presets + personalizado salvo, toggles de
etapas, prévia em Worker antes de aplicar e comparador original ×
processado com slider (original nunca destruído). Editor completado:
laço com máscara, pattern brush (5 padrões), outline, shading escurecer/
clarear, espelhar, girar seleção, copiar/colar, escalar seleção, recortar
e redimensionar canvas, grupos de camadas (modelo + UI + migração),
topo mobile compactado. Aba Studio reúne transformações/grupos/
referência/animação assistida.

### Fase híbrida 3 — AI Generation com provedor real ✅
Pollinations Classic gratuito sem chave é o padrão (modelo sana, área
máx. ~768×768, ~1 imagem/45s por IP, HTTP 402 com Retry-After mostrado
honestamente, logo no canto avisado na UI com recorte de borda ligável).
Variações por seed, um clique por geração, sem loop. Provedor
personalizado OpenAI-compatível mantido; local/ONNX marcado não conectado
sem fingir. **Teste real executado**: 1 geração (cavaleiro, 512×512,
seed 42) HTTP 200 em 5,8s; logo confirmado no canto; processado para
64×64/16 cores (25.883 → 16 cores) em `docs/research-assets/ai-*.png` +
`ai-metrics.json`. Limitação honesta: o modelo ignorou "pixel art" e
entregou render semi-realista — quem transforma em sprite é o
processamento; qualidade depende de prompt/modelo.

### Fase híbrida 4 — Consistência/referências ✅ (medição, não promessa)
Personagem com imagem principal, paleta vinculada, notas, seed base,
variações e histórico salvos no projeto (`references[]`, migração de
projeto antigo). Gerar a partir da referência usa descrição+notas+paleta
no prompt e seed base; validação compara silhueta (IoU), paleta,
centroide e tamanho com números na tela. Sem LoRA/IP-Adapter/img2img,
identidade perfeita NÃO é garantida — o sistema mede e ajuda a descartar
candidato ruim.

### Fase híbrida 5 — Animation Engine assistida ✅ (procedural rotulado)
Timeline da Fase 1 + geração procedural real a partir de um sprite:
idle, walk, run, jump, fall, attack, hit, death por transformações
parametrizadas (bob/squash, deslocamento+balanço+cisalhamento, arco,
avanço/retorno, recuo+flash, rotação até deitar), rotulada na UI como
procedural, não IA. Validação de frames (dimensões, deriva de paleta,
centroides, vazios, duplicados) com relatório. Limitação: move o corpo
como bloco, membros não articulam — ponto de partida editável.

### Fase híbrida 6 — Integração dos motores ✅
Fluxo prompt/foto → IA → processamento → editor → animação →
spritesheet/GIF/PNG/WebM funcionando na UI; projeto salva/reabre
camadas, grupos, frames, paleta, referências e metadados.

### Fase híbrida 7 — Ponta a ponta ✅ (automatizável)
`tests/e2e.test.js` cobre o fluxo completo com fetch mockado (para não
gastar o rate limit; a geração real já foi testada 1×). Suíte total:
**71/71** (`npm test`), incluindo os 14 testes obrigatórios na medida do
automatizável (foto, transparência, quantização, dithering, resize,
paleta, sprite, layers/grupos, undo/redo, GIF, spritesheet, animação,
recuperação; PNG é canvas/UI, coberto no teste de UI headless).
UI dirigida em Chromium headless: 39/39 checks com eventos de ponteiro
reais, console limpo. Prints fase2 em
`workspace/goals/pixelforge-studio-pixel-art-open-source/files/`.

## 0.3.0 — Cinematic, tilemap/presets, GIF, PRO Tools, performance

### Cinematic Studio ✅
Timeline de cenas (duração, duplicar/reordenar), camadas
fundo/personagem/overlay com parallax e keyframes, câmera pan/zoom
com keyframes, fade sobreposto/corte, legenda, partículas
chuva/neve/poeira determinísticas por seed, 16:9/9:16/1:1, preview
play/pause/loop, áudio importado sincronizado no preview e misturado
no WebM quando o navegador permite (senão aviso honesto na UI),
export GIF (≤320px/12fps, teto 600 frames) e sequência PNG
(manifesto + PNGs numerados, teto 240). Filme salva no projeto com
migração. Limite: WebM é tempo real (MediaRecorder) e suporte varia.

### Tilemap + presets de engine ✅
Fatiar tileset (margin/spacing), pintar mapa em camadas
(pintar/borracha/balde), colisão por tile com fusão gulosa 2D
(bloco 10×8 = 1 retângulo), mapa JSON + tileset PNG ida-e-volta,
formato atual rejeita corrompido/truncado com erro claro (legado
segue leniente). Presets: Godot .tres SpriteFrames + .tscn com
CollisionShape2D, Unity/GameMaker JSON, Defold manifesto+JSON —
hitbox/pivô/origem configuráveis, nomes escapados, tudo parseável em
teste. Honestidade: Unity/GameMaker/Defold precisam de importador.

### Importação de GIF animado ✅ (pedido do Kaleb nesta fase)
Decoder próprio: 87a/89a, paleta global/local, LZW completo,
transparência, disposal 0–3, interlace, loop NETSCAPE, limites com
erro/truncamento sinalizado. Validado contra GIF do Pillow pixel a
pixel (pegou off-by-one de largura LZW, corrigido). Aplicar vira
animação editável com durações originais; preservar pixels/paleta
(redução por grade exata quando detectada) ou converter com paleta
compartilhada entre frames; amostragem soma durações e avisa o corte.

### PRO Tools ✅
Batch com fila/concorrência/progresso/cancelamento/erro isolado sobre
o pipeline real; biblioteca local sprite/paleta/personagem/preset
(localStorage, teto 5 MB com erro sem alterar nada, import/export
JSON); presets profissionais aplicáveis e preset do usuário. Grátis.

### Performance/blend/alpha ✅ (benchmark publicado)
`benchmarks/bench.mjs` + `results-0.3.0.json` (mediana, VM
compartilhada — não tocados oscilaram 0,89–1,61×): composite
128 frio 238→67 ms (3,6×), repetido 247→22 ms (11,3×), 256 frio
546→93 ms (5,9×), repetido 594→42 ms (14×), deserialize 351→83 ms
(4,2×). Formato salvo não mudou (hex|null); tipado interno ao
composite + cache por fingerprint. Blend normal/multiply/screen/
overlay W3C premultiplicado, alpha por pixel `#rrggbbaa`, migração de
projeto antigo. Parciais: UI de cor sem alpha (conta-gotas pega RGB),
GIF binariza alpha, consistency/animation-assist ignoram translúcido.
Achado: GIF encode ~5,3 s (64×64×12 escala 2, >255 cores) é o maior
gargalo — frente própria futura.

### Claude nesta fase (parcial, pendente dele)
Retorno parcial: limite gratuito cortou antes do ZIP/explicação
final (libera 20:00, agente principal pede continuação). Ele
executou/testou 11/11 no ambiente dele: câmera (zoom geométrico,
centro em 1/zoom ponto fixo, easings, busca binária), timeline
(transição de entrada sobreposta encurtando total, grampo), blend,
parallax, tilemap JSON sem perda rejeitando corrupção, colisão
80 células→1 retângulo, GIF decodificado pelo Pillow incl. fronteira
LZW. MediaRecorder/WebM ele NÃO testou. Código ficou no sandbox
dele, sem ZIP: **nada copiado** — implementamos o nosso seguindo as
ideias, com testes equivalentes (ponto fixo, sobreposição/grampo,
fusão 80→1, corrupção rejeitada). Pendente dele: ZIP/código,
explicação final e teste de MediaRecorder.

### Testes 0.3.0
Suíte **161/161** (`npm test`), incluindo e2e novo (GIF→animação→GIF,
filme+tilemap no projeto, batch/biblioteca/presets). UI em Chromium
headless dirigido por CDP: home, desenho por ponteiro, abas
Cine/Mapa/Pro/Foto/Camadas montadas com botões/inputs reais, console
limpo; prints fase3 (desktop/mobile/editor/cinematic/tilemap) em
`workspace/goals/pixelforge-studio-pixel-art-open-source/files/`.
Teste real no S21 FE continua pendente do Kaleb no link publicado.

### Próxima fase (sem perguntar, ordem permanente)
Otimizar GIF encode (gargalo medido), alpha na UI de cor, avaliação
de modelo local ONNX no S21 FE com licença de pesos verificada antes
de qualquer download, e o que o retorno completo do Claude trouxer.

## 0.4.0 — Todas as cores (aba Cor redesenhada)

Versão menor nova, não patch: sistema de cores completo é feature
maior. (A pendência "alpha na UI de cor" da lista anterior fecha
aqui.)

### O que funciona ✅
- Seletor HSV (quadrado saturação/valor + faixa de matiz) sincronizado
  com sliders RGB e alpha, hex (`#rrggbb`/`#rrggbbaa`) e leitura HSL;
  cor atual × anterior com troca (X), clique direito em swatch manda
  para "anterior", nome da cor nomeada mais próxima, copiar hex.
- Alpha de verdade: cor atual translúcida pinta translúcido no
  pincel, balde e dithering (`#rrggbbaa`), e o conta-gotas (I) pega o
  alpha do pixel — fecha a parcial registrada na 0.3.0.
- **148 cores nomeadas** (CSS Color Level 4) com nome em português e
  inglês, busca nos dois idiomas sem exigir acento, favoritar e
  copiar hex por cor.
- **58 paletas prontas em 11 categorias** (consoles retrô 7,
  comunidade pixel art 5, natureza 12, tons de pele 5, metais 4, neon
  3, pastel 3, terra e fogo 5, doces 3, monocromáticas 6, diversas 5),
  com busca, filtro por categoria, favoritas e aplicar como paleta do
  projeto. Favoritos (cores e paletas) e recentes salvos no aparelho
  (`localStorage`).
- Ferramentas: rampa da cor atual com hue shifting (luz → amarelo,
  sombra → azul-violeta, até 20° nas pontas) com adicionar à paleta;
  harmonias complementar/análoga/tríade/tétrade/monocromática;
  misturador com gradiente entre duas cores; contraste WCAG com
  veredito AA/AAA e prévia; simulação de daltonismo
  protan/deutan/tritan da cor atual e da paleta do projeto.
- Núcleo puro novo/ampliado (`color.js`, `color-names.js`,
  `palettes.js`) + UI (`js/ui/color-panel.js`), zero dependências,
  nenhum campo novo no formato do projeto.

### Testes 0.4.0
Suíte **197/197** (`npm test`), incluindo `tests/colors.test.js`
(parse/format com alpha, conversões, rampa/hue shifting, harmonias,
mistura/gradiente, contraste, daltonismo, 148 nomeadas, 58 paletas/11
categorias e buscas). UI em Chromium headless servindo a pasta
localmente: aba Cor montada no desktop (1280×1080) e no mobile
(390×844, gaveta Cor), 148 cores e 58 paletas renderizadas, tema
escuro, **console limpo**; prints `pixelforge-cores-desktop.png` e
`pixelforge-cores-mobile.png` em
`workspace/goals/pixelforge-studio-pixel-art-open-source/files/`,
conferidos visualmente. Teste real no S21 FE segue pendente do Kaleb
no link publicado.

### Limitações honestas
- Contraste WCAG **ignora o alpha** das cores (a fórmula é de cores
  opacas) — avisado na própria UI; cor translúcida sobre fundo
  diferente muda o contraste real.
- Paleta **GPL não carrega alpha** (formato do GIMP é RGB); exportar
  GPL descarta a transparência das cores — JSON preserva.
- Daltonismo usa as matrizes de dicromacia de Machado, Oliveira &
  Fernandes (2009) de forma **simplificada, direto em sRGB** sem
  linearizar: serve para conferir legibilidade, não é modelo
  fisiológico exato.
- `normalizeHex` segue **sem alpha por compatibilidade** (chamadores
  antigos passam o resultado para `hexToRgb`); quem precisa de alpha
  usa `parseColor`/`formatHex`.
- Favoritos/recentes são do aparelho (localStorage), não viajam no
  JSON do projeto.

## 0.5.0 — Exportação de vídeo confiável

Continuação da consulta ao Claude (limite liberou 20:00 de
01/01/2027): ZIP de spikes recebido e conferido em sandbox (11/11),
seção de armadilhas entregue, MediaRecorder não testado por ele.
Integração com código/testes nossos (detalhe e tabela
adotado/recusado em `docs/ARCHITECTURE.md`): WebM offline via
WebCodecs com muxer EBML próprio (Duration+Cues), patch de Duration
do MediaRecorder, Wake Lock, teto de canvas do celular com clamp de
escala avisado, delays de GIF distribuídos.

### Testes 0.5.0
Suíte **205/205** (`npm test`), incluindo `tests/webm-export.test.js`
(estrutura EBML relida, Cues apontando pros clusters, patch nos três
caminhos, clamp, delays somando exato). Chromium headless real:
offline VP9 160×90/60 frames/2,0s e MediaRecorder+patch 1,0s,
ambos decodificados pelo ffmpeg. Limitações: offline sem áudio
(rota com áudio é o tempo real), muxer monta o arquivo inteiro em
memória (filme muito longo ainda pesa), Safari sem WebCodecs fica
no MediaRecorder/GIF, teste no S21 FE pendente.
