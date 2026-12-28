# Forja de Personagens 3D

Aplicação web para criar, customizar e animar personagens humanoides 3D.
Next.js (App Router) + React, Three.js (WebGL2), API REST em Node.js, PostgreSQL (Drizzle) e
[motion-bricks.cpp](https://github.com/localai-org/motion-bricks.cpp) para animação neural.

## Como executar

```bash
npm install
npx drizzle-kit push          # cria a tabela `characters`
npm run build && npm start
```

Os assets convertidos (`public/assets`) e os clipes (`public/motions`) já estão no repositório.

### Inferência ao vivo (opcional)

```bash
pip install cmake ninja
bash scripts/build_motionbricks.sh   # compila, baixa ~0,73 GB de pesos verificados por SHA-256 e compila o worker
```

O servidor procura o runtime em `$MOTIONBRICKS_DIR`, `./.motionbricks` ou `~/.motionbricks`.
Sem ele, a aplicação toca a biblioteca de clipes gerada previamente pelo próprio modelo.

### Regenerar assets

```bash
git clone https://github.com/makehumancommunity/mpfb2
# baixar e extrair makehuman_system_assets_cc0.zip (static.makehumancommunity.org/assets/assetpacks)
pip install pillow
python3 scripts/build_assets.py mpfb2/src/mpfb/data <pasta-extraida> public/assets
python3 scripts/bake_motions.py       # requer o runtime motion-bricks
```

### Testes

```bash
npx tsx --test tests/*.test.ts
```

## Arquitetura

| Pasta | Conteúdo |
|---|---|
| `src/lib` | Lógica pura e testada: morphs, binding de roupas, deformadores, retargeting, dual quaternion, física, presets |
| `src/three` | Montagem do personagem, materiais/shaders, peças procedurais, viewer e exportação GLB |
| `src/components` | Interface em React |
| `src/app/api` | REST: `/api/characters`, `/api/assets`, `/api/motion`, `/api/health` |
| `src/server` | Processo persistente do motion-bricks |
| `native/mb_worker.cpp` | Worker C++ sobre a API C do motion-bricks |

**Pipeline do personagem:** macro e detail morphs (hm08) → deformadores de estilo/raça → esqueleto mixamo de 52 ossos
recalculado pelos cubos de junta → roupas/cabelo reajustados (`.mhclo`) com transferência de pesos → materiais.

**Animação:** comando → `/api/motion` → worker (agente MotionBricks, esqueleto Unitree G1 de 34 juntas, 30 FPS)
→ FK → retargeting por direção de segmentos → solver de pose (postura e contato com o chão) → loop com crossfade.

## Técnicas implementadas

- Controles hierárquicos (1 grandes formas, 2 médias, 3 detalhe) e modo silhueta.
- Topologia quad do hm08 preservada (morphs apenas movem vértices); medidas faciais e botão de harmonização.
- Pele em camadas de frequência: gloss de baixa frequência, poros/rugas em relevo, micro-ruído e zonas oleosas.
- Desgaste e sujeira por curvatura + grunge rotacionado.
- Skinning dual quaternion (alternável) e corrective shapes em cotovelos e joelhos.
- Hair cards por guias com molas; capa e saia em Verlet com colisão por cápsulas.
- Armaduras como cascas da malha corporal (mesmos morphs e pesos).

## Limitações conhecidas

- O modelo publicado do MotionBricks é para o robô Unitree G1: não há dedos nem cabeça, e o movimento tem caráter
  um pouco robótico. Acenar, sentar, pular, reverência e comemorar são procedurais.
- "Correr" é o estilo `walk` com velocidade-alvo de 2,8 m/s.
- O commit de `ggml` fixado pelo motion-bricks.cpp não está mais disponível; o script usa o `ggml` atual com um pequeno ajuste de compatibilidade.
- Partes raciais (chifres, caudas, asas, corpo de cavalo/serpente) são geometria procedural simples.
- Os correctives são aproximações procedurais, não esculpidos; a preservação de volume foi testada no modelo matemático de torção.
- O relevo de pele só atua no estilo realista. O GLB exportado usa skinning linear e materiais padrão,
  sem shaders, partes dinâmicas ou morph targets.
- Não há autenticação: a galeria é compartilhada por todos que acessam a instância.

## Licenças

- Malha, targets, rig, roupas, cabelos, olhos e peles: MakeHuman / MPFB2, **CC0 1.0**.
- motion-bricks.cpp: **Apache-2.0**; pesos MotionBricks: **NVIDIA Open Model License**.
  Os clipes em `public/motions` foram gerados com esses pesos.
