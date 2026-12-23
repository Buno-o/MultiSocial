/* global ms */
const $ = (s) => document.querySelector(s);
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let services = [];
let config = {};
let tabState = { active: 'home', tabs: [] };
let selectedIdx = -1;

// ------------------------------------------------------------------ Ícones
// ---- Logos: tenta várias fontes ao mesmo tempo e fica com a melhor (maior) que carregar
const iconCache = new Map();    // id -> url escolhida
const iconPending = new Map();  // id -> Promise
const iconFailed = new Set();   // sem logo por enquanto (tenta de novo quando a internet voltar)
let iconRetries = 0;
let iconRetryAt = 0;
function retryIcons() {
  if (!iconFailed.size) return;
  iconFailed.clear();
  renderHome();
  if (tabState.tabs.some((t) => t.type === 'settings' && t.id === tabState.active)) renderSettings();
}
window.addEventListener('online', () => { iconRetries = 0; iconRetryAt = 0; setTimeout(retryIcons, 2000); });
setInterval(() => { // tenta após 1, 4, 9 e 16 min; depois só quando a internet voltar
  if (!iconFailed.size || document.hidden || iconRetries >= 4 || Date.now() < iconRetryAt) return;
  iconRetries++;
  iconRetryAt = Date.now() + ((iconRetries + 1) ** 2 - iconRetries ** 2) * 60000 - 5000;
  retryIcons();
}, 60000);
function iconCandidates(svc) {
  const list = [];
  const add = (u, min) => { if (u && !list.some((x) => x.u === u)) list.push({ u, min }); };
  add(config.iconBest && config.iconBest[svc.id], 16);   // melhor escolhida antes
  add(svc.icon, 16);                                     // logo fixa / buscada (personalizados)
  add(config.icons && config.icons[svc.id], 16);         // logo buscada no próprio site
  add(config.favicons && config.favicons[svc.id], 16);   // logo que aparece na aba
  let host = '';
  try { host = new URL(svc.url).hostname; } catch {}
  const parts = host.split('.');
  const base = parts.length > 2 ? parts.slice(-2).join('.') : host;
  for (const h of [...new Set([host, base])].filter(Boolean)) {
    add(`https://t1.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&url=https://${h}&size=128`, 24);
    add(`https://www.google.com/s2/favicons?domain=${h}&sz=128`, 24);
    add(`https://icons.duckduckgo.com/ip3/${h}.ico`, 16);
  }
  return list;
}
function probeImage(u, timeout = 6000) {
  return new Promise((resolve) => {
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    const done = (w) => { clearTimeout(t); img.onload = img.onerror = null; resolve(w); };
    const t = setTimeout(() => done(0), timeout);
    img.onload = () => done(img.naturalWidth || 0);
    img.onerror = () => done(0);
    img.src = u;
  });
}
function resolveIcon(svc) {
  if (iconCache.has(svc.id)) return Promise.resolve(iconCache.get(svc.id));
  if (iconPending.has(svc.id)) return iconPending.get(svc.id);
  if (iconFailed.has(svc.id)) return Promise.resolve(null);
  const cands = iconCandidates(svc);
  const p = Promise.all(cands.map((c) => probeImage(c.u))).then((sizes) => {
    let best = null;
    let bestScore = -1;
    cands.forEach((c, i) => {
      const w = sizes[i];
      if (w < c.min) return;
      const score = Math.min(w, 128) - i * 3;   // maior resolução vence; empate fica com a fonte mais confiável
      if (score > bestScore) { bestScore = score; best = c.u; }
    });
    // sem internet (ex.: o PC acabou de ligar) nenhuma logo carrega: não guarda a falha, tenta de novo depois
    if (best) iconCache.set(svc.id, best); else iconFailed.add(svc.id);
    iconPending.delete(svc.id);
    if (best && (!config.iconBest || config.iconBest[svc.id] !== best)) ms.send('ui:icon-chosen', svc.id, best);
    return best;
  });
  iconPending.set(svc.id, p);
  return p;
}
function applyIconImage(icon, url) {
  if (!url) return;
  let img = icon.querySelector('img');
  if (!img) { img = new Image(); img.referrerPolicy = 'no-referrer'; icon.appendChild(img); }
  img.onload = () => icon.classList.add('fav-ok');
  img.src = url;
}
function makeIcon(svc, size) {
  const c = svc.color || ['#6c5ce7', '#4834d4'];
  const icon = el('div', 'icon' + (svc.dark ? ' dark-glyph' : ''));
  icon.style.background = `linear-gradient(145deg, ${c[0]}, ${c[1]})`;
  if (size) { icon.style.setProperty('--icon', size + 'px'); }
  const g = el('span', 'glyph');
  g.textContent = svc.glyph || svc.name.slice(0, 1);
  icon.appendChild(g);
  if (iconCache.has(svc.id)) applyIconImage(icon, iconCache.get(svc.id));
  else resolveIcon(svc).then((u) => applyIconImage(icon, u));
  return icon;
}
function tabFav(t) {
  const f = el('div', 'fav');
  const c = t.color || ['#6c7cff', '#4a5be0'];
  if (t.type === 'settings') {
    f.innerHTML = '<svg viewBox="0 0 24 24" style="width:15px;height:15px;stroke:var(--muted)"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/></svg>';
    return f;
  }
  if (t.favicon) {
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.src = t.favicon;
    img.onerror = () => { f.innerHTML = ''; f.style.background = `linear-gradient(145deg, ${c[0]}, ${c[1]})`; f.appendChild(el('span', '', esc((t.glyph || t.name || '?').slice(0, 2)))); };
    f.appendChild(img);
  } else {
    f.style.background = `linear-gradient(145deg, ${c[0]}, ${c[1]})`;
    if (t.dark) f.style.color = '#111';
    f.appendChild(el('span', '', esc((t.glyph || t.name || '?').slice(0, 2))));
  }
  return f;
}

// ------------------------------------------------------------------ Abas
// Os elementos das abas são reaproveitados entre atualizações: recriar a barra
// a cada evento fazia o clique no (x) e o arrastar se perderem.
let dragId = null;
const tabEls = new Map();

function createTabEl(id) {
  const d = el('div', 'tab');
  d.draggable = true;
  d.dataset.id = id;
  d.favBox = el('div', 'fav-box');
  d.labelEl = el('span', 'label');
  d.audioEl = el('span', 'audio');
  d.badgeEl = el('span', 'badge');
  d.closeEl = el('button', 'close', '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>');
  d.closeEl.title = 'Fechar (Ctrl+W)';
  d.append(d.favBox, d.labelEl, d.audioEl, d.badgeEl, d.closeEl);

  d.closeEl.addEventListener('mousedown', (e) => e.stopPropagation());
  d.closeEl.addEventListener('click', (e) => { e.stopPropagation(); ms.send('ui:close-tab', id); });
  d.addEventListener('mousedown', (e) => { if (e.button === 0) ms.send('ui:activate', id); });
  d.addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); ms.send('ui:close-tab', id); } });
  d.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
  d.addEventListener('contextmenu', (e) => { e.preventDefault(); ms.send('ui:tab-menu', id); });

  d.addEventListener('dragstart', (e) => { dragId = id; d.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; });
  d.addEventListener('dragend', (e) => {
    const wasDrag = dragId;
    dragId = null;
    d.classList.remove('dragging');
    document.querySelectorAll('.drop-before').forEach((n) => n.classList.remove('drop-before'));
    // não foi solto em outra aba: se saiu da barra de abas, vira janela independente
    if (wasDrag != null && e.dataTransfer.dropEffect === 'none' && (e.screenX || e.screenY)) {
      ms.send('ui:detach-tab', wasDrag, e.screenX, e.screenY);
    }
  });
  d.addEventListener('dragover', (e) => { if (dragId == null || dragId === id) return; e.preventDefault(); d.classList.add('drop-before'); });
  d.addEventListener('dragleave', () => d.classList.remove('drop-before'));
  d.addEventListener('drop', (e) => {
    e.preventDefault();
    d.classList.remove('drop-before');
    if (dragId == null || dragId === id) return;
    const ids = tabState.tabs.map((x) => x.id).filter((x) => x !== dragId);
    ids.splice(ids.indexOf(id), 0, dragId);
    ms.send('ui:reorder', ids);
  });
  return d;
}

function updateTabEl(d, t, i) {
  d.classList.toggle('active', t.id === tabState.active);
  d.classList.toggle('loading', !!t.loading);
  d.classList.toggle('suspended', !!t.suspended);
  const shortcut = i + 2 <= 8 ? `Ctrl+${i + 2}` : (i === tabState.tabs.length - 1 ? 'Ctrl+9' : '');
  d.title = `${t.name}${t.title && t.title !== t.name ? ' — ' + t.title : ''}${shortcut ? '  (' + shortcut + ')' : ''}${t.suspended ? '\nSuspensa para economizar memória — clique para carregar' : ''}`;
  const favKey = `${t.type}|${t.favicon}|${t.glyph}`;
  if (d.favKey !== favKey) { d.favKey = favKey; d.favBox.replaceChildren(tabFav(t)); }
  if (d.labelEl.textContent !== t.name) d.labelEl.textContent = t.name;
  const audio = t.muted ? 'muted' : (t.audible ? 'on' : '');
  if (d.audioKey !== audio) {
    d.audioKey = audio;
    d.audioEl.innerHTML = audio === 'muted'
      ? '<svg viewBox="0 0 24 24" style="width:14px;height:14px"><path d="M11 5L6 9H2v6h4l5 4zM22 9l-6 6M16 9l6 6"/></svg>'
      : audio === 'on' ? '<svg viewBox="0 0 24 24" style="width:14px;height:14px"><path d="M11 5L6 9H2v6h4l5 4zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/></svg>' : '';
    d.audioEl.style.display = audio ? '' : 'none';
  }
  d.badgeEl.textContent = t.badge ? (t.badge > 99 ? '99+' : t.badge) : '';
  d.badgeEl.style.display = t.badge ? '' : 'none';
}

function renderTabs() {
  const box = $('#tabs');
  const seen = new Set();
  tabState.tabs.forEach((t, i) => {
    let d = tabEls.get(t.id);
    if (!d) { d = createTabEl(t.id); tabEls.set(t.id, d); }
    updateTabEl(d, t, i);
    if (box.children[i] !== d) box.insertBefore(d, box.children[i] || null);
    seen.add(t.id);
  });
  for (const [id, d] of tabEls) if (!seen.has(id)) { d.remove(); tabEls.delete(id); }
  box.ondragover = (e) => { if (dragId != null) e.preventDefault(); };
  box.ondrop = (e) => {
    if (e.target !== box || dragId == null) return;
    const ids = tabState.tabs.map((x) => x.id).filter((x) => x !== dragId);
    ids.push(dragId);
    ms.send('ui:reorder', ids);
  };

  const active = tabState.tabs.find((t) => t.id === tabState.active);
  $('#home-tab').classList.toggle('active', tabState.active === 'home');
  $('#home').classList.toggle('hidden', tabState.active !== 'home');
  $('#settings').classList.toggle('hidden', !(active && active.type === 'settings'));
  $('#web-bg').classList.toggle('hidden', !(active && active.type === 'service'));
  const isWeb = !!(active && active.type === 'service');
  $('#nav').classList.toggle('hidden', !isWeb);
  const mb = $('#mobile-btn');
  mb.disabled = !isWeb;
  mb.classList.toggle('on', !!(isWeb && active.mobile));
  mb.title = isWeb ? (active.mobile ? `Sair do modo celular (${active.name})` : `Modo celular neste site (${active.name})`) : 'Modo celular (abra um site primeiro)';
  $('#web-bg').classList.toggle('mobile', !!(isWeb && active.mobile));
  // o círculo de carregamento fica atrás da página: só anima enquanto ela carrega (antes girava
  // escondido para sempre, gastando processador da interface e da placa de vídeo)
  $('#web-bg').classList.toggle('loading', !!(isWeb && active.loading));
  setClockRunning(tabState.active === 'home');
  document.title = active ? `${active.name} — MultiSocial` : 'MultiSocial';
  renderHomeBadges();
}

// ------------------------------------------------------------------ Início
function orderedServices() {
  const order = config.order || [];
  const pos = new Map(order.map((id, i) => [id, i]));
  return services
    .map((s, i) => ({ s, k: pos.has(s.id) ? pos.get(s.id) : order.length + i }))
    .sort((a, b) => a.k - b.k)
    .map((x) => x.s);
}
function visibleServices() {
  const hidden = new Set(config.hidden || []);
  return orderedServices().filter((s) => !hidden.has(s.id));
}

// ---- arrastar e soltar ícones (reordenar o início e o dock)
const DOCK_MAX = 7;      // o mesmo limite do menu "Fixar no dock" (main.js)
let dragSvc = null;      // { id, from: 'grid' | 'dock' }
function clearDropMarks() {
  document.querySelectorAll('.drop-left, .drop-right, .drag-src').forEach((n) => n.classList.remove('drop-left', 'drop-right', 'drag-src'));
  $('#dock').classList.remove('drop-target');
}
function enableDrag(a, svc, from) {
  a.draggable = true;
  a.addEventListener('dragstart', (e) => {
    if ($('#search').value) { e.preventDefault(); return; }
    dragSvc = { id: svc.id, from };
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', svc.id);
    requestAnimationFrame(() => a.classList.add('drag-src'));
  });
  a.addEventListener('dragend', () => { dragSvc = null; clearDropMarks(); });
  a.addEventListener('dragover', (e) => {
    if (!dragSvc || dragSvc.id === svc.id) return;
    e.preventDefault();
    e.stopPropagation();
    const r = a.getBoundingClientRect();
    const right = e.clientX > r.left + r.width / 2;
    a.classList.toggle('drop-right', right);
    a.classList.toggle('drop-left', !right);
  });
  a.addEventListener('dragleave', () => a.classList.remove('drop-left', 'drop-right'));
  a.addEventListener('drop', (e) => {
    if (!dragSvc || dragSvc.id === svc.id) return;
    e.preventDefault();
    e.stopPropagation();
    const right = a.classList.contains('drop-right');
    const src = dragSvc;
    clearDropMarks();
    if (from === 'dock') {
      // soltou dentro do dock: fixa/reordena no dock
      const d = (config.dock || []).filter((x) => x !== src.id);
      let i = d.indexOf(svc.id) + (right ? 1 : 0);
      d.splice(i, 0, src.id);
      ms.invoke('ui:set-config', 'dock', d.slice(0, DOCK_MAX));
    } else {
      if (src.from === 'dock') { // tirou do dock e soltou no início: remove do dock
        ms.invoke('ui:set-config', 'dock', (config.dock || []).filter((x) => x !== src.id));
        return;
      }
      const ids = orderedServices().map((x) => x.id).filter((x) => x !== src.id);
      const i = ids.indexOf(svc.id) + (right ? 1 : 0);
      ids.splice(i, 0, src.id);
      config.order = ids;
      renderHome();
      ms.invoke('ui:set-config', 'order', ids);
    }
  });
}
// soltar no espaço vazio do dock = fixar no dock / no espaço do início = tirar do dock
$('#dock').addEventListener('dragover', (e) => { if (dragSvc) { e.preventDefault(); $('#dock').classList.add('drop-target'); } });
$('#dock').addEventListener('dragleave', (e) => { if (!$('#dock').contains(e.relatedTarget)) $('#dock').classList.remove('drop-target'); });
$('#dock').addEventListener('drop', (e) => {
  if (!dragSvc) return;
  e.preventDefault();
  const src = dragSvc;
  clearDropMarks();
  const d = (config.dock || []).filter((x) => x !== src.id);
  d.push(src.id);
  ms.invoke('ui:set-config', 'dock', d.slice(0, DOCK_MAX));
});
$('#home').addEventListener('dragover', (e) => { if (dragSvc && dragSvc.from === 'dock') e.preventDefault(); });
$('#home').addEventListener('drop', (e) => {
  if (!dragSvc || dragSvc.from !== 'dock') return;
  e.preventDefault();
  const src = dragSvc;
  clearDropMarks();
  ms.invoke('ui:set-config', 'dock', (config.dock || []).filter((x) => x !== src.id));
});
function filteredServices() {
  const q = $('#search').value.trim().toLowerCase();
  const list = visibleServices();
  return q ? list.filter((s) => s.name.toLowerCase().includes(q) || s.id.includes(q)) : list;
}
function openFromHome(svc, e) {
  const newTab = e && (e.ctrlKey || e.button === 1);
  ms.send('ui:open-service', svc.id, { newTab, background: e && e.button === 1 });
}
function appTile(svc, inDock) {
  const a = el('div', 'app');
  a.dataset.id = svc.id;
  a.title = svc.name;
  a.style.animationDelay = inDock || homeRendered ? '0s' : `${Math.random() * 0.12}s`;
  if (homeRendered && !inDock) a.style.animation = 'none';
  a.appendChild(makeIcon(svc));
  a.appendChild(el('div', 'name', esc(svc.name)));
  a.addEventListener('click', (e) => openFromHome(svc, e));
  a.addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); openFromHome(svc, e); } });
  a.addEventListener('contextmenu', (e) => { e.preventDefault(); ms.send('ui:home-menu', svc.id); });
  return a;
}
function renderHome() {
  const grid = $('#grid');
  grid.className = 'grid ' + (config.iconSize || 'medium');
  grid.innerHTML = '';
  const list = filteredServices();
  list.forEach((svc, i) => {
    const t = appTile(svc);
    if (i === selectedIdx) t.classList.add('selected');
    enableDrag(t, svc, 'grid');
    grid.appendChild(t);
  });
  if (!$('#search').value) {
    const add = el('div', 'app add');
    add.innerHTML = '<div class="icon"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></div><div class="name">Adicionar</div>';
    add.title = 'Adicionar site personalizado';
    add.addEventListener('click', showAddModal);
    grid.appendChild(add);
  }
  const dock = $('#dock');
  dock.innerHTML = '';
  for (const id of config.dock || []) {
    const s = services.find((x) => x.id === id);
    if (s) { const t = appTile(s, true); enableDrag(t, s, 'dock'); dock.appendChild(t); }
  }
  homeRendered = true;
  renderHomeBadges();
}
let homeRendered = false;
function renderHomeBadges() {
  const counts = {};
  const open = new Set();
  for (const t of tabState.tabs) {
    if (!t.serviceId) continue;
    open.add(t.serviceId);
    counts[t.serviceId] = (counts[t.serviceId] || 0) + (t.badge || 0);
  }
  document.querySelectorAll('.app[data-id]').forEach((a) => {
    a.querySelectorAll('.badge, .open-dot').forEach((n) => n.remove());
    const id = a.dataset.id;
    if (counts[id]) a.appendChild(el('span', 'badge', counts[id] > 99 ? '99+' : counts[id]));
    if (open.has(id) && !a.closest('.dock')) a.appendChild(el('span', 'open-dot'));
  });
}
let clockTimer = null;
function setClockRunning(on) {
  if (on && !clockTimer) { tickClock(); clockTimer = setInterval(tickClock, 1000); }
  if (!on && clockTimer) { clearInterval(clockTimer); clockTimer = null; }
}
function tickClock() {
  const d = new Date();
  const time = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  if ($('#clock').textContent === time && $('#date').textContent) return; // só redesenha quando o minuto muda
  $('#clock').textContent = time;
  const txt = d.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
  $('#date').textContent = txt.charAt(0).toUpperCase() + txt.slice(1);
}

$('#search').addEventListener('input', () => { selectedIdx = $('#search').value ? 0 : -1; renderHome(); });
$('#search').addEventListener('keydown', (e) => {
  const list = filteredServices();
  if (e.key === 'Enter' && list.length) {
    const svc = list[Math.max(0, selectedIdx)];
    openFromHome(svc, e);
    $('#search').value = '';
    selectedIdx = -1;
    renderHome();
  } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
    selectedIdx = Math.min(list.length - 1, selectedIdx + 1); renderHome(); e.preventDefault();
  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
    selectedIdx = Math.max(0, selectedIdx - 1); renderHome(); e.preventDefault();
  } else if (e.key === 'Escape') {
    $('#search').value = ''; selectedIdx = -1; renderHome();
  }
});

// Ações protegidas: com o PIN vencido o app responde "null" e abre o pedido de PIN. Espera a pessoa
// digitar e repete a ação sozinho (antes, o botão simplesmente não fazia nada).
let pinWaiters = [];
function pinAnswered(ok) { const l = pinWaiters; pinWaiters = []; for (const f of l) f(ok); }
async function secureInvoke(ch, ...args) {
  const r = await ms.invoke(ch, ...args);
  if (r !== null) return r;
  const ok = await new Promise((res) => pinWaiters.push(res));
  if (!ok) return { ok: false, canceled: true, error: '' };
  return (await ms.invoke(ch, ...args)) || { ok: false, error: 'Não foi possível concluir. Tente de novo.' };
}

// ------------------------------------------------------------------ Site personalizado
async function addCustom(name, url, color, errEl) {
  const r = await secureInvoke('ui:add-custom', { name, url, color });
  if (!r.ok) { errEl.textContent = r.error; return false; }
  errEl.textContent = '';
  return true;
}
function showAddModal() {
  const back = el('div', 'modal-back');
  back.innerHTML = `
    <form class="modal">
      <h3>Adicionar site personalizado</h3>
      <div class="custom-fields">
        <input type="text" name="name" placeholder="Nome (ex.: Gmail)" maxlength="24">
        <input type="text" name="url" placeholder="Endereço (ex.: mail.google.com)" required>
        <label style="display:flex;align-items:center;gap:8px;color:var(--muted)">Cor do ícone <input type="color" name="color" value="#6c5ce7"></label>
      </div>
      <small class="error"></small>
      <div class="actions"><button type="button" class="btn" data-cancel>Cancelar</button><button class="btn primary">Adicionar</button></div>
    </form>`;
  document.body.appendChild(back);
  const f = back.querySelector('form');
  f.name.focus();
  back.addEventListener('mousedown', (e) => { if (e.target === back) back.remove(); });
  back.querySelector('[data-cancel]').onclick = () => back.remove();
  f.addEventListener('keydown', (e) => { if (e.key === 'Escape') back.remove(); });
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (await addCustom(f.name.value, f.url.value, f.color.value, back.querySelector('.error'))) back.remove();
  });
}

// ------------------------------------------------------------------ Configurações
const NUM_KEYS = new Set(['suspendMinutes', 'autoLockMinutes']);
const SETTING_KEYS = ['wipeAfterFails', 'disguiseOn', 'disguiseKey', 'adblock', 'bgFreeze', 'audioSaver', 'mediaBar', 'spellLang', 'micMode', 'micDriverProcessing', 'externalLinks', 'suspendMinutes', 'lazyTabs', 'lockOnStart', 'lockOnHide', 'hideNotifWhenLocked', 'autoLockMinutes', 'disablePasskeys', 'autoUpdateCheck', 'confirmClose', 'startWithWindows', 'startMinimized', 'restoreTabs', 'notifications', 'notifNoText', 'flashTaskbar', 'askDownload', 'theme', 'iconSize', 'hwAccel'];
function renderSettings() {
  for (const k of SETTING_KEYS) {
    const input = document.getElementById('set-' + k);
    if (!input) continue;
    if (input.type === 'checkbox') input.checked = config[k] !== false && config[k] != null ? !!config[k] : false;
    else input.value = config[k] == null ? '' : config[k];
  }
  $('#dl-dir').textContent = config.resolvedDownloadDir || '';
  const list = $('#svc-list');
  list.innerHTML = '';
  const hidden = new Set(config.hidden || []);
  $('#pin-status').textContent = 'Protege as Configurações e o backup. Clique no cadeado (barra superior) para bloquear o app quando quiser.';
  $('#pin-set').textContent = config.hasPin ? 'Alterar PIN' : 'Definir PIN';
  // opções que dependem do PIN ficam desativadas enquanto não houver PIN
  for (const id of ['lockOnStart', 'lockOnHide', 'hideNotifWhenLocked', 'autoLockMinutes']) {
    const inp = $('#set-' + id);
    if (!inp) continue;
    inp.disabled = !config.hasPin;
    const row = inp.closest('.row');
    if (row) { row.classList.toggle('disabled', !config.hasPin); row.title = config.hasPin ? '' : 'Defina um PIN primeiro'; }
  }
  {
    const st = config.adblockStatus;
    $('#adblock-status').textContent = config.adblock !== true ? 'Bloqueador desligado.'
      : !st || !st.ready ? 'Baixando as listas… (precisa de internet na primeira vez)'
        : `${st.lists} de ${st.total} listas carregadas · atualizadas ${new Date(st.at).toLocaleString('pt-BR')}. Atualizam sozinhas uma vez por dia.`;
    $('#adblock-update').disabled = config.adblock !== true;
  }
  $('#disguise-img-status').textContent = config.disguiseImage ? 'Imagem escolhida por você.' : 'Planilha padrão.';
  showPinFails(config.pinFailCount || 0);
  $('#vault-btn').textContent = config.vaultOn ? 'Desativar' : 'Ativar';
  $('#vault-btn').classList.toggle('primary', !config.vaultOn);
  $('#vault-btn').disabled = !config.hasPin;
  $('#vault-btn').title = config.hasPin ? '' : 'Defina um PIN primeiro';
  $('#lock-btn').classList.toggle('on', !!config.hasPin);
  $('#lock-btn').title = config.hasPin ? 'Bloquear agora' : 'Bloquear com PIN (definir PIN)';
  for (const s of orderedServices()) {
    const row = el('div', 'svc-item');
    row.appendChild(makeIcon(s, 30));
    row.appendChild(el('span', 'n', esc(s.name)));
    const bgVal = (config.bgPlay || {})[s.id];
    const bgWrap = el('label', 'mini-sw');
    bgWrap.title = 'Continuar reproduzindo em segundo plano';
    const bg = el('input', 'switch');
    bg.type = 'checkbox';
    bg.checked = bgVal === true || bgVal === false ? bgVal : !!s.bg;
    bg.onchange = () => ms.invoke('ui:set-config', 'bgPlay', { ...(config.bgPlay || {}), [s.id]: bg.checked });
    bgWrap.append(el('span', '', '2º plano'), bg);
    const alVal = (config.alive || {})[s.id];
    const alWrap = el('label', 'mini-sw');
    alWrap.title = 'Sempre ativa: nunca suspender para economizar RAM (mantém notificações)';
    const al = el('input', 'switch');
    al.type = 'checkbox';
    al.checked = alVal === true || alVal === false ? alVal : !!s.alive;
    al.onchange = () => ms.invoke('ui:set-config', 'alive', { ...(config.alive || {}), [s.id]: al.checked });
    alWrap.append(el('span', '', 'Ativa'), al);
    const lkWrap = el('label', 'mini-sw');
    lkWrap.title = 'Links deste site recebidos em qualquer rede (WhatsApp, Instagram, X...) abrem dentro do app. Desligado: abrem sempre no navegador padrão.';
    const lk = el('input', 'switch');
    lk.type = 'checkbox';
    lk.checked = (config.linksInApp || {})[s.id] !== false;
    lk.onchange = () => ms.invoke('ui:set-config', 'linksInApp', { ...(config.linksInApp || {}), [s.id]: lk.checked });
    lkWrap.append(el('span', '', 'Links no app'), lk);
    row.appendChild(alWrap);
    row.appendChild(lkWrap);
    row.appendChild(bgWrap);
    const out = el('button', 'btn small', 'Sair');
    out.title = 'Sair da conta desta rede';
    out.onclick = () => ms.send('ui:logout', s.id);
    row.appendChild(out);
    const sw = el('input', 'switch');
    sw.type = 'checkbox';
    sw.checked = !hidden.has(s.id);
    sw.title = 'Mostrar no início';
    const swWrap = el('label', 'mini-sw');
    swWrap.title = 'Mostrar no início';
    sw.onchange = () => {
      const h = new Set(config.hidden || []);
      if (sw.checked) h.delete(s.id); else h.add(s.id);
      ms.invoke('ui:set-config', 'hidden', [...h]);
    };
    swWrap.append(el('span', '', 'Início'), sw);
    row.appendChild(swWrap);
    list.appendChild(row);
  }
}
for (const k of SETTING_KEYS) {
  const input = document.getElementById('set-' + k);
  if (!input) continue;
  input.addEventListener('change', () => {
    let v = input.type === 'checkbox' ? input.checked : input.value;
    if (NUM_KEYS.has(k)) v = Number(v) || 0;
    ms.invoke('ui:set-config', k, v);
  });
}
$('#dl-change').onclick = () => secureInvoke('ui:pick-download-dir');
$('#dl-open').onclick = () => ms.send('ui:open-download-dir');
$('#clear-all').onclick = () => ms.send('ui:clear-all');
$('#uninstall').onclick = () => ms.send('ui:uninstall');
$('#open-logs').onclick = () => ms.send('ui:open-logs');
$('#reset-perms').onclick = () => ms.send('ui:reset-perms');
$('#check-updates').onclick = () => ms.send('ui:check-updates');
ms.on('update:status', (st) => {
  const b = $('#check-updates');
  b.disabled = st !== 'idle';
  b.textContent = st === 'checking' ? 'Verificando…' : st === 'downloading' ? 'Baixando…' : 'Verificar agora';
});
ms.on('update:progress', (p) => { $('#check-updates').textContent = `Baixando… ${Math.round(p * 100)}%`; });
$('#custom-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (await addCustom($('#custom-name').value, $('#custom-url').value, $('#custom-color').value, $('#custom-error'))) {
    $('#custom-name').value = ''; $('#custom-url').value = '';
  }
});

function applyConfig() {
  document.body.classList.toggle('theme-light', config.theme === 'light');
  document.body.classList.toggle('theme-dark', config.theme !== 'light');
  $('#theme-btn').setAttribute('aria-checked', String(config.theme !== 'light'));
  $('#theme-btn').title = config.theme === 'light' ? 'Mudar para o modo escuro' : 'Mudar para o modo claro';
  renderHome();
  renderSettings();
}

// ------------------------------------------------------------------ Memória
async function refreshMemory() {
  const btn = $('#mem-refresh');
  if (btn.disabled) return;
  btn.disabled = true;
  $('#mem-info').textContent = 'Medindo… (3 s)';
  try {
    const r = await ms.invoke('ui:memory');
    const pct = (v) => `${v.toFixed(1).replace('.', ',')}%`;
    const parts = r.perTab.map((t) => `${t.name}: ${t.suspended ? 'suspensa' : `${t.mb} MB, ${pct(t.cpu)}${t.frozen ? ' (congelada)' : ''}`}`);
    const sys = r.system.map((x) => `${x.name}: ${pct(x.cpu)}`).join(' · ');
    $('#mem-info').textContent = `Total do app: ${r.total} MB, ${pct(r.cpu)} do processador · ${sys}` + (parts.length ? ` · ${parts.join(' · ')}` : '');
  } catch { $('#mem-info').textContent = 'Não foi possível medir agora.'; }
  finally { btn.disabled = false; }
}
$('#mem-refresh').onclick = refreshMemory;

// ------------------------------------------------------------------ PIN
function showPinModal() {
  const back = el('div', 'modal-back');
  back.innerHTML = `
    <form class="modal">
      <h3>${config.hasPin ? 'Alterar PIN' : 'Definir PIN'}</h3>
      <div class="custom-fields">
        ${config.hasPin ? '<input type="password" name="cur" inputmode="numeric" maxlength="8" placeholder="PIN atual" autocomplete="off">' : ''}
        <input type="password" name="pin" inputmode="numeric" maxlength="8" placeholder="Novo PIN (4 a 8 números)" autocomplete="off" required>
        <input type="password" name="pin2" inputmode="numeric" maxlength="8" placeholder="Confirmar novo PIN" autocomplete="off" required>
      </div>
      <small class="error"></small>
      <div class="actions"><button type="button" class="btn" data-cancel>Cancelar</button><button class="btn primary">Salvar</button></div>
    </form>`;
  document.body.appendChild(back);
  const f = back.querySelector('form');
  (f.cur || f.pin).focus();
  back.querySelector('[data-cancel]').onclick = () => back.remove();
  f.addEventListener('keydown', (e) => { if (e.key === 'Escape') back.remove(); });
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = back.querySelector('.error');
    if (f.pin.value !== f.pin2.value) { err.textContent = 'Os PINs não conferem.'; return; }
    const r = await ms.invoke('ui:set-pin', f.cur ? f.cur.value : '', f.pin.value);
    if (!r.ok) { err.textContent = r.error; return; }
    back.remove();
  });
}
// PIN obrigatório: criado na primeira abertura (não dá para pular)
let createOpen = false;
function showCreatePin() {
  if (createOpen || config.hasPin) return;
  createOpen = true;
  const back = el('div', 'modal-back pin-create');
  back.innerHTML = `
    <form class="modal">
      <h3>Crie o seu PIN</h3>
      <p class="modal-text">O PIN protege as <b>Configurações</b> (onde ficam as mudanças e o backup) e serve para bloquear o app quando você quiser.
        O app <b>não</b> vai se bloquear sozinho: isso só acontece se você ativar em Configurações.</p>
      <p class="modal-text warn"><b>Anote o PIN e guarde em lugar seguro.</b> Sem ele não dá para entrar nas Configurações nem restaurar backups; a única saída é apagar tudo e começar do zero.</p>
      <div class="custom-fields">
        <input type="password" name="pin" aria-label="Novo PIN" inputmode="numeric" maxlength="8" placeholder="PIN (4 a 8 números)" autocomplete="off" required>
        <input type="password" name="pin2" aria-label="Confirmar PIN" inputmode="numeric" maxlength="8" placeholder="Confirmar PIN" autocomplete="off" required>
      </div>
      <label class="check"><input type="checkbox" name="saved" required> Anotei o meu PIN</label>
      <small class="error"></small>
      <div class="actions"><button class="btn primary">Criar PIN</button></div>
    </form>`;
  document.body.appendChild(back);
  const f = back.querySelector('form');
  setTimeout(() => f.pin.focus(), 50);
  f.addEventListener('keydown', (e) => { if (e.key === 'Escape') e.preventDefault(); });
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = back.querySelector('.error');
    if (!/^\d{4,8}$/.test(f.pin.value)) { err.textContent = 'O PIN deve ter de 4 a 8 números.'; return; }
    if (f.pin.value !== f.pin2.value) { err.textContent = 'Os PINs não conferem.'; return; }
    const r = await ms.invoke('ui:set-pin', '', f.pin.value);
    if (!r.ok) { err.textContent = r.error; return; }
    back.remove();
    createOpen = false;
    setTimeout(askAdblock, 400);
  });
}
ms.on('pin:create', showCreatePin);

// Pedido de PIN para entrar nas Configurações (ou sair de uma conta, excluir um site...)
let askOpen = null;
function showPinAsk(reason) {
  if (askOpen) { askOpen.querySelector('input').focus(); return; }
  const back = el('div', 'modal-back');
  askOpen = back;
  back.innerHTML = `
    <form class="modal">
      <h3>Digite o seu PIN</h3>
      <p class="modal-text">${reason ? `Para acessar: <b>${String(reason).replace(/[<>&"]/g, '')}</b>.` : 'Confirme o PIN para continuar.'}</p>
      <div class="custom-fields"><input type="password" name="pin" aria-label="PIN" inputmode="numeric" maxlength="8" placeholder="PIN" autocomplete="off" required></div>
      <small class="error"></small>
      <div class="actions"><button type="button" class="btn link" data-forgot>Esqueci o PIN</button><button type="button" class="btn" data-cancel>Cancelar</button><button class="btn primary">Entrar</button></div>
    </form>`;
  document.body.appendChild(back);
  const f = back.querySelector('form');
  setTimeout(() => f.pin.focus(), 50);
  const close = (ok) => { back.remove(); askOpen = null; pinAnswered(ok === true); };
  back.querySelector('[data-cancel]').onclick = () => { ms.send('ui:pin-cancel'); close(); };
  back.querySelector('[data-forgot]').onclick = () => { ms.send('ui:pin-cancel'); close(); ms.send('ui:reset-all'); };
  f.addEventListener('keydown', (e) => { if (e.key === 'Escape') { ms.send('ui:pin-cancel'); close(); } });
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await ms.invoke('ui:pin-confirm', f.pin.value);
    if (!r) return; // bloqueou enquanto digitava
    if (r.ok) { close(true); return; }
    f.pin.value = '';
    back.querySelector('.error').textContent = r.wait ? `Muitas tentativas. Aguarde ${r.wait}s.` : 'PIN incorreto.';
  });
}
ms.on('pin:ask', showPinAsk);

// ------------------------------------------------------------------ PINs errados seguidos
function showPinFails(n) {
  const lim = config.pinFailLimit || 15;
  const wipe = config.wipeAfterFails !== false;
  const txt = !n ? '' : wipe ? `Tentativas erradas: ${n} de ${lim}${n >= lim - 5 ? ` — com ${lim} todos os dados são apagados` : ''}` : `Tentativas erradas: ${n}`;
  for (const e of document.querySelectorAll('.pin-fails')) { e.textContent = txt; e.classList.toggle('warn', wipe && n >= lim - 5); }
}
ms.on('pin:fails', (n) => { config.pinFailCount = n; showPinFails(n); });

// ------------------------------------------------------------------ Modo disfarce (planilha falsa)
function buildSheet() {
  const cols = 'ABCDEFGHIJKL'.split('');
  const months = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const rnd = (a, b, s) => { const x = Math.sin(s * 9301 + 49297) * 233280; return Math.round(a + (x - Math.floor(x)) * (b - a)); };
  const fmt = (v) => v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  let rows = '';
  for (let r = 1; r <= 45; r++) {
    let cells = '';
    for (let c = 0; c < cols.length; c++) {
      let v = '';
      if (r === 1 && c === 0) v = '<b>Controle de custos — 2026</b>';
      else if (r === 3) v = c === 0 ? '<b>Categoria</b>' : c <= 6 ? `<b>${months[c - 1]}</b>` : c === 7 ? '<b>Total</b>' : '';
      else if (r >= 4 && r <= 18) {
        const cats = ['Aluguel', 'Energia', 'Água', 'Internet', 'Telefonia', 'Material de escritório', 'Limpeza', 'Transporte', 'Alimentação', 'Manutenção', 'Software', 'Marketing', 'Seguros', 'Impostos', 'Outros'];
        if (c === 0) v = cats[r - 4];
        else if (c <= 6) v = fmt(rnd(120, 4800, r * 13 + c));
        else if (c === 7) { let t = 0; for (let k = 1; k <= 6; k++) t += rnd(120, 4800, r * 13 + k); v = `<b>${fmt(t)}</b>`; }
      } else if (r === 20 && c === 0) v = '<b>Total geral</b>';
      cells += `<td class="${c >= 1 && c <= 7 && r >= 4 ? 'num' : ''}">${v}</td>`;
    }
    rows += `<tr><th>${r}</th>${cells}</tr>`;
  }
  return `<div class="sh-menu">${['Arquivo', 'Editar', 'Exibir', 'Inserir', 'Formatar', 'Dados', 'Ferramentas', 'Ajuda'].map((m) => `<span>${m}</span>`).join('')}</div>
    <div class="sh-bar"><span class="sh-cell">B4</span><span class="sh-fx">fx</span><span class="sh-formula"></span></div>
    <div class="sh-grid"><table><thead><tr><th></th>${cols.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>
    <div class="sh-tabs"><span class="on">Planilha1</span><span>Planilha2</span><span>Resumo</span></div>`;
}
function showDisguise(d) {
  const box = $('#disguise');
  if (!d || !d.on) { box.classList.add('hidden'); box.innerHTML = ''; return; }
  document.querySelectorAll('.modal-back').forEach((m) => { m.dataset.disguiseHidden = '1'; m.style.display = 'none'; });
  box.innerHTML = '';
  if (d.image) { const img = document.createElement('img'); img.src = d.image; img.alt = ''; box.appendChild(img); box.classList.add('img'); }
  else { box.classList.remove('img'); box.innerHTML = buildSheet(); }
  box.classList.remove('hidden');
}
ms.on('disguise', showDisguise);
ms.on('disguise', (d) => { if (!d || !d.on) document.querySelectorAll('.modal-back[data-disguise-hidden]').forEach((m) => { m.style.display = ''; delete m.dataset.disguiseHidden; }); });
$('#disguise-img').onclick = async () => { const r = await secureInvoke('ui:disguise-image', false); if (r && r.error) alert(r.error); };
$('#disguise-img-clear').onclick = () => secureInvoke('ui:disguise-image', true);
$('#disguise-test').onclick = () => { const k = $('#set-disguiseKey'); $('#disguise-img-status').textContent = `Aperte ${k.options[k.selectedIndex].text} para voltar.`; ms.send('ui:disguise-test'); };

// Pergunta da primeira abertura: ativar o bloqueador de anúncios?
let adAskOpen = false;
function askAdblock() {
  if (adAskOpen || !config.hasPin || (config.adblock !== null && config.adblock !== undefined)) return;
  if (document.querySelector('.pin-create')) return;
  adAskOpen = true;
  const back = el('div', 'modal-back');
  back.innerHTML = `
    <div class="modal">
      <h3>Ativar o bloqueador de anúncios?</h3>
      <p class="modal-text">Bloqueia anúncios, rastreadores e conteúdos de sites de golpe e malware em todas as redes, com as mesmas listas do uBlock Origin (configuradas para não quebrar funções dos sites). Links de afiliados continuam funcionando.</p>
      <p class="modal-text">Dá para mudar depois em Configurações, ou desligar só numa rede pelo botão direito.</p>
      <div class="actions"><button class="btn" data-no>Não, obrigado</button><button class="btn primary" data-yes>Ativar bloqueador</button></div>
    </div>`;
  document.body.appendChild(back);
  const done = (on) => { ms.send('ui:adblock-choice', on); back.remove(); adAskOpen = false; };
  back.querySelector('[data-yes]').onclick = () => done(true);
  back.querySelector('[data-no]').onclick = () => done(false);
  setTimeout(() => back.querySelector('[data-yes]').focus(), 50);
}
$('#adblock-update').onclick = async () => {
  const b = $('#adblock-update');
  b.disabled = true;
  $('#adblock-status').textContent = 'Atualizando as listas…';
  const r = await secureInvoke('ui:adblock-update').catch(() => undefined);
  b.disabled = false;
  if (r && r.canceled) { renderSettings(); return; }
  if (!r || !r.ok) $('#adblock-status').textContent = 'Não foi possível atualizar agora (sem internet?). As listas anteriores continuam valendo.';
  else $('#adblock-status').textContent = `${r.lists} de ${r.total} listas carregadas · atualizadas ${new Date(r.at).toLocaleString('pt-BR')}.`;
};

// ------------------------------------------------------------------ Backup
function backupModal(mode) {
  const exp = mode === 'export';
  const back = el('div', 'modal-back');
  back.innerHTML = `
    <form class="modal">
      <h3>${exp ? 'Criar backup' : 'Restaurar backup'}</h3>
      <p class="modal-text">${exp
        ? 'Escolha uma senha para o arquivo (mínimo 8 caracteres). <b>Sem essa senha o backup não pode ser restaurado</b>, e com ela qualquer pessoa entra nas suas contas.'
        : 'Digite a senha do backup. Em seguida, escolha o arquivo .msbackup.'}</p>
      <div class="custom-fields">
        <input type="password" name="pw" aria-label="Senha do backup" placeholder="Senha do backup" autocomplete="new-password" required>
        ${exp ? '<input type="password" name="pw2" aria-label="Confirmar senha" placeholder="Confirmar senha" autocomplete="new-password" required>' : ''}
      </div>
      <small class="error"></small>
      <div class="actions"><button type="button" class="btn" data-cancel>Cancelar</button><button class="btn primary">${exp ? 'Escolher onde salvar' : 'Escolher arquivo'}</button></div>
    </form>`;
  document.body.appendChild(back);
  const f = back.querySelector('form');
  setTimeout(() => f.pw.focus(), 50);
  back.querySelector('[data-cancel]').onclick = () => back.remove();
  f.addEventListener('keydown', (e) => { if (e.key === 'Escape') back.remove(); });
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = back.querySelector('.error');
    if (exp && f.pw.value.length < 8) { err.textContent = 'A senha precisa ter pelo menos 8 caracteres.'; return; }
    if (exp && f.pw.value !== f.pw2.value) { err.textContent = 'As senhas não conferem.'; return; }
    const btn = f.querySelector('.btn.primary');
    btn.disabled = true;
    err.textContent = '';
    const r = await secureInvoke(exp ? 'ui:backup-export' : 'ui:backup-import', f.pw.value).catch(() => ({ ok: false, error: 'Erro inesperado.' }));
    btn.disabled = false;
    if (!r || r.canceled) return;
    if (!r.ok) { err.textContent = r.error || 'Não foi possível concluir.'; return; }
    back.remove();
    if (exp) $('#backup-status').textContent = `Backup criado: ${r.count} rede(s), ${Math.max(1, Math.round(r.size / 1048576))} MB.`;
  });
}
$('#backup-export').onclick = () => backupModal('export');
$('#backup-import').onclick = () => backupModal('import');
ms.on('backup:status', (txt) => { if (txt) $('#backup-status').textContent = txt; document.querySelectorAll('.modal .error').forEach((e) => { if (txt) e.textContent = txt; }); });
function vaultModal() {
  const on = !config.vaultOn;
  const back = el('div', 'modal-back');
  back.innerHTML = `<form class="modal"><h3>${on ? 'Ativar o cofre' : 'Desativar o cofre'}</h3>
    <p class="modal-text">${on ? 'Os dados das redes serão criptografados com o seu PIN sempre que o app fechar, inclusive quando o Windows desligar. <b>Se esquecer o PIN, não há como recuperar os logins</b> (só começar do zero).' : 'Os dados das redes voltam a ficar sem a criptografia do PIN.'}</p>
    <div class="custom-fields"><input type="password" name="cur" inputmode="numeric" maxlength="8" placeholder="Digite seu PIN" autocomplete="off" required></div>
    <small class="error"></small><div class="actions"><button type="button" class="btn" data-cancel>Cancelar</button><button class="btn ${on ? 'primary' : 'danger'}">${on ? 'Ativar' : 'Desativar'}</button></div></form>`;
  document.body.appendChild(back);
  const f = back.querySelector('form');
  f.cur.focus();
  back.querySelector('[data-cancel]').onclick = () => back.remove();
  f.addEventListener('keydown', (e) => { if (e.key === 'Escape') back.remove(); });
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await secureInvoke('ui:vault', on, f.cur.value);
    if (!r.ok) { back.querySelector('.error').textContent = r.error; return; }
    back.remove();
  });
}
$('#vault-btn').onclick = () => { if (config.hasPin) vaultModal(); };
$('#pin-set').onclick = showPinModal;
ms.on('pin:setup', showCreatePin);

function setLocked(on) {
  if (!on) setTimeout(askAdblock, 600);
  $('#lockscreen').classList.toggle('hidden', !on);
  document.body.classList.toggle('locked', !!on);
  // nada atrás da tela de bloqueio recebe foco/teclado (só o campo do PIN e o atalho do navegador)
  for (const sel of ['#home', '#settings', '#web-bg', '#findbar', '#tabs', '#home-tab', '#new-tab', '#lock-btn', '#mobile-btn', '#nav', '#dl-btn', '#theme-btn', '#settings-btn']) {
    const n = document.querySelector(sel);
    if (n) n.inert = !!on;
  }
  document.querySelectorAll('.modal-back').forEach((m) => { m.inert = !!on; });
  document.querySelectorAll('.modal-back').forEach((m) => m.remove());
  // os pedidos removidos acima precisam poder abrir de novo depois do desbloqueio
  askOpen = null;
  adAskOpen = false;
  pinAnswered(false);
  if (on) { $('#unlock-pin').value = ''; $('#unlock-error').textContent = ''; setTimeout(() => $('#unlock-pin').focus(), 50); }
}
ms.on('lock', setLocked);
const focusPin = () => {
  if ($('#lockscreen').classList.contains('hidden')) return;
  const i = $('#unlock-pin');
  i.focus();
  i.select();
};
ms.on('lock:focus', focusPin);
window.addEventListener('focus', () => { document.body.classList.remove('app-blurred'); focusPin(); });
window.addEventListener('blur', () => document.body.classList.add('app-blurred'));
if (!document.hasFocus()) document.body.classList.add('app-blurred');
document.addEventListener('visibilitychange', () => { if (!document.hidden) focusPin(); });
$('#unlock-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const r = await ms.invoke('ui:unlock', $('#unlock-pin').value);
  if (r.ok || r.busy) return;
  const card = document.querySelector('.lock-card');
  card.classList.remove('shake'); void card.offsetWidth; card.classList.add('shake');
  $('#unlock-pin').value = '';
  $('#unlock-error').classList.remove('info');
  $('#unlock-error').textContent = r.error || (r.wait ? `Muitas tentativas. Aguarde ${r.wait}s.` : 'PIN incorreto.');
});
ms.on('lock:status', (txt) => {
  const e = $('#unlock-error');
  e.classList.toggle('info', !!txt);
  e.textContent = txt || '';
  $('#unlock-pin').disabled = !!txt;
  if (!txt) setTimeout(focusPin, 30);
});
$('#lock-reset').addEventListener('click', (e) => { e.stopPropagation(); ms.send('ui:reset-all'); });
$('#lock-reset').addEventListener('mousedown', (e) => e.stopPropagation());
$('#lockscreen').addEventListener('mousedown', () => setTimeout(() => $('#unlock-pin').focus(), 0));

// ------------------------------------------------------------------ Barra superior
$('#browser-btn').addEventListener('click', () => ms.send('ui:open-browser'));
$('#mobile-btn').addEventListener('click', () => ms.send('ui:toggle-mobile'));
$('#theme-btn').addEventListener('click', () => ms.invoke('ui:set-config', 'theme', config.theme === 'light' ? 'dark' : 'light'));
$('#lock-btn').addEventListener('click', () => ms.send('ui:lock'));
$('#home-tab').addEventListener('click', () => ms.send('ui:activate', 'home'));
$('#new-tab').addEventListener('click', () => { ms.send('ui:activate', 'home'); setTimeout(() => $('#search').focus(), 30); });
$('#settings-btn').addEventListener('click', () => ms.send('ui:open-settings'));
$('#dl-btn').addEventListener('click', () => ms.send('ui:downloads-menu'));
document.querySelectorAll('[data-nav]').forEach((b) => b.addEventListener('click', () => ms.send('ui:nav', b.dataset.nav)));

// ------------------------------------------------------------------ Buscar na página
const findInput = $('#find-input');
let lastFind = '';
findInput.addEventListener('input', () => {
  lastFind = findInput.value;
  ms.send('ui:find', lastFind, { findNext: false });
});
findInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); if (lastFind) ms.send('ui:find', lastFind, { forward: !e.shiftKey, findNext: true }); }
  if (e.key === 'Escape') ms.send('ui:find-close');
});
$('#find-next').onclick = () => lastFind && ms.send('ui:find', lastFind, { forward: true, findNext: true });
$('#find-prev').onclick = () => lastFind && ms.send('ui:find', lastFind, { forward: false, findNext: true });
$('#find-close').onclick = () => ms.send('ui:find-close');

// ------------------------------------------------------------------ Eventos do processo principal
ms.on('tabs', (s) => { tabState = s; renderTabs(); });
ms.on('config', (d) => { config = d.config; services = d.services; applyConfig(); });
ms.on('focus-search', () => setTimeout(() => $('#search').focus(), 30));
ms.on('find:open', () => { $('#findbar').classList.remove('hidden'); findInput.focus(); findInput.select(); if (findInput.value) ms.send('ui:find', findInput.value, { findNext: false }); });
ms.on('find:close', () => { $('#findbar').classList.add('hidden'); $('#find-count').textContent = '0/0'; });
ms.on('find:result', (r) => { $('#find-count').textContent = `${r.active || 0}/${r.matches || 0}`; });
ms.on('downloads', (d) => {
  const b = $('#dl-btn');
  b.classList.toggle('active', d.active > 0);
  b.classList.toggle('indeterminate', d.progress > 1);
  const circle = b.querySelector('.ring circle');
  const p = d.progress >= 0 && d.progress <= 1 ? d.progress : 0;
  circle.style.strokeDashoffset = String(94.25 * (1 - p));
  b.title = d.active ? `Downloads (${d.active} em andamento)` : 'Downloads';
});

(async () => {
  const init = await ms.invoke('ui:init');
  config = init.config;
  services = init.services;
  tabState = init.tabs;
  $('#version').textContent = 'v' + init.version;
  $('#cur-version').textContent = 'Versão instalada: ' + init.version;
  applyConfig();
  renderTabs();
  setClockRunning(tabState.active === 'home');
  if (init.locked) setLocked(true);
  if (init.disguise) showDisguise(init.disguise);
  if (!config.hasPin) showCreatePin(); // primeira abertura: PIN obrigatório
  else if (!init.locked) setTimeout(askAdblock, 600);
})();

// uso do app (bloqueio automático por inatividade)
(() => {
  let last = 0;
  const ping = () => { const n = Date.now(); if (n - last > 5000) { last = n; ms.send('ui:activity'); } };
  for (const ev of ['pointermove', 'pointerdown', 'wheel', 'keydown']) window.addEventListener(ev, ping, { passive: true, capture: true });
})();

// Segurança: soltar um arquivo/link na janela não pode abrir nada
window.addEventListener('dragover', (e) => { if (!dragSvc && dragId == null) { e.preventDefault(); e.dataTransfer.dropEffect = 'none'; } });
window.addEventListener('drop', (e) => { if (!dragSvc && dragId == null) e.preventDefault(); });
