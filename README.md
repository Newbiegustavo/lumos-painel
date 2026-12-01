# Lumos

App web (instalável no PC e no celular) que lê e grava a planilha **Lumos** no Google Drive.
A planilha é a fonte de verdade de tarefas, categorias, caderno, compras, notas e do sistema de trabalho.

- `index.html`, `app.js`, `styles.css`: o app, publicado pelo GitHub Pages.
- `apps-script/Codigo.gs`: a ponte entre o app e a planilha. Fica colado no Apps Script da própria planilha.
- `config.js`: o endereço do Apps Script publicado. Não é segredo; sem o PIN, ele não lê nem grava nada.

## Publicar o Apps Script (uma vez)

1. Abra a planilha Lumos e vá em **Extensões > Apps Script**.
2. Apague o conteúdo do arquivo `Código.gs`, cole o conteúdo de `apps-script/Codigo.gs` e salve.
3. Em **Configurações do projeto** (engrenagem), no fim da página, **Propriedades do script > Adicionar propriedade**: nome `PIN`, valor com 12 caracteres ou mais. Salve.
4. De volta ao editor, escolha a função `autorizar` no menu ao lado de **Executar** e clique em **Executar**. O Google pede permissão para a planilha e a agenda. Como o script é seu e não passou por verificação, aparece um aviso: clique em **Avançado** e depois em **Acessar**.
5. **Implantar > Nova implantação**. Tipo: **App da Web**. Executar como: **Eu**. Quem pode acessar: **Qualquer pessoa**. Implante e copie o endereço que termina em `/exec`.

"Qualquer pessoa" é necessário para o app falar com o script sem login do Google. Quem guarda a porta é o PIN: sem ele, o script recusa tudo, e depois de 10 erros em 15 minutos bloqueia até a janela passar.

## Atualizar o Apps Script depois

Cole o código novo, salve e vá em **Implantar > Gerenciar implantações > editar (lápis) > Versão: Nova versão > Implantar**. O endereço continua o mesmo.

## Trocar o PIN

Mude a propriedade `PIN` nas Configurações do projeto. Os aparelhos conectados vão pedir o PIN novo.

## Regras da planilha

- Todas as células são texto. Datas em `AAAA-MM-DD`, horários em `HH:MM`, sim/não como `sim` e `nao`.
- `urgente` vazio significa automático: prazo em até 48 horas conta como urgente.
- `status`: `ativa`, `aguardando`, `concluida` ou `obsoleta` (arquivada). Tarefas não são apagadas.
- Tarefa ativa com `prazo` e `inicio` tem um evento na agenda "Claude"; o id fica em `evento_id`. Só a agenda "Claude" é alterada.

## Interface (desde a versão com três colunas)

- Computador (1100 px ou mais): barra de ícones à esquerda, **Caderno** numa coluna à esquerda, tarefas no centro e **Agenda** numa coluna à direita. Os dois ícones da barra (caderno e calendário) recolhem e abrem as colunas; a escolha fica guardada no aparelho.
- Tablet: barra de ícones; caderno e agenda abrem como gavetas laterais.
- Celular (menos de 620 px): barra de navegação embaixo; caderno e agenda abrem como gavetas que sobem, pelos ícones do topo. Tema, categorias e "Desconectar" ficam em Ajustes.
- Tarefas: o switch no topo alterna entre "Por urgência" e "Por categoria". A escolha fica no aparelho (`lumos.view`). Por categoria, cada grupo é ordenado por urgência: quadrante da matriz, depois prazo. Arrastar uma tarefa para outro grupo de categoria muda a categoria dela.
- Agenda: só leitura, dia e semana (próximos 7 dias).
- Clima: ícone e temperatura de Presidente Prudente (Open-Meteo, sem chave), com cache de 30 minutos no aparelho. Se a chamada falhar, o clima simplesmente não aparece. O tom do cabeçalho segue o horário local (aurora, dia, ocaso, noite), sem chamada externa.

## Abas novas da planilha (fazer uma vez, depois de aprovar o protótipo)

1. Cole a versão nova de `apps-script/Codigo.gs` no Apps Script da planilha e salve.
2. Escolha a função `prepararAbas` e clique em **Executar**. Ela cria:
   - **Categorias** com as colunas `id, nome, cor, ordem` e as cinco padrão: `k1` Clínica (trabalho), `k2` Aplicativo (Easy Clinic), `k3` Doméstico e cotidiano, `k4` Pessoal e familiar, `k5` Outros;
   - **Caderno** com as colunas `id, titulo, texto, ordem, atualizada`;
   - a coluna `categoria` no fim da aba **Tarefas**.
   Ela não apaga nem reescreve nada que já exista. Se preferir fazer à mão, crie as mesmas abas e colunas.
3. Publique uma nova versão (Implantar > Gerenciar implantações > Nova versão). O endereço continua o mesmo.

Enquanto o Apps Script antigo estiver publicado, o app mostra as cinco categorias padrão só para leitura, e criar categoria ou nota do caderno dá erro.

### Coluna `categoria` da aba Tarefas

Guarda o **id** da categoria (por exemplo `k1`), não o nome. Assim, renomear uma categoria não exige mexer nas tarefas. Para facilitar o Lumos no chat, o app também aceita o nome exato da categoria (sem diferenciar maiúsculas), mas o que o app grava é sempre o id. Vazio quer dizer "Sem categoria". Apagar uma categoria não mexe nas tarefas: elas passam a aparecer em "Sem categoria".
