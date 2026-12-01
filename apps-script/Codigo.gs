/**
 * Lumos: ponte entre o app web e a planilha Lumos.
 *
 * Vai colado no editor do Apps Script da própria planilha
 * (Extensões > Apps Script). O PIN fica em Configurações do projeto >
 * Propriedades do script, com o nome PIN. Nada secreto vive neste arquivo.
 *
 * O app só fala com doPost. Toda chamada leva o PIN; sem ele, nada é lido
 * nem gravado. Depois de 10 PINs errados em 15 minutos, tudo é recusado
 * até a janela passar.
 */

const TZ = 'America/Sao_Paulo';
const ABAS = {
  tarefas: 'Tarefas',
  compras: 'Compras',
  notas: 'Notas',
  sistema: 'Sistema',
  fluxo: 'Fluxo',
  categorias: 'Categorias',
  caderno: 'Caderno',
};
const PREFIXO = { tarefas: 't', compras: 'c', notas: 'n', sistema: 's', fluxo: 'f', categorias: 'k', caderno: 'p' };
/** Abas novas: se ainda não existirem, a leitura devolve lista vazia em vez de erro. */
const OPCIONAIS = ['categorias', 'caderno'];
/** Cabeçalhos das abas novas, usados por prepararAbas(). */
const CABECALHOS = {
  categorias: ['id', 'nome', 'cor', 'ordem'],
  caderno: ['id', 'titulo', 'texto', 'ordem', 'atualizada'],
};
/** As cinco categorias padrão. Os ids são fixos para o app e o Lumos (chat) poderem contar com eles. */
const CATEGORIAS_PADRAO = [
  ['k1', 'Clínica (trabalho)', '#72D4FF', '10'],
  ['k2', 'Aplicativo (Easy Clinic)', '#E4BA5C', '20'],
  ['k3', 'Doméstico e cotidiano', '#7FD1AE', '30'],
  ['k4', 'Pessoal e familiar', '#FF8C7A', '40'],
  ['k5', 'Outros', '#8FA3C4', '50'],
];
const STATUS = ['ativa', 'aguardando', 'concluida', 'obsoleta'];

function doGet() {
  return json_({ ok: true, servico: 'lumos', versao: 1 });
}

function doPost(e) {
  let req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, erro: 'Pedido inválido.' });
  }

  const pin = conferirPin_(req.pin);
  if (pin !== 'ok') return json_({ ok: false, erro: pin });

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    switch (req.acao) {
      case 'carregar':
        return json_({ ok: true, dados: carregar_() });
      case 'salvar':
        return json_({ ok: true, item: salvar_(req.aba, req.item) });
      case 'mover': {
        const item = req.campos ? salvar_(req.aba, Object.assign({}, req.campos, { id: req.id })) : null;
        if (Array.isArray(req.ordem)) reordenar_(req.aba, req.ordem);
        return json_({ ok: true, item: item });
      }
      case 'excluir':
        excluir_(req.aba, req.id);
        return json_({ ok: true });
      default:
        return json_({ ok: false, erro: 'Ação desconhecida.' });
    }
  } catch (err) {
    return json_({ ok: false, erro: String(err && err.message ? err.message : err) });
  } finally {
    lock.releaseLock();
  }
}

/* ---------- PIN ---------- */

function conferirPin_(pin) {
  const cache = CacheService.getScriptCache();
  const falhas = Number(cache.get('falhas') || 0);
  if (falhas >= 10) return 'bloqueado';
  const certo = PropertiesService.getScriptProperties().getProperty('PIN');
  if (!certo) return 'sem-pin';
  if (String(pin || '') === certo) return 'ok';
  cache.put('falhas', String(falhas + 1), 900);
  return 'pin';
}

/* ---------- leitura ---------- */

function carregar_() {
  return {
    tarefas: ler_('tarefas'),
    compras: ler_('compras'),
    notas: ler_('notas'),
    sistema: ler_('sistema'),
    fluxo: ler_('fluxo'),
    categorias: ler_('categorias'),
    caderno: ler_('caderno'),
    agenda: agenda_(),
    geradoEm: agora_(),
  };
}

function aba_(nome) {
  if (!ABAS[nome]) throw new Error('Aba desconhecida: ' + nome);
  const sh = SpreadsheetApp.getActive().getSheetByName(ABAS[nome]);
  if (!sh) throw new Error('A aba ' + ABAS[nome] + ' não existe na planilha.');
  return sh;
}

function ler_(nome) {
  if (OPCIONAIS.indexOf(nome) >= 0 && !SpreadsheetApp.getActive().getSheetByName(ABAS[nome])) return [];
  const valores = aba_(nome).getDataRange().getDisplayValues();
  const cab = valores.shift();
  return valores
    .filter(function (r) { return r[0]; })
    .map(function (r) {
      const o = {};
      cab.forEach(function (c, i) { o[c] = r[i]; });
      return o;
    });
}

function config_(chave) {
  const sh = SpreadsheetApp.getActive().getSheetByName('Config');
  if (!sh) return '';
  const linhas = sh.getDataRange().getDisplayValues();
  for (let i = 1; i < linhas.length; i++) if (linhas[i][0] === chave) return linhas[i][1];
  return '';
}

/** Compromissos dos próximos 7 dias (hoje incluído) de todas as agendas visíveis. Só leitura. */
function agenda_() {
  const claudeId = config_('agenda_claude_id');
  const hoje = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  const inicio = Utilities.parseDate(hoje + ' 00:00', TZ, 'yyyy-MM-dd HH:mm');
  const fim = new Date(inicio.getTime() + 7 * 864e5);
  const saida = [];
  CalendarApp.getAllCalendars().forEach(function (cal) {
    if (!cal.isSelected() || cal.isHidden()) return;
    let eventos;
    try { eventos = cal.getEvents(inicio, fim); } catch (err) { return; }
    eventos.forEach(function (ev) {
      try {
        if (ev.getMyStatus && ev.getMyStatus() === CalendarApp.GuestStatus.NO) return;
      } catch (err) { /* agendas compartilhadas podem não informar o status */ }
      const diaInteiro = ev.isAllDayEvent();
      const ini = diaInteiro ? ev.getAllDayStartDate() : ev.getStartTime();
      saida.push({
        id: ev.getId().replace(/@google\.com$/, ''),
        titulo: ev.getTitle() || '(sem título)',
        dia: Utilities.formatDate(ini, TZ, 'yyyy-MM-dd'),
        inicio: diaInteiro ? '' : Utilities.formatDate(ev.getStartTime(), TZ, 'HH:mm'),
        fim: diaInteiro ? '' : Utilities.formatDate(ev.getEndTime(), TZ, 'HH:mm'),
        diaInteiro: diaInteiro,
        agenda: cal.getName(),
        cor: cal.getColor(),
        daClaude: cal.getId() === claudeId,
      });
    });
  });
  saida.sort(function (a, b) {
    return (a.dia + (a.diaInteiro ? '00:00' : a.inicio)).localeCompare(b.dia + (b.diaInteiro ? '00:00' : b.inicio));
  });
  return saida;
}

/* ---------- escrita ---------- */

function salvar_(nome, item) {
  if (!item || typeof item !== 'object') throw new Error('Item vazio.');
  const sh = aba_(nome);
  const valores = sh.getDataRange().getDisplayValues();
  const cab = valores[0];

  let linha = -1;
  if (item.id) {
    for (let i = 1; i < valores.length; i++) if (valores[i][0] === String(item.id)) { linha = i; break; }
  }

  const novo = {};
  cab.forEach(function (c, i) { novo[c] = linha > 0 ? valores[linha][i] : ''; });
  cab.forEach(function (c) {
    if (c === 'atualizada' || c === 'evento_id') return;
    if (Object.prototype.hasOwnProperty.call(item, c)) novo[c] = item[c] == null ? '' : String(item[c]);
  });

  if (!novo.id) novo.id = PREFIXO[nome] + Date.now().toString(36);
  if (!novo.ordem && cab.indexOf('ordem') >= 0) novo.ordem = String(maiorOrdem_(valores, cab) + 10);
  if (cab.indexOf('atualizada') >= 0) novo.atualizada = agora_();

  if (nome === 'tarefas') {
    if (!novo.titulo) throw new Error('A tarefa precisa de um título.');
    if (STATUS.indexOf(novo.status) < 0) novo.status = 'ativa';
    if (['sim', 'nao'].indexOf(novo.importante) < 0) novo.importante = 'nao';
    if (['sim', 'nao', ''].indexOf(novo.urgente) < 0) novo.urgente = '';
    const hoje = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
    if (!novo.criada) novo.criada = hoje;
    if (novo.status === 'concluida') { if (!novo.concluida) novo.concluida = hoje; }
    else novo.concluida = '';
    sincronizarAgenda_(novo);
  }
  if (nome === 'categorias') {
    novo.nome = String(novo.nome || '').trim().slice(0, 60);
    if (!novo.nome) throw new Error('A categoria precisa de um nome.');
    if (!/^#[0-9a-fA-F]{6}$/.test(novo.cor)) novo.cor = '#8FA3C4';
  }
  if (nome === 'caderno' && !String(novo.titulo || '').trim()) novo.titulo = 'Nota';
  if (nome === 'notas' && !novo.data) novo.data = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  if (nome === 'compras' && !novo.feito) novo.feito = 'nao';

  const linhaValores = cab.map(function (c) { return seguro_(novo[c] || ''); });
  const destino = linha > 0 ? linha + 1 : sh.getLastRow() + 1;
  sh.getRange(destino, 1, 1, cab.length).setNumberFormat('@').setValues([linhaValores]);
  return novo;
}

function reordenar_(nome, ids) {
  const sh = aba_(nome);
  const valores = sh.getDataRange().getDisplayValues();
  const cab = valores[0];
  const col = cab.indexOf('ordem');
  if (col < 0) return;
  const posicao = {};
  ids.forEach(function (id, i) { posicao[String(id)] = String((i + 1) * 10); });
  const coluna = valores.slice(1).map(function (r) {
    return [Object.prototype.hasOwnProperty.call(posicao, r[0]) ? posicao[r[0]] : r[col]];
  });
  if (coluna.length) sh.getRange(2, col + 1, coluna.length, 1).setNumberFormat('@').setValues(coluna);
}

function excluir_(nome, id) {
  if (nome === 'tarefas') throw new Error('Tarefas não são apagadas; use Arquivar.');
  const sh = aba_(nome);
  const valores = sh.getDataRange().getDisplayValues();
  for (let i = 1; i < valores.length; i++) {
    if (valores[i][0] === String(id)) { sh.deleteRow(i + 1); return; }
  }
}

/* ---------- agenda "Claude" ---------- */

/**
 * Mão única: tarefa ativa com prazo e horário de início tem um evento na
 * agenda "Claude". Sem horário, concluída ou arquivada, o evento sai.
 * Só a agenda "Claude" (id na aba Config) é tocada.
 */
function sincronizarAgenda_(t) {
  const id = config_('agenda_claude_id');
  const cal = id && CalendarApp.getCalendarById(id);
  if (!cal) throw new Error('Agenda "Claude" não encontrada; nada foi gravado.');

  let ev = null;
  if (t.evento_id) {
    ev = cal.getEventById(t.evento_id) || cal.getEventById(t.evento_id + '@google.com');
  }

  const quer = t.status === 'ativa' && /^\d{4}-\d{2}-\d{2}$/.test(t.prazo) && /^\d{2}:\d{2}$/.test(t.inicio);
  if (!quer) {
    if (ev) ev.deleteEvent();
    t.evento_id = '';
    return;
  }

  const ini = Utilities.parseDate(t.prazo + ' ' + t.inicio, TZ, 'yyyy-MM-dd HH:mm');
  let fim = /^\d{2}:\d{2}$/.test(t.fim)
    ? Utilities.parseDate(t.prazo + ' ' + t.fim, TZ, 'yyyy-MM-dd HH:mm')
    : new Date(ini.getTime() + 36e5);
  if (fim <= ini) fim = new Date(ini.getTime() + 36e5);

  if (ev) {
    if (ev.getTitle() !== t.titulo) ev.setTitle(t.titulo);
    ev.setTime(ini, fim);
    ev.setDescription(t.detalhes || '');
  } else {
    ev = cal.createEvent(t.titulo, ini, fim, { description: t.detalhes || '' });
  }
  t.evento_id = ev.getId().replace(/@google\.com$/, '');
}

/* ---------- utilidades ---------- */

function maiorOrdem_(valores, cab) {
  const col = cab.indexOf('ordem');
  let max = 0;
  for (let i = 1; i < valores.length; i++) max = Math.max(max, Number(valores[i][col]) || 0);
  return max;
}

function agora_() {
  return Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd'T'HH:mm");
}

/** Texto que começa com "=" viraria fórmula; o apóstrofo mantém como texto. */
function seguro_(v) {
  // A coluna já está formatada como texto ('@'), então "=..." não vira fórmula.
  // Um apóstrofo aqui apareceria na célula.
  return String(v);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** Rode uma vez pelo editor para autorizar planilha e agenda. Não muda nada. */
function autorizar() {
  const d = carregar_();
  Logger.log('Tarefas: %s. Compromissos nos próximos 7 dias: %s.', d.tarefas.length, d.agenda.length);
}

/**
 * Rode uma vez pelo editor depois de colar esta versão. Cria as abas
 * "Categorias" (com as cinco padrão) e "Caderno", e acrescenta a coluna
 * "categoria" ao fim da aba Tarefas. Não apaga nem reescreve nada que já
 * exista; pode ser rodada de novo sem efeito.
 */
function prepararAbas() {
  const ss = SpreadsheetApp.getActive();
  Object.keys(CABECALHOS).forEach(function (nome) {
    if (ss.getSheetByName(ABAS[nome])) return;
    const sh = ss.insertSheet(ABAS[nome]);
    const cab = CABECALHOS[nome];
    sh.getRange(1, 1, 1, cab.length).setValues([cab]);
    if (nome === 'categorias') {
      sh.getRange(2, 1, CATEGORIAS_PADRAO.length, cab.length).setNumberFormat('@').setValues(CATEGORIAS_PADRAO);
    }
  });
  const t = aba_('tarefas');
  const cab = t.getRange(1, 1, 1, t.getLastColumn()).getDisplayValues()[0];
  if (cab.indexOf('categoria') < 0) t.getRange(1, cab.length + 1).setValue('categoria');
}
