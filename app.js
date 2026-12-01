'use strict';
/* Lumos: app web. Lê e grava na planilha Lumos através do Apps Script. */

/* ---------- utilidades ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** Só cores hexadecimais entram em style=""; qualquer outra coisa vira a cor neutra. */
const safeColor = c => /^#[0-9a-fA-F]{3,8}$/.test(String(c || '').trim()) ? String(c).trim() : 'var(--muted)';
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
const expanded = new Set();          // tarefas abertas no lugar
let nowOpen = false;                  // detalhes do cartão "Agora"
let view = store.get('lumos.view', 'urgencia');   // 'urgencia' | 'categoria', por aparelho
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
  else if (S && S.geradoEm && !narrow) t += `. Atualizado às ${S.geradoEm.slice(11, 16)}`;
  $('#today-line').textContent = t;
}
function persist() { store.set('lumos.snapshot', S); }

/** Categorias padrão, só para exibir enquanto o Apps Script antigo (sem a aba Categorias) estiver publicado. */
const CATS_PADRAO = [
  { id: 'k1', nome: 'Clínica (trabalho)', cor: '#8FB2CC', ordem: '10' },
  { id: 'k2', nome: 'Aplicativo (Easy Clinic)', cor: '#C9A96E', ordem: '20' },
  { id: 'k3', nome: 'Doméstico e cotidiano', cor: '#9DBA9B', ordem: '30' },
  { id: 'k4', nome: 'Pessoal e familiar', cor: '#D9A38F', ordem: '40' },
  { id: 'k5', nome: 'Outros', cor: '#9AA3B2', ordem: '50' }
];
function normalize(d) {
  if (!d) return d;
  if (!Array.isArray(d.categorias)) d.categorias = CATS_PADRAO.map(c => ({ ...c }));
  for (const k of ['tarefas', 'compras', 'notas', 'sistema', 'fluxo', 'caderno', 'agenda']) if (!Array.isArray(d[k])) d[k] = [];
  return d;
}
S = normalize(S);

async function load(opts = {}) {
  if (!PIN || !ENDPOINT) return showSetup();
  setBusy(1);
  try {
    const j = await api({ acao: 'carregar' });
    S = normalize(j.dados); lastLoad = Date.now(); persist(); setOnline(true);
    showApp(); render();
  } catch (e) {
    if (['pin', 'bloqueado', 'sem-pin', 'config'].includes(e.code)) { showSetup(e.message); return; }
    if (e.code === 'rede') setOnline(false);
    if (!opts.quiet) toast(e.message);
    if (S) { showApp(); render(); }
  } finally { setBusy(-1); }
}

/** Escrita otimista: muda a tela na hora e desfaz se o Apps Script recusar. */
async function mutate(body, optimistic, onResult, onError) {
  if (!online) { toast('Sem conexão. Por enquanto, só leitura.'); onError && onError(); return; }
  const backup = JSON.stringify(S);
  optimistic && optimistic();
  persist(); render();
  setBusy(1);
  try {
    const j = await api(body);
    onResult && onResult(j);
    persist(); render();
  } catch (e) {
    S = JSON.parse(backup); persist();
    onError && onError(e);
    render();
    if (e.code === 'rede') setOnline(false);
    toast('Não salvou: ' + e.message);
  } finally { setBusy(-1); }
}
function replaceItem(aba, id, item) {
  const list = S[aba];
  const i = list.findIndex(x => x.id === id);
  if (i >= 0) list[i] = item; else list.push(item);
}
let tmpSeq = 0;
const newTmp = () => 'tmp' + Date.now() + '-' + (++tmpSeq);
function save(aba, item, after, fail, tmp = newTmp()) {
  const isNew = !item.id;
  return mutate({ acao: 'salvar', aba, item },
    () => {
      if (isNew) S[aba].push({ ...item, id: tmp, ordem: item.ordem || '99999' });
      else Object.assign(S[aba].find(x => x.id === item.id) || {}, item);
    },
    j => { replaceItem(aba, isNew ? tmp : item.id, j.item); after && after(j.item, tmp); },
    fail);
}
function remove(aba, id, after) {
  return mutate({ acao: 'excluir', aba, id }, () => { S[aba] = S[aba].filter(x => x.id !== id); }, after);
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

/* ---------- categorias ---------- */
/** A coluna `categoria` da aba Tarefas guarda o id da categoria (ex.: k1).
 *  Para tolerar o que o Lumos escreve pelo chat, um nome exato também é aceito. */
const cats = () => [...S.categorias].sort(byOrder);
function catOf(t) {
  const v = String(t.categoria || '').trim();
  if (!v) return null;
  return S.categorias.find(c => c.id === v) || S.categorias.find(c => c.nome.trim().toLowerCase() === v.toLowerCase()) || null;
}
const CAT_CORES = ['#8FB2CC', '#C9A96E', '#9DBA9B', '#D9A38F', '#B9A0C8', '#9AA3B2', '#7FB5AE', '#D49AAE'];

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
const isDone = t => t.status === 'concluida' || t.status === 'obsoleta';
function win(t) {
  const s = toMin(t.inicio);
  if (s == null) return null;
  const f = toMin(t.fim);
  return { start: s, end: f != null && f > s ? f : s + 60, label: hLabel(t.inicio) + (t.fim ? '–' + hLabel(t.fim) : '') };
}
function bucket(t) {
  if (t.status === 'aguardando') return 'aguardando';
  if (isDone(t)) return 'concluidas';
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
/** Urgência dentro de uma categoria: quadrante da matriz, depois prazo. Aguardando vai para o fim. */
const byUrgency = (a, b) => (a.status === 'aguardando') - (b.status === 'aguardando')
  || quad(a) - quad(b) || (a.prazo || '9999').localeCompare(b.prazo || '9999') || byOrder(a, b);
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
const stepsHtml = items => items.length ? `<ul class="steps">${itemsHtml(items).replace(/^<ul>|<\/ul>$/g, '')}</ul>` : '';

/* ---------- glifos ---------- */
const MOON_COL = { 1: 'var(--coral)', 2: 'var(--info)', 3: 'var(--amber)', 4: 'var(--muted)' };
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
const STAR = `<svg class="star" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 1l2.6 8.4L23 12l-8.4 2.6L12 23l-2.6-8.4L1 12l8.4-2.6z"/></svg>`;
const PLUS = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`;
const grip = () => `<button class="grip" type="button" aria-label="Arrastar" title="Arrastar">${GRIP}</button>`;
const catTag = c => c ? `<span class="cat" style="--cat:${safeColor(c.cor)}"><i></i>${esc(c.nome)}</span>` : '';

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

/** Linha da tarefa: título, categoria e prazo. Tocar no título abre detalhes e passos no lugar. */
function taskLi(t, opts = {}) {
  const done = isDone(t);
  const open = expanded.has(t.id);
  const c = catOf(t);
  const auto = opts.matrix && !t.urgente && autoUrg(t) ? '<span class="auto" title="Urgente porque o prazo está perto">auto</span>' : '';
  const tags = (opts.noCat ? '' : catTag(c)) + whenBadge(t) + auto + (t.status === 'obsoleta' ? '<span>arquivada</span>' : '');
  return `<li class="task${done ? ' is-done' : ''}${open ? ' open' : ''}" data-kind="tarefas" data-id="${esc(t.id)}">
    <div class="task-row${opts.matrix ? ' no-check' : ''}">
      ${grip()}
      ${opts.matrix ? '' : `<button class="check" type="button" aria-label="${done ? 'Reabrir' : 'Marcar como feita'}" aria-pressed="${done}">${CHECK}</button>`}
      <button class="t-main" type="button" aria-expanded="${open}">
        <span class="t-title">${opts.noMoon ? '' : moon(quad(t))}<span class="txt">${inline(t.titulo)}</span></span>
        <span class="t-tags">${tags}</span>
      </button>
    </div>
    ${open ? moreHtml(t, c) : ''}
  </li>`;
}
function catSelect(c) {
  const cur = c ? c.id : '';
  return `<select data-cat aria-label="Categoria">${opt('', 'Sem categoria', cur)}${cats().map(k => opt(k.id, k.nome, cur)).join('')}</select>`;
}
function moreHtml(t, c) {
  const d = splitDetails(t.detalhes);
  const q = quad(t);
  return `<div class="t-more">
    ${d.text ? `<p>${inline(d.text)}</p>` : ''}${stepsHtml(d.items)}
    ${!d.text && !d.items.length ? '<p class="none">Sem detalhes.</p>' : ''}
    <div class="t-ctl"><span class="q">${moon(q)} ${esc(QUADS[q].sub)}</span>${catSelect(c)}
      <button class="btn-ghost sm" type="button" data-act="edit">Editar</button></div>
  </div>`;
}

/* ---------- render: tarefas ---------- */
function quip(state) {
  const h = new Date().getHours();
  const hello = h < 5 ? 'Ainda acordado?' : h < 12 ? 'Bom dia.' : h < 18 ? 'Boa tarde.' : 'Boa noite.';
  const lines = {
    late: [`${hello} Tem coisa que era para antes.`, 'Primeiro o que ficou para trás.'],
    many: [`${hello} Muita coisa hoje.`, `${hello} Dia cheio; uma de cada vez.`],
    some: [`${hello} Dia administrável.`, `${hello} Pouca coisa e bem definida.`],
    none: ['Nada para hoje. Suspeito, mas aceito.', 'Hoje está limpo.'],
    clear: ['Tudo de hoje está feito. Pode ir viver.', 'Lista de hoje zerada.']
  }[state];
  return lines[new Date().getDate() % lines.length];
}

function grp({ key, drop, cls, title, sub, list, n, def, wide, style, opts }) {
  return `<details class="grp ${cls}${wide ? ' wide' : ''}" data-fold="${esc(key)}" data-drop="${esc(drop)}" data-kind="tarefas"${style ? ` style="${style}"` : ''}${isOpen(key, def) ? ' open' : ''}>
    <summary><span class="g-title">${title}${sub ? `<small>${sub}</small>` : ''}</span><span class="g-n">${n}</span><span class="chev">${CHEV}</span></summary>
    <ul class="list">${list.map(t => taskLi(t, opts)).join('')}</ul></details>`;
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

  let h = `<div class="hello"><h2 class="greet serif">${esc(quip(state))}</h2>
    <p class="greet-sub">${B.hoje.length ? `${B.hoje.length === 1 ? 'Uma coisa' : B.hoje.length + ' coisas'} para hoje. Comece pela de cima.` : 'Nenhuma tarefa com prazo hoje.'}</p></div>`;

  if (focus) {
    const w = win(focus);
    const d = splitDetails(focus.detalhes);
    const why = rankToday(focus) === -1000 ? `Está no horário agora (${w.label}).`
      : dayDiff(focus.prazo) < 0 ? 'Ficou para trás. Resolver isto alivia o resto.'
      : quad(focus) === 1 ? 'Importante e urgente.' : 'A próxima da fila.';
    h += `<article class="now" data-kind="tarefas" data-id="${esc(focus.id)}" aria-label="Agora">
      <div class="now-row">${STAR}
        <div class="now-main"><span class="now-label">Agora</span><h3 class="now-title serif">${inline(focus.titulo)}</h3></div>
        ${w ? `<span class="when pill">${esc(w.label)}</span>` : ''}
        <div class="now-actions">
          <button class="btn-done sm" type="button" data-act="done-focus">${CHECK} Feito</button>
          <button class="btn-ghost sm" type="button" data-act="now-more" aria-expanded="${nowOpen}">Detalhes</button>
        </div>
      </div>
      ${nowOpen ? `<div class="now-more"><p class="now-why">${esc(why)}${d.text ? ' ' + inline(d.text) : ''}</p>${stepsHtml(d.items)}
        <div class="t-ctl">${catSelect(catOf(focus))}
          ${rest.length ? '<button class="btn-ghost sm" type="button" data-act="skip-focus">Agora não</button>' : ''}
          <button class="btn-ghost sm" type="button" data-act="edit">Editar</button></div></div>` : ''}
    </article>`;
  }

  const ativas = T.filter(t => !isDone(t)).length;
  h += `<div class="tbar"><div class="viewswitch" role="radiogroup" aria-label="Agrupar tarefas">
      <button type="button" role="radio" data-view="urgencia" aria-checked="${view === 'urgencia'}">Por urgência</button>
      <button type="button" role="radio" data-view="categoria" aria-checked="${view === 'categoria'}">Por categoria</button>
    </div><span class="meta">${ativas} em aberto</span></div>`;

  h += '<div class="groups">';
  if (view === 'categoria') {
    const open = T.filter(t => !isDone(t));
    const by = new Map(cats().map(c => [c.id, []]));
    const none = [];
    for (const t of open) { const c = catOf(t); (c ? by.get(c.id) : none).push(t); }
    for (const c of cats()) {
      const list = by.get(c.id).sort(byUrgency);
      h += grp({ key: 'cat:' + c.id, drop: 'cat:' + c.id, cls: 'g-cat', title: esc(c.nome), list, n: list.length, def: true, style: `--cat:${safeColor(c.cor)}`, opts: { noCat: true } });
    }
    if (none.length) h += grp({ key: 'cat:', drop: 'cat:', cls: 'g-cat', title: 'Sem categoria', list: none.sort(byUrgency), n: none.length, def: true, opts: { noCat: true } });
    h += grp({ key: 'concluidas', drop: 'concluidas', cls: 'g-concluidas', title: 'Concluídas e arquivadas', list: B.concluidas.slice(0, 30), n: B.concluidas.length, def: false, wide: true });
  } else {
    h += grp({ key: 'resto', drop: 'hoje', cls: 'g-hoje', title: focus ? 'Hoje' : 'Hoje', sub: focus ? 'depois do Agora' : '', list: rest, n: rest.length, def: true, wide: true });
    h += grp({ key: 'breve', drop: 'breve', cls: 'g-breve', title: 'Em breve', sub: 'próximos 7 dias', list: B.breve, n: B.breve.length, def: true });
    h += grp({ key: 'semdata', drop: 'semdata', cls: 'g-semdata', title: 'Sem data', list: B.semdata, n: B.semdata.length, def: true });
    h += grp({ key: 'depois', drop: 'depois', cls: 'g-depois', title: 'Mais para frente', list: B.depois, n: B.depois.length, def: false });
    h += grp({ key: 'aguardando', drop: 'aguardando', cls: 'g-aguardando', title: 'Aguardando alguém', list: B.aguardando, n: B.aguardando.length, def: false });
    h += grp({ key: 'concluidas', drop: 'concluidas', cls: 'g-concluidas', title: 'Concluídas e arquivadas', list: B.concluidas.slice(0, 30), n: B.concluidas.length, def: false, wide: true });
  }
  h += '</div>';
  h += `<div class="legend" aria-label="Legenda">${[1, 2, 3, 4].map(q => `<span>${moon(q)} ${esc(QUADS[q].sub)}</span>`).join('')}<button class="linkbtn" type="button" data-act="settings">Gerenciar categorias</button></div>`;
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
  $('#p-matrix').innerHTML = `<p class="matrix-intro">As mesmas tarefas ativas, por importância e urgência. Arraste entre os quadrantes para mudar. Prazo em até 48 horas conta como urgente automaticamente, até você decidir o contrário.</p>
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
    <div class="t-main" data-edit role="button" tabindex="0"><span class="txt">${inline(c.item)}</span>${c.nota ? `<div class="t-meta">${inline(c.nota)}</div>` : ''}</div></div></li>`;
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
  if (!edges.length) return '<div class="empty">Sem ligações ainda. Use "Editar" para desenhar o fluxo.</div>';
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
      const xa = a.x, ya = a.y + NH / 2, xb = b.x - 2, yb = b.y + NH / 2;
      const xl = Math.min(xa, xb) - 46;
      svg += `<path class="edge" d="M${xa} ${ya} C${xl} ${ya}, ${xl} ${yb}, ${xb} ${yb}" marker-end="url(#arr)"/>`;
      if (e.rotulo) label(e.rotulo, xl + 8, (ya + yb) / 2, 'end');
      return;
    }
    const x1 = a.x + a.w / 2, y1 = a.y + NH, x2 = b.x + b.w / 2, y2 = b.y - 2;
    svg += `<path class="edge" d="M${x1} ${y1} C${x1} ${y1 + GAPY / 2}, ${x2} ${y2 - GAPY / 2}, ${x2} ${y2}" marker-end="url(#arr)"/>`;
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
  const flow = `<details class="flow sect" data-fold="flow"${isOpen('flow', true) ? ' open' : ''}><summary><h3>Como as coisas circulam</h3><button class="btn-ghost sm" type="button" data-act="flow-toggle">${flowEditing ? 'Fechar' : 'Editar'}</button>${CHEV}</summary>
    ${flowSvg(edges)}
    ${flowEditing ? `<ul class="flow-edit">${edges.map(e => `<li data-kind="fluxo" data-id="${esc(e.id)}" data-edit tabindex="0" role="button">${esc(e.de)} → ${esc(e.para)}${e.rotulo ? `, <em>${esc(e.rotulo)}</em>` : ''}</li>`).join('')}</ul>
      <button class="add-line" type="button" data-add="fluxo">+ Adicionar ligação</button>` : ''}
  </details>`;
  const cards = secs.map(s => `<details class="ref sect" data-fold="sys:${esc(s.nome)}" data-drop="sec:${esc(s.nome)}" data-kind="sistema"${isOpen('sys:' + s.nome, true) ? ' open' : ''}><summary><h3>${esc(s.nome)}</h3>${CHEV}</summary>
    <ul class="list">${s.itens.map(it => `<li class="task" data-kind="sistema" data-id="${esc(it.id)}"><div class="task-row">${grip()}<div class="t-main" data-edit role="button" tabindex="0">${inline(it.texto)}</div></div></li>`).join('')}</ul>
    <button class="add-line" type="button" data-add="sistema" data-secao="${esc(s.nome)}">+ Adicionar linha</button></details>`).join('');
  $('#p-system').innerHTML = `${flow}<div class="ref-grid">${cards}</div>`;
}

/* ---------- agenda (só leitura) ---------- */
let agView = store.get('lumos.agview', 'dia');
let agDay = 0; // 0 = hoje
const HOUR = 46;
function dayLabel(dia, short) {
  const d = new Date(dia + 'T12:00');
  const dd = dayDiff(dia);
  const rel = dd === 0 ? 'Hoje' : dd === 1 ? 'Amanhã' : dd === -1 ? 'Ontem' : WDL[d.getDay()][0].toUpperCase() + WDL[d.getDay()].slice(1);
  return short ? `${rel}, ${d.getDate()}/${d.getMonth() + 1}` : { rel, date: `${WDL[d.getDay()]}, ${d.getDate()} de ${MONTHS[d.getMonth()]}` };
}
function evColor(e) { return e.daClaude ? 'var(--ink-soft)' : safeColor(e.cor); }
function lanes(evs) {
  // agrupa sobreposições e distribui em colunas
  const out = [];
  let cluster = [], end = -1;
  const flush = () => {
    const cols = [];
    for (const e of cluster) {
      let i = cols.findIndex(c => c <= e.s);
      if (i < 0) { i = cols.length; cols.push(0); }
      cols[i] = e.f; e.lane = i;
    }
    cluster.forEach(e => { e.cols = cols.length; out.push(e); });
    cluster = []; end = -1;
  };
  for (const e of evs) {
    if (cluster.length && e.s >= end) flush();
    cluster.push(e); end = Math.max(end, e.f);
  }
  if (cluster.length) flush();
  return out;
}
function renderAgenda() {
  const body = $('#agd-body');
  $$('[data-agview]').forEach(b => b.setAttribute('aria-checked', b.dataset.agview === agView));
  const evs = S.agenda || [];
  const t0 = today();
  if (agView === 'semana') {
    let h = '';
    for (let i = 0; i < 7; i++) {
      const dia = addDays(t0, i);
      const list = evs.filter(e => e.dia === dia);
      h += `<section class="wk-day${i === 0 ? ' is-today' : ''}"><h3>${esc(dayLabel(dia, true))}<span>${list.length || ''}</span></h3>
        ${list.length ? list.map(e => `<div class="ev" style="--c:${evColor(e)}"><time>${e.diaInteiro ? 'dia todo' : esc(e.inicio + '–' + e.fim)}</time><div class="ev-t"><i></i><span>${esc(e.titulo)}</span></div></div>`).join('') : '<div class="empty" style="padding:2px 0 6px">Livre.</div>'}</section>`;
    }
    body.innerHTML = h + '<p class="agd-note">Só leitura. Mude compromissos no Google Agenda.</p>';
    return;
  }
  const dia = addDays(t0, agDay);
  const list = evs.filter(e => e.dia === dia);
  const allDay = list.filter(e => e.diaInteiro);
  const timed = list.filter(e => !e.diaInteiro && toMin(e.inicio) != null).map(e => {
    const s = toMin(e.inicio); let f = toMin(e.fim); if (f == null || f <= s) f = s + 30;
    return { e, s, f };
  }).sort((a, b) => a.s - b.s || b.f - a.f);
  let h0 = 7, h1 = 21;
  timed.forEach(x => { h0 = Math.min(h0, Math.floor(x.s / 60)); h1 = Math.max(h1, Math.ceil(x.f / 60)); });
  h1 = Math.min(24, h1);
  const L = dayLabel(dia);
  let h = `<div class="agd-nav"><button class="iconbtn sm" type="button" data-agnav="-1" aria-label="Dia anterior"${agDay <= 0 ? ' disabled' : ''}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 6l-6 6 6 6"/></svg></button>
    <div class="d">${esc(L.rel)}<small>${esc(L.date)}</small></div>
    <button class="iconbtn sm" type="button" data-agnav="1" aria-label="Próximo dia"${agDay >= 6 ? ' disabled' : ''}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 6l6 6-6 6"/></svg></button></div>`;
  if (allDay.length) h += `<div class="agd-allday">${allDay.map(e => `<div style="--c:${evColor(e)}">${esc(e.titulo)}</div>`).join('')}</div>`;
  const H = (h1 - h0) * HOUR;
  // Cada hora tem data-hour: é aqui que, numa próxima fase, a tarefa arrastada vai cair.
  h += `<div class="tl" style="height:${H + 8}px">`;
  for (let k = h0; k <= h1; k++) h += `<div class="tl-h" data-hour="${k}" style="top:${(k - h0) * HOUR}px"><span>${k}h</span></div>`;
  h += '<div class="tl-area">';
  const n = nowMin();
  for (const x of lanes(timed)) {
    const top = (x.s - h0 * 60) / 60 * HOUR + 1;
    const ht = Math.max(20, (x.f - x.s) / 60 * HOUR - 3);
    const w = 100 / x.cols;
    const past = agDay === 0 && x.f <= n;
    h += `<div class="tl-ev${x.e.daClaude ? ' claude' : ''}${past ? ' past' : ''}" style="top:${top.toFixed(1)}px;height:${ht.toFixed(1)}px;left:calc(${(x.lane * w).toFixed(3)}% + 1px);width:calc(${w.toFixed(3)}% - 4px);--c:${evColor(x.e)}" title="${esc(x.e.titulo + ', ' + x.e.inicio + '–' + x.e.fim + ', ' + x.e.agenda)}">
      <b>${esc(x.e.titulo)}</b>${ht > 34 ? `<small>${esc(x.e.inicio + '–' + x.e.fim)}</small>` : ''}</div>`;
  }
  h += '</div>';
  if (agDay === 0 && n >= h0 * 60 && n <= h1 * 60) h += `<div class="tl-now" style="top:${((n - h0 * 60) / 60 * HOUR).toFixed(1)}px" aria-hidden="true"></div>`;
  h += '</div>';
  if (!list.length) h += '<p class="agd-note">Nenhum compromisso neste dia.</p>';
  body.innerHTML = h;
  if (agDay === 0 && !body.dataset.scrolled) {
    body.dataset.scrolled = '1';
    body.scrollTop = Math.max(0, ((n - h0 * 60) / 60) * HOUR - 140);
  }
}

/* ---------- caderno (scratchpad) ---------- */
let padActive = store.get('lumos.pad', '');
const padDirty = {};       // id -> texto ainda não confirmado pela planilha
let padTimer = null;
let padMsg = '';
const padList = () => [...S.caderno].sort(byOrder);
function renderPad() {
  const list = padList();
  if (!list.find(p => p.id === padActive)) padActive = list.length ? list[0].id : '';
  $('#pad-tabs').innerHTML = list.map(p => `<button type="button" role="tab" data-pad="${esc(p.id)}" aria-selected="${p.id === padActive}" title="${esc(p.titulo)}">${esc(p.titulo || 'Nota')}</button>`).join('')
    + `<button class="pad-add" type="button" data-act="pad-new" aria-label="Nova nota" title="Nova nota">${PLUS}</button>`;
  $('#pad-body').hidden = !list.length;
  $('#pad-empty').hidden = !!list.length;
  const ta = $('#pad-text');
  const it = find('caderno', padActive);
  if (it && (document.activeElement !== ta || ta.dataset.id !== padActive)) {
    const v = padActive in padDirty ? padDirty[padActive] : (it.texto || '');
    if (ta.value !== v) ta.value = v;
    ta.dataset.id = padActive;
  }
  paintPadStatus();
}
function paintPadStatus() {
  const el = $('#pad-status');
  const it = find('caderno', padActive);
  if (!it) { el.textContent = ''; return; }
  el.classList.toggle('warn', !!padMsg);
  if (padMsg) el.textContent = padMsg;
  else if (padActive in padDirty || pendingId(padActive)) el.textContent = 'Salvando…';
  else if (it.atualizada) el.textContent = `Salvo às ${hLabel(it.atualizada.slice(11, 16))}${it.atualizada.slice(0, 10) === today() ? '' : ' de ' + it.atualizada.slice(8, 10) + '/' + it.atualizada.slice(5, 7)}`;
  else el.textContent = 'Salva sozinho enquanto você escreve.';
}
function schedulePad(ms = 900) { clearTimeout(padTimer); padTimer = setTimeout(flushPad, ms); }
function flushPad() {
  clearTimeout(padTimer);
  for (const id of Object.keys(padDirty)) {
    if (pendingId(id)) { schedulePad(1200); continue; }
    const it = find('caderno', id);
    if (!it) { delete padDirty[id]; continue; }
    const text = padDirty[id];
    if (text === (it.texto || '')) { delete padDirty[id]; continue; }
    if (!online) { padMsg = 'Sem conexão. O texto fica aqui até voltar.'; paintPadStatus(); return; }
    padMsg = '';
    save('caderno', { id, texto: text },
      () => { if (padDirty[id] === text) delete padDirty[id]; paintPadStatus(); },
      () => { padMsg = 'Não salvou. Continue escrevendo; tento de novo.'; paintPadStatus(); });
  }
  paintPadStatus();
}
function selectPad(id) {
  flushPad();
  padActive = id; store.set('lumos.pad', id);
  renderPad();
}
function newPad() {
  if (!online) return toast('Sem conexão. Por enquanto, só leitura.');
  flushPad();
  const list = padList();
  const ordem = String(list.reduce((m, p) => Math.max(m, Number(p.ordem) || 0), 0) + 10);
  const tmp = newTmp();
  let n = list.length + 1;
  while (list.some(p => p.titulo === `Nota ${n}`)) n++;
  padActive = tmp;
  save('caderno', { titulo: `Nota ${n}`, texto: '', ordem }, (item) => {
    if (padActive === tmp) { padActive = item.id; store.set('lumos.pad', item.id); }
    if (tmp in padDirty) { padDirty[item.id] = padDirty[tmp]; delete padDirty[tmp]; schedulePad(200); }
    const ta = $('#pad-text'); if (ta.dataset.id === tmp) ta.dataset.id = item.id;
    renderPad();
  }, null, tmp);
  const ta = $('#pad-text'); ta.value = ''; ta.dataset.id = tmp; ta.focus();
}
$('#pad-text').addEventListener('input', e => {
  const id = e.target.dataset.id || padActive;
  if (!id) return;
  padDirty[id] = e.target.value; padMsg = '';
  paintPadStatus(); schedulePad();
});
$('#pad-text').addEventListener('blur', () => flushPad());
function renamePad() {
  const it = find('caderno', padActive);
  if (!it) return;
  if (pendingId(it.id)) return toast('Ainda salvando esta nota.');
  if (!online) return toast('Sem conexão. Por enquanto, só leitura.');
  openDialog(`<h2 class="serif">Renomear nota</h2>
    <label class="f">Nome<input name="titulo" required maxlength="40" value="${esc(it.titulo)}" autofocus></label>
    ${actions()}`, (action, fd) => save('caderno', { id: it.id, titulo: fd.titulo.trim() || 'Nota' }));
}
function deletePad() {
  const it = find('caderno', padActive);
  if (!it) return;
  if (pendingId(it.id)) return toast('Ainda salvando esta nota.');
  if (!online) return toast('Sem conexão. Por enquanto, só leitura.');
  openDialog(`<h2 class="serif">Apagar "${esc(it.titulo)}"?</h2><p style="margin:0;color:var(--ink-soft)">O texto sai da planilha e não volta.</p>
    <div class="d-actions"><button class="btn-ghost" type="submit" value="cancel" formnovalidate>Cancelar</button><button class="btn-danger" type="submit" value="delete">Apagar nota</button></div>`,
  action => {
    if (action !== 'delete') return;
    delete padDirty[it.id];
    const rest = padList().filter(p => p.id !== it.id);
    padActive = rest.length ? rest[0].id : '';
    store.set('lumos.pad', padActive);
    remove('caderno', it.id);
  });
}

/* ---------- colunas laterais e gavetas ---------- */
const mqWide = matchMedia('(min-width: 1100px)');
const dock = Object.assign({ cad: true, agd: true }, store.get('lumos.dock', {}));
let drawer = null;
function applyPanels() {
  const wide = mqWide.matches;
  const sh = $('#shell');
  for (const p of ['cad', 'agd']) {
    const st = wide ? (dock[p] ? 'dock' : 'off') : (drawer === p ? 'drawer' : 'off');
    sh.dataset[p] = st;
    $$(`[data-toggle="${p}"]`).forEach(b => b.setAttribute('aria-pressed', st !== 'off'));
  }
  $('#scrim').hidden = wide || !drawer;
}
function togglePanel(p) {
  if (mqWide.matches) { dock[p] = !dock[p]; store.set('lumos.dock', dock); }
  else drawer = drawer === p ? null : p;
  applyPanels();
  if (drawer === p) { const c = $(`[data-close="${p}"]`); c && c.focus(); }
}
function closeDrawer() { if (!drawer) return; const p = drawer; drawer = null; applyPanels(); const b = $(`.top [data-toggle="${p}"]`); b && b.focus(); }
mqWide.addEventListener('change', () => { drawer = null; applyPanels(); });

/* Largura do caderno no computador: arrastar a alça ou usar as setas. Guardada por aparelho. */
const CAD_MIN = 220, CAD_DEF = 264;
const cadRs = $('#cad-resize');
let cadW = +store.get('lumos.cadw', CAD_DEF) || CAD_DEF;
function cadMax() {
  const agd = parseFloat(getComputedStyle($('#shell')).getPropertyValue('--agd-w')) || 0;
  return Math.max(CAD_MIN, Math.min(640, innerWidth - 28 - 76 - 14 - agd - 520));
}
function setCadW(w, save) {
  cadW = Math.max(CAD_MIN, Math.min(cadMax(), Math.round(w)));
  $('#shell').style.setProperty('--cad-user', cadW + 'px');
  cadRs.setAttribute('aria-valuenow', cadW); cadRs.setAttribute('aria-valuemax', cadMax());
  if (save) store.set('lumos.cadw', cadW);
}
cadRs.addEventListener('pointerdown', e => {
  e.preventDefault(); cadRs.setPointerCapture(e.pointerId);
  cadRs.classList.add('drag'); document.body.classList.add('resizing');
  const left = $('#caderno').getBoundingClientRect().left;
  const move = ev => setCadW(ev.clientX - left, false);
  const up = () => {
    cadRs.removeEventListener('pointermove', move); cadRs.removeEventListener('pointerup', up); cadRs.removeEventListener('pointercancel', up);
    cadRs.classList.remove('drag'); document.body.classList.remove('resizing'); setCadW(cadW, true);
  };
  cadRs.addEventListener('pointermove', move); cadRs.addEventListener('pointerup', up); cadRs.addEventListener('pointercancel', up);
});
cadRs.addEventListener('keydown', e => {
  const step = e.shiftKey ? 48 : 16;
  if (e.key === 'ArrowRight') setCadW(cadW + step, true);
  else if (e.key === 'ArrowLeft') setCadW(cadW - step, true);
  else if (e.key === 'Home') setCadW(CAD_DEF, true);
  else return;
  e.preventDefault();
});
cadRs.addEventListener('dblclick', () => setCadW(CAD_DEF, true));
addEventListener('resize', () => setCadW(cadW, false));
setCadW(cadW, false);

/* ---------- céu e clima ---------- */
function setSky() {
  const h = new Date().getHours();
  document.documentElement.dataset.sky = h >= 5 && h < 7 ? 'aurora' : h >= 7 && h < 17 ? 'dia' : h >= 17 && h < 19 ? 'ocaso' : 'noite';
}
// Presidente Prudente, SP. Open-Meteo: gratuito e sem chave.
const WX_URL = 'https://api.open-meteo.com/v1/forecast?latitude=-22.12&longitude=-51.39&current=temperature_2m,weather_code,is_day&timezone=America%2FSao_Paulo';
const WX_TTL = 30 * 60e3;
const WXI = {
  sun: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/>',
  moon: '<path d="M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10z"/>',
  cloud: '<path d="M7 18.5h10a4 4 0 0 0 .4-8 5.5 5.5 0 0 0-10.6 1.3A3.4 3.4 0 0 0 7 18.5z"/>',
  part: '<path d="M8.5 3.5v1.6M3.6 8.4h1.6M5 5l1.1 1.1M12 5l-1.1 1.1"/><path d="M5.4 10.6a3.6 3.6 0 0 1 6.2-3"/><path d="M9 20h8.5a3.5 3.5 0 0 0 .3-7 4.8 4.8 0 0 0-9.2 1.1A3 3 0 0 0 9 20z"/>',
  partn: '<path d="M11 6.2A4 4 0 0 0 5.6 11"/><path d="M9 20h8.5a3.5 3.5 0 0 0 .3-7 4.8 4.8 0 0 0-9.2 1.1A3 3 0 0 0 9 20z"/>',
  fog: '<path d="M4 9h16M6 13h12M4 17h16"/>',
  rain: '<path d="M7 15.5h10a4 4 0 0 0 .4-8 5.5 5.5 0 0 0-10.6 1.3A3.4 3.4 0 0 0 7 15.5z"/><path d="M9 18.5l-1 2M13 18.5l-1 2M17 18.5l-1 2"/>',
  storm: '<path d="M7 15.5h10a4 4 0 0 0 .4-8 5.5 5.5 0 0 0-10.6 1.3A3.4 3.4 0 0 0 7 15.5z"/><path d="M12.5 15.5l-2 3.5h3l-2 3"/>'
};
function wxKind(code, day) {
  if (code === 0) return [day ? 'sun' : 'moon', 'Céu limpo'];
  if (code === 1 || code === 2) return [day ? 'part' : 'partn', 'Parcialmente nublado'];
  if (code === 3) return ['cloud', 'Nublado'];
  if (code === 45 || code === 48) return ['fog', 'Neblina'];
  if (code >= 51 && code <= 57) return ['rain', 'Garoa'];
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return ['rain', 'Chuva'];
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return ['cloud', 'Neve'];
  if (code >= 95) return ['storm', 'Trovoada'];
  return ['cloud', 'Tempo'];
}
function paintWx(c) {
  const el = $('#wx');
  if (!c || typeof c.temperature_2m !== 'number') { el.hidden = true; return; }
  const day = c.is_day !== 0;
  const [k, desc] = wxKind(Number(c.weather_code), day);
  const t = Math.round(c.temperature_2m);
  el.className = 'wx' + (day ? '' : ' is-night');
  el.setAttribute('role', 'img');
  el.setAttribute('aria-label', `${desc}, ${t} graus em Presidente Prudente`);
  el.title = `${desc}, ${t} °C em Presidente Prudente`;
  el.innerHTML = `<span class="wx-orb"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${WXI[k]}</svg></span><span class="wx-t">${t}°</span>`;
  el.hidden = false;
}
async function loadWeather() {
  const cached = store.get('lumos.wx', null);
  if (cached && Date.now() - cached.t < WX_TTL) return paintWx(cached.c);
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 8000);
    const r = await fetch(WX_URL, { signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    clearTimeout(timer);
    const j = await r.json();
    if (!r.ok || !j.current) throw new Error('clima');
    store.set('lumos.wx', { t: Date.now(), c: j.current });
    paintWx(j.current);
  } catch {
    paintWx(null); // sem clima, sem aviso
  }
}

function render() {
  if (!S) return;
  if (dragging) { renderPending = true; return; }
  renderTasks(); renderMatrix(); renderShop(); renderNotes(); renderSystem();
  renderAgenda(); renderPad();
  paintStatus();
}

/* ---------- diálogos ---------- */
const dlg = $('#dlg');
let dlgHandler = null;
function openDialog(html, handler) {
  $('#dlg-form').innerHTML = html;
  dlgHandler = handler;
  if (!dlg.open) dlg.showModal();
  const first = $('#dlg-form [autofocus]') || $('#dlg-form input, #dlg-form textarea, #dlg-form button');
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
  t = t || { titulo: '', detalhes: '', importante: 'sim', urgente: '', prazo: '', inicio: '', fim: '', status: 'ativa', categoria: '' };
  const c = catOf(t);
  openDialog(`<h2 class="serif">${isNew ? 'Nova tarefa' : 'Editar tarefa'}</h2>
    <label class="f">Título<input name="titulo" required value="${esc(t.titulo)}" autofocus></label>
    <label class="f">Detalhes<textarea name="detalhes" placeholder="Uma linha por passo; comece com - para virar lista">${esc(t.detalhes)}</textarea></label>
    <label class="f">Categoria<select name="categoria">${opt('', 'Sem categoria', c ? c.id : '')}${cats().map(k => opt(k.id, k.nome, c ? c.id : '')).join('')}</select></label>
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
function editCategory(c) {
  const isNew = !c;
  if (!online) return toast('Sem conexão. Por enquanto, só leitura.');
  if (c && pendingId(c.id)) return toast('Ainda salvando esta categoria.');
  const used = c ? S.tarefas.filter(t => !isDone(t) && catOf(t) === c).length : 0;
  const cur = c ? c.cor : CAT_CORES[S.categorias.length % CAT_CORES.length];
  openDialog(`<h2 class="serif">${isNew ? 'Nova categoria' : 'Editar categoria'}</h2>
    <label class="f">Nome<input name="nome" required maxlength="60" value="${esc(c ? c.nome : '')}" autofocus></label>
    <fieldset class="swatches"><legend>Cor</legend>${CAT_CORES.map(k => `<label title="${k}"><input type="radio" name="cor" value="${k}"${k.toLowerCase() === String(cur).toLowerCase() ? ' checked' : ''} aria-label="Cor ${k}"><span style="--sw:${k}"></span></label>`).join('')}</fieldset>
    ${isNew ? '' : `<p class="hint">${used ? `${used === 1 ? 'Uma tarefa em aberto usa' : used + ' tarefas em aberto usam'} esta categoria. Se apagar, elas ficam sem categoria.` : 'Nenhuma tarefa em aberto usa esta categoria.'}</p>`}
    ${actions(isNew ? '' : '<button class="btn-danger left" type="submit" value="delete" formnovalidate>Apagar</button>')}`,
  (action, fd) => {
    if (action === 'delete') return remove('categorias', c.id);
    const item = { nome: fd.nome.trim(), cor: fd.cor || cur };
    if (isNew) item.ordem = String(S.categorias.reduce((m, k) => Math.max(m, Number(k.ordem) || 0), 0) + 10);
    save('categorias', isNew ? item : { ...item, id: c.id });
  });
}
function openSettings() {
  const theme = document.documentElement.dataset.theme;
  const counts = new Map();
  S && S.tarefas.forEach(t => { if (isDone(t)) return; const c = catOf(t); if (c) counts.set(c.id, (counts.get(c.id) || 0) + 1); });
  openDialog(`<h2 class="serif">Ajustes</h2>
    <section><h3>Categorias</h3>
      <ul class="cat-list">${S ? cats().map(c => `<li>${catTag(c)}<small>${counts.get(c.id) || 0}</small><button class="linkbtn" type="button" data-act="cat-edit" data-cat-id="${esc(c.id)}">Editar</button></li>`).join('') : ''}</ul>
      <button class="add-line" type="button" data-act="cat-new">+ Nova categoria</button>
    </section>
    <section class="set-row"><span>Tema</span><div class="seg" role="radiogroup" aria-label="Tema">
      <button type="button" role="radio" data-act="theme-set" data-v="dark" aria-checked="${theme === 'dark'}">Escuro</button>
      <button type="button" role="radio" data-act="theme-set" data-v="light" aria-checked="${theme === 'light'}">Claro</button></div></section>
    <section class="set-row"><span>${S && S.geradoEm ? `Planilha lida às ${esc(S.geradoEm.slice(11, 16))}.` : ''}</span><button class="btn-ghost sm" type="button" data-act="refresh-now">Atualizar agora</button></section>
    <div class="d-actions"><button class="btn-danger left" type="button" data-act="forget">Desconectar este aparelho</button><button class="btn-ghost" type="submit" value="cancel" formnovalidate>Fechar</button></div>`, null);
}
function editAny(kind, id) {
  const it = find(kind, id);
  if (!it) return;
  if (pendingId(id)) return toast('Ainda salvando este item.');
  if (!online) return toast('Sem conexão. Por enquanto, só leitura.');
  ({ tarefas: editTask, compras: editShop, notas: editNote, sistema: editSystem, fluxo: editFlow })[kind](it);
}

/* ---------- cliques ---------- */
function currentTab() { return ($('[role=tab][aria-selected=true]', $('.rail')) || {}).id; }
function selectTab(tab) {
  $$('.rail [role=tab]').forEach(b => b.setAttribute('aria-selected', b === tab));
  $$('.panel').forEach(p => p.hidden = p.id !== tab.getAttribute('aria-controls'));
  store.set('lumos.tab', tab.id); window.scrollTo({ top: 0 });
}
document.addEventListener('click', e => {
  const tab = e.target.closest('.rail [role=tab]');
  if (tab) return selectTab(tab);
  const tg = e.target.closest('[data-toggle]');
  if (tg) return togglePanel(tg.dataset.toggle);
  if (e.target.closest('[data-close]') || e.target.id === 'scrim') return closeDrawer();
  const vw = e.target.closest('[data-view]');
  if (vw) { view = vw.dataset.view; store.set('lumos.view', view); render(); const b = $(`[data-view="${view}"]`); b && b.focus(); return; }
  const av = e.target.closest('[data-agview]');
  if (av) { agView = av.dataset.agview; store.set('lumos.agview', agView); renderAgenda(); return; }
  const an = e.target.closest('[data-agnav]');
  if (an) { agDay = Math.min(6, Math.max(0, agDay + Number(an.dataset.agnav))); renderAgenda(); return; }
  const pt = e.target.closest('[data-pad]');
  if (pt) return selectPad(pt.dataset.pad);

  const act = e.target.closest('[data-act]');
  if (act) {
    if (act.closest('summary')) e.preventDefault();
    const card = act.closest('[data-id]');
    const id = card && card.dataset.id;
    switch (act.dataset.act) {
      case 'done-focus': nowOpen = false; toggleTask(id); break;
      case 'now-more': nowOpen = !nowOpen; render(); break;
      case 'edit': editAny('tarefas', id); break;
      case 'skip-focus': skipped.add(id); nowOpen = false; render(); break;
      case 'flow-toggle': flowEditing = !flowEditing; render(); break;
      case 'settings': openSettings(); break;
      case 'cat-new': editCategory(null); break;
      case 'cat-edit': editCategory(find('categorias', act.dataset.catId)); break;
      case 'theme-set': store.set('lumos.theme', act.dataset.v); applyTheme(act.dataset.v); $$('[data-act=theme-set]').forEach(b => b.setAttribute('aria-checked', b === act)); break;
      case 'refresh-now': dlg.close(); load(); break;
      case 'forget': forget(); break;
      case 'pad-new': newPad(); break;
      case 'pad-rename': renamePad(); break;
      case 'pad-delete': deletePad(); break;
    }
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
  const tm = e.target.closest('button.t-main');
  if (tm) {
    const id = tm.closest('[data-id]').dataset.id;
    if (expanded.has(id)) expanded.delete(id); else expanded.add(id);
    render();
    const again = $(`.panel:not([hidden]) [data-id="${CSS.escape(id)}"] button.t-main`);
    again && again.focus();
    return;
  }
  const ed = e.target.closest('[data-edit]');
  if (ed) {
    const li = ed.closest('[data-id]');
    editAny(li.dataset.kind, li.dataset.id);
  }
});
document.addEventListener('change', e => {
  const sel = e.target.closest('select[data-cat]');
  if (!sel) return;
  const id = sel.closest('[data-id]').dataset.id;
  if (pendingId(id)) return toast('Ainda salvando esta tarefa.');
  save('tarefas', { id, categoria: sel.value });
});
document.addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-edit]')) { e.preventDefault(); e.target.click(); }
  if (e.key === 'Escape' && drawer && !dlg.open) closeDrawer();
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
  const done = isDone(t);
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
function forget() {
  openDialog(`<h2 class="serif">Desconectar este aparelho?</h2><p style="margin:0;color:var(--ink-soft)">O PIN e a cópia local saem daqui. Para voltar, digite o PIN de novo.</p>
    <div class="d-actions"><button class="btn-ghost" type="submit" value="cancel" formnovalidate>Cancelar</button><button class="btn-danger" type="submit" value="forget">Desconectar</button></div>`,
  action => { if (action === 'forget') { store.del('lumos.pin'); store.del('lumos.snapshot'); PIN = ''; S = null; showSetup(); } });
}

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
// Zonas que não guardam ordem manual: quadrantes e categorias (ordenadas por urgência).
const unordered = key => /^q[1-4]$/.test(key) || key.startsWith('cat:');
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
  if (!list || !list.offsetParent || unordered(z.dataset.drop)) return;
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
    else if (key.startsWith('cat:')) {
      const cid = key.slice(4);
      const cur = catOf(it);
      if ((cur ? cur.id : '') !== cid) campos.categoria = cid;
      if (isDone(it)) campos.status = 'ativa';
      ordem = null;
    }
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
    ? '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'
    : '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>';
  $('meta[name=theme-color]').content = t === 'dark' ? '#0B0E13' : '#E9E6E0';
}
$('#theme').addEventListener('click', () => {
  const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  store.set('lumos.theme', t); applyTheme(t);
});
applyTheme(store.get('lumos.theme', 'dark'));

function showSetup(err) {
  document.body.classList.add('is-setup');
  $('#app').hidden = true; $('#setup').hidden = false;
  $('.top .actions').hidden = true; $('#wx').hidden = true;
  $('#endpoint-field').hidden = !!window.LUMOS_ENDPOINT;
  $('#setup-err').textContent = err || '';
  paintStatus();
}
function showApp() {
  const first = document.body.classList.contains('is-setup');
  document.body.classList.remove('is-setup');
  $('#setup').hidden = true; $('#app').hidden = false;
  $('.top .actions').hidden = false;
  if (first) { applyPanels(); loadWeather(); }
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
    S = normalize(j.dados); lastLoad = Date.now(); persist(); setOnline(true);
    e.target.reset(); showApp(); render();
  } catch (err) {
    $('#setup-err').textContent = err.message;
  } finally { setBusy(-1); }
});

window.addEventListener('online', () => { setOnline(true); load({ quiet: true }); schedulePad(500); });
window.addEventListener('offline', () => setOnline(false));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushPad();
  if (document.visibilityState === 'visible' && Date.now() - lastLoad > 60e3 && !busy) load({ quiet: true });
});
setInterval(() => {
  setSky();
  if (document.visibilityState !== 'visible') return;
  if (!document.body.classList.contains('is-setup')) loadWeather();
  // Não recarrega por cima de um texto do caderno ainda não salvo.
  if (!busy && !dragging && !Object.keys(padDirty).length) load({ quiet: true });
}, 5 * 60e3);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

/* ---------- início ---------- */
setSky();
const savedTab = store.get('lumos.tab', null);
if (savedTab && document.getElementById(savedTab)) selectTab(document.getElementById(savedTab));
setOnline(navigator.onLine);
if (PIN && ENDPOINT) {
  if (S) { showApp(); render(); }
  load({ quiet: !!S });
} else showSetup();
