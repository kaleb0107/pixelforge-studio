# Contribuindo com o PixelForge Studio

Obrigado pelo interesse! Regras simples que mantêm o projeto honesto:

## Princípios

1. **Nada de protótipo**: todo botão na interface tem que funcionar de
   verdade. O que não couber, documente como fase futura — sem botão
   decorativo e sem IA simulada.
2. **Zero dependências** no app: HTML/CSS/JS vanilla com módulos ES.
   Não adicione pacotes, CDNs ou fontes externas sem discussão prévia.
3. **Lógica pura separada da UI**: algoritmos em `js/core/` (sem DOM),
   interface em `js/ui/`. Assim dá para testar em Node.
4. **Celular primeiro**: teste o toque (Pointer Events), gavetas e a
   barra inferior. Muita gente usa sem PC.

## Como desenvolver

```bash
python3 -m http.server 8765   # abra http://localhost:8765
node --test "tests/*.test.js" # testes da lógica pura
```

- Mudou algoritmo em `js/core/`? Adicione ou ajuste teste em `tests/`.
- Mudou a UI? Descreva no PR como testou (desktop e largura de celular).
- Atualize `CHANGELOG.md` na seção "Não lançado".
- Interface e textos em português (pt-BR); código e comentários podem
  ser em português também — o projeto nasceu assim.

## Licenças de terceiros

Não copie código, paletas ou assets de outros projetos sem verificar a
licença e registrar a origem em `docs/ARCHITECTURE.md`. Material sem
licença conhecida não entra como código.
