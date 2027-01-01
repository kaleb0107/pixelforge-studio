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

## O que funciona de verdade (Fase 1)

- **4 modalidades** com presets reais: Game Asset (64×64), Animation
  (48×48, 4 frames), Cinematic (256×144 + prévia de parallax/câmera),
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
- **Painel de IA honesto**: provedor modular compatível com a API da
  OpenAI (`POST {endpoint}/images/generations`), endpoint/modelo/chave
  configuráveis guardados só no aparelho. Sem provedor, mostra
  "nenhum modelo conectado" e não gera nada — **sem IA simulada**.
  Com provedor, a imagem gerada passa pela conversão foto→pixel e vira
  uma camada; erros do provedor são mostrados como vieram.
- **Responsivo**: painéis laterais no desktop; gavetas + barra inferior
  no celular, desenho por toque (Pointer Events).
- **Tema escuro (padrão) e claro.**

## O que NÃO é (fases futuras, sem botão fingindo)

- Timeline de vídeo/cinematic completa (a prévia de parallax + câmera é
  o que existe; edição de vídeo é fase futura).
- Geração/animação por IA embutida ou modelo local — só o seu provedor.
- Tilemap, plugins, colaboração em tempo real, conta/nuvem.
- Pincéis texturizados, camadas de ajuste, modos de mesclagem além de
  opacidade normal.

Veja `docs/ARCHITECTURE.md` para modelo de dados, decisões e limitações,
e `docs/RESEARCH.md` para a pesquisa técnica.

## Licença

MIT — veja `LICENSE`. Escolhida por ser curta, permissiva e compatível
com uso comercial e com a maioria das licenças de ferramentas de arte;
quem usar o PixelForge pode fechar o próprio jogo/asset sem medo.
