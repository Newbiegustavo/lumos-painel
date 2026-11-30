# Lumos

App web (instalável no PC e no celular) que lê e grava a planilha **Lumos** no Google Drive.
A planilha é a fonte de verdade de tarefas, compras, notas e do sistema de trabalho.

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
