# Lumos: design system

Direção visual aprovada em 1/12/2026: **Midnight Slate 60 / Warm Titanium 30 / Ultra Lime 10**, tipografia **Geist**, painéis de **vidro**. A fonte dos valores é o bloco de tokens no topo de `styles.css`; este documento explica o porquê e as regras de uso. Se os dois divergirem, vale o CSS.

## 1. Princípios

1. **Calmo primeiro.** O Lumos é lido todos os dias, muitas vezes cansado. Superfície escura e quieta, texto claro, nada pulando.
2. **O lime é raro.** É a única cor saturada e fica reservada para ação e atenção: o que fazer agora, o que confirmar. Se a tela tem lime em mais de uma ou duas coisas por vez, tem lime demais.
3. **Hierarquia por tamanho e peso, não por cor.** Título de grupo grande e firme; texto de tarefa pequeno e leve; metadados menores e apagados.
4. **Vidro só na estrutura.** Painéis e cartões de grupo são vidro. Texto, linhas de tarefa e campos ficam sobre superfície legível.
5. **Divulgação progressiva.** Resumo na lista, detalhe ao tocar, edição no diálogo.

## 2. Cor

### Proporção 60/30/10

| Parte | Papel | Cor (escuro) | Onde aparece |
| --- | --- | --- | --- |
| 60% | Midnight Slate | `#0B0E13` base, `#151A22` e `#1B212B` superfícies | fundo, campos, diálogos |
| 30% | Warm Titanium | `#B5AFA6` (`--ink-soft`), `#E9E5DE` (`--ink`), `#8F8A83` (`--muted`) e o vidro | texto, bordas, painéis, ícones |
| 10% | Ultra Lime | `#C8FF3A` | botão Feito, botão +, cartão "Agora", linha da hora atual, foco, contador "hoje" |

### Tokens

| Token | Escuro | Claro | Uso |
| --- | --- | --- | --- |
| `--night` | `#0B0E13` | `#E9E6E0` | fundo da página |
| `--night-deep` | `#090C10` | `#E1DDD6` | campos e áreas rebaixadas |
| `--surface` | `#151A22` | `#FFFFFF` | diálogo, toast, fallback sem transparência |
| `--surface-2` | `#1B212B` | `#F4F2EE` | nós do diagrama, balão de arraste |
| `--ink` | `#E9E5DE` | `#14181F` | títulos e texto principal |
| `--ink-soft` | `#B5AFA6` | `#4B473F` | texto secundário, corpo |
| `--muted` | `#8F8A83` | `#6C675F` | metadados, rótulos |
| `--done` | `#868179` | `#6C675F` | tarefa concluída (sempre com tachado) |
| `--accent` | `#C8FF3A` | `#4E6600` | lime como **texto ou ícone** |
| `--accent-fill` | `#C8FF3A` | `#C8FF3A` | lime como **preenchimento** (botão, linha do tempo) |
| `--accent-ink` | `#0F1405` | `#0F1405` | texto sobre `--accent-fill` |
| `--info` | `#D8D3CA` | `#3A362F` | destaque neutro (quadrante 2, "em breve") |
| `--coral` | `#E8917F` | `#B23A27` | atraso, urgente, perigo |
| `--amber` | `#D9B26A` | `#8F5A00` | aguardando, quadrante 3, aviso |
| `--ok` | `#A6C48A` | `#3F7A2E` | conectado |

No claro o lime vira oliva (`#4E6600`) quando é texto, porque lime sobre branco não passa em contraste. Como preenchimento continua lime, com texto escuro.

### Contraste medido (WCAG, calculado dos valores)

Escuro, sobre `#0B0E13` / `#151A22`: ink 15,4 / 13,9; ink-soft 8,9 / 8,0; muted 5,6 / 5,1; accent 16,4 / 14,8; coral 8,1 / 7,3; amber 9,7 / 8,8.
Claro, sobre `#E9E6E0` / `#FFFFFF`: ink 14,3 / 17,8; ink-soft 7,4 / 9,2; muted 4,5 / 5,6; accent 5,2 / 6,5; coral 4,8 / 6,0; amber 4,6 / 5,8.
Texto sobre botão lime: 15,9.
Limite do sistema: `--muted` no claro sobre o fundo está exatamente no mínimo de 4,5. Não escurecer o fundo nem clarear o muted.

### Categorias

Paleta dessaturada para não competir com o lime, usada em quadradinhos de 8 px e nos eventos da agenda: `#8FB2CC`, `#C9A96E`, `#9DBA9B`, `#D9A38F`, `#B9A0C8`, `#9AA3B2`, `#7FB5AE`, `#D49AAE`. Nunca usar lime como cor de categoria. A cor sozinha não identifica a categoria: o nome sempre aparece ao lado.

## 3. Tipografia

**Geist** variável, embutida em `fonts/` (latin e latin-ext), sem host externo. Fallback: `system-ui`. Números tabulares (`font-feature-settings: "tnum"`) em horas e contagens.

| Papel | Tamanho | Peso | Tracking | Exemplo |
| --- | --- | --- | --- | --- |
| Título da página | 1,4 rem (22 px) | 600 | −0,025 em | "Lumos" |
| Título de grupo / cartão | 1,03 rem (16,5 px) | 600 | −0,018 em | "Hoje", "Em breve", "Fazer" |
| Título do "Agora" | 0,95 rem | 500 | 0 | tarefa em foco |
| **Texto de tarefa** | **0,84 rem (13,4 px)** | **400** | −0,003 em | linha da lista |
| Corpo de nota e caderno | 0,84 rem | 400 | 0 | texto livre |
| Metadado | 0,72 rem (11,5 px) | 400 | 0 | categoria, prazo |
| Rótulo "AGORA" | 0,66 rem | 600 | +0,09 em, caixa alta | única caixa alta do app |

Regra central: o título de grupo é pelo menos 1,2 vez maior que o texto da tarefa, mais pesado e mais claro. Nunca aproximar os dois. Mínimo absoluto 11 px; nada abaixo de 0,66 rem.

Texto escala com a configuração do sistema: tamanhos em `rem`.

## 4. Vidro

Receita (`--glass*` e `--blur`):

- Preenchimento: titânio a 5,5% (`--glass`); realçado a 10% (`--glass-hi`) para itens selecionados.
- Borda: titânio a 16% (`--glass-line`), 1 px.
- Luz interna superior: `inset 0 1px 0 --glass-edge`.
- Desfoque: 22 px com saturação 1,25 nos painéis grandes (barra, caderno, principal, agenda); 12 px nos cartões de grupo.
- Fundo atrás: três manchas de luz ambiente na página (`--ambient-1/2/3`). Sem elas o desfoque não tem o que desfocar e o vidro vira cinza liso.
- Raios: painéis 18 px, cartões 16 px, botões e campos 9 a 11 px, pílulas 999 px.

Regras:

1. Vidro dentro de vidro só um nível (cartão dentro do painel principal).
2. Nada de vidro sob texto longo sem fundo mais sólido: o caderno e os campos usam `--night-deep` a 45–50%.
3. `prefers-reduced-transparency: reduce` troca vidro por `--surface` sólido e remove desfoque. Já implementado.
4. Gavetas no tablet e no celular usam `--surface` a 82–88% com desfoque, porque cobrem conteúdo.
5. Grupos "Concluídas" e quadrante "Talvez largar" ficam sem vidro, com borda tracejada: indicam o que está fora de jogo.

## 5. Layout

| Largura | Estrutura |
| --- | --- |
| ≥ 1100 px (computador) | barra de ícones 76 px, caderno (264 px, **redimensionável 220–640 px**), principal, agenda 314 px (354 px a partir de 1500). Folga de 14 px entre painéis e na borda. Caderno e agenda recolhem. |
| 620–1099 px (tablet) | barra de ícones; caderno e agenda viram gavetas de vidro. |
| < 620 px (celular) | uma coluna sem moldura; barra de abas flutuante embaixo; gavetas sobem de baixo com alça. |

Largura do caderno: arraste a alça na borda direita do painel, ou setas (±16 px, Shift ±48 px), Home restaura 264 px, duplo clique também. Guardada por aparelho em `lumos.cadw`. O teto garante pelo menos 520 px para o conteúdo principal.

Espaçamento: base 4 px; 14 px entre painéis; 16 px de respiro interno em cartões; 28 px de respiro no painel principal (16 px no celular).

## 6. Componentes

- **Cartão de grupo** (`.grp`, `.quad`, `.shop`, `.ref`, `.note`, `.flow`): vidro, raio 16, título 16,5 px/600, contagem à direita em 11,5 px (lime só no grupo "Hoje"). Sem borda colorida de acento; a identidade do grupo vem do título e, por categoria, do quadradinho colorido.
- **Linha de tarefa**: alça de arraste, checkbox 20 px, glifo de quadrante (formato carrega o significado: círculo cheio = importante e urgente; meio = importante; metade invertida = urgente; tracejado = nenhum), título 13,4 px, linha de metadados 11,5 px. Toque abre no lugar.
- **Cartão Agora**: gradiente lime 12% → vidro, borda lime 32%, rótulo AGORA em lime. O único elemento com lime de preenchimento maior.
- **Botão primário** (`.btn-done`, `.iconbtn.primary`): `--accent-fill` com `--accent-ink`. No máximo um por região.
- **Botão secundário** (`.btn-ghost`, `.iconbtn`): vidro realçado, borda de vidro, texto `--ink`.
- **Switch segmentado** (`.viewswitch`, `.seg`): trilho rebaixado, opção ativa em vidro realçado com borda. Ativo não usa lime.
- **Barra lateral**: item ativo em vidro realçado com borda; ícone ativo em lime. Sem barra colorida no lado.
- **Evento da agenda**: borda de 1 px e fundo da cor da categoria a 15%; eventos "Claude" em titânio. Hora atual: linha lime com brilho.
- **Campo**: fundo rebaixado, borda de vidro, foco com borda e halo lime.
- **Diálogo**: vidro a 90% sobre superfície, raio 20, título 16,8 px/600.
- **Toast**: superfície sólida, 13,4 px.

## 7. Movimento

Curto e raro: gaveta sobe em 220 ms; estrela do "Agora" brilha uma vez; alça do caderno cresce em 150 ms. `prefers-reduced-motion` desliga tudo.

## 8. Acessibilidade

- Texto normal ≥ 4,5:1 nos dois temas (tabela da seção 2).
- Foco visível: contorno de 2 px em `--accent`, com 2 px de afastamento.
- Alvos de toque ≥ 36 px nos botões de ícone do celular; checkbox 20 px com área clicável maior pela linha.
- A cor nunca é a única informação: quadrante tem formato, categoria tem nome, atraso tem texto "atrasado" além da cor.
- A alça do caderno é um `role="separator"` focável, com valor atual e teclado.
- Transparência reduzida e movimento reduzido respeitados.

## 9. O que não fazer

- Lime em categoria, em texto longo, em mais de um botão primário por região.
- Borda colorida de um lado só em cartão ou item (padrão "side tab").
- Título de tarefa em tamanho próximo ao do título de grupo.
- Vidro sobre vidro sobre vidro, ou vidro sem fundo atrás.
- Serifa: o app inteiro é Geist.
- Cinza puro: o neutro é sempre o titânio quente.

## 10. Pendências conhecidas

- Ícone do app e logo ainda são os azul-marinho e dourado antigos; um novo conjunto de ícones na paleta é trabalho à parte.
- Tema claro é uma tradução (fundo titânio claro, lime vira oliva como texto), não foi desenhado do zero.
- Diagrama do Sistema herda os tokens, mas o destaque dos nós-chave usa lime na borda; vale rever se o 10% estiver apertado.
