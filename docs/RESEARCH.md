# PixelForge Studio — Pesquisa Técnica (Fase 1)

> Documento de pesquisa para o estúdio open source de pixel art/animação
> PixelForge Studio. Sem protótipo e sem IA simulada: tudo que é afirmado
> aqui como "verificado" foi de fato consultado ou executado; o resto está
> marcado como não verificado/não testado.

**Data da consulta:** 2027-01-01 · **Método:** API pública do GitHub
(`api.github.com/repos/OWNER/REPO`, `/license` e `/languages`), README via
API (somente leitura de texto), busca web para licenças de modelos, e um
experimento prático executado localmente (seção 5). **Nenhum repositório foi
clonado e nenhum modelo/dependência foi baixado.**

**Contexto do usuário que limita as escolhas:** só celular (S21 FE, Android),
sem PC e sem GPU dedicada. Logo, o núcleo do PixelForge precisa rodar no
navegador do celular; IA pesada, se existir, é provedor opcional/remoto ou
modelo pequeno em ONNX/WebGPU — nunca requisito para o editor funcionar.

---

## 1. Repositórios analisados (15)

Licença "confirmada via API" = campo `license.spdx_id` retornado pela API do
GitHub e conferido no endpoint `/license`. **12 de 15** tiveram licença
confirmada assim. **3 de 15 não têm licença detectável** (endpoint `/license`
retornou 404): `Zehong-Ma/PixelGen`, `RDSoria/pixel-llm` e
`keytech42/gen-pixelart`. Sem licença = todos os direitos reservados por
padrão: **não copiar código nem redistribuir**; só ler como referência de
ideia/arquitetura.

### 1.1 Tabela comparativa

| Repo | Stack (linguagem principal) | Licença (API) | Stars* | Último push* | O que é | Relevância p/ PixelForge |
|---|---|---|---|---|---|---|
| Orama-Interactive/Pixelorama | GDScript 91,8% (Godot) + GDShader | **MIT** ✅ | 11.660 | 2026-12-31 | Editor completo de pixel art/animação/tiles, desktop + web | Alta (referência de features/UX) |
| LibreSprite/LibreSprite | C++ 91,8% | **GPL-2.0** ✅ | 9.138 | 2026-12-25 | Fork do último commit GPLv2 do Aseprite | Alta como referência; **código incompatível com MIT** |
| piskelapp/piskel | TypeScript 84,9% | **Apache-2.0** ✅ | 13.138 | 2026-12-22 | Editor web clássico de sprites/GIF | Alta (modelo web/canvas) |
| allen-garvey/dithermark | JavaScript 58% + Vue 33% + GLSL 6,2% | **MIT** ✅ | 180 | 2026-12-28 | Playground web de dithering/quantização (WebGL) | Alta (algoritmos foto→pixel) |
| veritaware/Besprited | C++ 92% | **GPL-2.0** ✅ | 48 | 2026-12-31 | Fork do LibreSprite com extras (tilemap, APNG, MP4) | Média (referência); código GPL |
| Wilson-Cheng/SpriteForge | TypeScript 91,2% | **MIT** ✅ | 1 | 2026-06-25 | Animação 2D com rig de ossos no navegador, exporta Spine 4.1 JSON | Média-alta (rig/timeline web) |
| KamiC6238/ayanami | TypeScript 72,2% + Vue 24,4% | **GPL-3.0** ✅ | 175 | 2025-07-03 | Editor web de pixel art inspirado no Aseprite | Média (UX); **código GPL-3.0 incompatível com MIT** |
| vexlin/ditherto | TypeScript 68,8% | **MIT** ✅ | 2 | 2026-10-15 | Biblioteca TS de dithering p/ paleta fixa (browser/worker/Node + CLI) | Alta (biblioteca reaproveitável) |
| sedthh/pyxelate | Python (notebook 99,1%) | **MIT** ✅ | 1.721 | 2026-01-18 | Foto→pixel art em Python (scikit-learn), paleta + dithering + Sobel | Alta (algoritmo foto→pixel) |
| alanfrigo/pixel-studio | TypeScript 84,6% + Python 12% | **MIT** ✅ | 99 | 2026-12-11 | Estúdio IA local-first (Next.js + worker + SQLite), provedores via API | Alta (arquitetura de provedores/pipeline) |
| Zehong-Ma/PixelGen | Python 100% | **sem licença** ❌ (404) | 288 | 2026-05-12 | Pesquisa: difusão em pixel space c/ perda perceptual (676M–1,1B params) | Baixa p/ produto (pesquisa/GPU); só referência |
| RDSoria/pixel-llm | Python 61% + JS/CSS/HTML | **sem licença** ❌ (404) | 0 | 2026-02-10 | PoC: fine-tune de Llama 3.2 1B p/ gerar DSL BitPix 32×32 | Baixa (PoC, Apple Silicon/MLX) |
| sunil-2000/pixel-GIFfusion | Python 100% | **MIT** ✅ | 10 | 2023-05-17 | GIFs pixel art via LoRA em SD 2.1 + interpolação latente (Colab/GPU) | Baixa-média (conceito de morph) |
| hypersniper05/pixel-sprite-diffusion | Python 67,4% + HTML/JS | **MIT** ✅ | 0 | 2026-12-05 | Texto→sprite 16×16, 3 modelos ONNX no navegador (WebGPU/WASM) | **Alta (único caminho IA local viável)** |
| keytech42/gen-pixelart | Python 96,2% | **sem licença** ❌ (404) | 0 | 2026-04-13 | Estudo VAE vs VQ-VAE vs DDPM 16×16 (PyTorch/MLflow) | Baixa (aprendizado); só referência |

\* Stars e último push conforme retornado pela API em 2027-01-01; servem só
como sinal de atividade/maturidade, não de qualidade.

### 1.2 Notas por repositório

**Orama-Interactive/Pixelorama — MIT.** Editor maduro em Godot/GDScript
(desktop e web): sprites, tiles, animação, toolbox ampla. Arquitetura de jogo
(Godot) não é reaproveitável num app web TS, mas é a melhor referência de
*escopo de features* e de UX de editor completo (camadas, frames, onion skin,
exportação). Sendo MIT, trechos poderiam ser reutilizados com atribuição —
mas GDScript→TypeScript é reescrita, não cópia; tratar como referência.
Uso comercial/redistribuição: permitidos (MIT, manter aviso de copyright).

**LibreSprite/LibreSprite — GPL-2.0.** C++ nativo, fork do Aseprite GPLv2.
Referência máxima de comportamento de editor profissional (timeline, tags,
paletas, formatos `.ase`). **Não copiar código**: GPL-2.0 obriga a obra
derivada distribuída a ser GPL-2.0 com fonte — incompatível com um
PixelForge MIT. Ideias/UX/formatos de arquivo podem ser estudados e
reimplementados do zero (clean-room); o formato `.ase` em si pode ser lido
por implementação própria. Uso comercial do LibreSprite em si é permitido
pela GPL, mas redistribuir código derivado exige GPL + fonte.

**piskelapp/piskel — Apache-2.0.** O editor web clássico (canvas, GIF,
spritesheet). Prova de que editor de sprite completo roda no navegador há
mais de uma década. Apache-2.0 permite uso comercial e redistribuição com
atribuição + NOTICE e concessão de patentes; código Apache-2.0 pode entrar
num projeto MIT mantendo os avisos (o conjunto continua distribuível; ver
seção 6). Referência de arquitetura web e de simplicidade de UX mobile.

**allen-garvey/dithermark — MIT.** Playground interativo de dithering e
quantização no navegador, com aceleração WebGL (GLSL). Limitação conhecida
documentada no README: imagem numa única textura — acima de
`MAX_TEXTURE_SIZE` só um canto é processado (relevante p/ celular: limitar/
fatiar imagens grandes). Referência direta p/ o módulo foto→pixel e p/
shaders de dithering. MIT: reutilizável com atribuição.

**veritaware/Besprited — GPL-2.0.** Fork recente do LibreSprite (criado em
2026-01-25) com tilemap, tiling mode, RotSprite, APNG/WebP/MP4 (FFmpeg),
scripting JS e temas. Útil como lista de features modernas de editor desktop
e de formatos de exportação. Mesmo alerta do LibreSprite: **código GPL-2.0,
não copiar para base MIT**.

**Wilson-Cheng/SpriteForge — MIT.** Animação esqueletal 2D 100% local no
navegador (TypeScript + Canvas + WebGL2): rig de ossos pai/filho, keyframes
com easing/curvas, mesh com GPU skinning, autosave em `localStorage`,
exportação Spine 4.1 JSON + atlas. Projeto jovem (1 star, "early release"
segundo o próprio README) — não tratar como maduro, mas é a referência mais
próxima do que seria um módulo de rig/timeline web do PixelForge, e é MIT.

**KamiC6238/ayanami — GPL-3.0.** Editor web Vue 3 + TypeScript inspirado no
visual do Aseprite: lápis, borracha, balde, linha, círculo, quadrado,
undo/redo, export PNG/GIF, múltiplos frames. Bom estudo de UX/UI "pixel"
(inclusive componentes pixel-corners de terceiros). **GPL-3.0: não copiar
código para base MIT** (copyleft ainda mais forte, com cláusulas anti-
tivoização). Último push em 2025-07-03: atividade menor que os demais.

**vexlin/ditherto — MIT.** Biblioteca TypeScript de dithering para paleta
fixa, roda em browser/workers/Node, com CLI PNG e exemplos interativos.
Nove algoritmos centrais (Atkinson, Floyd–Steinberg, Sierra Lite, Stucki,
Bayer, Knoll, Halftone, Riemersma, nearest) + blue-noise opcional; paletas
prontas (Game Boy, CGA, RGB, grayscale 16). Atenção do próprio README: a
coleção expandida está no `main`/site, **não** no pacote npm 0.1.0 publicado.
Candidata real a dependência (MIT) ou a referência de implementação — a
decisão depende de auditar o código e fixar versão; não foi auditado linha a
linha nesta fase.

**sedthh/pyxelate — MIT.** "Super Pyxelate": foto→pixel art em Python sobre
scikit-learn (fit/transform, transferência de paleta entre imagens), com
dithering `none`/`naive`/`bayer`/`floyd`/`atkinson`, paletas retro prontas
(APPLE_II_HI, PICO-8 etc.) e parâmetro `sobel` (downsampling guiado por
gradiente — ou seja, edge-aware). É a referência algorítmica mais completa
de foto→pixel; a implementação é Python, então no navegador é reimplementação
em TS (algoritmos são clássicos e livres; código MIT pode ser portado com
atribuição). O README também aponta o Retro Diffusion (produto pago de
terceiro) — fora de escopo.

**alanfrigo/pixel-studio — MIT.** O concorrente conceitual mais próximo:
estúdio IA local-first (Next.js + worker em background + SQLite + arquivos
content-addressed), geração/edição/animação/exportação de sprites, ícones,
spritesheets, texturas seamless, autotile, tilemaps e nine-slice. Ponto
forte é o **pipeline determinístico pós-IA**: recupera a grade de pixels do
modelo, remove fundo chroma-key por matiz medido, binariza alpha, escala só
por fatores inteiros, valida costuras/máscaras numericamente, versiona cada
resultado como candidato revisável. Provedores: OpenRouter/OpenAI/PixelLab
via API (pago, chave do usuário) ou CLI local. **Alerta:** ele tem um
"simulated provider" para testar sem chave — o PixelForge **não** deve
copiar esse padrão como se fosse IA; no máximo um modo de teste rotulado
explicitamente como simulação, fora do caminho de geração real (a regra do
projeto é sem IA simulada). Arquitetura de provedores e pipeline de
pós-processamento são a referência; código MIT reutilizável com atribuição.

**Zehong-Ma/PixelGen — sem licença (não verificado/não concedido).**
Repositório oficial do artigo "PixelGen: Improving Pixel Diffusion with
Perceptual Loss" (Peking University). Difusão em espaço de pixel (não é
pixel art de sprite; é geração de imagem 256/512) com perdas perceptuais
LPIPS + DINO; checkpoints de 676M (XL) a 1,1B (XXL) parâmetros, FID 5,11 no
ImageNet-256 sem CFG em 80 épocas (números do README/artigo, **não
reproduzidos aqui**). Exige GPU séria e os pesos não têm licença clara.
Relevância: só conceitual (perda perceptual melhora padrão local). Não usar
código nem pesos.

**RDSoria/pixel-llm — sem licença.** PoC que faz fine-tune (LoRA) de um
Llama 3.2 1B (4-bit, MLX em Apple Silicon) para gerar código numa DSL
própria (BitPix) que descreve pixel art 32×32. Ideia interessante — LLM
gerando *código de desenho* é editável e leve de renderizar — mas é PoC
("resultados podem ser imprecisos", diz o README), exige Mac com Apple
Silicon para treinar/rodar como descrito, e não tem licença. Referência de
conceito apenas. Nota: os pesos Llama têm licença própria da Meta, separada
da ausência de licença do repo.

**sunil-2000/pixel-GIFfusion — MIT (código).** Projeto de 2023: fine-tune
LoRA de Stable Diffusion 2.1 em datasets pixel art do Hugging Face, gerando
duas imagens de dois prompts e interpolando prompt+latente para "morph" em
GIF. O próprio README diz que GPU potente é necessária (sugere Colab Pro
com A100). Código MIT, mas **os pesos/datasets têm licenças próprias**
(SD 2.1 é CreativeML OpenRAIL; datasets variam) — MIT do repo não cobre os
modelos. Relevância: conceito de interpolação entre frames; inviável local
no celular.

**hypersniper05/pixel-sprite-diffusion — MIT.** O achado mais importante
para IA local: texto→sprite 16×16 com três modelos pequenos em **ONNX**
rodando no navegador (ONNX Runtime Web, WebGPU com fallback WASM) ou em
Python sem PyTorch. Tamanhos declarados no README: small 13,4M params /
download total 88 MB (inclui encoder de texto de 61 MB), large 90,5M /
235 MB, xl 201,5M / 447 MB; sampler DDIM com CFG, padrão 32 steps; treino
em dataset CC0 de 1,4M sprites 16×16 (Pixel Art Atlas); saída quantizada
para a paleta de treino. Tempos declarados são de um desktop (ex.: 1,2–1,6 s
p/ 2 sprites via WebGPU) — **não testado aqui, e não é número de celular**.
Mesmo o modelo small (88 MB) é download grande para dados móveis: precisa
ser opt-in, com cache e aviso de tamanho. Licença MIT do repo; conferir a
licença dos pesos no Hugging Face antes de redistribuir (não verificado
nesta fase).

**keytech42/gen-pixelart — sem licença.** Estudo educacional comparando VAE
(~138K params), VQ-VAE (~140K) e difusão DDPM (7,4M, U-Net) gerando sprites
16×16 do Kenney 1-Bit Pack (CC0), com MLflow. Conclusão do autor: difusão
produz o resultado mais nítido; VAE borra. Útil como intuição de tamanhos:
modelo de sprite 16×16 cabe em poucos milhões de parâmetros. Sem licença:
não copiar código; dataset Kenney é CC0 (esse sim reutilizável).


---

## 2. Modelos de IA avaliados

**Regra de honestidade desta seção:** nenhum modelo pesado foi baixado ou
executado nesta pesquisa (sem GPU, e download grande gera enxurrada de
aprovações para o usuário). Tamanhos/licenças abaixo vêm de README, API e
busca web em 2027-01-01; desempenho em celular **não foi medido** e qualquer
número citado é do autor do modelo, em hardware dele.

| Modelo/abordagem | O que é | Tamanho típico | Licença conhecida | Roda no S21 FE (navegador)? | Veredito |
|---|---|---|---|---|---|
| Pixel Sprite Diffusion (hypersniper05) | Texto→sprite 16×16, U-Net + cross-attention, ONNX | 88 MB (small) a 447 MB (xl) c/ encoder | Repo MIT; pesos: conferir no HF (não verificado) | **Talvez** (WebGPU/WASM, modelo small, download opt-in) — não testado | Único candidato local real; validar em aparelho |
| Pixel DiT / PixelDiT | Difusão transformer em pixel space | NVIDIA: 1,3B params, 1024px; comunidade (trkmnu/pixel-dit): 58,3M, 64×64 | NVIDIA: **NSCLv1 (não-comercial)**; trkmnu: CC BY 4.0 declarado | Não (NVIDIA); improvável sem conversão/quantização (58M) | Não usar o da NVIDIA em produto; o CC BY exige checar dataset/termos |
| PixelGen | Difusão em pixel + perda perceptual (pesquisa) | 676M–1,1B params | **Sem licença** no repo | Não | Fora (GPU + licença) |
| Stable Diffusion 1.5 / XL | Difusão latente texto→imagem geral | ~4 GB (1.5 fp16) a ~7 GB (XL) + VAE/CLIP | CreativeML OpenRAIL-M (1.5) / OpenRAIL++-M (XL): comercial c/ restrições de uso | Não de forma prática no navegador do celular | Só via API/servidor com GPU |
| ControlNet | Condiciona SD por borda/pose/profundidade | +~1,4 GB por adapter (SD1.5 fp16) | Código/pesos Apache-2.0 em geral; **vale também a licença do SD base** | Não (depende do SD) | Só servidor/API; ótimo p/ manter composição |
| IP-Adapter | Condiciona SD por imagem de referência (estilo/identidade) | ~100 MB (adapter) + encoder CLIP ~2,5 GB | Apache-2.0 (adapter); encoder MIT; base SD OpenRAIL | Não (depende do SD) | Só servidor/API; ótimo p/ consistência de personagem |
| LoRA (pixel art) | Adapter leve de estilo sobre SD | Dezenas a centenas de MB | Varia por LoRA (checar um a um; muitos sem licença clara) | Não sozinho (precisa do SD) | Servidor/API; curadoria de licença obrigatória |
| ONNX Runtime (Web) | Runtime de inferência (WASM/WebGPU) | Runtime ~poucos MB; modelo à parte | **MIT** | **Sim** (é o caminho do Pixel Sprite Diffusion) | Adotar como runtime local |
| Hugging Face Diffusers | Biblioteca Python de pipelines de difusão | Biblioteca leve; modelos GBs | **Apache-2.0** (biblioteca; modelo tem licença própria) | Não (Python/servidor); existe frente JS/WebGPU experimental, não avaliada a fundo | Referência p/ backend opcional, não p/ cliente |

### 2.1 Leitura honesta de viabilidade

- **Editor sem IA precisa ser completo.** Desenhar, animar, foto→pixel
  clássico, paletas, tilemap e exportação rodam 100% no navegador do
  celular com Canvas/WebGL2/WASM. Isso é o produto; IA é camada opcional.
- **IA local viável = modelo pequeno e especializado.** Sprite 16×16/32×32
  com poucos milhões a ~15M de parâmetros em ONNX (WebGPU, fallback WASM) é
  plausível; SD/SDXL/ControlNet/IP-Adapter no navegador do S21 FE não são
  (memória, download de GBs, tempo por imagem). Não prometer isso.
- **IA "grande" = provedor remoto com chave do usuário** (padrão do
  alanfrigo/pixel-studio: OpenRouter/OpenAI/PixelLab), com estimativa de
  custo antes, teto de gasto e resultado sempre passando pelo pipeline
  determinístico (grade, alpha, paleta). Sem chave, sem geração — nunca
  simulação disfarçada.
- **Licença de modelo ≠ licença de código.** OpenRAIL permite comercial com
  restrições de uso e obrigação de repassar termos; NSCLv1 (PixelDiT NVIDIA)
  é só pesquisa/avaliação não-comercial — incompatível com distribuir um
  estúdio que o usuário possa usar comercialmente; LoRA/dataset sem licença
  clara não entra. Cada peso embutido ou baixado pelo app precisa de linha
  própria no NOTICE com licença verificada na fonte.
- **Consistência de sprite** (mesmo personagem em vários frames) não vem de
  graça de nenhum modelo texto→imagem: no servidor, IP-Adapter + ControlNet
  (pose/borda) + seed fixa + paleta travada ajudam; localmente, o caminho
  honesto é gerar 1 sprite e animar com ferramentas do editor (rig, onion
  skin, edição manual), sem prometer consistência automática.

### 2.2 Arquitetura modular de provedores recomendada

```
Editor (navegador, offline-first)
  ├─ Núcleo clássico (sempre disponível): desenho, animação, foto→pixel,
  │  paletas, tilemap, exportação — Canvas/WebGL2 + Workers
  └─ Interface Provider (capabilities declaradas e honestas)
       ├─ LocalONNXProvider   (opt-in, download c/ tamanho avisado, cache;
       │                       ex.: sprite 16×16 — só após teste no aparelho)
       ├─ RemoteAPIProvider   (chave do usuário; custo estimado antes;
       │                       ex.: OpenRouter/OpenAI/PixelLab)
       └─ (futuro) SelfHostedProvider (Diffusers num servidor do usuário)
  Todo resultado de IA → pipeline determinístico: recuperar grade → alpha
  binário → paleta do projeto → candidato revisável (nunca sobrescreve arte)
```

Cada provedor declara o que realmente faz (texto→sprite, img2img, inpaint,
tamanhos, custo, licença dos pesos). Se um provedor não está configurado, a
UI diz isso — sem botão falso e sem resultado simulado.

---

## 3. Algoritmos: o que implementar onde

| Algoritmo | Para quê | Onde implementar | Por quê |
|---|---|---|---|
| Nearest neighbor (escala inteira) | Exibir/exportar pixel crocante | Navegador (CSS `image-rendering: pixelated` + canvas) | Trivial, sem custo; regra de ouro do pixel art |
| Downscale por média de área (BOX) / Lanczos | Foto→grade pequena | Navegador (canvas/WASM) | BOX preserva tom médio; Lanczos mantém detalhe mas pode criar ringing |
| Median cut | Extração de paleta | Navegador, direto (JS/TS) | Simples, determinístico, rápido em 64×64; ver limitação na seção 5 |
| K-means (em Lab/OKLab) | Paleta alternativa | Navegador (Worker) | Melhor agrupamento perceptual que median cut; precisa seed fixa p/ determinismo e teto de iterações |
| Floyd–Steinberg | Dithering difusão de erro | Navegador (JS; serial por natureza) | Clássico, bom em gradiente; em 64–128px é instantâneo; em foto grande, Worker |
| Atkinson | Dithering c/ contraste | Navegador (JS) | Difunde só 6/8 do erro: preserva contraste, visual "retrô limpo" |
| Bayer 4×4/8×8 (ordered) | Dithering padronizado | Navegador (JS ou shader WebGL) | Paralelizável (shader), padrão regular combina com pixel art e tiles |
| Sierra/Stucki/Riemersma/blue-noise | Variantes de dithering | Biblioteca (ex.: ditherto, MIT) ou fase futura | Não reinventar tudo; adotar lib auditada ou implementar sob demanda |
| Edge-aware downsampling (Sobel/gradiente, estilo Pyxelate) | Preservar bordas ao reduzir foto | Navegador (Worker/WASM) | Melhora muito foto→sprite; custo moderado, vale na Fase 2 |
| Extração de paleta ponderada (saliência/área) | Não perder cores de destaque | Navegador | Corrige a falha vista no experimento (seção 5.2) |
| Pixel grid recovery | Recuperar grade de imagem gerada por IA/foto de pixel art | Navegador (JS/WASM) | Essencial p/ limpar saída de IA (referência: pixel-studio); algoritmo de autocorrelação/FFT de projeções — fase própria com testes |
| Segmentação/alpha (chroma-key, flood fill, binarizar alpha) | Remover fundo, sprite recortado | Navegador | Chroma/flood são clássicos e baratos; segmentação por IA (ex.: modelo ONNX pequeno) só fase futura opt-in |
| Consistência de sprite (paleta travada, seed, referência) | Mesmo personagem/estilo entre frames | Editor (paleta/seed) + provedor remoto (IP-Adapter/ControlNet) | Localmente só paleta+edição; consistência generativa exige modelo grande |
| Frame interpolation / optical flow | Interpolar animação | Fase futura; biblioteca/WASM ou servidor | Optical flow de qualidade é pesado p/ celular; alternativa honesta: rig + keyframes (SpriteForge) e tween manual |
| Tilemap/autotile (bitmask 4/8 vizinhos, Wang tiles) | Tilesets e mapas | Navegador, direto | Lógica discreta barata; alto valor p/ gamedev; referência: Pixelorama/Besprited/pixel-studio |
| RotSprite / rotação sem borrar | Girar sprite mantendo grade | Navegador (JS) | Algoritmo conhecido; útil, mas não é Fase 1 |
| Exportação spritesheet/GIF/APNG/JSON | Entregar p/ engine | Navegador (canvas + encoder) | GIF/APNG precisam encoder (lib MIT/Apache auditada); JSON de atlas é trivial |

**Princípio:** tudo que é O(pixels) com constante pequena em grades de
16–256px roda no celular sem esforço. O gargalo real é foto grande
(12 MP) antes da redução e qualquer difusão de erro em resolução cheia —
resolver com Worker, redução prévia e, quando fizer sentido, shader WebGL
(ordered dithering e quantização são paralelizáveis; difusão de erro não).


---

## 4. Performance: benchmarks reportados e confronto com o experimento

### 4.1 Benchmark reportado pelo Claude (não medido por nós)

O Claude testou código no ambiente dele (Node 22) e reportou, para imagem
1024×1024 com paleta de 16 cores:

| Operação | CPU dele | CPU 4× mais lenta (estimativa dele) |
|---|---|---|
| Median cut | 17 ms | 67 ms |
| Bayer (ordered dithering) | 40 ms | 165 ms |
| Floyd–Steinberg | 158 ms | 751 ms |
| Flood fill (imagem toda) | 24 ms | 44 ms |

**Estes números são benchmark reportado pelo Claude, não medido por nós** —
não foram reproduzidos neste ambiente nem num S21 FE. Servem como ordem de
grandeza e para duas decisões de arquitetura que ele recomendou e que fazem
sentido independentemente do número exato:

1. **Reduzir a foto à resolução final antes de quantizar/ditherizar.**
   Quantizar 1024×1024 para depois reduzir a 64×64 é desperdício e ainda
   piora o resultado (dithering em resolução cheia vira ruído ao reduzir).
2. **Rodar a conversão em Web Worker**, para a UI do celular não travar
   durante Floyd–Steinberg (o algoritmo serial e mais lento dos três).

Ele também reportou uma falha real do **median cut clássico quando uma cor
domina ~90% da imagem** (a paleta colapsa/desbalanceia), corrigida com
**refinamento k-means sobre o histograma de cores** após o median cut. Isso
reforça a recomendação da seção 3: median cut como inicialização +
k-means (seed fixa, espaço perceptual) como refinamento, não median cut puro.

### 4.2 Confronto com o nosso experimento (seção 5)

- Nosso experimento rodou em Python (PIL + numpy) neste ambiente, imagem
  sintética 512×512 → 64×64, paleta de 16 cores: **tempo total 0,547 s**
  incluindo gerar a imagem sintética, as 4 variantes, montar a folha de
  comparação e salvar PNG/JSON. Não é comparável diretamente aos números do
  Claude (linguagem, resolução e escopo diferentes; o nosso gargalo é o
  laço Python pixel a pixel da difusão de erro, que em JS/Worker tende a ser
  bem mais rápido — mas isso é expectativa, não medição nossa).
- A falha de paleta que observamos (seção 5.2: céu em gradiente dominando a
  área e "comendo" quase todas as 16 cores, perdendo rio/roupa/destaques) é
  **a mesma família de problema** que o Claude reportou com cor dominante de
  90%: median cut puro aloca paleta por volume/área, não por importância
  visual. A correção dele (k-means sobre histograma) e/ou ponderação por
  saliência devem entrar no pipeline foto→pixel do PixelForge — e ser
  validadas com um teste de regressão usando imagem com cor dominante.
- A ordem de custo bate com a teoria e com o reportado: Bayer (paralelizável,
  sem dependência entre pixels) < Floyd–Steinberg/Atkinson (seriais). Em
  64×64 tudo é instantâneo; o custo só importa se alguém quantizar foto em
  resolução cheia — que é exatamente o que a recomendação de reduzir antes
  evita.

---

## 5. Experimento prático executado (foto→pixel)

Arquivos em `docs/research-assets/`:

- `experiment.py` — script reproduzível (só PIL + numpy já instalados;
  nada baixado). Rodar: `python3 experiment.py`.
- `synthetic-original.png` — imagem sintética gerada localmente (512×512:
  gradiente pôr-do-sol, sol, montanhas com neve, casa, árvore com frutos,
  rio, personagem, estrelas — detalhes finos propositalmente).
- `comparison.png` — original + 4 variantes lado a lado (1920×412; variantes
  64×64 ampliadas ×6 com nearest neighbor).
- `metrics.json` — paleta extraída, métricas e notas do experimento.

![Comparação foto→pixel: original e variantes sem dithering, Floyd–Steinberg, Bayer 4×4 e Atkinson](research-assets/comparison.png)

**Pipeline testado:** reduzir 512×512 → 64×64 com média de área (BOX);
extrair paleta de 16 cores por median cut (PIL `quantize(MEDIANCUT)`) sobre
a imagem reduzida; mapear cada pixel à cor mais próxima da paleta com
dithering nenhum / Floyd–Steinberg / Bayer 4×4 (amplitude de perturbação de
48 níveis, parâmetro arbitrário do experimento) / Atkinson.

### 5.1 Métricas (referência: imagem reduzida 64×64 sem quantização)

| Variante | MSE | MAE | PSNR (dB) | Cores usadas |
|---|---|---|---|---|
| Sem dithering | **298,05** | **8,30** | **23,39** | 16 |
| Floyd–Steinberg | 399,78 | 10,28 | 22,11 | 16 |
| Bayer 4×4 | 401,13 | 12,09 | 22,10 | 16 |
| Atkinson | 335,45 | 9,09 | 22,87 | 16 |

Tempo total do script: 0,547 s (neste ambiente, Python; ver seção 4.2).

### 5.2 Leitura dos resultados (honesta)

- **MSE/PSNR favorecem "sem dithering" por construção**: dithering troca
  fidelidade pixel a pixel por tom médio percebido. Métrica numérica não é
  qualidade visual — quem julga é o olho na `comparison.png`. No gradiente
  do céu, Floyd–Steinberg e Bayer de fato quebram as faixas (banding) que a
  variante sem dithering mostra; Atkinson fica no meio, com contraste mais
  limpo nas formas.
- **A paleta foi o ponto fraco, não o dithering.** Das 16 cores do median
  cut, a maioria é roxo/rosa do céu (área dominante); o azul do rio e da
  camiseta, o vermelho do telhado/frutos e o amarelo do sol/janelas foram
  mapeados para cores erradas (rio e caminho viraram bege). É a falha de
  "cor dominante" da seção 4.1 aparecendo na prática. Correções a testar na
  Fase 2: refinamento k-means sobre histograma, ponderação por saliência/
  borda, extrair paleta da imagem original (não só da reduzida) e/ou permitir
  paleta fixa do projeto/usuário.
- Detalhe fino (estrelas, frutos, janelas) some ou vira ruído em 64×64 —
  esperado; reforça que foto→pixel bom precisa de downsampling edge-aware
  (Sobel, estilo Pyxelate) e de edição manual depois, não só quantização.
- O que o experimento **não** prova: qualidade em foto real (a imagem é
  sintética, com áreas chapadas), desempenho no S21 FE, nem superioridade de
  um dithering sobre outro em geral. Prova que o pipeline clássico completo
  funciona localmente, rápido e sem IA — e onde ele falha.

---

## 6. Licenças, restrições e incompatibilidade com MIT

Assumindo PixelForge sob **MIT** (decisão do projeto a confirmar no LICENSE
pelo construtor; esta pesquisa não toca nesse arquivo):

| Origem | Licença | Pode copiar código p/ base MIT? | Condições |
|---|---|---|---|
| Pixelorama, dithermark, SpriteForge, ditherto, pyxelate, pixel-studio, pixel-GIFfusion (código), pixel-sprite-diffusion (repo) | MIT | Sim | Manter aviso de copyright/licença; atribuição no NOTICE |
| piskel | Apache-2.0 | Sim, com avisos | Atribuição + NOTICE + concessão de patentes; arquivos Apache mantêm a licença deles dentro do projeto |
| LibreSprite, Besprited | GPL-2.0 | **Não** | Copyleft: derivada distribuída teria de ser GPL-2.0 com fonte. Só referência clean-room (UX, formatos, comportamento) |
| ayanami | GPL-3.0 | **Não** | Idem, copyleft mais forte. Só referência |
| PixelGen, pixel-llm, gen-pixelart | Sem licença (404 na API) | **Não** | Sem licença = direitos reservados. Só ler ideia; não copiar nem redistribuir |
| Pesos SD 1.5 / SDXL | OpenRAIL-M / OpenRAIL++-M | Não é código; uso comercial com restrições | Repassar restrições de uso; checar termos atuais antes de embutir/baixar |
| PixelDiT (NVIDIA) | NSCLv1 | **Não p/ produto** | Só pesquisa/avaliação não-comercial |
| pixel-dit (trkmnu) | CC BY 4.0 declarado | Talvez, com atribuição | Checar licença do dataset de treino e termos dos modelos que geraram os dados antes |
| ControlNet / IP-Adapter | Apache-2.0 (+ licença do SD base) | Sim p/ código/adapter | O conjunto herda também o OpenRAIL do base |
| ONNX Runtime | MIT | Sim | Atribuição |
| Diffusers (biblioteca) | Apache-2.0 | Sim | Atribuição/NOTICE; modelos têm licença própria |
| Kenney 1-Bit Pack, Pixel Art Atlas | CC0 (declarado) | Sim (assets/dados) | Confirmar na fonte antes de redistribuir embutido |

**Regras práticas:** (1) nenhum código GPL ou sem licença entra na base;
(2) toda dependência/peso/asset de terceiro ganha linha no NOTICE com
licença verificada na fonte e data; (3) "repo MIT" não cobre pesos nem
datasets linkados; (4) isto é levantamento técnico, não parecer jurídico.

---

## 7. Gargalos de performance e compatibilidade mobile (S21 FE)

- **Memória/download são o gargalo, não CPU de editor.** Canvas 64–256px,
  camadas e frames são leves. Foto de câmera (12 MP+) precisa ser reduzida
  antes de qualquer processamento pixel a pixel; textura WebGL tem teto
  (`MAX_TEXTURE_SIZE`, limitação documentada do dithermark) — fatiar ou
  limitar.
- **Difusão de erro é serial**: em grade final (≤256px) é trivial; em foto
  cheia trava UI — reduzir antes + Web Worker (seção 4.1).
- **WebGPU no Android/Chrome** é o caminho p/ ONNX local, com fallback WASM
  (mais lento). Suporte real e velocidade no S21 FE **não foram testados**
  nesta fase: validar no aparelho antes de prometer IA local. Modelo small
  de 88 MB já é download relevante em dados móveis: opt-in explícito, aviso
  de tamanho, cache (Cache Storage/OPFS) e funcionar offline depois.
- **Toque é a entrada principal**: alvos grandes, zoom com pinça sem borrar
  (nearest), atalhos de teclado como bônus (desktop), nada essencial só em
  hover/clique-direito. Piskel/ayanami são referência de UX web; Aseprite/
  LibreSprite, de densidade de ferramentas (adaptar, não copiar).
- **Offline-first**: projeto salvo localmente (IndexedDB/OPFS), exportação
  sem rede; rede só para provedor remoto opcional ou download opt-in de
  modelo. Sem conta obrigatória.

---

## 8. Arquitetura ideal recomendada

```
┌─ UI (TypeScript, responsiva, toque primeiro) ─────────────────────┐
│  Editor: canvas só visualização (nearest, zoom inteiro)           │
│  Timeline/camadas/paletas/tilemap · Painel foto→pixel · Exportar  │
├─ Modelo de dados ─────────────────────────────────────────────────┤
│  Projeto → camadas × frames; cel = (layerId, frameId) → buffer   │
│  de pixels (ImageData/Uint8ClampedArray) — canvas nunca é a fonte │
│  da verdade; undo/redo por comandos sobre cels; paleta do projeto │
├─ Núcleo clássico (Workers) ───────────────────────────────────────┤
│  Quantização (median cut + k-means histograma), dithering         │
│  (FS/Atkinson/Bayer), edge-aware downscale, flood fill,           │
│  grid recovery, alpha/chroma, autotile, encoders PNG/GIF/APNG     │
├─ Provedores de IA (opcionais, capabilities honestas) ─────────────┤
│  LocalONNX (opt-in) · RemoteAPI (chave+custo do usuário) ·        │
│  SelfHosted (futuro) → pipeline determinístico → candidato        │
├─ Persistência ────────────────────────────────────────────────────┤
│  IndexedDB/OPFS local; importar/exportar projeto em arquivo       │
│  aberto (JSON + PNGs); spritesheet + JSON p/ engines              │
└───────────────────────────────────────────────────────────────────┘
```

O modelo de dados `cel = layerId:frameId → buffer`, com o canvas apenas
como visualização, foi recomendado pelo Claude e é adotado aqui como
recomendação: é o modelo clássico de editores de animação (Aseprite/
LibreSprite/Pixelorama trabalham com cels), desacopla renderização de
estado, facilita undo/redo, onion skin, exportação e teste unitário do
núcleo sem DOM.

---

## 9. Plano de implementação por fases

**Fase 1 — Editor núcleo (sem IA).** Canvas nearest com zoom inteiro,
ferramentas básicas (lápis, borracha, balde/flood fill, linha, retângulo,
círculo, conta-gotas, seleção/mover), camadas × frames com cels, onion
skin, paletas (criar/importar .gpl/.hex), undo/redo, salvar local
(IndexedDB), exportar PNG/spritesheet+JSON/GIF. Critério de pronto: desenhar
e animar um sprite no celular, fechar e reabrir sem perder nada.

**Fase 2 — Foto→pixel clássico.** Importar foto → reduzir à grade alvo
(edge-aware/Sobel) → paleta (median cut + refinamento k-means sobre
histograma; opção paleta fixa) → dithering (nenhum/FS/Atkinson/Bayer) em
Web Worker → resultado vira cel editável. Testes de regressão: imagem com
cor dominante ~90% (falha reportada pelo Claude) e a cena sintética deste
experimento. Referências: pyxelate (algoritmo), dithermark/ditherto
(implementação web).

**Fase 3 — Tilemap e exportação gamedev.** Tileset, autotile bitmask,
tilemap editável, exportação p/ engines (JSON de atlas, Tiled/Godot a
avaliar), APNG, nine-slice. Referências: Pixelorama/Besprited (features),
pixel-studio (validação de costura).

**Fase 4 — IA local pequena (se validar no aparelho).** Provedor ONNX
opt-in (sprite 16×16, modelo small) com download avisado, cache e fallback
WASM; saída quantizada p/ paleta do projeto; candidato revisável. Pré-
requisito: teste real no S21 FE (tempo, memória, bateria) e licença dos
pesos confirmada na fonte. Se não validar, a fase é descartada sem afetar o
editor.

**Fase 5 — Provedor remoto (chave do usuário).** Interface de provedor com
capabilities/custo estimado/teto de gasto; pipeline determinístico pós-IA
(grid recovery, alpha binário, paleta); ControlNet/IP-Adapter só do lado do
servidor do provedor. Sem chave = sem geração, UI honesta. Referência de
arquitetura: alanfrigo/pixel-studio (exceto o provedor simulado).

**Fora de escopo até prova em contrário:** SD/SDXL local no celular, frame
interpolation por optical flow, treinar modelo próprio, copiar código
GPL/sem licença, e qualquer "IA" simulada.

---

## 10. Limites desta pesquisa (o que não foi verificado)

- Licenças confirmadas via API do GitHub em 2027-01-01 para 12/15 repos;
  3/15 sem licença detectável (PixelGen, pixel-llm, gen-pixelart). Licença
  de **pesos/datasets** (pixel-sprite-diffusion no HF, LoRAs, datasets)
  não foi verificada na fonte — verificar antes de usar/redistribuir.
- Nenhum repo foi clonado nem código auditado linha a linha; arquitetura
  descrita vem de descrição/README/linguagens da API. Qualidade de código,
  testes e segurança das dependências candidatas (ditherto etc.) não foram
  avaliados.
- Nenhum modelo de IA foi baixado/executado; benchmarks de modelo citados
  são dos autores, em hardware deles. Benchmarks de algoritmo da seção 4.1
  são **reportados pelo Claude, não medidos por nós**.
- O experimento usa imagem sintética, não foto real, e rodou em Python
  neste ambiente — não mede desempenho nem UX no S21 FE.
- Números de stars/push são foto de 2027-01-01 e mudam; servem só como
  sinal de atividade.

## Atualização 0.2.0 — experimento e IA real

Experimento fase2 (`comparison-fase2.png`, `metrics-fase2.json`): presets
8/16/32/HD, limpeza de artefatos+contorno e remoção de fundo medidos;
grade ×8 recuperada (confiança 0,871). Teste real Pollinations
(`ai-generated.png` → `ai-processed.png`, `ai-metrics.json`): HTTP 200 em
5,8s, logo no canto confirmado, modelo ignorou "pixel art" (render
semi-realista) e o processamento converteu 25.883 → 16 cores em 64×64.
Conclusão prática: provedor gratuito serve como fonte de imagem; quem
faz o sprite é o Pixel Processing Engine. Identidade de personagem sem
LoRA/IP-Adapter não é garantida.

## Atualização 0.3.0

Cinematic/tilemap/GIF/PRO Tools implementados com código próprio
(zero dependências). Decoder GIF validado contra GIF gerado pelo
Pillow (pixel a pixel) além do roundtrip com nosso encoder — pegou e
corrigiu off-by-one no crescimento da largura LZW. Presets de engine:
Godot .tres/.tscn gerados em texto; Unity/GameMaker/Defold são
JSON/manifesto para importador (nenhuma dessas engines importa
sozinha, e o Defold não é o .atlas nativo) — documentado no código.
Benchmark de performance em `benchmarks/results-0.3.0.json` (VM
compartilhada: operações não tocadas oscilaram; ganhos grandes estão
acima do ruído). GIF encode segue o maior gargalo (~5,3 s em
64×64×12 escala 2 com >255 cores) — frente futura.
