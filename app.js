'use strict';
/* Lumos: app web. Lê e grava na planilha Lumos através do Apps Script. */

/* ---------- utilidades ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} }
};
function inline(s) {
  let h = esc(s);
  h = h.replace(/\*\*([^*]+)\*\*/g, (m, x) => /\+/.test(x) && x.length < 40 ? x.split(/\s*\+\s*/).map(k => `<kbd>${k}</kbd>`).join(' + ') : `<strong>${x}</strong>`);
  h = h.replace(/`([^`]+)`/g, '<code>$1</code>');
  return h;
}
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => iso(new Date());
const addDays = (s, n) => { const d = new Date(s + 'T12:00'); d.setDate(d.getDate() + n); return iso(d); };
const dayDiff = s => Math.round((new Date(s + 'T12:00') - new Date(today() + 'T12:00')) / 864e5);
const WD = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const WDL = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const toMin = hhmm => { const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || ''); return m ? +m[1] * 60 + +m[2] : null; };
const hLabel = hhmm => { const [h, m] = hhmm.split(':'); return `${+h}h${m === '00' ? '' : m}`; };
const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
const byOrder = (a, b) => (Number(a.ordem) || 0) - (Number(b.ordem) || 0);

/* ---------- estado ---------- */
let S = store.get('lumos.snapshot', null);
let PIN = store.get('lumos.pin', '');
let ENDPOINT = window.LUMOS_ENDPOINT || store.get('lumos.endpoint', '');
let online = navigator.onLine;
let busy = 0;
let lastLoad = 0;
let dragging = null;
let renderPending = false;
const skipped = new Set();
const foldMemo = store.get('lumos.foldsv2', {});
const isOpen = (key, def) => (key in foldMemo ? !!foldMemo[key] : def);

/* ---------- API ---------- */
const ERROS = {
  pin: 'PIN incorreto.',
  bloqueado: 'Muitas tentativas com PIN errado. Espere 15 minutos.',
  'sem-pin': 'O PIN ainda não foi definido no Apps Script.'
};
async function api(body) {
  if (!ENDPOINT) throw Object.assign(new Error('Endereço do Apps Script não configurado.'), { code: 'config' });
  let r;
  try {
    r = await fetch(ENDPOINT, { method: 'POST', body: JSON.stringify({ ...body, pin: PIN }), headers: { 'Content-Type': 'text/plain;charset=utf-8' } });
  } catch (e) {
    throw Object.assign(new Error('Sem conexão.'), { code: 'rede' });
  }
  let j;
  try { j = await r.json(); } catch { throw Object.assign(new Error('Resposta inesperada do Apps Script.'), { code: 'resposta' }); }
  if (!j.ok) throw Object.assign(new Error(ERROS[j.erro] || j.erro || 'Erro desconhecido.'), { code: j.erro });
  return j;
}
function setBusy(d) {
  busy = Math.max(0, busy + d);
  $('#refresh').classList.toggle('spin', busy > 0);
  paintStatus();
}
function setOnline(v) {
  online = v;
  $('#offline').hidden = v;
  paintStatus();
}
function paintStatus() {
  const dot = $('#dot');
  dot.className = 'dot ' + (busy ? 'busy' : online ? 'ok' : 'off');
  const d = new Date();
  const narrow = innerWidth < 620;
  let t = narrow ? `${WD[d.getDay()]}, ${d.getDate()}/${d.getMonth() + 1}` : `${WDL[d.getDay()]}, ${d.getDate()} de ${MONTHS[d.getMonth()]}`;
  if (busy) t += narrow ? ', salvando…' : '. Salvando…';
  else if (S && S.geradoEm) t += narrow ? `, lido ${S.geradoEm.slice(11, 16)}` : `. Atualizado às ${S.geradoEm.slice(11, 16)}`;
  $('#today-line').textContent = t;
}
function persist() { store.set('lumos.snapshot', S); }

async function load(opts = {}) {
  if (!PIN || !ENDPOINT) return showSetup();
  setBusy(1);
  try {
    const j = await api({ acao: 'carregar' });
    S = j.dados; lastLoad = Date.now(); persist(); setOnline(true);
    showApp(); render();
  } catch (e) {
    if (['pin', 'bloqueado', 'sem-pin', 'config'].includes(e.code)) { showSetup(e.message); return; }
    if (e.code === 'rede') setOnline(false);
    if (!opts.quiet) toast(e.message);
    if (S) { showApp(); render(); }
  } finally { setBusy(-1); }
}

/** Escrita otimista: muda a tela na hora e desfaz se o Apps Script recusar. */
async function mutate(body, optimistic, onResult) {
  if (!online) { toast('Sem conexão. Por enquanto, só leitura.'); return; }
  const backup = JSON.stringify(S);
  optimistic && optimistic();
  persist(); render();
  setBusy(1);
  try {
    const j = await api(body);
    onResult && onResult(j);
    persist(); render();
  } catch (e) {
    S = JSON.parse(backup); persist(); render();
    if (e.code === 'rede') setOnline(false);
    toast('Não salvou: ' + e.message);
  } finally { setBusy(-1); }
}
function replaceItem(aba, id, item) {
  const list = S[aba];
  const i = list.findIndex(x => x.id === id);
  if (i >= 0) list[i] = item; else list.push(item);
}
function save(aba, item) {
  const isNew = !item.id;
  const tmp = 'tmp' + Date.now();
  return mutate({ acao: 'salvar', aba, item },
    () => {
      if (isNew) S[aba].push({ ...item, id: tmp, ordem: item.ordem || '99999' });
      else Object.assign(S[aba].find(x => x.id === item.id) || {}, item);
    },
    j => replaceItem(aba, isNew ? tmp : item.id, j.item));
}
function remove(aba, id) {
  return mutate({ acao: 'excluir', aba, id }, () => { S[aba] = S[aba].filter(x => x.id !== id); });
}
function move(aba, id, campos, ordem) {
  return mutate({ acao: 'mover', aba, id, campos, ordem },
    () => {
      const it = S[aba].find(x => x.id === id);
      if (it && campos) Object.assign(it, campos);
      if (ordem) ordem.forEach((oid, i) => { const o = S[aba].find(x => x.id === oid); if (o) o.ordem = String((i + 1) * 10); });
    },
    j => { if (j.item) replaceItem(aba, id, j.item); });
}
const find = (aba, id) => S && S[aba] && S[aba].find(x => x.id === id);
const pendingId = id => String(id).startsWith('tmp');

/* ---------- tarefas: modelo ---------- */
const isImp = t => t.importante === 'sim';
const autoUrg = t => !!t.prazo && dayDiff(t.prazo) <= 2;
const isUrg = t => t.urgente === 'sim' ? true : t.urgente === 'nao' ? false : autoUrg(t);
const quad = t => isImp(t) ? (isUrg(t) ? 1 : 2) : (isUrg(t) ? 3 : 4);
const QUADS = {
  1: { nome: 'Fazer', sub: 'Importante e urgente', imp: 'sim', urg: 'sim' },
  2: { nome: 'Agendar', sub: 'Importante, não urgente', imp: 'sim', urg: 'nao' },
  3: { nome: 'Encaixar ou delegar', sub: 'Urgente, não importante', imp: 'nao', urg: 'sim' },
  4: { nome: 'Talvez largar', sub: 'Nem importante nem urgente', imp: 'nao', urg: 'nao' }
};
function win(t) {
  const s = toMin(t.inicio);
  if (s == null) return null;
  const f = toMin(t.fim);
  return { start: s, end: f != null && f > s ? f : s + 60, label: hLabel(t.inicio) + (t.fim ? '–' + hLabel(t.fim) : '') };
}
function bucket(t) {
  if (t.status === 'aguardando') return 'aguardando';
  if (t.status === 'concluida' || t.status === 'obsoleta') return 'concluidas';
  if (!t.prazo) return 'semdata';
  const dd = dayDiff(t.prazo);
  if (dd <= 0) return 'hoje';
  if (dd <= 7) return 'breve';
  return 'depois';
}
function rankToday(t) {
  const w = win(t);
  const isToday = t.prazo && dayDiff(t.prazo) === 0;
  if (w && isToday && nowMin() >= w.start - 10 && nowMin() < w.end) return -1000;
  const late = t.prazo && dayDiff(t.prazo) < 0;
  const future = w && isToday && nowMin() < w.start - 10;
  return (late ? -100 : 0) + quad(t) * 10 + (future ? 25 : 0) + (Number(t.ordem) || 0) / 1e5;
}
function splitDetails(s) {
  const text = [], items = [];
  for (const line of String(s || '').split(/\r?\n/)) {
    const m = /^(\s*)[-*]\s+(.*)$/.exec(line);
    if (m) items.push({ depth: Math.floor(m[1].length / 2), text: m[2] });
    else if (line.trim()) text.push(line.trim());
  }
  return { text: text.join(' '), items };
}
function itemsHtml(items) {
  if (!items.length) return '';
  let h = '<ul>', depth = 0;
  for (const it of items) {
    while (it.depth > depth) { h += '<ul>'; depth++; }
    while (it.depth < depth) { h += '</ul>'; depth--; }
    h += `<li>${inline(it.text)}</li>`;
  }
  while (depth-- >= 0) h += '</ul>';
  return h;
}

/* ---------- glifos ---------- */
const MOON_COL = { 1: 'var(--coral)', 2: 'var(--gold)', 3: 'var(--amber)', 4: 'var(--muted)' };
function moon(q) {
  const col = MOON_COL[q], lab = esc(QUADS[q].sub);
  if (q === 1) return `<svg class="moon" viewBox="0 0 14 14" role="img" aria-label="${lab}"><circle cx="7" cy="7" r="6" fill="${col}"/></svg>`;
  if (q === 4) return `<svg class="moon" viewBox="0 0 14 14" role="img" aria-label="${lab}"><circle cx="7" cy="7" r="5.4" fill="none" stroke="${col}" stroke-dasharray="2 2"/></svg>`;
  if (q === 3) return `<svg class="moon" viewBox="0 0 14 14" role="img" aria-label="${lab}"><circle cx="7" cy="7" r="5.6" fill="none" stroke="${col}" stroke-width="1.2"/><path d="M7 1.4a5.6 5.6 0 0 1 0 11.2z" fill="${col}"/><ellipse cx="7" cy="7" rx="3" ry="5.6" fill="${col}"/></svg>`;
  return `<svg class="moon" viewBox="0 0 14 14" role="img" aria-label="${lab}"><circle cx="7" cy="7" r="5.6" fill="none" stroke="${col}" stroke-width="1.2"/><path d="M7 1.4a5.6 5.6 0 0 1 0 11.2z" fill="${col}"/></svg>`;
}
const CHECK = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`;
const CHEV = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 9l6 6 6-6"/></svg>`;
const GRIP = `<svg width="10" height="16" viewBox="0 0 10 16" fill="currentColor"><circle cx="2.5" cy="3" r="1.4"/><circle cx="7.5" cy="3" r="1.4"/><circle cx="2.5" cy="8" r="1.4"/><circle cx="7.5" cy="8" r="1.4"/><circle cx="2.5" cy="13" r="1.4"/><circle cx="7.5" cy="13" r="1.4"/></svg>`;
const grip = () => `<button class="grip" type="button" aria-label="Arrastar" title="Arrastar">${GRIP}</button>`;

function whenBadge(t) {
  const w = win(t);
  if (!t.prazo && !w) return '';
  const parts = []; let cls = '';
  if (t.prazo) {
    const dd = dayDiff(t.prazo);
    if (dd < 0) { cls = 'late'; parts.push(dd === -1 ? 'era ontem' : `atrasada ${-dd}d`); }
    else if (dd === 0) { if (!w) parts.push('hoje'); }
    else if (dd === 1) { cls = 'soon'; parts.push('amanhã'); }
    else { const d = new Date(t.prazo + 'T12:00'); cls = dd <= 7 ? 'soon' : ''; parts.push(`${WD[d.getDay()]} ${d.getDate()}/${d.getMonth() + 1}`); }
  }
  if (w) parts.push(w.label);
  return parts.length ? `<span class="when ${cls}">${esc(parts.join(', '))}</span>` : '';
}

function taskLi(t, opts = {}) {
  const done = t.status === 'concluida' || t.status === 'obsoleta';
  const d = splitDetails(t.detalhes);
  const has = d.items.length > 0;
  const auto = opts.matrix && !t.urgente && autoUrg(t) ? '<span class="auto" title="Urgente porque o prazo está perto">auto</span>' : '';
  return `<li class="task${done ? ' is-done' : ''}" data-kind="tarefas" data-id="${esc(t.id)}">
    <div class="task-row">
      ${grip()}
      ${opts.matrix ? '' : `<button class="check" type="button" aria-label="${done ? 'Reabrir' : 'Marcar como feita'}" aria-pressed="${done}">${CHECK}</button>`}
      <div class="t-main" data-edit role="button" tabindex="0">
        <div class="t-title">${opts.noMoon ? '' : moon(quad(t))}<span class="txt">${inline(t.titulo)}</span></div>
        ${d.text ? `<div class="t-meta">${inline(d.text)}</div>` : ''}
        ${t.status === 'obsoleta' ? '<div class="t-meta">Arquivada</div>' : ''}
      </div>
      <div class="t-right">${opts.noWhen ? '' : whenBadge(t)}${auto}${has ? `<button class="more" type="button" aria-label="Detalhes" aria-expanded="false">${CHEV}</button>` : ''}</div>
    </div>
    ${has ? `<div class="t-sub">${itemsHtml(d.items)}</div>` : ''}
  </li>`;
}

/* ---------- render: tarefas ---------- */
function quip(state) {
  const h = new Date().getHours();
  const hello = h < 5 ? 'Ainda acordado?' : h < 12 ? 'Bom dia.' : h < 18 ? 'Boa tarde.' : 'Boa noite.';
  const lines = {
    late: [`${hello} Tem coisa que era para antes. Ainda dá para ser agora.`, 'Primeiro o que ficou para trás. Sem drama, só ordem.'],
    many: [`${hello} Muita coisa hoje. Por isso você só vê uma de cada vez.`, 'O dia está cheio. A boa notícia é que você só precisa da primeira.'],
    some: [`${hello} Dia administrável. Eu verifiquei.`, 'Pouca coisa e bem definida. Raro. Aproveite.'],
    none: ['Nada para hoje. Suspeito, mas aceito.', 'Hoje está limpo. Se quiser adiantar algo, olhe "Em breve".'],
    clear: ['Tudo de hoje está feito. Pode ir viver.', 'Lista de hoje zerada. Vou fingir que não estou impressionado.']
  }[state];
  return lines[new Date().getDate() % lines.length];
}

function agendaHtml() {
  const evs = (S.agenda || []);
  const taskEvents = new Set(S.tarefas.map(t => t.evento_id).filter(Boolean));
  const hoje = today();
  const list = evs.filter(e => e.dia === hoje && !taskEvents.has(e.id));
  const tomorrow = evs.filter(e => e.dia === addDays(hoje, 1) && !taskEvents.has(e.id));
  const n = nowMin();
  const row = e => {
    const s = toMin(e.inicio), f = toMin(e.fim);
    const past = e.dia === hoje && f != null && f <= n;
    const now = e.dia === hoje && s != null && s <= n && f > n;
    return `<div class="ev${past ? ' past' : ''}${now ? ' nowish' : ''}"><time>${e.diaInteiro ? 'dia todo' : esc(e.inicio + '–' + e.fim)}</time>
      <div class="ev-t"><i style="background:${esc(e.cor || 'var(--muted)')}"></i><span>${esc(e.titulo)} <small>${esc(e.agenda)}</small></span></div></div>`;
  };
  return `<details class="day sect" data-fold="agenda" aria-label="Agenda de hoje"${isOpen('agenda', true) ? ' open' : ''}>
    <summary><h2>Seu dia na agenda</h2><span class="n">${list.length ? list.length + (list.length === 1 ? ' compromisso' : ' compromissos') : ''}</span>${CHEV}</summary>
    ${list.length ? list.map(row).join('') : '<div class="empty">Nenhum compromisso hoje fora das suas tarefas.</div>'}
    ${tomorrow.length ? `<details class="fold quiet" style="margin-top:8px" data-fold="amanha"${isOpen('amanha', false) ? ' open' : ''}><summary><span class="s-title">Amanhã</span><span class="s-n">${tomorrow.length}</span><span class="chev">${CHEV}</span></summary><div style="padding:0 16px 10px">${tomorrow.map(row).join('')}</div></details>` : ''}
  </details>`;
}

function renderTasks() {
  const T = S.tarefas;
  const B = { hoje: [], breve: [], semdata: [], depois: [], aguardando: [], concluidas: [] };
  for (const t of T) B[bucket(t)].push(t);
  for (const k of Object.keys(B)) B[k].sort(byOrder);
  B.breve.sort((a, b) => a.prazo.localeCompare(b.prazo) || byOrder(a, b));
  B.depois.sort((a, b) => a.prazo.localeCompare(b.prazo) || byOrder(a, b));
  B.concluidas.sort((a, b) => (b.concluida || b.atualizada || '').localeCompare(a.concluida || a.atualizada || ''));

  const ranked = [...B.hoje].sort((a, b) => rankToday(a) - rankToday(b));
  const focus = ranked.find(t => !skipped.has(t.id)) || ranked[0];
  const rest = B.hoje.filter(t => t !== focus);
  const late = B.hoje.filter(t => dayDiff(t.prazo) < 0).length;
  const state = !B.hoje.length ? (B.concluidas.some(t => t.concluida === today()) ? 'clear' : 'none') : late ? 'late' : B.hoje.length > 4 ? 'many' : 'some';
  $('#c-tasks').textContent = B.hoje.length || '';

  let h = `<h2 class="greet serif">${esc(quip(state))}</h2>
    <p class="greet-sub">${B.hoje.length ? `${B.hoje.length === 1 ? 'Uma coisa' : B.hoje.length + ' coisas'} para hoje. Comece pela de cima e ignore o resto até terminar.` : 'Nenhuma tarefa com prazo hoje. O resto está guardado abaixo.'}</p>`;
  h += agendaHtml();

  if (focus) {
    const w = win(focus);
    const d = splitDetails(focus.detalhes);
    const why = rankToday(focus) === -1000 ? `Está no horário agora (${w.label}).`
      : dayDiff(focus.prazo) < 0 ? 'Ficou para trás. Resolver isto alivia o resto.'
      : quad(focus) === 1 ? 'Importante e urgente.' : 'A próxima da fila.';
    h += `<article class="now" data-kind="tarefas" data-id="${esc(focus.id)}">
      <svg class="star" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 1l2.6 8.4L23 12l-8.4 2.6L12 23l-2.6-8.4L1 12l8.4-2.6z"/></svg>
      <div class="now-label">${moon(quad(focus))} Agora ${w ? `<span class="when" style="margin-left:4px">${esc(w.label)}</span>` : ''}</div>
      <h3 class="now-title serif">${inline(focus.titulo)}</h3>
      <p class="now-why">${esc(why)}${d.text ? ' ' + inline(d.text) : ''}</p>
      ${d.items.length ? `<ul class="steps">${itemsHtml(d.items).replace(/^<ul>|<\/ul>$/g, '')}</ul>` : ''}
      <div class="now-actions">
        <button class="btn-done" type="button" data-act="done-focus">${CHECK} Feito</button>
        <button class="btn-ghost" type="button" data-act="edit-focus">Editar</button>
        ${rest.length ? '<button class="btn-ghost" type="button" data-act="skip-focus">Agora não</button>' : ''}
      </div>
    </article>`;
  }

  h += `<details class="sec sect" data-fold="resto" data-drop="hoje" data-kind="tarefas"${isOpen('resto', true) ? ' open' : ''}><summary class="sec-head"><h2>${focus ? 'Depois, ainda hoje' : 'Hoje'}</h2><span class="aside">${rest.length} na fila</span>${CHEV}</summary>
    <ul class="list">${rest.map(t => taskLi(t)).join('')}</ul></details>`;

  const fold = (key, title, list, aside, quiet) => `<details class="fold${quiet ? ' quiet' : ''}" data-fold="${key}" data-drop="${key}" data-kind="tarefas"${isOpen(key, false) ? ' open' : ''}>
    <summary><span class="s-title">${title}</span><span class="s-n">${aside}</span><span class="chev">${CHEV}</span></summary>
    <ul class="list">${list.map(t => taskLi(t)).join('')}</ul></details>`;
  h += '<div class="sec">';
  h += fold('breve', 'Em breve', B.breve, `${B.breve.length} nos próximos 7 dias`);
  h += fold('semdata', 'Sem data', B.semdata, `${B.semdata.length} esperando um lugar na agenda`);
  h += fold('depois', 'Mais para frente', B.depois, `${B.depois.length}`);
  h += fold('aguardando', 'Aguardando alguém', B.aguardando, `${B.aguardando.length}`);
  h += fold('concluidas', 'Concluídas e arquivadas', B.concluidas.slice(0, 30), `${B.concluidas.length}`, true);
  h += '</div>';
  h += `<div class="legend" aria-label="Legenda">${[1, 2, 3, 4].map(q => `<span>${moon(q)} ${esc(QUADS[q].sub)}</span>`).join('')}</div>`;
  $('#p-tasks').innerHTML = h;
}

/* ---------- render: matriz ---------- */
function renderMatrix() {
  const act = S.tarefas.filter(t => t.status === 'ativa');
  const Q = { 1: [], 2: [], 3: [], 4: [] };
  for (const t of act) Q[quad(t)].push(t);
  for (const q in Q) Q[q].sort((a, b) => (a.prazo || '9999').localeCompare(b.prazo || '9999') || byOrder(a, b));
  const box = q => `<div class="quad q${q}" data-drop="q${q}" data-kind="tarefas">
    <h3>${moon(+q)} ${esc(QUADS[q].nome)}</h3><div class="q-sub">${esc(QUADS[q].sub)}. ${Q[q].length}</div>
    <ul class="list">${Q[q].map(t => taskLi(t, { matrix: true, noMoon: true })).join('')}</ul></div>`;
  $('#p-matrix').innerHTML = `<p class="matrix-intro">As mesmas tarefas ativas da aba principal, por importância e urgência. Arraste entre os quadrantes para mudar. Prazo em até 48 horas conta como urgente automaticamente, até você decidir o contrário.</p>
    <div class="axis"><span>Urgente</span><span>Não urgente</span></div>
    <div class="matrix">${box(1)}${box(2)}${box(3)}${box(4)}</div>`;
}

/* ---------- render: compras ---------- */
function sectionsOf(list) {
  const order = [], map = {};
  for (const it of [...list].sort(byOrder)) {
    if (!map[it.secao]) { map[it.secao] = []; order.push(it.secao); }
    map[it.secao].push(it);
  }
  return order.map(s => ({ nome: s, itens: map[s] }));
}
function renderShop() {
  const secs = sectionsOf(S.compras);
  const open = S.compras.filter(c => c.feito !== 'sim').length;
  $('#c-shop').textContent = open || '';
  const li = c => `<li class="task${c.feito === 'sim' ? ' is-done' : ''}" data-kind="compras" data-id="${esc(c.id)}"><div class="task-row">${grip()}
    <button class="check" type="button" aria-label="${c.feito === 'sim' ? 'Desmarcar' : 'Marcar como comprado'}" aria-pressed="${c.feito === 'sim'}">${CHECK}</button>
    <div class="t-main" data-edit role="button" tabindex="0"><span class="txt">${inline(c.item)}</span>${c.nota ? `<div class="t-meta">${inline(c.nota)}</div>` : ''}</div><div class="t-right"></div></div></li>`;
  $('#p-shop').innerHTML = `<div class="shop-grid">${secs.map(s => {
    const n = s.itens.filter(c => c.feito !== 'sim').length;
    return `<section class="shop${/preciso/i.test(s.nome) ? ' priority' : ''}" data-drop="sec:${esc(s.nome)}" data-kind="compras">
      <h3>${esc(s.nome)}<span class="n">${n} de ${s.itens.length}</span></h3>
      <ul class="list">${s.itens.map(li).join('')}</ul>
      <button class="add-line" type="button" data-add="compras" data-secao="${esc(s.nome)}">+ Adicionar item</button></section>`;
  }).join('')}</div>`;
}

/* ---------- render: notas ---------- */
function renderNotes() {
  const list = [...S.notas].sort((a, b) => (b.data || '').localeCompare(a.data || '') || (b.atualizada || '').localeCompare(a.atualizada || ''));
  const keep = $('#note-new') ? $('#note-new').value : '';
  $('#p-notes').innerHTML = `<form class="note-add" id="note-form"><textarea id="note-new" placeholder="Anotação rápida" aria-label="Nova anotação">${esc(keep)}</textarea><button class="btn-done" type="submit">Salvar</button></form>
    <ul class="notes">${list.map(n => {
      const d = n.data ? new Date(n.data + 'T12:00') : null;
      return `<li class="note" data-kind="notas" data-id="${esc(n.id)}" data-edit tabindex="0" role="button"><time>${d ? `${WD[d.getDay()]}, ${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}` : ''}</time><p>${inline(n.texto)}</p></li>`;
    }).join('') || '<li class="empty">Nenhuma anotação ainda.</li>'}</ul>`;
}

/* ---------- render: sistema ---------- */
function layoutFlow(edges) {
  const names = [];
  const add = n => { if (n && !names.includes(n)) names.push(n); };
  edges.forEach(e => { add(e.de); add(e.para); });
  const out = {}, inc = {};
  names.forEach(n => { out[n] = []; inc[n] = []; });
  edges.forEach(e => { if (e.de && e.para) { out[e.de].push(e.para); inc[e.para].push(e.de); } });
  // camadas pelo caminho mais longo (ciclos são cortados pelo limite de passos)
  const layer = {}; names.forEach(n => layer[n] = 0);
  for (let k = 0; k < names.length; k++) {
    let changed = false;
    edges.forEach(e => { if (e.de && e.para && layer[e.para] < layer[e.de] + 1 && layer[e.de] + 1 < names.length) { layer[e.para] = layer[e.de] + 1; changed = true; } });
    if (!changed) break;
  }
  // fontes encostam no primeiro destino
  names.forEach(n => { if (!inc[n].length && out[n].length) layer[n] = Math.max(0, Math.min(...out[n].map(m => layer[m])) - 1); });
  // componentes separados
  const comp = {}; let c = 0;
  names.forEach(n => {
    if (comp[n] != null) return;
    const stack = [n]; comp[n] = c;
    while (stack.length) { const x = stack.pop(); [...out[x], ...inc[x]].forEach(y => { if (comp[y] == null) { comp[y] = c; stack.push(y); } }); }
    c++;
  });
  return { names, layer, comp, ncomp: c };
}
function flowSvg(edges) {
  if (!edges.length) return '<div class="empty">Sem ligações ainda. Use "Editar ligações" para desenhar o fluxo.</div>';
  const { names, layer, comp, ncomp } = layoutFlow(edges);
  const W = n => Math.max(90, Math.round(n.length * 7.3) + 28);
  const NH = 34, GAPY = 38, GAPX = 16;
  const pos = {}; let y = 10, maxW = 0;
  const blocks = [];
  for (let k = 0; k < ncomp; k++) {
    const ns = names.filter(n => comp[n] === k);
    const L = Math.max(...ns.map(n => layer[n]));
    const rows = [];
    for (let l = 0; l <= L; l++) rows.push(ns.filter(n => layer[n] === l));
    rows.forEach(r => { maxW = Math.max(maxW, r.reduce((s, n) => s + W(n), 0) + GAPX * (r.length - 1)); });
    blocks.push({ rows, y0: y });
    y += rows.filter(r => r.length).length * (NH + GAPY) + 8;
  }
  const M = 110; // margem para as setas que pulam camadas
  const width = Math.max(maxW + 2 * M, 320);
  for (const b of blocks) {
    let yy = b.y0;
    for (const r of b.rows) {
      if (!r.length) continue;
      const total = r.reduce((s, n) => s + W(n), 0) + GAPX * (r.length - 1);
      let x = (width - total) / 2;
      r.forEach(n => { pos[n] = { x, y: yy, w: W(n) }; x += W(n) + GAPX; });
      yy += NH + GAPY;
    }
  }
  const height = y - GAPY + 10;
  let svg = `<svg viewBox="0 0 ${width} ${height}" style="max-width:${width}px;margin:0 auto" role="img" aria-label="Diagrama do sistema de trabalho"><defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="var(--muted)"/></marker></defs>`;
  let labels = '';
  const label = (text, lx, ly, anchor) => {
    const lw = text.length * 6.2 + 12;
    const x0 = anchor === 'end' ? lx - lw : anchor === 'start' ? lx : lx - lw / 2;
    labels += `<g class="elabel"><rect x="${x0}" y="${ly - 9}" width="${lw}" height="18" rx="9"/><text x="${x0 + lw / 2}" y="${ly + 4}" text-anchor="middle">${esc(text)}</text></g>`;
  };
  edges.forEach(e => {
    const a = pos[e.de], b = pos[e.para]; if (!a || !b) return;
    const skip = layer[e.para] - layer[e.de] !== 1;
    if (skip) {
      // contorna pela esquerda: sai da lateral da origem e entra na lateral do destino
      const xa = a.x, ya = a.y + NH / 2, xb = b.x - 2, yb = b.y + NH / 2;
      const xl = Math.min(xa, xb) - 46;
      svg += `<path class="edge" d="M${xa} ${ya} C${xl} ${ya}, ${xl} ${yb}, ${xb} ${yb}" marker-end="url(#arr)"/>`;
      if (e.rotulo) label(e.rotulo, xl + 8, (ya + yb) / 2, 'end');
      return;
    }
    const x1 = a.x + a.w / 2, y1 = a.y + NH, x2 = b.x + b.w / 2, y2 = b.y - 2;
    svg += `<path class="edge" d="M${x1} ${y1} C${x1} ${y1 + GAPY / 2}, ${x2} ${y2 - GAPY / 2}, ${x2} ${y2}" marker-end="url(#arr)"/>`;
    // rótulo perto da origem, para setas que convergem não se sobreporem
    if (e.rotulo) label(e.rotulo, x1, y1 + GAPY * 0.38);
  });
  svg += labels;
  names.forEach(n => {
    const p = pos[n];
    svg += `<g class="node${/lumos/i.test(n) ? ' key' : ''}"><rect x="${p.x}" y="${p.y}" width="${p.w}" height="${NH}" rx="10"/><text x="${p.x + p.w / 2}" y="${p.y + NH / 2 + 4.5}" text-anchor="middle">${esc(n)}</text></g>`;
  });
  return svg + '</svg>';
}
let flowEditing = false;
function renderSystem() {
  const edges = [...S.fluxo].sort(byOrder);
  const secs = sectionsOf(S.sistema);
  const flow = `<details class="flow sect" data-fold="flow"${isOpen('flow', true) ? ' open' : ''}><summary><h3>Como as coisas circulam</h3><button class="btn-ghost" type="button" data-act="flow-toggle">${flowEditing ? 'Fechar' : 'Editar'}</button>${CHEV}</summary>
    ${flowSvg(edges)}
    ${flowEditing ? `<ul class="flow-edit">${edges.map(e => `<li data-kind="fluxo" data-id="${esc(e.id)}" data-edit tabindex="0" role="button">${esc(e.de)} → ${esc(e.para)}${e.rotulo ? `, <em>${esc(e.rotulo)}</em>` : ''}</li>`).join('')}</ul>
      <button class="add-line" type="button" data-add="fluxo" style="background:none;border:0;color:var(--muted);cursor:pointer;padding:8px 0 0">+ Adicionar ligação</button>` : ''}
  </details>`;
  const cards = secs.map(s => `<details class="ref sect" data-fold="sys:${esc(s.nome)}" data-drop="sec:${esc(s.nome)}" data-kind="sistema"${isOpen('sys:' + s.nome, true) ? ' open' : ''}><summary><h3>${esc(s.nome)}</h3>${CHEV}</summary>
    <ul class="list list-plain" style="border-top:0">${s.itens.map(it => `<li class="task" data-kind="sistema" data-id="${esc(it.id)}" style="border:0"><div class="task-row" style="grid-template-columns:18px 1fr;padding:3px 0">${grip()}<div class="t-main" data-edit role="button" tabindex="0" style="color:var(--ink-soft);font-size:.92rem">${inline(it.texto)}</div></div></li>`).join('')}</ul>
    <button class="add-line" type="button" data-add="sistema" data-secao="${esc(s.nome)}">+ Adicionar linha</button></details>`).join('');
  $('#p-system').innerHTML = `${flow}<div class="ref-grid">${cards}</div>`;
}

function render() {
  if (!S) return;
  if (dragging) { renderPending = true; return; }
  renderTasks(); renderMatrix(); renderShop(); renderNotes(); renderSystem();
  paintStatus();
  $('#foot-left').textContent = S.geradoEm ? `Planilha lida às ${S.geradoEm.slice(11, 16)}.` : '';
}

/* ---------- diálogos ---------- */
const dlg = $('#dlg');
let dlgHandler = null;
function openDialog(html, handler) {
  $('#dlg-form').innerHTML = html;
  dlgHandler = handler;
  dlg.showModal();
  const first = $('#dlg-form [autofocus]') || $('#dlg-form input, #dlg-form textarea');
  if (first) first.focus();
}
$('#dlg-form').addEventListener('submit', e => {
  e.preventDefault();
  const action = e.submitter ? e.submitter.value : 'save';
  if (action === 'cancel') { dlg.close(); return; }
  const fd = Object.fromEntries(new FormData(e.target).entries());
  dlg.close();
  dlgHandler && dlgHandler(action, fd);
});
dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });

const opt = (v, label, cur) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(label)}</option>`;
const actions = (extra = '') => `<div class="d-actions">${extra}<button class="btn-ghost" type="submit" value="cancel" formnovalidate>Cancelar</button><button class="btn-done" type="submit" value="save">Salvar</button></div>`;

function editTask(t) {
  const isNew = !t;
  t = t || { titulo: '', detalhes: '', importante: 'sim', urgente: '', prazo: '', inicio: '', fim: '', status: 'ativa' };
  openDialog(`<h2 class="serif">${isNew ? 'Nova tarefa' : 'Editar tarefa'}</h2>
    <label class="f">Título<input name="titulo" required value="${esc(t.titulo)}" autofocus></label>
    <label class="f">Detalhes<textarea name="detalhes" placeholder="Uma linha por passo; comece com - para virar lista">${esc(t.detalhes)}</textarea></label>
    <div class="row3"><label class="f">Prazo<input type="date" name="prazo" value="${esc(t.prazo)}"></label>
      <label class="f">Início<input type="time" name="inicio" value="${esc(t.inicio)}"></label>
      <label class="f">Fim<input type="time" name="fim" value="${esc(t.fim)}"></label></div>
    <p class="hint">Com prazo e início, a tarefa vira evento na agenda "Claude".</p>
    <div class="row3"><label class="f">Importante<select name="importante">${opt('sim', 'Sim', t.importante)}${opt('nao', 'Não', t.importante || 'nao')}</select></label>
      <label class="f">Urgente<select name="urgente">${opt('', 'Automático', t.urgente)}${opt('sim', 'Sim', t.urgente)}${opt('nao', 'Não', t.urgente)}</select></label>
      <label class="f">Situação<select name="status">${opt('ativa', 'Ativa', t.status)}${opt('aguardando', 'Aguardando', t.status)}${opt('concluida', 'Concluída', t.status)}${opt('obsoleta', 'Arquivada', t.status)}</select></label></div>
    ${actions(isNew ? '' : '<button class="btn-danger left" type="submit" value="archive" formnovalidate>Arquivar</button>')}`,
  (action, fd) => {
    if (action === 'archive') return save('tarefas', { id: t.id, status: 'obsoleta' });
    if (fd.inicio && !fd.prazo) fd.prazo = today();
    save('tarefas', isNew ? fd : { ...fd, id: t.id });
  });
}
function editShop(c, secao) {
  const isNew = !c;
  c = c || { item: '', nota: '', secao: secao || '' };
  const secs = [...new Set(S.compras.map(x => x.secao))];
  openDialog(`<h2 class="serif">${isNew ? 'Novo item' : 'Editar item'}</h2>
    <label class="f">Item<input name="item" required value="${esc(c.item)}" autofocus></label>
    <label class="f">Nota<textarea name="nota" style="min-height:60px">${esc(c.nota)}</textarea></label>
    <label class="f">Seção<input name="secao" required list="secs-c" value="${esc(c.secao)}"><datalist id="secs-c">${secs.map(s => `<option value="${esc(s)}">`).join('')}</datalist></label>
    ${actions(isNew ? '' : '<button class="btn-danger left" type="submit" value="delete" formnovalidate>Excluir</button>')}`,
  (action, fd) => {
    if (action === 'delete') return remove('compras', c.id);
    save('compras', isNew ? { ...fd, feito: 'nao' } : { ...fd, id: c.id });
  });
}
function editNote(n) {
  openDialog(`<h2 class="serif">Editar anotação</h2>
    <label class="f">Data<input type="date" name="data" value="${esc(n.data)}"></label>
    <label class="f">Texto<textarea name="texto" required autofocus style="min-height:140px">${esc(n.texto)}</textarea></label>
    ${actions('<button class="btn-danger left" type="submit" value="delete" formnovalidate>Excluir</button>')}`,
  (action, fd) => action === 'delete' ? remove('notas', n.id) : save('notas', { ...fd, id: n.id }));
}
function editSystem(s, secao) {
  const isNew = !s;
  s = s || { secao: secao || '', texto: '' };
  const secs = [...new Set(S.sistema.map(x => x.secao))];
  openDialog(`<h2 class="serif">${isNew ? 'Nova linha' : 'Editar linha'}</h2>
    <label class="f">Seção<input name="secao" required list="secs-s" value="${esc(s.secao)}"${s.secao ? '' : ' autofocus'}><datalist id="secs-s">${secs.map(x => `<option value="${esc(x)}">`).join('')}</datalist></label>
    <label class="f">Texto<textarea name="texto" required${s.secao ? ' autofocus' : ''}>${esc(s.texto)}</textarea></label>
    <p class="hint">**Shift + Caps Lock** vira teclas; **palavra** vira negrito.</p>
    ${actions(isNew ? '' : '<button class="btn-danger left" type="submit" value="delete" formnovalidate>Excluir</button>')}`,
  (action, fd) => action === 'delete' ? remove('sistema', s.id) : save('sistema', isNew ? fd : { ...fd, id: s.id }));
}
function editFlow(e) {
  const isNew = !e;
  e = e || { de: '', para: '', rotulo: '' };
  const nodes = [...new Set(S.fluxo.flatMap(x => [x.de, x.para]))];
  openDialog(`<h2 class="serif">${isNew ? 'Nova ligação' : 'Editar ligação'}</h2>
    <div class="row2"><label class="f">De<input name="de" required list="nodes" value="${esc(e.de)}" autofocus></label>
    <label class="f">Para<input name="para" required list="nodes" value="${esc(e.para)}"></label></div>
    <datalist id="nodes">${nodes.map(x => `<option value="${esc(x)}">`).join('')}</datalist>
    <label class="f">Rótulo da seta<input name="rotulo" value="${esc(e.rotulo)}"></label>
    ${actions(isNew ? '' : '<button class="btn-danger left" type="submit" value="delete" formnovalidate>Excluir</button>')}`,
  (action, fd) => action === 'delete' ? remove('fluxo', e.id) : save('fluxo', isNew ? fd : { ...fd, id: e.id }));
}
function editAny(kind, id) {
  const it = find(kind, id);
  if (!it) return;
  if (pendingId(id)) return toast('Ainda salvando este item.');
  if (!online) return toast('Sem conexão. Por enquanto, só leitura.');
  ({ tarefas: editTask, compras: editShop, notas: editNote, sistema: editSystem, fluxo: editFlow })[kind](it);
}

/* ---------- cliques ---------- */
function currentTab() { return ($('[role=tab][aria-selected=true]') || {}).id; }
document.addEventListener('click', e => {
  const tab = e.target.closest('[role=tab]');
  if (tab) {
    $$('[role=tab]').forEach(b => b.setAttribute('aria-selected', b === tab));
    $$('.panel').forEach(p => p.hidden = p.id !== tab.getAttribute('aria-controls'));
    store.set('lumos.tab', tab.id); window.scrollTo({ top: 0 });
    return;
  }
  const act = e.target.closest('[data-act]');
  if (act) {
    if (act.closest('summary')) e.preventDefault();
    const card = act.closest('[data-id]');
    const id = card && card.dataset.id;
    if (act.dataset.act === 'done-focus') toggleTask(id);
    if (act.dataset.act === 'edit-focus') editAny('tarefas', id);
    if (act.dataset.act === 'skip-focus') { skipped.add(id); render(); }
    if (act.dataset.act === 'flow-toggle') { flowEditing = !flowEditing; render(); }
    return;
  }
  const add = e.target.closest('[data-add]');
  if (add) {
    if (!online) return toast('Sem conexão. Por enquanto, só leitura.');
    const k = add.dataset.add;
    if (k === 'compras') editShop(null, add.dataset.secao);
    if (k === 'sistema') editSystem(null, add.dataset.secao);
    if (k === 'fluxo') editFlow(null);
    return;
  }
  const check = e.target.closest('.check');
  if (check) {
    const li = check.closest('[data-id]');
    if (li.dataset.kind === 'tarefas') toggleTask(li.dataset.id);
    if (li.dataset.kind === 'compras') { const c = find('compras', li.dataset.id); save('compras', { id: c.id, feito: c.feito === 'sim' ? 'nao' : 'sim' }); }
    return;
  }
  const more = e.target.closest('.more');
  if (more) {
    const li = more.closest('.task');
    li.classList.toggle('open');
    more.setAttribute('aria-expanded', li.classList.contains('open'));
    return;
  }
  const ed = e.target.closest('[data-edit]');
  if (ed) {
    const li = ed.closest('[data-id]');
    editAny(li.dataset.kind, li.dataset.id);
  }
});
document.addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-edit]')) { e.preventDefault(); e.target.click(); }
});
document.addEventListener('toggle', e => {
  const d = e.target;
  if (!d.dataset || !d.dataset.fold) return;
  foldMemo[d.dataset.fold] = d.open;
  store.set('lumos.foldsv2', foldMemo);
}, true);
document.addEventListener('submit', e => {
  if (e.target.id !== 'note-form') return;
  e.preventDefault();
  const v = $('#note-new').value.trim();
  if (!v) return;
  if (!online) return toast('Sem conexão. Por enquanto, só leitura.');
  $('#note-new').value = '';
  save('notas', { texto: v, data: today() });
});
function toggleTask(id) {
  const t = find('tarefas', id);
  if (!t) return;
  if (pendingId(id)) return toast('Ainda salvando esta tarefa.');
  const done = t.status === 'concluida' || t.status === 'obsoleta';
  save('tarefas', { id, status: done ? 'ativa' : 'concluida', concluida: done ? '' : today() });
  if (!done) toast('Feito.');
}
$('#add').addEventListener('click', () => {
  if (!online) return toast('Sem conexão. Por enquanto, só leitura.');
  const tab = currentTab();
  if (tab === 't-shop') return editShop(null, (S.compras[0] || {}).secao);
  if (tab === 't-notes') return $('#note-new').focus();
  if (tab === 't-system') return editSystem(null, '');
  editTask(null);
});
$('#refresh').addEventListener('click', () => load());
$('#forget').addEventListener('click', () => {
  openDialog(`<h2 class="serif">Desconectar este aparelho?</h2><p style="margin:0;color:var(--ink-soft)">O PIN e a cópia local saem daqui. Para voltar, digite o PIN de novo.</p>
    <div class="d-actions"><button class="btn-ghost" type="submit" value="cancel" formnovalidate>Cancelar</button><button class="btn-danger" type="submit" value="forget">Desconectar</button></div>`,
  action => { if (action === 'forget') { store.del('lumos.pin'); store.del('lumos.snapshot'); PIN = ''; S = null; showSetup(); } });
});

/* ---------- arrastar (mouse e toque) ---------- */
function zoneAt(x, y, kind) {
  const el = document.elementFromPoint(x, y);
  const z = el && el.closest('[data-drop]');
  return z && z.dataset.kind === kind ? z : null;
}
document.addEventListener('pointerdown', e => {
  const g = e.target.closest('.grip');
  if (!g || e.button > 0) return;
  const li = g.closest('[data-id]');
  if (!li) return;
  if (!online) { toast('Sem conexão. Por enquanto, só leitura.'); return; }
  if (pendingId(li.dataset.id)) { toast('Ainda salvando este item.'); return; }
  e.preventDefault();
  const ghost = document.createElement('div');
  ghost.className = 'drag-ghost';
  ghost.textContent = (li.querySelector('.txt') || li.querySelector('.t-main') || li).textContent.trim();
  document.body.appendChild(ghost);
  const marker = document.createElement('li');
  marker.className = 'drop-marker';
  li.classList.add('dragging');
  dragging = { li, kind: li.dataset.kind, id: li.dataset.id, ghost, marker, zone: null, pid: e.pointerId };
  try { g.setPointerCapture(e.pointerId); } catch {}
  dragMove(e);
});
function dragMove(e) {
  const d = dragging;
  if (!d || e.pointerId !== d.pid) return;
  d.ghost.style.left = e.clientX + 14 + 'px';
  d.ghost.style.top = e.clientY + 10 + 'px';
  d.x = e.clientX; d.y = e.clientY;
  d.speed = e.clientY < 70 ? -12 : e.clientY > innerHeight - 90 ? 12 : 0;
  if (d.speed && !d.raf) d.raf = requestAnimationFrame(autoScroll);
  const z = zoneAt(e.clientX, e.clientY, d.kind);
  if (z !== d.zone) { if (d.zone) d.zone.classList.remove('drop-over'); d.zone = z; if (z) z.classList.add('drop-over'); }
  d.marker.remove();
  if (!z) return;
  const list = z.querySelector('.list');
  if (!list || !list.offsetParent || z.dataset.drop.startsWith('q')) return;
  const items = [...list.children].filter(n => n.dataset && n.dataset.id && n !== d.li);
  const before = items.find(n => { const r = n.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
  list.insertBefore(d.marker, before || null);
}
document.addEventListener('pointermove', dragMove);
function autoScroll() {
  const d = dragging;
  if (!d || !d.speed) { if (d) d.raf = 0; return; }
  window.scrollBy(0, d.speed);
  dragMove({ pointerId: d.pid, clientX: d.x, clientY: d.y });
  d.raf = requestAnimationFrame(autoScroll);
}
function dragEnd(e, cancel) {
  const d = dragging;
  if (!d || e.pointerId !== d.pid) return;
  dragging = null;
  if (d.raf) cancelAnimationFrame(d.raf);
  d.ghost.remove();
  d.li.classList.remove('dragging');
  if (d.zone) d.zone.classList.remove('drop-over');
  let ordem = null;
  if (!cancel && d.zone) {
    const list = d.zone.querySelector('.list');
    if (list && d.marker.parentNode === list) {
      ordem = [];
      for (const n of list.children) {
        if (n === d.marker) ordem.push(d.id);
        else if (n.dataset && n.dataset.id && n !== d.li) ordem.push(n.dataset.id);
      }
    }
  }
  d.marker.remove();
  if (!cancel && d.zone) drop(d.kind, d.id, d.zone.dataset.drop, ordem);
  if (renderPending) { renderPending = false; render(); }
}
document.addEventListener('pointerup', e => dragEnd(e, false));
document.addEventListener('pointercancel', e => dragEnd(e, true));

function drop(kind, id, key, ordem) {
  const it = find(kind, id);
  if (!it) return;
  const campos = {};
  if (kind === 'tarefas') {
    const t0 = today(), dd = it.prazo ? dayDiff(it.prazo) : null;
    const ativa = () => { if (it.status !== 'ativa') campos.status = 'ativa'; };
    if (key === 'hoje') { ativa(); if (it.prazo !== t0) campos.prazo = t0; }
    else if (key === 'breve') { ativa(); if (dd == null || dd <= 0 || dd > 7) campos.prazo = addDays(t0, 1); }
    else if (key === 'depois') { ativa(); if (dd == null || dd <= 7) campos.prazo = addDays(t0, 8); }
    else if (key === 'semdata') { ativa(); if (it.prazo || it.inicio) Object.assign(campos, { prazo: '', inicio: '', fim: '' }); }
    else if (key === 'aguardando') { if (it.status !== 'aguardando') campos.status = 'aguardando'; }
    else if (key === 'concluidas') { if (it.status !== 'concluida') Object.assign(campos, { status: 'concluida', concluida: t0 }); }
    else if (/^q[1-4]$/.test(key)) {
      const q = QUADS[key[1]];
      if (it.importante !== q.imp) campos.importante = q.imp;
      if (it.urgente !== q.urg) campos.urgente = q.urg;
      ordem = null;
    }
  } else if (key.startsWith('sec:')) {
    const sec = key.slice(4);
    if (it.secao !== sec) campos.secao = sec;
  }
  const changed = Object.keys(campos).length > 0;
  if (!changed && !ordem) return;
  move(kind, id, changed ? campos : null, ordem);
}

/* ---------- toast, tema, telas ---------- */
let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}
function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  $('#theme').innerHTML = t === 'dark'
    ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'
    : '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>';
  $('meta[name=theme-color]').content = t === 'dark' ? '#0A1832' : '#F2F4F9';
}
$('#theme').addEventListener('click', () => {
  const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  store.set('lumos.theme', t); applyTheme(t);
});
applyTheme(store.get('lumos.theme', 'dark'));

function showSetup(err) {
  $('#app').hidden = true; $('#setup').hidden = false;
  $('#add').hidden = true; $('#refresh').hidden = true;
  $('#endpoint-field').hidden = !!window.LUMOS_ENDPOINT;
  $('#setup-err').textContent = err || '';
  paintStatus();
}
function showApp() {
  $('#setup').hidden = true; $('#app').hidden = false;
  $('#add').hidden = false; $('#refresh').hidden = false;
}
$('#setup-form').addEventListener('submit', async e => {
  e.preventDefault();
  const fd = new FormData(e.target);
  PIN = String(fd.get('pin') || '').trim();
  if (!window.LUMOS_ENDPOINT) ENDPOINT = String(fd.get('endpoint') || '').trim();
  $('#setup-err').textContent = '';
  setBusy(1);
  try {
    const j = await api({ acao: 'carregar' });
    store.set('lumos.pin', PIN);
    if (!window.LUMOS_ENDPOINT) store.set('lumos.endpoint', ENDPOINT);
    S = j.dados; lastLoad = Date.now(); persist(); setOnline(true);
    e.target.reset(); showApp(); render();
  } catch (err) {
    $('#setup-err').textContent = err.message;
  } finally { setBusy(-1); }
});

window.addEventListener('online', () => { setOnline(true); load({ quiet: true }); });
window.addEventListener('offline', () => setOnline(false));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && Date.now() - lastLoad > 60e3 && !busy) load({ quiet: true });
});
setInterval(() => { if (document.visibilityState === 'visible' && !busy && !dragging) load({ quiet: true }); }, 5 * 60e3);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

/* ---------- início ---------- */
const savedTab = store.get('lumos.tab', null);
if (savedTab && document.getElementById(savedTab)) document.getElementById(savedTab).click();
setOnline(navigator.onLine);
if (PIN && ENDPOINT) {
  if (S) { showApp(); render(); }
  load({ quiet: !!S });
} else showSetup();
