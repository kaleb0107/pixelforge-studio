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

### Próxima fase (sem perguntar, ordem permanente)
Cinematic de verdade (timeline de cenas/câmera/áudio/export vídeo),
tilemap + presets Godot/Unity/GameMaker, cel tipado p/ performance,
blend modes/alpha por pixel, e avaliação de modelo local ONNX no S21 FE
com licença de pesos verificada antes de qualquer download.
