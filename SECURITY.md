# Revisão de segurança (30/11/2026)

Escopo: o app (`index.html`, `app.js`, `styles.css`, `sw.js`, `config.js`), o Apps Script (`apps-script/Codigo.gs`) e o que o repositório público expõe.

## O que o repositório expõe

- Nenhum segredo no código. O PIN fica nas propriedades do script, não no repositório (verificado com busca por padrões de PIN, tokens e senhas).
- `config.js` tem só o endereço `/exec`. Sem o PIN, ele não lê nem grava nada. Doc do Apps Script: `doGet` só devolve a versão.
- Nenhum dado de tarefa ou compromisso está no repositório.

## Achados

| Gravidade | Achado | Situação |
|---|---|---|
| Média | **Bloqueio global por tentativas.** 10 PINs errados em 15 minutos bloqueiam todos os acessos, inclusive o seu. Qualquer pessoa com o endereço `/exec` pode manter o bloqueio ativo. O Lumos no chat não é afetado, porque usa o conector do Sheets. | Mantido. O Apps Script não identifica quem chama, então não há como limitar por origem sem mudar de desenho. Mitigação: PIN longo. |
| Média | **Força bruta.** O limite de 10 erros a cada 15 minutos dá cerca de 960 tentativas por dia. Com PIN de 12 caracteres ou mais, isso é inviável; com PIN curto, não. | Recomendado: PIN de 12 caracteres ou mais. |
| Média | **PIN e cópia dos dados no navegador.** O PIN e um retrato das tarefas ficam em `localStorage`, em texto puro, no aparelho. Quem tiver acesso ao navegador ou a um script injetado consegue lê-los. | Não corrigido (exige criptografia com chave do usuário). Mitigação: bloqueio de tela do celular e do PC. |
| Baixa | **Injeção de fórmula na planilha.** Um texto começando com `=` poderia virar fórmula. | Corrigido de forma indireta: a coluna é formatada como texto antes de gravar. Ainda não testei isso numa planilha real; quando você usar, confira uma linha com `=1+1`. |
| Baixa | **Valores inválidos em `importante` e `urgente`.** Qualquer texto era gravado e a matriz caía no quadrante errado. | Corrigido: só `sim`/`nao` (e vazio para `urgente`). |
| Baixa | **Sem política de conteúdo.** O GitHub Pages não permite cabeçalhos HTTP, então não há proteção contra clickjacking. | Adicionada CSP por meta tag: scripts só do próprio site; conexões só para o Apps Script. `frame-ancestors` não funciona em meta, então clickjacking continua aberto. Risco baixo: o app só mostra dados depois do PIN. |
| Baixa | **Todas as leituras de agenda vão ao app.** Títulos de compromissos de todas as agendas visíveis são enviados ao app, só com o PIN. | Aceito. Se a agenda for compartilhada, quem tem o PIN vê os títulos. |

## Verificado sem achado

- Escrita na agenda: só na agenda "Claude" (id na aba Config); `evento_id` não é aceito do cliente.
- Escrita concorrente: `LockService` protege a gravação.
- Entrada HTML no app: todo texto passa por escape antes de virar HTML; sem `innerHTML` com conteúdo não escapado; sem `eval`, sem handlers inline.
- Service worker: guarda só a casca do próprio site; respostas do Apps Script não entram no cache.
- CSRF: o navegador não envia o PIN sozinho; páginas de outros sites não conseguem lê-lo.

## Mudanças da interface nova (01/12/2026)

- **CSP**: `connect-src` agora inclui `https://api.open-meteo.com`, para o clima. A chamada vai sem cookies (`credentials: 'omit'`) e sem referer, leva só as coordenadas fixas de Presidente Prudente e nenhum dado da planilha. O resultado fica em `localStorage` (`lumos.wx`) por 30 minutos.
- **Abas novas**: `Categorias` e `Caderno` passam pelo mesmo `salvar_`, que só copia colunas do cabeçalho e ignora `evento_id` e `atualizada` vindos do app. A cor da categoria é aceita só como `#RRGGBB`; no app, cores fora desse formato viram a cor neutra antes de entrar em `style`.
- **Exclusão**: categorias e notas do caderno podem ser apagadas pelo app (com confirmação). Tarefas continuam sem exclusão.
- O texto do caderno também fica na cópia local do aparelho, como o resto dos dados.

## Não testado

- Comportamento real do Apps Script e da planilha (testei com um servidor simulado e com stubs do Apps Script).
- Ataques contra o endereço `/exec` a partir de fora; isso depende do Google.
