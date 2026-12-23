// MultiSocial — processo principal
const {
  app, BrowserWindow, WebContentsView, ipcMain, Menu, dialog, shell,
  session, nativeImage, Notification, clipboard, net, powerMonitor, safeStorage, screen
} = require('electron');
const { spawn, execFile } = require('child_process');
const crypto = require('crypto');
const os = require('os');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const SERVICES = require('./services');
const store = require('./store');

// ---------------------------------------------------------------------------
// Inicialização básica
// ---------------------------------------------------------------------------
app.setName('MultiSocial');
const cfg = store.init(app.getPath('userData'));
if (!cfg.hwAccel) app.disableHardwareAcceleration();
// Microfone no Windows: por padrão o Chromium captura em modo "RAW", que pula o processamento
// do driver/Windows (redução de ruído do Realtek, Conexant, Waves etc.). Isso deixa um chiado
// que o Gravador do Windows não tem. Desligando o RAW, o app recebe o mesmo áudio tratado.
if (cfg.micDriverProcessing !== false) app.commandLine.appendSwitch('disable-features', 'WASAPIRawAudioCapture');
app.setAppUserModelId('com.buno.multisocial');

// Segurança: --remote-debugging-port/--inspect deixariam outro programa controlar o app e ler as
// sessões. O MultiSocial se recusa a abrir assim.
if (app.isPackaged && ['remote-debugging-port', 'remote-debugging-pipe', 'remote-debugging-address', 'inspect', 'inspect-brk', 'remote-allow-origins'].some((sw) => app.commandLine.hasSwitch(sw))) {
  console.error('MultiSocial: opções de depuração não são permitidas.');
  app.exit(1);
  process.exit(1);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

// User agent de Chrome "puro" (WhatsApp Web e outros bloqueiam o UA do Electron)
const UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;
app.userAgentFallback = UA;
// UA de Firefox para login do Google (o Google bloqueia login em apps com UA de Chrome embutido)
const FF_VER = 140 + Math.max(0, Math.floor((Date.now() - Date.UTC(2025, 5, 24)) / (28 * 864e5)));
const FF_UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:${FF_VER}.0) Gecko/20100101 Firefox/${FF_VER}.0`;
const UPDATE_REPO = 'Buno-o/MultiSocial';

const ASSETS = path.join(__dirname, 'assets');
const ICON = path.join(ASSETS, process.platform === 'win32' ? 'icon.ico' : 'icon.png');
const WEB_PRELOAD = path.join(__dirname, 'preload-web.js');
const TAB_H = 40;   // altura da barra de abas
const FIND_H = 40;  // altura da barra de busca

const THEMES = {
  dark:  { bar: '#06080b', symbol: '#e8ecef', bg: '#030406' },
  light: { bar: '#e9ecf2', symbol: '#1d2230', bg: '#f5f6fa' }
};

let win = null;
let quitting = false;
let lastActivity = Date.now();   // último uso do MultiSocial (mouse, teclado, foco)
function touchActivity() { lastActivity = Date.now(); }
let closePromptOpen = false;
let tabs = [];            // { id, type:'service'|'settings', serviceId, view, title, favicon, badge, loading, muted, audible }
let activeId = 'home';
let nextTabId = 1;
let findOpen = false;
let fullscreenTab = null;
const closedStack = [];
const pendingSaveAs = new Set();
const pendingQuick = new Set(); // downloads pedidos pelo menu do app (não contam no limite)
const downloads = [];
let dlCounter = 0;

// ---------------------------------------------------------------------------
// Log de diagnóstico (%APPDATA%\MultiSocial\logs\multisocial.log)
// ---------------------------------------------------------------------------
const LOG_DIR = path.join(app.getPath('userData'), 'logs');
const LOG_FILE = path.join(LOG_DIR, 'multisocial.log');
// Cada linha do log é criptografada com a proteção do Windows (DPAPI). Antes de o app terminar de
// iniciar a criptografia ainda não está disponível: as linhas esperam na memória.
let logSafe = null;
let logEarly = [];
function writeLogLine(line) {
  fs.mkdirSync(LOG_DIR, { recursive: true });
  try { if (fs.statSync(LOG_FILE).size > 2 * 1024 * 1024) fs.renameSync(LOG_FILE, LOG_FILE + '.old'); } catch {}
  fs.appendFileSync(LOG_FILE, (logSafe ? 'E:' + logSafe.encryptString(line).toString('base64') : line) + '\n');
}
function log(...args) {
  try {
    const line = `[${new Date().toISOString()}] ` + args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
    if (logEarly) { logEarly.push(line); return; }
    writeLogLine(line);
  } catch {}
}
function startLog(safeStorage) {
  try { if (safeStorage && safeStorage.isEncryptionAvailable()) logSafe = safeStorage; } catch {}
  // log antigo sem criptografia (versões anteriores): apaga
  if (logSafe) {
    for (const f of [LOG_FILE, LOG_FILE + '.old']) {
      try { if (!fs.readFileSync(f, 'utf8').startsWith('E:')) fs.rmSync(f, { force: true }); } catch {}
    }
  }
  const pending = logEarly || [];
  logEarly = null;
  for (const line of pending) { try { writeLogLine(line); } catch {} }
}
// Exporta o log legível (para enviar num relato de bug)
function exportLog() {
  const out = [];
  for (const f of [LOG_FILE + '.old', LOG_FILE]) {
    let txt = '';
    try { txt = fs.readFileSync(f, 'utf8'); } catch { continue; }
    for (const l of txt.split('\n')) {
      if (!l) continue;
      if (l.startsWith('E:')) { try { out.push(safeStorage.decryptString(Buffer.from(l.slice(2), 'base64'))); } catch { out.push('[linha ilegível]'); } }
      else out.push(l);
    }
  }
  const dest = uniquePath(downloadDir(), 'MultiSocial-log.txt');
  fs.writeFileSync(dest, out.join('\r\n'), 'utf8');
  return dest;
}
log('--- MultiSocial', app.getVersion(), 'Electron', process.versions.electron, 'Chrome', process.versions.chrome, process.platform, require('os').release());
app.on('child-process-gone', (_e, d) => {
  log('processo filho encerrou', d);
  if (d && d.type === 'GPU') {
    setTimeout(() => { for (const t of tabs) t.shown = false; try { layout(); } catch {} }, 1500);
  }
});
process.on('uncaughtException', (e) => log('erro não tratado', String(e && e.stack || e)));
process.on('unhandledRejection', (e) => log('erro não tratado (promessa)', String(e && e.stack || e)));

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------
function allServices() {
  return [...SERVICES, ...(store.get('custom') || [])];
}
function getService(id) {
  return allServices().find((s) => s.id === id);
}
// ---- domínios: o que é "da rede" e o que deve abrir no navegador padrão
const MULTI_TLD = new Set(['com', 'net', 'org', 'co', 'gov', 'edu', 'ac', 'or', 'ne']);
function baseDomain(host) {
  const parts = String(host || '').toLowerCase().split('.').filter(Boolean);
  if (parts.length <= 2) return parts.join('.');
  const n = parts.length;
  if (parts[n - 1].length === 2 && MULTI_TLD.has(parts[n - 2])) return parts.slice(-3).join('.');
  return parts.slice(-2).join('.');
}
// páginas de login de terceiros que precisam continuar dentro do app
const AUTH_HOSTS = ['accounts.google.com', 'accounts.youtube.com', 'appleid.apple.com', 'login.live.com',
  'login.microsoftonline.com', 'account.live.com', 'auth.openai.com', 'challenges.cloudflare.com',
  'login.globo.com', 'idmsa.apple.com'];
const AUTH_PATHS = [['facebook.com', '/dialog/'], ['facebook.com', '/login'], ['x.com', '/i/oauth2'], ['twitter.com', '/i/oauth2'],
  ['discord.com', '/oauth2'], ['google.com', '/signin'], ['google.com', '/o/oauth2'],
  // GitHub só nas páginas de login (antes qualquer link do github.com abria dentro do app)
  ['github.com', '/login'], ['github.com', '/session'], ['github.com', '/sessions/'],
  // login da Amazon
  ['amazon.com', '/ap/'], ['amazon.com.br', '/ap/']];
function serviceDomains(serviceId) {
  const svc = getService(serviceId);
  if (!svc) return [];
  const list = new Set((svc.domains || []).map((d) => d.toLowerCase()));
  try { list.add(baseDomain(new URL(svc.url).hostname)); } catch {}
  return [...list];
}
function isAuthPage(u) {
  const host = u.hostname.toLowerCase();
  if (AUTH_HOSTS.includes(host)) return true;
  const base = baseDomain(host);
  return AUTH_PATHS.some(([d, p]) => base === d && u.pathname.startsWith(p));
}
function isInternal(serviceId, url) {
  let u;
  try { u = new URL(url); } catch { return true; }
  if (!/^https?:$/.test(u.protocol)) return true;
  if (isAuthPage(u)) return true;
  const host = u.hostname.toLowerCase();
  return serviceDomains(serviceId).some((d) => host === d || host.endsWith('.' + d));
}
// desembrulha links "l.facebook.com/l.php?u=...", "google.com/url?q=..." etc.
function unwrapLink(url) {
  try {
    const u = new URL(url);
    const h = u.hostname;
    if (/^(l|lm)\.(facebook|instagram|messenger)\.com$/.test(h) || (/(^|\.)google\.[a-z.]+$/.test(h) && u.pathname === '/url') ||
        (/youtube\.com$/.test(h) && u.pathname === '/redirect') || h === 'out.reddit.com' || h === 'href.li') {
      const t = u.searchParams.get('u') || u.searchParams.get('q') || u.searchParams.get('url') || u.searchParams.get('target');
      if (t && /^https?:/i.test(t)) return t;
    }
  } catch {}
  return url;
}
// Domínios "largos", usados por mais de um serviço: só contam pelo endereço exato (ex.: mail.google.com, gemini.google.com)
const SHARED_BASES = new Set(['google.com', 'microsoft.com', 'cloud.microsoft', 'office.com', 'live.com', 'bing.com', 'globo.com', 'apple.com', 'amazon.com']);
// Qual rede cadastrada no app é dona deste link? (null = site externo)
function ownerOf(url, fromServiceId) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.toLowerCase();
  const base = baseDomain(host);
  let best = null;
  let bestScore = 0;
  for (const svc of allServices()) {
    let score = 0;
    let ph = '';
    try { ph = new URL(svc.url).hostname.toLowerCase(); } catch { continue; }
    const pbase = baseDomain(ph);
    if (host === ph || host.endsWith('.' + ph)) score = 3;
    else if (base === pbase && !SHARED_BASES.has(base)) score = 2;
    else if (serviceDomains(svc.id).some((d) => !SHARED_BASES.has(d) && (host === d || host.endsWith('.' + d)))) score = 1; // domínios alternativos (youtu.be, twitter.com, t.me...)
    if (score > bestScore || (score === bestScore && score > 0 && svc.id === fromServiceId)) { best = svc.id; bestScore = score; }
  }
  return best;
}
// Abre um link que saiu de uma rede: rede cadastrada -> nova aba no app; externo -> navegador padrão
// ---- Anti-avalanche: um site não pode abrir dezenas de abas, janelas, guias no navegador ou
// downloads de uma vez. Cliques normais ficam bem abaixo destes limites.
const rateBuckets = new Map();
const rateWarned = new Map();
function rateAllow(wc, kind, max, windowMs) {
  const key = (wc && !wc.isDestroyed() ? wc.id : 0) + ':' + kind;
  const now = Date.now();
  const list = (rateBuckets.get(key) || []).filter((t) => now - t < windowMs);
  if (list.length >= max) {
    rateBuckets.set(key, list);
    const last = rateWarned.get(key) || 0;
    if (now - last > 15000) {
      rateWarned.set(key, now);
      log('bloqueado: excesso de aberturas automáticas', kind);
      const what = { popup: 'janelas pop-up', open: 'abas e links', download: 'downloads' }[kind] || kind;
      notify('MultiSocial bloqueou excesso de ' + what, 'Um site tentou abrir muitas ' + what + ' de uma vez. As extras foram bloqueadas.');
    }
    return false;
  }
  list.push(now);
  rateBuckets.set(key, list);
  return true;
}

// "Abrir links deste site no app" desligado: links dele vindos de qualquer rede vão para o navegador
function linksInApp(serviceId) { return (store.get('linksInApp') || {})[serviceId] !== false; }
function routeLink(url, fromServiceId, afterId, background, srcWc) {
  if (srcWc && !rateAllow(srcWc, 'open', 5, 5000)) return 'blocked';
  const real = unwrapLink(url);
  const owner = ownerOf(real, fromServiceId);
  if (owner && owner !== fromServiceId && !linksInApp(owner)) { openInBrowser(real); return 'browser'; }
  if (owner) {
    const t = createServiceTab(owner, real, { activate: !background, afterId });
    if (t && background) ensureView(t);
    return 'app';
  }
  openInBrowser(real);
  return 'browser';
}

// ---- Segurança: abrir coisas fora do app
// Um site NUNCA pode mandar o Windows abrir file://, ms-msdt:, search-ms:, vbscript: etc.
// (brechas usadas em ataques reais). Só http(s) vai para o navegador; alguns apps conhecidos
// (e-mail, telefone, Zoom, Teams, Spotify...) só abrem depois de você confirmar.
const SAFE_APP_PROTOCOLS = new Set(['mailto:', 'tel:', 'sms:', 'zoommtg:', 'zoomus:', 'msteams:', 'spotify:', 'steam:', 'discord:', 'tg:', 'whatsapp:', 'skype:', 'slack:', 'magnet:']);
function protocolOf(url) { try { return new URL(url).protocol.toLowerCase(); } catch { return ''; } }
async function safeOpenExternal(url, why) {
  if (hiddenMode()) return false; // bloqueado ou disfarçado: nenhum site abre nada na tela
  const proto = protocolOf(url);
  if (proto === 'http:' || proto === 'https:') { shell.openExternal(url).catch(() => {}); return true; }
  if (!SAFE_APP_PROTOCOLS.has(proto)) {
    log('bloqueado: tentativa de abrir protocolo externo', proto, why || '');
    return false;
  }
  const r = await dialog.showMessageBox(win, {
    type: 'question', title: 'Abrir outro programa',
    message: `Este site quer abrir um programa externo (${proto.replace(':', '')}).`,
    detail: String(url).slice(0, 300), buttons: ['Abrir', 'Cancelar'], defaultId: 1, cancelId: 1, noLink: true
  });
  if (r.response !== 0) return false;
  shell.openExternal(url).catch(() => {});
  return true;
}

function openInBrowser(url) {
  const t = unwrapLink(url);
  if (!/^https?:/i.test(t)) { safeOpenExternal(t, 'openInBrowser'); return; }
  if (hiddenMode()) return;
  shell.openExternal(t).catch(() => {});
}
function tabUrl(t) {
  if (t.view && !t.view.webContents.isDestroyed()) {
    const u = t.view.webContents.getURL();
    if (/^https?:/i.test(u)) return u;
  }
  return t.url || '';
}

// Cada rede usa uma pasta própria. Ao "Sair da conta", a rede passa a usar uma pasta nova
// (nova geração) e a antiga é apagada do disco — sem ir para a Lixeira.
const PARTITIONS_DIR = path.join(app.getPath('userData'), 'Partitions');
function partitionName(serviceId) {
  const g = (store.get('gen') || {})[serviceId] || 0;
  return g ? `ms-${serviceId}-g${g}` : `ms-${serviceId}`;
}
function wipeDir(dir) {
  const base = path.resolve(PARTITIONS_DIR) + path.sep;
  if (!path.resolve(dir).startsWith(base)) { log('bloqueado: tentativa de apagar fora da pasta de sessões', dir); return true; }
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 }); } catch {}
  return !fs.existsSync(dir);
}
function wipePending() {
  // só nomes de pasta de sessão do próprio app (nada de "..\" vindo de um config adulterado)
  const pending = (store.get('pendingWipe') || []).filter((n) => /^ms-[a-z0-9-]+$/i.test(String(n)));
  for (const name of pending) { try { fs.rmSync(path.join(app.getPath('userData'), 'Vault', name + '.msv'), { force: true }); } catch {} }
  const left = pending.filter((name) => !wipeDir(path.join(PARTITIONS_DIR, name)));
  store.set('pendingWipe', left);
  if (pending.length) log('dados apagados do disco:', pending.length - left.length, 'pendentes:', left.length);
}
function getSession(serviceId) {
  // cofre ainda fechado: abrir a sessão criaria uma pasta vazia por cima dos dados guardados
  if (vaultOn() && !vaultKey) throw new Error('cofre fechado');
  const ses = session.fromPartition(`persist:${partitionName(serviceId)}`);
  setupSession(ses, serviceId);
  return ses;
}
function downloadDir() {
  const d = store.get('downloadDir') || path.join(app.getPath('downloads'), 'MultiSocial');
  try { fs.mkdirSync(d, { recursive: true }); } catch {}
  return d;
}
const reservedPaths = new Set(); // downloads em andamento: o arquivo ainda não existe, mas o nome já tem dono
function uniquePath(dir, name) {
  name = (name || 'arquivo').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
  let p = path.join(dir, name);
  const ext = path.extname(name);
  const base = path.basename(name, ext);
  let i = 1;
  while (fs.existsSync(p) || reservedPaths.has(p.toLowerCase())) p = path.join(dir, `${base} (${i++})${ext}`);
  return p;
}
function stamp() {
  const d = new Date();
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}_${z(d.getHours())}-${z(d.getMinutes())}-${z(d.getSeconds())}`;
}
function notify(title, body, onClick) {
  if (!Notification.isSupported()) return;
  // o aviso mostraria nomes de arquivos com o app disfarçado ou bloqueado em silêncio
  if (disguised || (locked && store.get('hideNotifWhenLocked'))) return;
  const n = new Notification({ title, body, icon: path.join(ASSETS, 'icon.png'), silent: true });
  if (onClick) n.on('click', onClick);
  n.show();
}
function send(ch, ...args) {
  if (win && !win.isDestroyed()) win.webContents.send(ch, ...args);
}
function tabByWc(wc) {
  return tabs.find((t) => t.view && t.view.webContents === wc);
}
function activeTab() {
  return tabs.find((t) => t.id === activeId);
}
function activeWc() {
  const t = activeTab();
  return t && t.view ? t.view.webContents : null;
}

// ---------------------------------------------------------------------------
// Sessões (uma por rede = login separado e persistente)
// ---------------------------------------------------------------------------
// Permitidas sem perguntar (inofensivas)
const ALLOWED_PERMS = new Set(['clipboard-sanitized-write', 'fullscreen', 'pointerLock', 'mediaKeySystem', 'speaker-selection']);
// Perguntam ao usuário (resposta lembrada por rede)
const ASK_PERMS = {
  media: 'usar sua câmera e/ou microfone',
  'display-capture': 'gravar/compartilhar a sua tela',
  'clipboard-read': 'ler a sua área de transferência',
  geolocation: 'saber a sua localização'
};
function permKey(perm, details) {
  if (perm !== 'media') return perm;
  const t = (details && details.mediaTypes) || [];
  return t.includes('video') ? 'media-video' : 'media-audio';
}
const permQueue = new Map();
async function askPermission(serviceId, perm, details) {
  const key = permKey(perm, details);
  const saved = ((store.get('perms') || {})[serviceId] || {})[key];
  if (saved === true || saved === false) return saved;
  if (hiddenMode()) { log('pedido de permissão negado (app bloqueado/disfarçado)', serviceId, key); return false; }
  const qk = serviceId + '|' + key;
  if (permQueue.has(qk)) return permQueue.get(qk);
  const p = (async () => {
    const svc = getService(serviceId);
    const what = key === 'media-video' ? 'usar sua câmera e microfone' : key === 'media-audio' ? 'usar seu microfone' : ASK_PERMS[perm];
    log('pedido de permissão', serviceId, key);
    // a pergunta trava a janela até ser respondida: garante que ela apareça na frente
    showMain();
    try { win.moveTop(); } catch {}
    const r = await dialog.showMessageBox(win, {
      type: 'question',
      title: 'Permissão',
      message: `${svc ? svc.name : 'Este site'} quer ${what}.`,
      detail: details && details.requestingUrl ? `Site: ${new URL(details.requestingUrl).hostname}` : '',
      buttons: ['Permitir', 'Bloquear'],
      defaultId: 1,
      cancelId: 1,
      checkboxLabel: 'Lembrar minha escolha para esta rede',
      checkboxChecked: true,
      noLink: true
    });
    const ok = r.response === 0;
    if (r.checkboxChecked) {
      const all = store.get('perms') || {};
      all[serviceId] = { ...(all[serviceId] || {}), [key]: ok };
      store.set('perms', all);
    }
    return ok;
  })();
  permQueue.set(qk, p);
  try { return await p; } finally { permQueue.delete(qk); }
}
function stripClientHints(headers, ua) {
  for (const k of Object.keys(headers)) if (/^sec-ch-ua/i.test(k)) delete headers[k];
  headers['User-Agent'] = ua;
  return headers;
}
function setupSession(ses, serviceId) {
  if (ses.__ms) return;
  ses.__ms = true;
  adSessions.set(serviceId, ses);
  applyAdblock(serviceId);
  const svc = getService(serviceId);
  if (svc && svc.ua === 'firefox') {
    // sessão inteira se passa por Firefox (Gmail / Google)
    ses.setUserAgent(FF_UA);
    ses.webRequest.onBeforeSendHeaders((d, cb) => cb({ requestHeaders: stripClientHints(d.requestHeaders, FF_UA) }));
  } else {
    ses.setUserAgent(UA);
    // "Entrar com Google" dentro de outras redes
    ses.webRequest.onBeforeSendHeaders({ urls: ['https://accounts.google.com/*'] }, (d, cb) =>
      cb({ requestHeaders: stripClientHints(d.requestHeaders, FF_UA) }));
  }
  const notifAllowed = () => !!store.get('notifications') && !disguised && !(locked && store.get('hideNotifWhenLocked'));
  ses.setPermissionRequestHandler((_wc, perm, cb, details) => {
    if (perm === 'notifications') return cb(notifAllowed());
    if (ALLOWED_PERMS.has(perm)) return cb(true);
    if (ASK_PERMS[perm]) { askPermission(serviceId, perm, details).then(cb, () => cb(false)); return; }
    log('permissão negada', serviceId, perm);
    cb(false);
  });
  ses.setPermissionCheckHandler((_wc, perm, _origin, details) => {
    if (perm === 'notifications') return notifAllowed();
    if (ALLOWED_PERMS.has(perm)) return true;
    if (ASK_PERMS[perm]) {
      const saved = (store.get('perms') || {})[serviceId] || {};
      // "ainda não decidido" conta como disponível para o site tentar; o pedido real abre a pergunta
      if (perm === 'media') return saved['media-video'] !== false || saved['media-audio'] !== false;
      return saved[perm] !== false;
    }
    return false;
  });
  // Compartilhar tela (Discord, Meet...): só depois de o usuário permitir
  ses.setDisplayMediaRequestHandler(async (_req, cb) => {
    if (!(await askPermission(serviceId, 'display-capture'))) return cb({});
    const { desktopCapturer } = require('electron');
    const sources = await desktopCapturer.getSources({ types: ['screen'] });
    cb(sources[0] ? { video: sources[0] } : {});
  });
  applySpell(ses);
  ses.on('will-download', onWillDownload);
  trackUploads(ses);
}

// ---------------------------------------------------------------------------
// Corretor ortográfico (português do Brasil, dicionário embutido)
// ---------------------------------------------------------------------------
const spellSessions = new Set();
// O Chromium baixa o dicionário da internet na primeira vez; se o download falha, o
// corretor fica sem português. Por isso o app já traz o pt-BR e o coloca na pasta certa.
function installDictionary() {
  try {
    const src = path.join(__dirname, 'dict', 'pt-BR.bdic');
    const dir = path.join(app.getPath('userData'), 'Dictionaries');
    const dest = path.join(dir, 'pt-BR-3-0.bdic');
    const data = fs.readFileSync(src);
    let same = false;
    try { same = fs.statSync(dest).size === data.length; } catch {}
    if (!same) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(dest, data); log('dicionário pt-BR instalado'); }
  } catch (e) { log('falha ao instalar dicionário', e && e.message); }
}
function spellLanguages() {
  const m = store.get('spellLang') || 'pt';
  return m === 'off' ? [] : m === 'pt-en' ? ['pt-BR', 'en-US'] : ['pt-BR'];
}
function applySpell(ses) {
  spellSessions.add(ses);
  try {
    const langs = spellLanguages();
    ses.setSpellCheckerEnabled(langs.length > 0);
    if (langs.length) ses.setSpellCheckerLanguages(langs);
  } catch {}
}
function applySpellAll() { for (const ses of spellSessions) applySpell(ses); }

// ---------------------------------------------------------------------------
// Downloads
// ---------------------------------------------------------------------------
function onWillDownload(_e, item, srcWc) {
  const url = item.getURL();
  const fromMenu = pendingSaveAs.has(url) || pendingQuick.has(url);
  if (!fromMenu && srcWc && !rateAllow(srcWc, 'download', 6, 20000)) { item.cancel(); return; }
  pendingQuick.delete(url);
  const ask = pendingSaveAs.has(url) || store.get('askDownload');
  pendingSaveAs.delete(url);
  const name = item.getFilename();
  let reserved = '';
  if (ask) {
    item.setSaveDialogOptions({ title: 'Salvar como', defaultPath: path.join(downloadDir(), name) });
  } else {
    reserved = uniquePath(downloadDir(), name);
    reservedPaths.add(reserved.toLowerCase());
    item.setSavePath(reserved);
  }
  const d = { id: ++dlCounter, name, received: 0, total: item.getTotalBytes(), state: 'progressing', path: '', item };
  downloads.unshift(d);
  if (downloads.length > 15) downloads.pop();
  item.on('updated', (_ev, state) => {
    d.state = state;
    d.received = item.getReceivedBytes();
    d.total = item.getTotalBytes();
    if (item.getSavePath()) d.name = path.basename(item.getSavePath());
    sendDownloads();
  });
  item.once('done', (_ev, state) => {
    d.state = state;
    d.path = item.getSavePath();
    d.name = d.path ? path.basename(d.path) : d.name;
    d.item = null;
    if (reserved) reservedPaths.delete(reserved.toLowerCase());
    sendDownloads();
    if (state === 'completed') {
      markFromInternet(d.path, url);
      notify('Download concluído', d.name, () => shell.showItemInFolder(d.path));
    } else if (state === 'interrupted') {
      notify('Download falhou', d.name);
    }
  });
  sendDownloads();
}
// Marca o arquivo como "baixado da internet" (Mark of the Web): o Windows/SmartScreen e o Office
// passam a avisar antes de executar/abrir conteúdo perigoso, como num navegador normal.
function markFromInternet(file, url) {
  if (process.platform !== 'win32' || !file) return;
  try {
    const host = /^https?:/i.test(url || '') ? url : 'about:internet';
    fs.writeFileSync(file + ':Zone.Identifier', `[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=${host}\r\n`);
  } catch (e) { log('não consegui marcar download como da internet', String(e)); }
}
const RISKY_EXT = /\.(exe|msi|msix|appx|bat|cmd|com|scr|pif|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|cpl|lnk|url|reg|jar|dll|iso|img|vhd|vhdx|application|appref-ms|msc|scf|chm|inf|sct|wsc|xll|rdp|diagcab|appinstaller|msixbundle|appxbundle|settingcontent-ms|library-ms|search-ms)$/i;
async function openDownloaded(p) {
  if (RISKY_EXT.test(p)) {
    const r = await dialog.showMessageBox(win, {
      type: 'warning', title: 'Arquivo executável',
      message: `"${path.basename(p)}" pode executar programas no seu PC.`,
      detail: 'Só abra se você confia em quem enviou. Na dúvida, use "Mostrar na pasta" e verifique com o antivírus.',
      buttons: ['Abrir mesmo assim', 'Cancelar'], defaultId: 1, cancelId: 1, noLink: true
    });
    if (r.response !== 0) return;
  }
  shell.openPath(p);
}
function sendDownloads() {
  const active = downloads.filter((d) => d.state === 'progressing');
  let progress = -1;
  if (active.length) {
    const tot = active.reduce((a, d) => a + (d.total || 0), 0);
    const rec = active.reduce((a, d) => a + (d.received || 0), 0);
    progress = tot > 0 ? rec / tot : 2; // 2 = indeterminado
  }
  if (win && !win.isDestroyed()) win.setProgressBar(progress < 0 ? -1 : (progress > 1 ? 2 : progress));
  send('downloads', { active: active.length, progress, count: downloads.length });
}
function downloadsMenu() {
  const items = downloads.length
    ? downloads.map((d) => {
      let label = d.name;
      if (d.state === 'progressing') {
        const pct = d.total ? Math.round((d.received / d.total) * 100) + '%' : '…';
        label = `⏳ ${d.name}  (${pct})`;
      } else if (d.state === 'completed') label = `✔ ${d.name}`;
      else label = `✖ ${d.name}`;
      return {
        label,
        submenu: [
          { label: 'Abrir', enabled: d.state === 'completed', click: () => openDownloaded(d.path) },
          { label: 'Mostrar na pasta', enabled: d.state === 'completed', click: () => shell.showItemInFolder(d.path) },
          { label: 'Cancelar', enabled: d.state === 'progressing' && !!d.item, click: () => d.item && d.item.cancel() }
        ]
      };
    })
    : [{ label: 'Nenhum download ainda', enabled: false }];
  items.push({ type: 'separator' });
  items.push({ label: 'Abrir pasta de downloads', click: () => shell.openPath(downloadDir()) });
  items.push({
    label: 'Limpar lista', enabled: downloads.some((d) => d.state !== 'progressing'), click: () => {
      for (let i = downloads.length - 1; i >= 0; i--) if (downloads[i].state !== 'progressing') downloads.splice(i, 1);
      sendDownloads();
    }
  });
  items.push({ type: 'separator' });
  items.push({
    label: updateBusy ? 'Verificando atualizações…' : `Verificar atualizações do MultiSocial (v${app.getVersion()})`,
    enabled: !updateBusy,
    click: () => checkForUpdates(true)
  });
  Menu.buildFromTemplate(items).popup({ window: win });
}
function saveUrlAs(wc, url) {
  pendingSaveAs.add(url);
  wc.downloadURL(url);
}

// ---------------------------------------------------------------------------
// Janela principal
// ---------------------------------------------------------------------------
// Posição salva da janela. Se o monitor onde ela estava não existe mais (notebook sem o monitor
// externo), a janela abriria fora da tela, invisível: nesse caso volta para o centro.
function visibleBounds(b) {
  if (!b || !(b.width > 0) || !(b.height > 0)) return { width: 1280, height: 820 };
  try {
    const ok = screen.getAllDisplays().some(({ workArea: a }) => b.x + b.width > a.x + 80 && b.x < a.x + a.width - 80 && b.y >= a.y - 20 && b.y < a.y + a.height - 40);
    if (ok) return b;
    const a = screen.getPrimaryDisplay().workArea;
    return { width: Math.min(b.width, a.width), height: Math.min(b.height, a.height) };
  } catch { return { width: 1280, height: 820 }; }
}
function createMainWindow() {
  const theme = THEMES[store.get('theme')] || THEMES.dark;
  const b = visibleBounds(store.get('windowBounds'));
  win = new BrowserWindow({
    ...b,
    minWidth: 760,
    minHeight: 480,
    show: false,
    title: 'MultiSocial',
    icon: ICON,
    backgroundColor: theme.bg,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: theme.bar, symbolColor: theme.symbol, height: TAB_H },
    webPreferences: {
      preload: path.join(__dirname, 'preload-ui.js'),
      contextIsolation: true,
      sandbox: true,
      spellcheck: true
    }
  });
  if (store.get('maximized')) win.maximize();
  applyTaskbarIdentity();
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  win.removeMenu();

  // "Iniciar minimizado" / ao ligar o PC: abre minimizado na barra de tarefas (sem bandeja)
  const startMin = process.argv.includes('--hidden') || process.argv.includes('--minimized') || store.get('startMinimized');
  win.once('ready-to-show', () => {
    if (startMin) { win.showInactive(); win.minimize(); } else win.show();
  });

  win.on('resize', layout);
  // janela minimizada também conta como "segundo plano"
  win.on('minimize', () => { pauseIfNotBg(activeTab()); if (hasPin() && store.get('lockOnHide')) lockApp(); idleChanged(); });
  win.on('hide', idleChanged);
  win.on('show', idleChanged);
  win.on('restore', idleChanged);
  // ao voltar de minimizado, força o redesenho da aba atual
  const redraw = () => { const t = activeTab(); if (t) t.shown = false; layout(); };
  win.on('show', redraw);
  win.on('restore', redraw);
  win.on('maximize', layout);
  win.on('unmaximize', layout);
  win.on('enter-full-screen', layout);
  win.on('leave-full-screen', () => { leaveTabFullscreen(); layout(); });
  win.on('focus', () => {
    win.flashFrame(false);
    checkLateUpdate();
    if (!locked) touchActivity();
    const at = activeTab();
    if (at && at.view && !locked) { try { at.view.webContents.invalidate(); } catch {} }
    if (locked) { focusPinField(); return; }
    const wc = activeWc();
    if (wc && !findOpen) wc.focus();
  });
  win.on('show', () => { if (locked) focusPinField(); });
  win.on('restore', () => { if (locked) focusPinField(); });

  const saveBounds = () => {
    if (!win || win.isDestroyed()) return;
    store.set('maximized', win.isMaximized());
    if (!win.isMaximized() && !win.isMinimized() && !win.isFullScreen()) store.set('windowBounds', win.getBounds());
  };
  win.on('resized', saveBounds);
  win.on('moved', saveBounds);

  // Segurança: a interface do app é só o index.html local. Nunca deixa ela virar outra página
  // (ex.: link arrastado para a janela), porque a interface tem acesso às configurações do app.
  win.webContents.on('will-navigate', (e) => { e.preventDefault(); log('bloqueado: navegação da interface', e.url); });
  win.webContents.on('will-redirect', (e) => { e.preventDefault(); });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-attach-webview', (e) => e.preventDefault());
  // disfarçado: o título continua o da planilha mesmo se uma aba mudar por trás
  win.on('page-title-updated', (e, title) => { if (disguised) { titleBeforeDisguise = title; e.preventDefault(); } });
  win.on('query-session-end', onSessionEnd);
  // a interface travou (falta de memória, falha do vídeo): recarrega em vez de ficar em branco
  let uiCrashes = [];
  win.webContents.on('render-process-gone', (_e, d) => {
    log('interface travou', d);
    if (quitting || d.reason === 'clean-exit') return;
    const now = Date.now();
    uiCrashes = uiCrashes.filter((x) => now - x < 60000);
    uiCrashes.push(now);
    // travando sem parar: espera mais entre as tentativas, para não ficar em laço
    setTimeout(() => { try { if (win.webContents.isCrashed()) win.webContents.reload(); } catch {} }, uiCrashes.length <= 3 ? 500 : 20000);
  });
  win.webContents.on('before-input-event', (e, input) => {
    if (!locked) touchActivity();
    if (handleShortcut(input)) e.preventDefault();
  });

  win.on('close', async (e) => {
    saveBounds();
    if (quitting) return;
    e.preventDefault();
    // X = fechar o programa (não existe mais bandeja). Pergunta antes, se a opção estiver ligada.
    // Com download em andamento, pergunta sempre: fechar cancelaria sem avisar.
    const dl = downloads.filter((d) => d.state === 'progressing').length;
    if (store.get('confirmClose') !== false || dl) {
      if (closePromptOpen) return;
      closePromptOpen = true;
      showMain();
      const r = await dialog.showMessageBox(win, {
        type: 'question',
        title: 'MultiSocial',
        message: 'Deseja fechar o MultiSocial?',
        detail: (dl ? `${dl === 1 ? 'Há 1 download em andamento, que será cancelado' : `Há ${dl} downloads em andamento, que serão cancelados`}.\n\n` : '')
          + 'Com o app fechado você deixa de receber as notificações das suas redes.',
        buttons: ['Fechar', 'Cancelar'],
        defaultId: dl ? 1 : 0,
        cancelId: 1,
        ...(store.get('confirmClose') !== false ? { checkboxLabel: 'Não perguntar de novo', checkboxChecked: false } : {}),
        noLink: true
      }).finally(() => { closePromptOpen = false; });
      if (r.response !== 0) return;
      if (r.checkboxChecked) { store.set('confirmClose', false); sendConfig(); }
    }
    quitApp();
  });
}

// ---------------------------------------------------------------------------
// Versão portátil: abertura rápida
// O .exe portátil descompacta o app inteiro (~100 MB) numa pasta temporária a CADA abertura, o que
// leva vários segundos — inclusive quando o app já está aberto na bandeja e você clica no ícone
// fixado. Para abrir na hora, o app guarda uma cópia já descompactada numa pasta fixa
// (%LOCALAPPDATA%\MultiSocial\app) e aponta o ícone fixado, o Menu Iniciar e o "Iniciar com o Windows" para ela.
// O .exe portátil continua funcionando normalmente.
// ---------------------------------------------------------------------------
const FAST_DIR = process.platform === 'win32'
  ? path.join(process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local'), 'MultiSocial', 'app')
  : '';
const FAST_EXE = FAST_DIR ? path.join(FAST_DIR, path.basename(process.execPath)) : '';
const FAST_VERSION_FILE = FAST_DIR ? path.join(FAST_DIR, 'multisocial-version.txt') : '';
const runningFromFastCopy = !!FAST_DIR && path.resolve(process.execPath).toLowerCase().startsWith(path.resolve(FAST_DIR).toLowerCase() + path.sep);
const isPortableMode = !!process.env.PORTABLE_EXECUTABLE_FILE || runningFromFastCopy;
if (process.env.PORTABLE_EXECUTABLE_FILE) store.set('portableExe', process.env.PORTABLE_EXECUTABLE_FILE);

function fastCopyReady() {
  try { return fs.existsSync(FAST_EXE) && fs.readFileSync(FAST_VERSION_FILE, 'utf8').trim() === app.getVersion(); } catch { return false; }
}
// O .exe que os atalhos devem abrir
function launchTarget() {
  if (runningFromFastCopy) return process.execPath;
  if (process.env.PORTABLE_EXECUTABLE_FILE) return fastCopyReady() ? FAST_EXE : process.env.PORTABLE_EXECUTABLE_FILE;
  return process.execPath;
}
// .exe portátil que a pessoa baixou (usado pelo atualizador)
function portableExePath() {
  const p = process.env.PORTABLE_EXECUTABLE_FILE || store.get('portableExe') || '';
  return p && fs.existsSync(p) ? p : '';
}
// Copia o app descompactado para a pasta fixa (em segundo plano, sem travar o app)
async function syncFastCopy() {
  if (!process.env.PORTABLE_EXECUTABLE_FILE || !FAST_DIR || !app.isPackaged) return;
  if (fastCopyReady()) { applyTaskbarIdentity(); return; }
  await waitSealHelper(); // o guardião da versão anterior pode estar trancando o cofre e roda desta pasta
  const src = path.dirname(process.execPath);
  const tmpDir = FAST_DIR + '.novo';
  try {
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
    await fs.promises.cp(src, tmpDir, { recursive: true, force: true });
    await fs.promises.writeFile(path.join(tmpDir, 'multisocial-version.txt'), app.getVersion());
    // tira a antiga do caminho de uma vez só: se ela estiver em uso, a troca falha inteira e os
    // atalhos continuam abrindo a cópia antiga (antes, podia sobrar uma cópia pela metade)
    const oldDir = FAST_DIR + '.antigo';
    await fs.promises.rm(oldDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
    if (fs.existsSync(FAST_DIR)) await fs.promises.rename(FAST_DIR, oldDir);
    try { await fs.promises.rename(tmpDir, FAST_DIR); }
    catch (e) { if (fs.existsSync(oldDir) && !fs.existsSync(FAST_DIR)) await fs.promises.rename(oldDir, FAST_DIR); throw e; }
    await fs.promises.rm(oldDir, { recursive: true, force: true }).catch(() => {});
    log('cópia rápida do app atualizada', FAST_DIR, app.getVersion());
    applyTaskbarIdentity();
    applyStartup();
  } catch (e) {
    log('cópia rápida falhou', String(e && e.message || e));
    try { await fs.promises.rm(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

// .exe "de verdade" para reiniciar o app
function realExePath() { return launchTarget(); }
// Reinicia o app pelo .exe certo (no portátil, reiniciar pela cópia temporária deixava atalhos quebrados)
function relaunchApp() {
  const exe = launchTarget();
  try { app.relaunch(exe !== process.execPath ? { execPath: exe, args: [] } : undefined); }
  catch { app.relaunch(); }
}
// Ícone usado pela barra de tarefas e pelos atalhos. O Windows guarda o desenho do ícone em cache
// pelo CAMINHO do arquivo: como o MultiSocial.exe fica sempre no mesmo lugar, depois de trocar o
// ícone ele continuava mostrando o antigo, mesmo desafixando. Por isso o ícone vai para um arquivo
// com nome próprio de cada desenho (icone-<código>.ico): desenho novo = caminho novo = sem cache.
let iconFileCache = '';
function shellIcon() {
  if (process.platform !== 'win32' || !FAST_DIR) return launchTarget();
  if (iconFileCache && fs.existsSync(iconFileCache)) return iconFileCache;
  try {
    const data = fs.readFileSync(ICON);
    const code = crypto.createHash('sha256').update(data).digest('hex').slice(0, 10);
    const file = path.join(path.dirname(FAST_DIR), `icone-${code}.ico`);
    let ok = false;
    try { ok = fs.statSync(file).size === data.length; } catch {}
    if (!ok) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data); }
    iconFileCache = file;
    return file;
  } catch (e) { log('ícone dos atalhos falhou', String(e && e.message || e)); return launchTarget(); }
}
// Avisa o Windows para redesenhar os ícones (uma vez a cada ícone novo)
function refreshShellIcons(icon) {
  if (store.get('shellIcon') === icon) return;
  store.set('shellIcon', icon);
  try {
    const p = spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'ie4uinit.exe'), ['-show'], { detached: true, stdio: 'ignore', windowsHide: true });
    p.on('error', (e) => log('atualizar ícones falhou', String(e)));
    p.unref();
    log('ícone da barra de tarefas atualizado', icon);
  } catch (e) { log('atualizar ícones falhou', String(e)); }
}

// Conserta ícones fixados na barra de tarefas / Menu Iniciar / Área de Trabalho do MultiSocial:
// os quebrados (apontando para a cópia temporária ou arquivo apagado) e, no portátil, os que
// apontam para o .exe portátil (lento) passam a apontar para a cópia rápida.
function repairShortcuts() {
  if (process.platform !== 'win32') return;
  const exe = launchTarget();
  const icon = shellIcon();
  const tmp = app.getPath('temp').toLowerCase();
  const portable = (store.get('portableExe') || '').toLowerCase();
  const dirs = [
    path.join(app.getPath('appData'), 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar'),
    path.join(app.getPath('appData'), 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'StartMenu'),
    path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(app.getPath('desktop'))
  ];
  for (const dir of dirs) {
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.lnk')); } catch { continue; }
    for (const f of files) {
      const lnk = path.join(dir, f);
      let cur;
      try { cur = shell.readShortcutLink(lnk); } catch { continue; }
      const target = String(cur.target || '');
      const t = target.toLowerCase();
      const ours = cur.appUserModelId === 'com.buno.multisocial' || /multisocial/i.test(path.basename(target)) || /^multisocial/i.test(f);
      if (!ours) continue;
      if (path.resolve(target || '.').toLowerCase() === path.resolve(exe).toLowerCase() && cur.appUserModelId === 'com.buno.multisocial') {
        // atalho certo: só troca o desenho, se ainda for o antigo
        if (String(cur.icon || '').toLowerCase() !== icon.toLowerCase()) {
          try { shell.writeShortcutLink(lnk, 'update', { target: exe, icon, iconIndex: 0 }); log('ícone do atalho atualizado', lnk); }
          catch (e) { log('não consegui trocar o ícone do atalho', lnk, String(e)); }
        }
        continue;
      }
      const broken = !target || !fs.existsSync(target) || t.startsWith(tmp);
      const portableSlow = isPortableMode && (t === portable || (FAST_DIR && t.startsWith(FAST_DIR.toLowerCase())));
      if (!broken && !portableSlow) continue; // outra instalação válida: não mexe
      try {
        shell.writeShortcutLink(lnk, 'replace', {
          target: exe, args: '', cwd: path.dirname(exe), icon, iconIndex: 0,
          appUserModelId: 'com.buno.multisocial', description: 'MultiSocial'
        });
        log('atalho ajustado', lnk, 'antes:', target, 'agora:', exe);
      } catch (e) { log('não consegui ajustar atalho', lnk, String(e)); }
    }
  }
}

// Faz o ícone fixado na barra de tarefas e a janela aberta serem o MESMO ícone, e diz ao
// Windows qual .exe abrir pelo ícone fixado.
function applyTaskbarIdentity() {
  if (process.platform !== 'win32' || !win || win.isDestroyed()) return;
  const exe = launchTarget();
  const icon = shellIcon();
  try {
    win.setAppDetails({
      appId: 'com.buno.multisocial',
      appIconPath: icon,
      appIconIndex: 0,
      relaunchCommand: `"${exe}"`,
      relaunchDisplayName: 'MultiSocial'
    });
  } catch (e) { log('setAppDetails falhou', String(e)); }
  // atalho no Menu Iniciar com o mesmo ID (o instalador já cria o dele)
  if (isPortableMode) {
    try {
      const lnk = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'MultiSocial.lnk');
      const opts = { target: exe, args: '', cwd: path.dirname(exe), appUserModelId: 'com.buno.multisocial', icon, iconIndex: 0, description: 'MultiSocial' };
      let same = false;
      try { const cur = shell.readShortcutLink(lnk); same = cur.target === exe && cur.appUserModelId === 'com.buno.multisocial'; } catch {}
      if (!same) shell.writeShortcutLink(lnk, fs.existsSync(lnk) ? 'replace' : 'create', opts);
    } catch (e) { log('atalho do Menu Iniciar falhou', String(e)); }
  }
  repairShortcuts();
  refreshShellIcons(icon);
}

// Bloqueado: o foco do teclado vai direto para o campo do PIN (é só digitar e dar Enter)
function focusPinField() {
  if (!win || win.isDestroyed()) return;
  // Só foca com a janela em primeiro plano: focar uma janela em segundo plano faz o Windows
  // destacar o ícone na barra de tarefas pedindo atenção.
  const doIt = () => {
    if (!locked || win.isDestroyed() || !win.isVisible() || win.isMinimized() || !win.isFocused()) return;
    win.webContents.focus();
    send('lock:focus');
  };
  doIt();
  setTimeout(doIt, 120);
}

function showMain() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function quitApp() {
  quitting = true;
  saveTabs();
  store.saveNow();
  app.quit();
}

function layout() {
  if (!win || win.isDestroyed()) return;
  const [w, h] = win.getContentSize();
  const full = !!fullscreenTab && fullscreenTab.id === activeId;
  const top = full ? 0 : TAB_H + (findOpen ? FIND_H : 0);
  for (const t of tabs) {
    if (!t.view) continue;
    if (t.id === activeId && !locked && !disguised) {
      const mob = isMobile(t.serviceId) && !full;
      const vw = mob ? Math.min(w, 430) : w;
      const bounds = { x: Math.floor((w - vw) / 2), y: top, width: vw, height: Math.max(0, h - top) };
      if (!t.shown) {
        // Contorno de bug do Electron: uma aba que ficou oculta pode voltar em branco
        // até a janela ser redimensionada. Mostramos com 1px a menos e corrigimos em seguida.
        t.shown = true;
        t.view.setBounds({ ...bounds, height: Math.max(0, bounds.height - 1) });
        t.view.setVisible(true);
        setTimeout(() => {
          if (t.view && activeId === t.id && !t.view.webContents.isDestroyed()) {
            layout();
            try { t.view.webContents.invalidate(); } catch {}
          }
        }, 30);
      } else {
        t.view.setBounds(bounds);
        t.view.setVisible(true);
      }
    } else {
      t.view.setVisible(false);
      t.shown = false;
    }
  }
}

// Tela cheia pedida por uma página (vídeo): sai dela ao trocar de aba, fechar ou recriar a página
let fullscreenByPage = false; // foi a página que pôs a janela em tela cheia (e não o F11)
function leaveTabFullscreen() {
  const t = fullscreenTab;
  if (!t) return;
  fullscreenTab = null;
  try { if (t.view) t.view.webContents.executeJavaScript('document.fullscreenElement && document.exitFullscreen()').catch(() => {}); } catch {}
  if (fullscreenByPage && win && !win.isDestroyed() && win.isFullScreen()) win.setFullScreen(false);
  fullscreenByPage = false;
}

// ---------------------------------------------------------------------------
// Abas
// ---------------------------------------------------------------------------
// Fecha a página de uma aba (a aba pode continuar na barra) e esquece tudo o que era só dela
function dropView(tab, hung) {
  const v = tab.view;
  if (!v) return;
  if (fullscreenTab === tab) leaveTabFullscreen();
  tab.view = null;
  tab.loading = false;
  tab.audible = false;
  tab.shown = false;
  tab.unresponsiveSince = 0;
  frozenTabs.delete(tab.id);
  tab.frozenWant = undefined;
  tab.dbgOwn = false;
  try { win.contentView.removeChildView(v); } catch {}
  // página travada: derruba o processo dela na hora (fechar normalmente esperaria a página responder)
  if (hung) { try { v.webContents.forcefullyCrashRenderer(); } catch {} }
  try { v.webContents.close(); } catch {}
}
function tabInfo(t) {
  const svc = t.serviceId ? getService(t.serviceId) : null;
  return {
    id: t.id,
    type: t.type,
    serviceId: t.serviceId,
    name: t.type === 'settings' ? 'Configurações' : (svc ? svc.name : 'Aba'),
    title: t.title || '',
    favicon: t.favicon || (t.serviceId && serviceIcon(t.serviceId)) || '',
    badge: t.badge || 0,
    loading: !!t.loading,
    muted: !!t.muted,
    audible: !!t.audible,
    url: t.type === 'service' ? tabUrl(t) : '',
    canBack: t.view ? t.view.webContents.navigationHistory.canGoBack() : false,
    canForward: t.view ? t.view.webContents.navigationHistory.canGoForward() : false,
    suspended: t.type === 'service' && !t.view,
    mobile: t.type === 'service' && isMobile(t.serviceId),
    color: svc ? svc.color : null,
    glyph: svc ? svc.glyph : '',
    dark: svc ? !!svc.dark : false
  };
}

let sendTabsTimer = null;
function sendTabs() {
  clearTimeout(sendTabsTimer);
  sendTabsTimer = setTimeout(() => {
    send('tabs', { active: activeId, tabs: tabs.map(tabInfo) });
    updateBadges();
    saveTabs();
  }, 16);
}

function saveTabs() {
  if (!sessionsStarted) return; // cofre ainda fechado: mantém as abas salvas
  store.set('lastTabs', tabs.filter((t) => t.type === 'service').map((t) => ({
    serviceId: t.serviceId,
    url: tabUrl(t)
  })));
}

function createServiceTab(serviceId, url, opts = {}) {
  const svc = getService(serviceId);
  if (!svc) return null;
  if (vaultOn() && !vaultKey) return null; // cofre fechado: só depois do PIN
  const tab = { id: nextTabId++, type: 'service', serviceId, view: null, url: url || svc.url, title: svc.name, favicon: '', badge: 0, loading: false, lastActive: Date.now() };
  const idx = opts.afterId ? tabs.findIndex((t) => t.id === opts.afterId) + 1 : tabs.length;
  tabs.splice(idx > 0 ? idx : tabs.length, 0, tab);
  // lazy: só cria a página quando a aba for aberta (economiza RAM e acelera a abertura do app)
  if (!opts.lazy || opts.activate !== false) ensureView(tab);
  if (opts.activate !== false) activateTab(tab.id);
  else { layout(); sendTabs(); }
  return tab;
}

function ensureView(tab) {
  if (tab.view) return tab.view;
  const svc = getService(tab.serviceId);
  const serviceId = tab.serviceId;
  const ses = getSession(serviceId);
  const view = new WebContentsView({
    webPreferences: {
      session: ses,
      preload: WEB_PRELOAD,
      contextIsolation: true,
      sandbox: true,
      spellcheck: true
    }
  });
  view.setBackgroundColor('#ffffff');
  tab.view = view;
  tab.loading = true;
  tab.shown = false;
  view.setVisible(false);
  win.contentView.addChildView(view);
  wireWebContents(view.webContents, { serviceId, tab });
  applyUserAgent(view.webContents, serviceId);
  if (tab.muted) view.webContents.setAudioMuted(true); // aba silenciada continua muda ao voltar da suspensão
  if (disguised) muteForDisguise(view.webContents);

  view.webContents.on('did-finish-load', () => {
    const zoom = (store.get('zoom') || {})[serviceId];
    if (zoom) view.webContents.setZoomFactor(zoom);
  });
  view.webContents.loadURL(tab.url || svc.url).catch(() => {});
  return view;
}

// Aba que ficou muito tempo escondida: confere se a página ainda responde; se não, recria
async function healthCheck(tab) {
  const wc = tab.view && tab.view.webContents;
  if (!wc || wc.isDestroyed()) return;
  if (wc.isCrashed()) { recreateTab(tab, true); return; }
  await unfreezeTab(tab); // página congelada não responde até descongelar
  let timer = null;
  const ok = await Promise.race([
    wc.executeJavaScript('1').then(() => true).catch(() => false),
    new Promise((r) => { timer = setTimeout(() => r(false), 4000); })
  ]);
  clearTimeout(timer);
  if (!ok && tab.view && tab.view.webContents === wc) {
    log('aba não respondeu ao voltar, recriando', tab.serviceId);
    recreateTab(tab, true);
  } else if (ok && tab.id === activeId) {
    tab.shown = false;
    layout();
  }
}

// Fecha e recria a página da aba do zero (corrige página travada ou em branco)
function recreateTab(tab, hung) {
  if (!tab || tab.type !== 'service') return;
  tab.url = tabUrl(tab);
  dropView(tab, hung);
  log('aba recriada', tab.serviceId);
  ensureView(tab);
  layout();
  sendTabs();
}

// Suspende a aba: fecha a página (libera a RAM) mas mantém a aba na barra
function suspendTab(tab) {
  if (!tab.view || tab.id === activeId) return;
  tab.url = tabUrl(tab);
  dropView(tab);
  log('aba suspensa', tab.serviceId);
  sendTabs();
}
function keepAlive(serviceId) {
  const o = (store.get('alive') || {})[serviceId];
  if (o === true || o === false) return o;
  const svc = getService(serviceId);
  return !!(svc && svc.alive);
}
async function hibernateTick() {
  const min = Number(store.get('suspendMinutes')) || 0;
  if (!min) return;
  const now = Date.now();
  for (const t of [...tabs]) {
    if (t.type !== 'service' || !t.view || t.id === activeId) continue;
    if (keepAlive(t.serviceId) || t.audible || transferring(t)) continue;
    if (now - (t.lastActive || now) <= min * 60000 || now < (t.keepUntil || 0)) continue;
    const v = t.view;
    // rascunho ou chamada em andamento: deixa a aba viva e confere de novo depois
    if (await pageInUse(t)) { t.keepUntil = Date.now() + 5 * 60000; continue; }
    if (t.view === v && t.id !== activeId && !t.audible && Date.now() - (t.lastActive || 0) > min * 60000) suspendTab(t);
  }
}
// a página está no meio de algo que se perderia? (texto digitado e não enviado, chamada de voz/vídeo)
async function pageInUse(t) {
  const wasFrozen = frozenTabs.has(t.id);
  if (wasFrozen) await unfreezeTab(t); // página congelada não responde
  const code = `[...document.querySelectorAll('video, audio')].some((m) => m.srcObject && m.srcObject.active && !m.paused) || [...document.querySelectorAll('textarea, [contenteditable=""], [contenteditable="true"]')].some((e) => {
    if (e.tagName === 'TEXTAREA') return !e.readOnly && !e.disabled && e.value.trim() && e.value !== e.defaultValue;
    return e.isContentEditable && e.getClientRects().length > 0 && e.textContent.replace(/[\\u200b\\ufeff]/g, '').trim();
  })`;
  let timer = null;
  let busy = false;
  try {
    const frames = t.view.webContents.mainFrame.framesInSubtree;
    busy = await Promise.race([
      Promise.all(frames.map((f) => f.executeJavaScript(code).catch(() => false))).then((r) => r.some(Boolean)),
      new Promise((r) => { timer = setTimeout(() => r(false), 2500); })
    ]);
  } catch {}
  clearTimeout(timer);
  if (wasFrozen && busy) applyIdle();
  return busy;
}

// ---- envios em andamento (foto, vídeo, arquivo no Drive, resposta de IA sendo escrita)
// Congelar ou suspender a página no meio de um envio interromperia tudo. Conta como "enviando" um
// pedido de envio (POST/PUT/PATCH) que já dura mais de 2 s, ou que terminou há menos de 20 s
// (arquivos grandes vão em vários pedaços).
const uploads = new Map(); // id do pedido -> { wc, at }
const lastUpload = new Map(); // id da página -> hora em que o último envio longo terminou
function trackUploads(ses) {
  const f = { urls: ['http://*/*', 'https://*/*'] };
  ses.webRequest.onSendHeaders(f, (d) => {
    if (d.webContentsId && /^(POST|PUT|PATCH)$/.test(d.method)) uploads.set(d.id, { wc: d.webContentsId, at: Date.now() });
  });
  const end = (d) => {
    const u = uploads.get(d.id);
    if (!u) return;
    uploads.delete(d.id);
    if (Date.now() - u.at > 2000) lastUpload.set(u.wc, Date.now());
  };
  ses.webRequest.onCompleted(f, end);
  ses.webRequest.onErrorOccurred(f, end);
}
function transferring(t) {
  const now = Date.now();
  let id = 0;
  try { id = t.view.webContents.id; } catch { return false; }
  if (now - (lastUpload.get(id) || 0) < 20000) return true;
  for (const [k, u] of uploads) {
    if (now - u.at > 60 * 60000) uploads.delete(k); // conexão esquecida aberta
    else if (u.wc === id && now - u.at > 2000 && now - u.at < 30 * 60000) return true;
  }
  return false;
}

// ---- modo celular
function isMobile(serviceId) { return !!(store.get('mobile') || {})[serviceId]; }
const MOBILE_UA = `Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Mobile Safari/537.36`;
function applyUserAgent(wc, serviceId) {
  const svc = getService(serviceId);
  wc.setUserAgent(isMobile(serviceId) ? MOBILE_UA : (svc && svc.ua === 'firefox' ? FF_UA : UA));
}
function toggleMobile(serviceId) {
  if (!serviceId) return;
  const m = { ...(store.get('mobile') || {}) };
  m[serviceId] = !m[serviceId];
  if (!m[serviceId]) delete m[serviceId];
  store.set('mobile', m);
  for (const t of tabs.filter((x) => x.serviceId === serviceId && x.view)) {
    applyUserAgent(t.view.webContents, serviceId);
    t.view.webContents.reload();
  }
  layout();
  sendTabs();
}

// ---- abrir uma nova guia no navegador padrão do sistema
function openBrowserNewTab() {
  const fallback = () => shell.openExternal('https://www.google.com/').catch(() => {});
  if (process.platform !== 'win32') return fallback();
  execFile('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice', '/v', 'ProgId'], { windowsHide: true }, (err, out) => {
    const progId = !err && (/ProgId\s+REG_SZ\s+(\S+)/i.exec(out) || [])[1];
    if (!progId) return fallback();
    execFile('reg', ['query', `HKCR\\${progId}\\shell\\open\\command`, '/ve'], { windowsHide: true }, (e2, o2) => {
      const cmd = !e2 && ((/REG_(?:EXPAND_)?SZ\s+(.+)/i.exec(o2) || [])[1] || '').trim();
      const exe = cmd && ((/^"([^"]+)"/.exec(cmd) || [])[1] || cmd.split(/\s+/)[0]);
      if (!exe || !fs.existsSync(exe)) return fallback();
      const name = path.basename(exe).toLowerCase();
      let args = [];
      if (name.includes('firefox') || name.includes('librewolf') || name.includes('waterfox') || name.includes('zen')) args = ['-new-tab', 'about:newtab'];
      else if (name.includes('msedge')) args = ['edge://newtab'];
      else if (/chrome|brave|vivaldi|chromium|thorium|yandex|cent/.test(name)) args = ['chrome://newtab'];
      try {
        spawn(exe, args, { detached: true, stdio: 'ignore' }).unref();
      } catch { fallback(); }
    });
  });
}

// ---- logo de cada rede (busca a logo no próprio site; evita ficar com a logo do Google)
function serviceIcon(serviceId) {
  const svc = getService(serviceId);
  if (!svc) return '';
  return (store.get('iconBest') || {})[serviceId] || svc.icon || (store.get('icons') || {})[serviceId] || (store.get('favicons') || {})[serviceId] || '';
}
async function refreshServiceIcons(force) {
  const week = 7 * 864e5;
  if (!force && Date.now() - (store.get('iconsFetchedAt') || 0) < week) {
    const icons = store.get('icons') || {};
    if (SERVICES.every((s) => s.icon || icons[s.id])) return;
  }
  const icons = { ...(store.get('icons') || {}) };
  for (const s of SERVICES) {
    if (s.icon || (!force && icons[s.id])) continue;
    const r = await fetchSiteIconChecked(s.url, s.id);
    if (r) { icons[s.id] = r; store.set('icons', { ...icons }); sendConfig(); }
  }
  store.set('iconsFetchedAt', Date.now());
}

function openSettingsTab() {
  if (!settingsOpen()) { requirePin(openSettingsTab, 'Configurações'); return; }
  let t = tabs.find((x) => x.type === 'settings');
  if (!t) {
    t = { id: nextTabId++, type: 'settings', title: 'Configurações' };
    tabs.push(t);
  }
  activateTab(t.id);
}

function openService(serviceId, opts = {}) {
  if (!opts.newTab) {
    const existing = tabs.find((t) => t.serviceId === serviceId);
    if (existing) { activateTab(existing.id); return; }
  }
  createServiceTab(serviceId, opts.url, { activate: !opts.background });
}

function pauseVideos(wc) {
  // chamada de vídeo (imagem ao vivo, sem arquivo por trás) não é pausada: ela não voltaria sozinha
  const code = `document.querySelectorAll('video').forEach((v) => { if (!v.paused && !(v.srcObject && v.srcObject.active) && document.pictureInPictureElement !== v) v.pause(); })`;
  try {
    for (const f of wc.mainFrame.framesInSubtree) f.executeJavaScript(code).catch(() => {});
  } catch {}
}

function bgAllowed(serviceId) {
  const o = (store.get('bgPlay') || {})[serviceId];
  if (o === true || o === false) return o;
  const svc = getService(serviceId);
  return !!(svc && svc.bg);
}
function setBgPlay(serviceId, value) {
  store.set('bgPlay', { ...(store.get('bgPlay') || {}), [serviceId]: !!value });
  sendConfig();
}
function pauseIfNotBg(t) {
  if (t && t.view && !bgAllowed(t.serviceId)) pauseVideos(t.view.webContents);
}

function activateTab(id) {
  if (id !== 'home' && !tabs.find((t) => t.id === id)) id = 'home';
  // Configurações só abrem com o PIN (vale também ao voltar para uma aba de configurações já aberta)
  const st = tabs.find((t) => t.id === id && t.type === 'settings');
  if (st && !settingsOpen()) {
    if (activeId !== 'home' && activeId !== id) activateTab('home');
    requirePin(() => activateTab(id), 'Configurações');
    return;
  }
  const prev = activeTab();
  if (prev && prev.id !== id) { pauseIfNotBg(prev); prev.lastActive = Date.now(); }
  const next = tabs.find((t) => t.id === id);
  if (next && next.type === 'service') {
    const hiddenFor = Date.now() - (next.lastActive || Date.now());
    next.lastActive = Date.now();
    const existed = !!next.view;
    ensureView(next);
    if (existed && hiddenFor > 3 * 60000) healthCheck(next);
  }
  if (findOpen) closeFind();
  if (fullscreenTab && fullscreenTab.id !== id) leaveTabFullscreen();
  activeId = id;
  layout();
  const t = activeTab();
  if (t && t.view && t.view.webContents.isCrashed()) { log('aba travada ao ativar, recarregando', t.serviceId); t.view.webContents.reload(); }
  if (t && t.view && !locked) t.view.webContents.focus();
  else if (win) win.webContents.focus();
  sendTabs();
}

function closeTab(id) {
  const idx = tabs.findIndex((t) => t.id === id);
  if (idx < 0) return;
  const t = tabs[idx];
  if (t.type === 'settings') settingsUntil = 0; // fechou as configurações: da próxima vez pede o PIN
  if (t.type === 'service') {
    closedStack.push({ serviceId: t.serviceId, url: tabUrl(t) });
    if (closedStack.length > 20) closedStack.shift();
  }
  tabs.splice(idx, 1);
  dropView(t);
  if (activeId === id) {
    let next = tabs[idx] || tabs[idx - 1];
    if (next && next.type === 'settings' && !settingsOpen()) next = null; // não pede o PIN só por fechar uma aba
    activateTab(next ? next.id : 'home');
  } else sendTabs();
}

// Fecha várias abas. Vai antes para a aba que fica: senão cada fechamento abriria (e carregaria) a vizinha.
function closeTabs(list, keepId) {
  if (list.some((t) => t.id === activeId)) activateTab(keepId);
  for (const t of list) closeTab(t.id);
}

function reopenClosed() {
  const c = closedStack.pop();
  if (c) createServiceTab(c.serviceId, c.url || undefined);
}

function cycleTab(dir) {
  // Configurações com o PIN vencido ficam de fora (senão o Ctrl+Tab parava no pedido de PIN)
  const ids = ['home', ...tabs.filter((t) => t.type !== 'settings' || t.id === activeId || settingsOpen()).map((t) => t.id)];
  const i = ids.indexOf(activeId);
  activateTab(ids[(i + dir + ids.length) % ids.length]);
}

function goToIndex(n) {
  // Ctrl+1 = início, Ctrl+2.. = abas, Ctrl+9 = última aba
  if (n === 1) return activateTab('home');
  if (n === 9) return activateTab(tabs.length ? tabs[tabs.length - 1].id : 'home');
  const t = tabs[n - 2];
  if (t) activateTab(t.id);
}

function moveTabToWindow(t, pos) {
  if (!t || t.type !== 'service') return;
  const url = tabUrl(t);
  const sid = t.serviceId;
  closeTab(t.id);
  closedStack.pop();
  openWindow(url, sid, pos ? { x: Math.round(pos.x - 120), y: Math.round(pos.y - 16) } : {});
}

// Aba arrastada e solta fora da barra de abas (ou fora da janela): vira uma janela independente
function detachTab(id, screenX, screenY) {
  const t = tabs.find((x) => x.id === id);
  if (!t || t.type !== 'service') return;
  const b = win.getBounds();
  const inside = screenX >= b.x && screenX <= b.x + b.width && screenY >= b.y && screenY <= b.y + b.height;
  const inTabBar = inside && screenY <= b.y + TAB_H + 14;
  if (inTabBar) return;
  log('aba destacada em janela', t.serviceId);
  moveTabToWindow(t, { x: screenX, y: screenY });
}

// ---------------------------------------------------------------------------
// Badges (contador de não lidas no ícone da barra de tarefas)
// ---------------------------------------------------------------------------
let lastBadgeTotal = 0;
let overlayImg = null;
function updateBadges() {
  const total = disguised ? 0 : tabs.reduce((a, t) => a + (t.badge || 0), 0);
  if (win && process.platform === 'win32') {
    if (!overlayImg) overlayImg = nativeImage.createFromPath(path.join(ASSETS, 'badge.png'));
    win.setOverlayIcon(total ? overlayImg : null, total ? `${total} não lidas` : '');
  }
  if (total > lastBadgeTotal && win && !win.isFocused() && store.get('flashTaskbar')) win.flashFrame(true);
  lastBadgeTotal = total;
}

function parseBadge(title) {
  const m = /\((\d+)\+?\)/.exec(title || '');
  return m ? parseInt(m[1], 10) : 0;
}

// ---------------------------------------------------------------------------
// Janelas extras (nova janela / mini janela flutuante)
// ---------------------------------------------------------------------------
// Bloqueado ou disfarçado: janela nova nasce escondida e aparece quando voltar ao normal
function hideIfPrivate(w) {
  if (!hiddenMode()) return;
  (disguised ? hiddenByDisguise : hiddenByLock).add(w);
  w.hide();
  w.once('ready-to-show', () => { if (hiddenMode() && !w.isDestroyed()) w.hide(); });
  if (disguised) muteForDisguise(w.webContents);
}
function openWindow(url, serviceId, opts = {}) {
  const ses = getSession(serviceId);
  const svc = getService(serviceId);
  const w = new BrowserWindow({
    width: opts.mini ? 520 : 1100,
    height: opts.mini ? 330 : 800,
    ...(Number.isFinite(opts.x) && Number.isFinite(opts.y) ? { x: opts.x, y: opts.y } : {}),
    alwaysOnTop: !!opts.mini,
    autoHideMenuBar: true,
    icon: ICON,
    title: svc ? svc.name : 'MultiSocial',
    backgroundColor: '#ffffff',
    webPreferences: { session: ses, preload: WEB_PRELOAD, contextIsolation: true, sandbox: true, spellcheck: true }
  });
  w.removeMenu();
  w.__serviceId = serviceId;
  hideIfPrivate(w);
  if (opts.mini) w.setAlwaysOnTop(true, 'floating');
  wireWebContents(w.webContents, { serviceId, win: w });
  w.loadURL(url).catch(() => {});
  return w;
}

// ---------------------------------------------------------------------------
// Ligações comuns de cada página web (abas e janelas extras)
// ---------------------------------------------------------------------------
function wireWebContents(wc, ctx) {
  const { tab } = ctx;

  wc.setWindowOpenHandler(({ url, disposition }) => {
    // arquivo criado pela própria página (PDF, imagem, relatório): abre em janela, como no navegador
    if (/^blob:https?:/i.test(url)) {
      if (!rateAllow(wc, 'popup', 3, 10000)) return { action: 'deny' };
      return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, icon: ICON, width: 900, height: 760 } };
    }
    if (!/^https?:|^about:blank/i.test(url)) {
      safeOpenExternal(url, 'window.open');
      return { action: 'deny' };
    }
    // pop-ups de login (OAuth etc.) continuam como janela filha
    if (disposition === 'new-window' && (isInternal(ctx.serviceId, url) || /^about:blank/i.test(url))) {
      if (!rateAllow(wc, 'popup', 3, 10000)) return { action: 'deny' };
      return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, icon: ICON, width: 620, height: 760 } };
    }
    if (store.get('externalLinks') !== false) {
      routeLink(url, ctx.serviceId, tab ? tab.id : undefined, disposition === 'background-tab', wc);
      return { action: 'deny' };
    }
    if (disposition === 'new-window') {
      if (!rateAllow(wc, 'popup', 3, 10000)) return { action: 'deny' };
      return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, icon: ICON, width: 620, height: 760 } };
    }
    if (!rateAllow(wc, 'open', 5, 5000)) return { action: 'deny' };
    { const o = ownerOf(unwrapLink(url), ctx.serviceId); if (o && o !== ctx.serviceId && !linksInApp(o)) { openInBrowser(url); return { action: 'deny' }; } }
    if (tab) createServiceTab(ctx.serviceId, url, { activate: disposition !== 'background-tab', afterId: tab.id });
    else openWindow(url, ctx.serviceId);
    return { action: 'deny' };
  });
  // link para fora da rede (mesma aba): outra rede do app -> nova aba no app; site externo -> navegador padrão
  const leaving = (e, url, isMainFrame) => {
    if (isMainFrame === false || !/^https?:/i.test(url)) return;
    // "Links no app" desligado para o site de destino vale também na mesma aba, mesmo quando a
    // rede atual conhece aquele domínio (ex.: Instagram abrindo facebook.com)
    // (páginas de login, como "Entrar com o Facebook", continuam na aba para o login funcionar)
    {
      const real = unwrapLink(url);
      const owner = ownerOf(real, ctx.serviceId);
      let auth = false;
      try { auth = isAuthPage(new URL(real)); } catch {}
      if (owner && owner !== ctx.serviceId && !linksInApp(owner) && !auth) {
        e.preventDefault();
        if (rateAllow(wc, 'open', 5, 5000)) openInBrowser(real); // mesmo limite anti-avalanche do routeLink
        return;
      }
    }
    if (store.get('externalLinks') === false) return;
    if (isInternal(ctx.serviceId, url)) {
      const real = unwrapLink(url);
      if (real !== url && !isInternal(ctx.serviceId, real)) { e.preventDefault(); routeLink(real, ctx.serviceId, tab ? tab.id : undefined, false, wc); }
      return;
    }
    e.preventDefault();
    routeLink(url, ctx.serviceId, tab ? tab.id : undefined, false, wc);
  };
  wc.on('will-navigate', (e) => leaving(e, e.url, e.isMainFrame));
  wc.on('will-redirect', (e) => { if (e.isMainFrame && !e.isSameDocument) leaving(e, e.url, true); });
  const pushNav = () => {
    try { wc.send('ms:nav', { back: wc.navigationHistory.canGoBack(), forward: wc.navigationHistory.canGoForward() }); } catch {}
  };
  wc.on('did-navigate', pushNav);
  wc.on('did-navigate-in-page', pushNav);
  wc.on('dom-ready', pushNav);
  wc.on('will-attach-webview', (e) => e.preventDefault());
  // um site não pode impedir de fechar a aba/janela ("Deseja sair desta página?")
  wc.on('will-prevent-unload', (e) => e.preventDefault());
  wc.on('will-navigate', (e, url) => {
    if (!/^(https?:|about:|data:text\/html|blob:https?:)/i.test(url)) {
      e.preventDefault();
      safeOpenExternal(url, 'link');
    }
  });
  wc.on('did-create-window', (child) => {
    child.removeMenu();
    child.__serviceId = ctx.serviceId;
    hideIfPrivate(child);
    wireWebContents(child.webContents, { serviceId: ctx.serviceId, win: child });
  });

  wc.on('before-input-event', (e, input) => {
    if (!locked) touchActivity();
    if (handleShortcut(input, ctx)) e.preventDefault();
  });

  wc.on('context-menu', (_e, params) => showWebContextMenu(wc, params, ctx));

  wc.on('did-fail-load', (_e, code, desc, url, isMain) => {
    if (!isMain || code === -3 || !/^https?:/i.test(url)) return; // -3 = carregamento cancelado
    if (tab) tab.url = url; // é para cá que "Tentar novamente", nova janela e a restauração devem ir
    wc.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(errorPage(url, desc))).catch(() => {});
  });

  wc.on('found-in-page', (_e, r) => send('find:result', { active: r.activeMatchOrdinal, matches: r.matches }));

  if (tab) {
    wc.on('page-title-updated', (_e, title) => {
      tab.title = title;
      tab.badge = parseBadge(title);
      sendTabs();
    });
    wc.on('page-favicon-updated', (_e, favs) => {
      // só guarda a logo se a página for da própria rede (evita a logo do Google na tela de login)
      if (favs && favs.length && isInternal(tab.serviceId, wc.getURL()) && !AUTH_HOSTS.includes((() => { try { return new URL(wc.getURL()).hostname; } catch { return ''; } })())) {
        tab.favicon = favs[0];
        const f = store.get('favicons') || {};
        if (f[tab.serviceId] !== favs[0]) { f[tab.serviceId] = favs[0]; store.set('favicons', f); sendConfig(); }
        sendTabs();
      }
    });
    wc.on('did-start-loading', () => { tab.loading = true; tab.loadStart = Date.now(); sendTabs(); });
    wc.on('did-stop-loading', () => {
      tab.loading = false;
      tab.loadStart = 0;
      tab.stuckRetries = 0;
      sendTabs();
      // ao terminar de carregar a aba visível, força um redesenho (contorno do bug de tela em branco)
      if (tab.id === activeId && !locked) { tab.shown = false; layout(); }
    });
    wc.on('did-navigate', sendTabs);
    wc.on('did-navigate-in-page', sendTabs);
    wc.on('audio-state-changed', (e) => { tab.audible = e.audible; try { wc.send('ms:audible', !!e.audible); } catch {} sendTabs(); if (!e.audible && appIdle()) idleChanged(); });
    wc.on('enter-html-full-screen', () => {
      if (tab.id !== activeId) { try { wc.executeJavaScript('document.exitFullscreen()').catch(() => {}); } catch {} return; }
      fullscreenTab = tab;
      fullscreenByPage = !win.isFullScreen(); // se já estava em tela cheia (F11), continua depois do vídeo
      if (fullscreenByPage) win.setFullScreen(true);
      layout();
    });
    wc.on('leave-html-full-screen', () => {
      if (fullscreenTab === tab) leaveTabFullscreen();
      layout();
    });
    wc.on('render-process-gone', (_e, d) => {
      if (!tab.view || tab.view.webContents !== wc) return; // página antiga, já trocada por outra
      log('página travou', tab.serviceId, d, wc.getURL());
      if (d.reason === 'clean-exit') return;
      if (fullscreenTab === tab) { leaveTabFullscreen(); layout(); }
      const now = Date.now();
      tab.crashes = (tab.crashes || []).filter((x) => now - x < 60000);
      tab.crashes.push(now);
      tab.lastCrash = d.reason;
      if (tab.crashes.length >= 3) {
        // evita ficar recarregando sem parar: mostra uma tela com o motivo
        const url = tabUrl(tab) || (getService(tab.serviceId) || {}).url;
        wc.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(crashPage(url, d))).catch(() => {});
      } else {
        setTimeout(() => { try { wc.reload(); } catch {} }, 1500);
      }
    });
    wc.on('unresponsive', () => {
      log('página não responde', tab.serviceId, wc.getURL());
      tab.unresponsiveSince = Date.now();
      setTimeout(() => {
        if (!tab.unresponsiveSince || !tab.view || tab.view.webContents !== wc) return;
        log('página continua travada: recriando a aba', tab.serviceId);
        tab.unresponsiveSince = 0;
        if (tab.id === activeId) recreateTab(tab, true);
        else { try { wc.forcefullyCrashRenderer(); } catch {} suspendTab(tab); }
      }, 5000);
    });
    wc.on('responsive', () => { tab.unresponsiveSince = 0; });
    wc.on('did-fail-load', (_e, code, desc, url, isMain) => { if (isMain && code !== -3) log('falha ao carregar', tab.serviceId, code, desc, url); });
    wc.on('zoom-changed', (_e, dir) => setZoom(wc, dir === 'in' ? 0.1 : -0.1, tab.serviceId));
  }
}

// páginas de aviso do app seguem o tema escolhido
function pageColors() {
  return store.get('theme') === 'light'
    ? { bg: 'background:#f5f6fa;color:#1d2230', muted: '#687089', btn: 'background:#0b7f71;color:#fff' }
    : { bg: 'background:#030406;color:#e8ecef', muted: '#8a929c', btn: 'background:#2ee6c5;color:#04120f' };
}
function errorPage(url, desc) {
  const u = String(url).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta http-equiv="refresh" content="15;url=${u}">
<title>Sem conexão</title><style>body{margin:0;height:100vh;display:grid;place-items:center;${pageColors().bg};font-family:"Segoe UI",sans-serif;text-align:center}
.c{max-width:440px;padding:24px}h1{font-weight:600;font-size:22px}p{color:${pageColors().muted};line-height:1.5}a{display:inline-block;margin-top:10px;padding:10px 22px;border-radius:10px;${pageColors().btn};text-decoration:none;font-weight:600}
small{display:block;margin-top:18px;color:${pageColors().muted};font-size:12px}</style></head><body><div class="c">
<div style="font-size:46px">📡</div><h1>Não foi possível carregar a página</h1>
<p>Verifique sua conexão com a internet. O MultiSocial tenta de novo sozinho a cada 15 segundos.</p>
<a href="${u}">Tentar novamente</a><small>${String(desc || '').replace(/[<>&]/g, '')}</small></div></body></html>`;
}

function crashPage(url, d) {
  const u = String(url || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>A página travou</title>
<style>body{margin:0;height:100vh;display:grid;place-items:center;${pageColors().bg};font-family:"Segoe UI",sans-serif;text-align:center}
.c{max-width:480px;padding:24px}h1{font-weight:600;font-size:22px}p{color:${pageColors().muted};line-height:1.5}a{display:inline-block;margin-top:10px;padding:10px 22px;border-radius:10px;${pageColors().btn};text-decoration:none;font-weight:600}
code{display:block;margin-top:18px;color:#ff4d5e;font-size:12px}</style></head><body><div class="c">
<div style="font-size:46px">💥</div><h1>Esta página travou várias vezes</h1>
<p>O MultiSocial parou de recarregar automaticamente para não ficar em loop. Se continuar, desative a "Aceleração por hardware" em Configurações &gt; Avançado e envie o log (Configurações &gt; Avançado &gt; Salvar log).</p>
<a href="${u}">Tentar novamente</a><code>motivo: ${String(d.reason).replace(/[<>&]/g, '')} · código: ${Number(d.exitCode) || 0}</code></div></body></html>`;
}

function setZoom(wc, delta, serviceId, reset) {
  let z = reset ? 1 : Math.min(3, Math.max(0.3, Math.round((wc.getZoomFactor() + delta) * 10) / 10));
  wc.setZoomFactor(z);
  if (serviceId) {
    const all = store.get('zoom') || {};
    all[serviceId] = z;
    store.set('zoom', all);
  }
}

// ---------------------------------------------------------------------------
// Atalhos de teclado
// ---------------------------------------------------------------------------
function handleShortcut(input, ctx = null) {
  if (input.type !== 'keyDown') return false;
  const ctrl = input.control || input.meta;
  // modo disfarce: vale em qualquer lugar do app, inclusive bloqueado
  if (store.get('disguiseOn') !== false && matchKey(input, store.get('disguiseKey') || 'ctrl+shift+h')) { setDisguise(!disguised); return true; }
  if (disguised) return true; // disfarçado: o teclado não mexe em nada por trás
  if (locked) {
    // bloqueado: só deixa digitar o PIN na tela de bloqueio
    if (ctx) return true;
    return ctrl || input.alt || /^F\d+$/.test(input.key || '');
  }
  const shift = input.shift;
  const alt = input.alt;
  const key = (input.key || '').toLowerCase();
  const code = input.code || '';
  const isMainCtx = !ctx || !!ctx.tab;
  const wc = ctx ? (ctx.tab ? (ctx.tab.view && ctx.tab.view.webContents) : (ctx.win ? ctx.win.webContents : null)) : activeWc();
  const zoomId = ctx ? (ctx.tab ? ctx.tab.serviceId : null) : ((activeTab() || {}).serviceId || null); // o zoom é salvo por rede

  // Atalhos que valem em qualquer janela web
  if (wc) {
    if ((ctrl && key === 'r' && !shift) || key === 'f5' && !ctrl) { wc.reload(); return true; }
    if ((ctrl && shift && key === 'r') || (ctrl && key === 'f5')) { wc.reloadIgnoringCache(); return true; }
    if (alt && key === 'arrowleft') { if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack(); return true; }
    if (alt && key === 'arrowright') { if (wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward(); return true; }
    if (ctrl && (key === '=' || key === '+' || code === 'NumpadAdd')) { setZoom(wc, 0.1, zoomId); return true; }
    if (ctrl && (key === '-' || code === 'NumpadSubtract')) { setZoom(wc, -0.1, zoomId); return true; }
    if (ctrl && (key === '0' || code === 'Numpad0') && !/^Digit[1-9]/.test(code)) { setZoom(wc, 0, zoomId, true); return true; }
    if (key === 'f12' || (ctrl && shift && key === 'i')) { wc.toggleDevTools(); return true; }
  }
  if (!isMainCtx) {
    if (key === 'f11' && ctx.win) { ctx.win.setFullScreen(!ctx.win.isFullScreen()); return true; }
    if (ctrl && key === 'w' && ctx.win) { ctx.win.close(); return true; }
    return false;
  }

  // Atalhos da janela principal
  const dm = /^(Digit|Numpad)([1-9])$/.exec(code);
  if (ctrl && !alt && !shift && dm) { goToIndex(parseInt(dm[2], 10)); return true; }
  if (ctrl && key === 'tab') { cycleTab(shift ? -1 : 1); return true; }
  if (ctrl && key === 'pagedown') { cycleTab(1); return true; }
  if (ctrl && key === 'pageup') { cycleTab(-1); return true; }
  if (ctrl && key === 'w' || ctrl && key === 'f4') { if (activeId !== 'home') { const id = activeId; setImmediate(() => closeTab(id)); } return true; }
  if (ctrl && shift && key === 't') { reopenClosed(); return true; }
  if (ctrl && key === 't') { activateTab('home'); send('focus-search'); return true; }
  if (ctrl && key === ',') { openSettingsTab(); return true; }
  if (ctrl && key === 'f') { if (activeWc()) openFind(); return true; }
  if (key === 'escape' && findOpen) { closeFind(); return true; }
  if (ctrl && shift && key === 'n') { const t = activeTab(); if (t && t.view) setImmediate(() => moveTabToWindow(t)); return true; }
  if (ctrl && shift && key === 'm') { const t = activeTab(); if (t && t.view) openWindow(tabUrl(t), t.serviceId, { mini: true }); return true; }
  if (ctrl && shift && key === 's') { const t = activeTab(); if (t && t.view) screenshot(t.view.webContents, t.serviceId); return true; }
  if (key === 'f11') { win.setFullScreen(!win.isFullScreen()); return true; }
  return false;
}

// ---------------------------------------------------------------------------
// Buscar na página
// ---------------------------------------------------------------------------
function openFind() {
  findOpen = true;
  layout();
  send('find:open');
  win.webContents.focus();
}
function closeFind() {
  const wc = activeWc();
  if (wc) { try { wc.stopFindInPage('clearSelection'); } catch {} }
  findOpen = false;
  send('find:close');
  layout();
  if (wc) wc.focus();
}

// ---------------------------------------------------------------------------
// Captura de tela
// ---------------------------------------------------------------------------
async function screenshot(wc, serviceId, toClipboard = false) {
  try {
    const img = await wc.capturePage();
    if (toClipboard) {
      clipboard.writeImage(img);
      notify('Captura copiada', 'A imagem da página foi copiada para a área de transferência.');
      return;
    }
    const dir = path.join(app.getPath('pictures'), 'MultiSocial');
    fs.mkdirSync(dir, { recursive: true });
    const file = uniquePath(dir, `${serviceId || 'pagina'}_${stamp()}.png`);
    fs.writeFileSync(file, img.toPNG());
    notify('Captura salva', path.basename(file), () => shell.showItemInFolder(file));
  } catch (e) {
    dialog.showErrorBox('MultiSocial', 'Não foi possível capturar a página.');
  }
}

// ---------------------------------------------------------------------------
// Scripts injetados (vídeo / imagem sob o cursor)
// ---------------------------------------------------------------------------
function probeAt(X, Y) {
  document.querySelectorAll('[data-ms-target]').forEach((e) => e.removeAttribute('data-ms-target'));
  const els = document.elementsFromPoint(X, Y);
  let v = null, img = null, bg = null;
  for (const el of els) {
    if (!v && el.tagName === 'VIDEO') v = el;
    if (!img && el.tagName === 'IMG' && (el.currentSrc || el.src)) img = el;
    if (!img && !bg) {
      const b = getComputedStyle(el).backgroundImage;
      const m = b && /url\(["']?(.*?)["']?\)/.exec(b);
      if (m && /^https?:/.test(m[1])) bg = m[1];
    }
  }
  if (!v) {
    for (const el of document.querySelectorAll('video')) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && X >= r.left && X <= r.right && Y >= r.top && Y <= r.bottom) { v = el; break; }
    }
  }
  if (v) v.setAttribute('data-ms-target', '1');
  return {
    video: v ? {
      src: v.currentSrc || v.src || '',
      loop: v.loop, controls: v.controls, muted: v.muted, paused: v.paused,
      pip: document.pictureInPictureElement === v
    } : null,
    img: img ? (img.currentSrc || img.src) : (bg || null)
  };
}

async function videoPip() {
  const v = document.querySelector('[data-ms-target]');
  if (!v) return 'novideo';
  try {
    v.disablePictureInPicture = false;
    v.removeAttribute('disablepictureinpicture');
    if (document.pictureInPictureElement === v) await document.exitPictureInPicture();
    else await v.requestPictureInPicture();
    return 'ok';
  } catch (e) { return 'erro:' + e.message; }
}

function videoToggle(prop) {
  const v = document.querySelector('[data-ms-target]');
  if (!v) return;
  if (prop === 'paused') { v.paused ? v.play() : v.pause(); return; }
  v[prop] = !v[prop];
}

function videoSpeed(rate) {
  const v = document.querySelector('[data-ms-target]');
  if (v) v.playbackRate = rate;
}

function videoRecord() {
  const v = document.querySelector('[data-ms-target]');
  if (!v) return 'novideo';
  if (window.__msRec) { window.__msRec.stop(); return 'stopped'; }
  let stream;
  try { stream = v.captureStream(); } catch (e) { return 'tainted'; }
  const mime = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
    .find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m));
  if (!mime) return 'unsupported';
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8000000 });
  const chunks = [];
  const badge = document.createElement('div');
  badge.style.cssText = 'position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#e5243b;color:#fff;font:600 13px "Segoe UI",sans-serif;padding:9px 16px;border-radius:22px;box-shadow:0 6px 18px rgba(0,0,0,.45);cursor:pointer;user-select:none';
  badge.textContent = '● Gravando vídeo — clique aqui para parar e salvar';
  badge.onclick = () => rec.stop();
  document.documentElement.appendChild(badge);
  const onEnd = () => { if (rec.state !== 'inactive') rec.stop(); };
  rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  rec.onstop = () => {
    badge.remove();
    window.__msRec = null;
    v.removeEventListener('ended', onEnd);
    const blob = new Blob(chunks, { type: 'video/webm' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'video_' + Date.now() + '.webm';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 120000);
  };
  v.addEventListener('ended', onEnd);
  v.loop = false;
  try { v.currentTime = 0; } catch (e) {}
  rec.start(1000);
  v.play().catch(() => {});
  window.__msRec = rec;
  return 'started';
}

const js = (fn, ...args) => `(${fn.toString()})(${args.map((a) => JSON.stringify(a)).join(',')})`;

async function copyImageFromUrl(wc, url, x, y) {
  try {
    const res = await wc.session.fetch(url);
    const buf = Buffer.from(await res.arrayBuffer());
    const img = nativeImage.createFromBuffer(buf);
    if (!img.isEmpty()) { clipboard.writeImage(img); return; }
  } catch {}
  try { wc.copyImageAt(x, y); } catch {}
}

// ---------------------------------------------------------------------------
// Menu do botão direito
// ---------------------------------------------------------------------------
function decodeSafe(x) { try { return decodeURIComponent(x); } catch { return x; } }
function linkTarget(url, fromId) {
  const real = unwrapLink(url);
  const owner = ownerOf(real, fromId);
  return owner && owner !== fromId ? { id: owner, url: real } : { id: fromId, url };
}
async function showWebContextMenu(wc, params, ctx) {
  const zoom = wc.getZoomFactor() || 1;
  let probe = {};
  if (params.frame === wc.mainFrame || !params.frame || params.frame.parent === null) {
    try {
      probe = (await wc.executeJavaScript(js(probeAt, params.x / zoom, params.y / zoom), true)) || {};
    } catch { probe = {}; }
  }
  const serviceId = ctx.serviceId;
  const t = [];
  const sep = () => { if (t.length && t[t.length - 1].type !== 'separator') t.push({ type: 'separator' }); };

  // Ortografia
  if (params.misspelledWord) {
    for (const s of params.dictionarySuggestions.slice(0, 5)) t.push({ label: s, click: () => wc.replaceMisspelling(s) });
    if (!params.dictionarySuggestions.length) t.push({ label: 'Sem sugestões', enabled: false });
    t.push({ label: 'Adicionar ao dicionário', click: () => wc.session.addWordToSpellCheckerDictionary(params.misspelledWord) });
    sep();
  }

  // Link
  if (params.linkURL && /^(https?|mailto):/i.test(params.linkURL)) {
    const link = params.linkURL;
    if (/^mailto:/i.test(link)) {
      const addr = decodeSafe(link.replace(/^mailto:/i, '').split('?')[0]);
      t.push({ label: 'Escrever e-mail (programa padrão)', click: () => safeOpenExternal(link, 'menu') });
      t.push({ label: 'Copiar endereço de e-mail', click: () => clipboard.writeText(addr) });
    } else {
      // link de outra rede do app (ex.: YouTube no WhatsApp) abre com o login daquela rede
      const dest = linkTarget(link, serviceId);
      if (ctx.tab) t.push({ label: 'Abrir link em nova aba', click: () => createServiceTab(dest.id, dest.url, { activate: true, afterId: ctx.tab.id }) });
      t.push({ label: 'Abrir link em nova janela', click: () => openWindow(dest.url, dest.id) });
      t.push({ label: 'Abrir link em mini janela flutuante', click: () => openWindow(dest.url, dest.id, { mini: true }) });
      t.push({ label: 'Abrir link no navegador padrão', click: () => safeOpenExternal(link, 'menu') });
      t.push({ label: 'Copiar endereço do link', click: () => clipboard.writeText(link) });
      t.push({ label: 'Salvar link como…', click: () => saveUrlAs(wc, link) });
    }
    sep();
  }

  // Imagem (o endereço vem da página: só aceita http(s), blob: e data:image)
  const okMedia = (u) => typeof u === 'string' && /^(https?:|blob:|data:image\/)/i.test(u);
  let imgUrl = (params.mediaType === 'image' && params.srcURL) ? params.srcURL : probe.img;
  if (!okMedia(imgUrl)) imgUrl = null;
  if (probe.video && !okMedia(probe.video.src)) probe.video.src = '';
  if (imgUrl && !probe.video) {
    if (ctx.tab) t.push({ label: 'Abrir imagem em nova aba', click: () => createServiceTab(serviceId, imgUrl, { afterId: ctx.tab.id }) });
    t.push({ label: 'Salvar imagem como…', click: () => saveUrlAs(wc, imgUrl) });
    t.push({ label: 'Salvar imagem (rápido)', click: () => { pendingQuick.add(imgUrl); wc.downloadURL(imgUrl); } });
    t.push({ label: 'Copiar imagem', click: () => copyImageFromUrl(wc, imgUrl, params.x, params.y) });
    t.push({ label: 'Copiar endereço da imagem', click: () => clipboard.writeText(imgUrl) });
    sep();
  }

  // Vídeo / áudio
  const v = probe.video;
  if (v || params.mediaType === 'video' || params.mediaType === 'audio') {
    const src = (v && v.src) || params.srcURL || '';
    const direct = /^https?:/i.test(src);
    if (v) {
      t.push({
        label: v.pip ? 'Sair do Picture-in-Picture' : 'Picture-in-Picture (PiP)',
        click: async () => {
          const r = await wc.executeJavaScript(js(videoPip), true).catch(() => 'erro');
          if (r !== 'ok') dialog.showMessageBox(ctx.win || win, { type: 'info', message: 'Este site não permitiu abrir o vídeo em Picture-in-Picture.' });
        }
      });
      t.push({ label: v.paused ? 'Reproduzir' : 'Pausar', click: () => wc.executeJavaScript(js(videoToggle, 'paused'), true) });
      t.push({ label: 'Repetir (loop)', type: 'checkbox', checked: !!v.loop, click: () => wc.executeJavaScript(js(videoToggle, 'loop'), true) });
      t.push({ label: 'Mostrar controles', type: 'checkbox', checked: !!v.controls, click: () => wc.executeJavaScript(js(videoToggle, 'controls'), true) });
      t.push({ label: 'Mudo', type: 'checkbox', checked: !!v.muted, click: () => wc.executeJavaScript(js(videoToggle, 'muted'), true) });
      t.push({
        label: 'Velocidade',
        submenu: [0.5, 0.75, 1, 1.25, 1.5, 2].map((r) => ({ label: r === 1 ? 'Normal' : `${r}x`, click: () => wc.executeJavaScript(js(videoSpeed, r), true) }))
      });
    }
    if (direct) {
      t.push({ label: 'Salvar vídeo como…', click: () => saveUrlAs(wc, src) });
      t.push({ label: 'Copiar endereço do vídeo', click: () => clipboard.writeText(src) });
    }
    if (v) {
      t.push({
        label: direct ? 'Gravar vídeo (tempo real)' : 'Salvar vídeo (gravar em tempo real)',
        click: async () => {
          const r = await wc.executeJavaScript(js(videoRecord), true).catch(() => 'erro');
          if (r === 'tainted' || r === 'erro' || r === 'unsupported') {
            dialog.showMessageBox(ctx.win || win, {
              type: 'warning',
              message: 'Não foi possível gravar este vídeo.',
              detail: 'O site protege este vídeo contra captura. Tente "Salvar vídeo como…" quando a opção aparecer.'
            });
          } else if (r === 'started') {
            notify('Gravando vídeo', 'O vídeo foi reiniciado e está sendo gravado. Ele será salvo ao terminar, ou clique no aviso vermelho para parar.');
          }
        }
      });
    }
    sep();
  }

  // Texto selecionado
  if (params.selectionText && !params.isEditable) {
    const s = params.selectionText.trim();
    t.push({ label: 'Copiar', role: 'copy' });
    t.push({
      label: `Pesquisar no Google: "${s.length > 28 ? s.slice(0, 28) + '…' : s}"`,
      click: () => shell.openExternal('https://www.google.com/search?q=' + encodeURIComponent(s))
    });
    if (/^https?:\/\/\S+$/.test(s)) t.push({ label: 'Abrir endereço selecionado', click: () => { const d = linkTarget(s, serviceId); if (ctx.tab) createServiceTab(d.id, d.url, { afterId: ctx.tab.id }); else openWindow(d.url, d.id); } });
    sep();
  }

  // Campo editável
  if (params.isEditable) {
    const f = params.editFlags;
    t.push({ label: 'Desfazer', role: 'undo', enabled: f.canUndo });
    t.push({ label: 'Refazer', role: 'redo', enabled: f.canRedo });
    sep();
    t.push({ label: 'Recortar', role: 'cut', enabled: f.canCut });
    t.push({ label: 'Copiar', role: 'copy', enabled: f.canCopy });
    t.push({ label: 'Colar', role: 'paste', enabled: f.canPaste });
    t.push({ label: 'Colar sem formatação', role: 'pasteAndMatchStyle', enabled: f.canPaste });
    t.push({ label: 'Selecionar tudo', role: 'selectAll', enabled: f.canSelectAll });
    sep();
  }

  // Página
  const nav = wc.navigationHistory;
  t.push({ label: 'Voltar', accelerator: 'Alt+Left', enabled: nav.canGoBack(), click: () => nav.goBack() });
  t.push({ label: 'Avançar', accelerator: 'Alt+Right', enabled: nav.canGoForward(), click: () => nav.goForward() });
  t.push({ label: 'Recarregar', accelerator: 'Ctrl+R', click: () => wc.reload() });
  sep();
  if (ctx.tab) {
    t.push({ label: 'Abrir esta aba em nova janela', accelerator: 'Ctrl+Shift+N', click: () => moveTabToWindow(ctx.tab) });
  } else if (ctx.win && getService(serviceId)) {
    t.push({
      label: 'Voltar para o MultiSocial (como aba)', click: () => {
        const u = wc.getURL();
        createServiceTab(serviceId, /^https?:/i.test(u) ? u : undefined, { activate: true });
        showMain();
        ctx.win.close();
      }
    });
  }
  t.push({ label: 'Mini janela flutuante (sempre no topo)', accelerator: 'Ctrl+Shift+M', click: () => openWindow(ctx.tab ? tabUrl(ctx.tab) : wc.getURL(), serviceId, { mini: true }) });
  t.push({ label: 'Silenciar página', type: 'checkbox', checked: wc.isAudioMuted(), click: () => { wc.setAudioMuted(!wc.isAudioMuted()); if (ctx.tab) { ctx.tab.muted = wc.isAudioMuted(); sendTabs(); } } });
  t.push({
    label: 'Captura de tela',
    submenu: [
      { label: 'Salvar em Imagens\\MultiSocial', accelerator: 'Ctrl+Shift+S', click: () => screenshot(wc, serviceId) },
      { label: 'Copiar para a área de transferência', click: () => screenshot(wc, serviceId, true) }
    ]
  });
  t.push({
    label: `Zoom (${Math.round(zoom * 100)}%)`,
    submenu: [
      { label: 'Aumentar', accelerator: 'Ctrl+=', click: () => setZoom(wc, 0.1, ctx.tab ? serviceId : null) },
      { label: 'Diminuir', accelerator: 'Ctrl+-', click: () => setZoom(wc, -0.1, ctx.tab ? serviceId : null) },
      { label: 'Restaurar (100%)', accelerator: 'Ctrl+0', click: () => setZoom(wc, 0, ctx.tab ? serviceId : null, true) }
    ]
  });
  t.push({ label: 'Copiar endereço da página', click: () => clipboard.writeText(ctx.tab ? tabUrl(ctx.tab) : wc.getURL()) });
  t.push({ label: 'Abrir página no navegador padrão', enabled: /^https?:/i.test(wc.getURL()), click: () => safeOpenExternal(wc.getURL(), 'menu') });
  sep();
  t.push({ label: 'Inspecionar elemento', accelerator: 'F12', click: () => wc.inspectElement(params.x, params.y) });

  Menu.buildFromTemplate(t).popup({ window: ctx.win || win });
}

// ---------------------------------------------------------------------------
// Menus nativos usados pela interface (aba / ícone do início)
// ---------------------------------------------------------------------------
function tabMenu(id) {
  const t = tabs.find((x) => x.id === id);
  if (!t) return;
  if (t.type === 'settings') {
    Menu.buildFromTemplate([{ label: 'Fechar', click: () => closeTab(id) }]).popup({ window: win });
    return;
  }
  // aba suspensa: abrir o menu não carrega a página (só as ações que precisam dela)
  const wc = t.view ? t.view.webContents : null;
  const svc = getService(t.serviceId);
  const mem = wc ? memoryOf(wc) : 0;
  Menu.buildFromTemplate([
    { label: !wc ? 'Suspensa (sem gastar memória)' : mem ? `Memória: ${mem} MB` : 'Memória: —', enabled: false },
    { type: 'separator' },
    { label: 'Recarregar', enabled: !!wc, click: () => { if (t.view) t.view.webContents.reload(); } },
    { label: 'Recriar aba (corrige página travada/em branco)', click: () => recreateTab(t) },
    ...(store.get('adblock') === true ? [{ label: 'Bloquear anúncios nesta rede', type: 'checkbox', checked: adblockWanted(t.serviceId), click: (mi) => requirePin(() => setAdblockForService(t.serviceId, mi.checked), 'Bloqueador de anúncios') }] : []),
    { label: 'Duplicar aba', click: () => createServiceTab(t.serviceId, tabUrl(t), { afterId: t.id }) },
    { label: 'Voltar ao início da rede', click: () => { t.url = svc.url; if (t.view) t.view.webContents.loadURL(svc.url).catch(() => {}); activateTab(t.id); } },
    { type: 'separator' },
    { label: 'Abrir em nova janela', click: () => moveTabToWindow(t) },
    { label: 'Mini janela flutuante (sempre no topo)', click: () => openWindow(tabUrl(t), t.serviceId, { mini: true }) },
    { label: 'Continuar reproduzindo em segundo plano', type: 'checkbox', checked: bgAllowed(t.serviceId), click: (mi) => setBgPlay(t.serviceId, mi.checked) },
    { label: 'Sempre ativa (não suspender para economizar RAM)', type: 'checkbox', checked: keepAlive(t.serviceId), click: (mi) => { store.set('alive', { ...(store.get('alive') || {}), [t.serviceId]: mi.checked }); sendConfig(); } },
    { label: 'Modo celular', type: 'checkbox', checked: isMobile(t.serviceId), click: () => toggleMobile(t.serviceId) },
    { label: t.muted ? 'Reativar som da aba' : 'Silenciar aba', click: () => { t.muted = !t.muted; if (t.view) t.view.webContents.setAudioMuted(t.muted); sendTabs(); } },
    { type: 'separator' },
    { label: `Sair da conta (${svc ? svc.name : ''})`, click: () => requirePin(() => logout(t.serviceId), 'Sair da conta') },
    { type: 'separator' },
    { label: 'Fechar', accelerator: 'Ctrl+W', click: () => closeTab(id) },
    { label: 'Fechar outras abas', enabled: tabs.length > 1, click: () => closeTabs(tabs.filter((x) => x.id !== id), id) },
    { label: 'Fechar abas à direita', enabled: tabs.findIndex((x) => x.id === id) < tabs.length - 1, click: () => closeTabs(tabs.slice(tabs.findIndex((x) => x.id === id) + 1), id) },
    { label: 'Reabrir aba fechada', accelerator: 'Ctrl+Shift+T', enabled: closedStack.length > 0, click: reopenClosed }
  ]).popup({ window: win });
}

const DOCK_MAX = 7; // o mesmo limite de arrastar para o dock (ui/app.js)
function homeMenu(serviceId) {
  const svc = getService(serviceId);
  if (!svc) return;
  const dock = store.get('dock') || [];
  const inDock = dock.includes(serviceId);
  const isCustom = serviceId.startsWith('custom-');
  Menu.buildFromTemplate([
    { label: 'Abrir', click: () => openService(serviceId) },
    { label: 'Abrir em nova aba', click: () => openService(serviceId, { newTab: true }) },
    { label: 'Abrir em nova janela', click: () => openWindow(svc.url, serviceId) },
    { label: 'Abrir em mini janela flutuante', click: () => openWindow(svc.url, serviceId, { mini: true }) },
    { type: 'separator' },
    { label: 'Continuar reproduzindo em segundo plano', type: 'checkbox', checked: bgAllowed(serviceId), click: (mi) => setBgPlay(serviceId, mi.checked) },
    ...(store.get('adblock') === true ? [{ label: 'Bloquear anúncios nesta rede', type: 'checkbox', checked: adblockWanted(serviceId), click: (mi) => requirePin(() => setAdblockForService(serviceId, mi.checked), 'Bloqueador de anúncios') }] : []),
    {
      label: inDock ? 'Remover do dock' : dock.length >= DOCK_MAX ? `Fixar no dock (cheio: máximo ${DOCK_MAX})` : 'Fixar no dock', enabled: inDock || dock.length < DOCK_MAX, click: () => {
        const d = (store.get('dock') || []).filter((x) => x !== serviceId);
        if (!inDock) d.push(serviceId);
        store.set('dock', d.slice(0, DOCK_MAX));
        sendConfig();
      }
    },
    {
      label: 'Ocultar do início', click: () => {
        const h = new Set(store.get('hidden') || []);
        h.add(serviceId);
        store.set('hidden', [...h]);
        sendConfig();
      }
    },
    ...(isCustom ? [{ label: 'Excluir site personalizado', click: () => requirePin(() => removeCustom(serviceId), 'Excluir site') }] : []),
    { type: 'separator' },
    { label: 'Sair da conta', click: () => requirePin(() => logout(serviceId), 'Sair da conta') }
  ]).popup({ window: win });
}

// Apaga TUDO de uma rede: cookies, logins, armazenamento local, IndexedDB, cache, service workers,
// e depois apaga a pasta do disco (sem passar pela Lixeira).
async function wipeService(serviceId) {
  const svc = getService(serviceId);
  const oldName = partitionName(serviceId);
  const oldSes = session.fromPartition(`persist:${oldName}`);
  // fecha janelas extras dessa rede
  for (const w of BrowserWindow.getAllWindows()) if (w !== win && w.__serviceId === serviceId) { try { w.destroy(); } catch {} }
  // fecha as páginas das abas dessa rede (as abas continuam na barra)
  const affected = tabs.filter((x) => x.serviceId === serviceId);
  for (const t of affected) {
    t.url = svc ? svc.url : t.url;
    t.badge = 0;
    t.favicon = '';
    dropView(t);
  }
  try { await oldSes.clearStorageData(); } catch {}
  try { await oldSes.clearCache(); } catch {}
  try { await oldSes.clearAuthCache(); } catch {}
  try { await oldSes.clearCodeCaches({}); } catch {}
  try { await oldSes.clearHostResolverCache(); } catch {}
  try { for (const w of await oldSes.listWordsInSpellCheckerDictionary()) oldSes.removeWordFromSpellCheckerDictionary(w); } catch {}
  try { await oldSes.cookies.flushStore(); } catch {}
  // próxima geração = pasta nova e vazia
  const gen = { ...(store.get('gen') || {}) };
  gen[serviceId] = (gen[serviceId] || 0) + 1;
  store.set('gen', gen);
  // tenta apagar a pasta agora; o que estiver em uso é apagado na próxima abertura do app
  // a sessão antiga ainda pode gravar arquivos vazios ao fechar o app: apaga de novo na próxima abertura
  wipeDir(path.join(PARTITIONS_DIR, oldName));
  store.set('pendingWipe', [...new Set([...(store.get('pendingWipe') || []), oldName])]);
  // remove dados ligados à rede guardados nas configurações
  for (const k of ['favicons', 'perms', 'zoom']) {
    const o = { ...(store.get(k) || {}) };
    delete o[serviceId];
    store.set(k, o);
  }
  store.saveNow();
  // reabre as abas já com a sessão nova (deslogada)
  for (const t of affected) if (t.id === activeId) ensureView(t);
  layout();
  sendTabs();
  sendConfig();
  log('dados da rede apagados', serviceId);
}

async function logout(serviceId) {
  const svc = getService(serviceId);
  const r = await dialog.showMessageBox(win, {
    type: 'warning',
    title: 'Sair da conta',
    message: `Sair da conta do ${svc ? svc.name : serviceId}?`,
    detail: 'Todos os dados desta rede (login, cookies, mensagens em cache, armazenamento local e cache) serão apagados permanentemente deste computador, sem passar pela Lixeira.',
    buttons: ['Sair da conta', 'Cancelar'],
    defaultId: 1,
    cancelId: 1,
    noLink: true
  });
  if (r.response !== 0) return;
  await wipeService(serviceId);
}

// Exclui um site personalizado junto com o login e os dados dele (antes ficavam esquecidos no disco)
async function removeCustom(serviceId) {
  const svc = getService(serviceId);
  if (!svc || !serviceId.startsWith('custom-')) return;
  const r = await dialog.showMessageBox(win, {
    type: 'warning', title: 'Excluir site', message: `Excluir ${svc.name}?`,
    detail: 'O site sai do app e o login e os dados dele são apagados deste computador.',
    buttons: ['Excluir', 'Cancelar'], defaultId: 1, cancelId: 1, noLink: true
  });
  if (r.response !== 0) return;
  for (const t of tabs.filter((x) => x.serviceId === serviceId)) closeTab(t.id);
  await wipeService(serviceId);
  for (let i = closedStack.length - 1; i >= 0; i--) if (closedStack[i].serviceId === serviceId) closedStack.splice(i, 1);
  store.set('custom', (store.get('custom') || []).filter((c) => c.id !== serviceId));
  for (const k of ['dock', 'hidden', 'order']) store.set(k, (store.get(k) || []).filter((x) => x !== serviceId));
  for (const k of ['alive', 'bgPlay', 'mobile', 'linksInApp', 'adblockOff', 'iconBest', 'icons', 'favicons', 'perms', 'zoom', 'gen']) {
    const o = { ...(store.get(k) || {}) };
    delete o[serviceId];
    store.set(k, o);
  }
  adSessions.delete(serviceId);
  store.saveNow();
  sendConfig();
  sendTabs();
}

// ---------------------------------------------------------------------------
// Logo de sites personalizados
// ---------------------------------------------------------------------------
async function fetchSiteIcon(url) {
  try {
    const res = await net.fetch(url, { headers: { 'User-Agent': UA } });
    const base = res.url || url;
    const html = (await res.text()).slice(0, 400000);
    let best = null;
    let bestScore = -1;
    for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
      const tag = m[0];
      const rel = (/\brel\s*=\s*["']?([^"'>]+)/i.exec(tag) || [])[1] || '';
      if (!/icon/i.test(rel) || /mask-icon/i.test(rel)) continue;
      const href = (/\bhref\s*=\s*["']?([^"'\s>]+)/i.exec(tag) || [])[1];
      if (!href) continue;
      const size = parseInt((/\bsizes\s*=\s*["']?(\d+)/i.exec(tag) || [])[1] || '0', 10);
      let score = size || (/apple-touch/i.test(rel) ? 180 : 32);
      if (/\.svg(\?|$)/i.test(href)) score = Math.max(score, 150);
      if (score > 512) score = 100; // ícones gigantes costumam ser imagens de compartilhamento
      if (score > bestScore) {
        bestScore = score;
        try { best = new URL(href.replace(/&amp;/g, '&'), base).href; } catch {}
      }
    }
    return best || new URL('/favicon.ico', base).href;
  } catch {
    try { return new URL('/favicon.ico', url).href; } catch { return ''; }
  }
}

async function fetchSiteIconChecked(url, serviceId) {
  try {
    const res = await net.fetch(url, { headers: { 'User-Agent': UA } });
    if (!isInternal(serviceId, res.url || url) || AUTH_HOSTS.includes(new URL(res.url || url).hostname)) return '';
  } catch { return ''; }
  return fetchSiteIcon(url);
}

async function fillCustomIcon(id) {
  const c = (store.get('custom') || []).find((x) => x.id === id);
  if (!c) return;
  const icon = await fetchSiteIcon(c.url);
  if (!icon) return;
  store.set('custom', (store.get('custom') || []).map((x) => (x.id === id ? { ...x, icon } : x)));
  sendConfig();
  sendTabs();
}

// ---------------------------------------------------------------------------
// Atualizações (GitHub Releases)
// ---------------------------------------------------------------------------
function cmpVer(a, b) {
  const pa = String(a).split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1;
  }
  return 0;
}

let updateBusy = false;
// A verificação automática só mostra o aviso com você usando o app: antes ela trazia a janela para
// a frente do que você estivesse fazendo, até com o app bloqueado, disfarçado ou minimizado.
let updateWaiting = false;
function attentionOk() { return !!win && !win.isDestroyed() && !hiddenMode() && win.isVisible() && !win.isMinimized() && win.isFocused(); }
function checkLateUpdate() {
  if (!updateWaiting) return;
  setTimeout(() => { if (updateWaiting && attentionOk()) { updateWaiting = false; checkForUpdates(false); } }, 1500);
}
async function checkForUpdates(manual = false) {
  if (updateBusy) return;
  updateBusy = true;
  send('update:status', 'checking');
  try {
    const res = await net.fetch(`https://api.github.com/repos/${UPDATE_REPO}/releases/latest`, {
      headers: { 'User-Agent': 'MultiSocial-Updater', Accept: 'application/vnd.github+json' }
    });
    if (res.status === 404) {
      if (manual) dialog.showMessageBox(win, { type: 'info', message: 'Nenhuma versão publicada ainda.', detail: `Você está na versão ${app.getVersion()}.` });
      return;
    }
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const rel = await res.json();
    const latest = String(rel.tag_name || '').replace(/^v/i, '');
    store.set('lastUpdateCheck', Date.now());
    if (!latest || cmpVer(latest, app.getVersion()) <= 0) {
      if (manual) dialog.showMessageBox(win, { type: 'info', message: 'O MultiSocial está atualizado.', detail: `Você já está na versão mais recente (${app.getVersion()}).` });
      return;
    }
    if (!manual && store.get('skipVersion') === latest) return;
    if (!manual && !attentionOk()) { updateWaiting = true; log('atualização disponível: aviso esperando o app ser usado', latest); return; }
    updateWaiting = false;

    const portable = isPortableMode && !!portableExePath();
    const assets = rel.assets || [];
    const asset = portable
      ? assets.find((a) => /portable.*\.exe$/i.test(a.name))
      : assets.find((a) => /setup.*\.exe$/i.test(a.name));
    const canInstall = !!asset && app.isPackaged && process.platform === 'win32';
    const notes = String(rel.body || '').trim().slice(0, 900) || 'Sem notas de versão.';
    const buttons = canInstall
      ? ['Atualizar agora', 'Ver no GitHub', 'Depois', 'Pular esta versão']
      : ['Ver no GitHub', 'Depois', 'Pular esta versão'];
    showMain();
    const r = await dialog.showMessageBox(win, {
      type: 'info',
      title: 'Atualização disponível',
      message: `MultiSocial ${latest} está disponível!`,
      detail: `Você está na versão ${app.getVersion()}.\n\nNovidades:\n${notes}`,
      buttons,
      defaultId: 0,
      cancelId: buttons.indexOf('Depois'),
      noLink: true
    });
    const choice = buttons[r.response];
    if (choice === 'Atualizar agora') await installUpdate(asset, portable);
    else if (choice === 'Ver no GitHub') shell.openExternal(rel.html_url || `https://github.com/${UPDATE_REPO}/releases/latest`);
    else if (choice === 'Pular esta versão') store.set('skipVersion', latest);
  } catch (e) {
    if (manual) dialog.showMessageBox(win, { type: 'error', message: 'Não foi possível verificar atualizações.', detail: String(e.message || e) });
  } finally {
    updateBusy = false;
    send('update:status', 'idle');
  }
}

// em scripts .cmd, um % no caminho (pasta "100%") seria lido como variável
const batEsc = (x) => String(x).replace(/%/g, '%%');
async function installUpdate(asset, portable) {
  if (!/^https:\/\/github\.com\/Buno-o\/MultiSocial\/releases\/download\//i.test(asset.browser_download_url || '')) {
    dialog.showMessageBox(win, { type: 'error', message: 'Endereço de atualização inválido.' });
    return;
  }
  const dir = path.join(app.getPath('temp'), 'MultiSocial-update');
  fs.mkdirSync(dir, { recursive: true });
  // nome de arquivo só com caracteres seguros (vai para um script .cmd)
  const safeName = /^[A-Za-z0-9._-]+\.exe$/.test(asset.name || '') ? asset.name : 'MultiSocial-update.exe';
  const file = path.join(dir, safeName);
  send('update:status', 'downloading');
  try {
    const res = await net.fetch(asset.browser_download_url, { headers: { 'User-Agent': 'MultiSocial-Updater' } });
    if (!res.ok || !res.body) throw new Error('HTTP ' + res.status);
    const total = asset.size || parseInt(res.headers.get('content-length') || '0', 10);
    const reader = res.body.getReader();
    const sha = crypto.createHash('sha256');
    const out = await fsp.open(file, 'w');
    let got = 0;
    let pct = -1;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const b = Buffer.from(value);
        got += b.length;
        sha.update(b);
        await out.writeFile(b);
        const p = total ? Math.floor((got / total) * 100) : -1;
        if (p !== pct) { pct = p; win.setProgressBar(got / total); send('update:progress', got / total); }
      }
      await out.sync();
    } finally { await out.close().catch(() => {}); reader.cancel().catch(() => {}); }
    win.setProgressBar(-1);
    if (total && fs.statSync(file).size !== total) throw new Error('Download incompleto.');
    // confere o SHA-256 informado pelo GitHub para o arquivo da Release
    const m = /^sha256:([a-f0-9]{64})$/i.exec(String(asset.digest || ''));
    if (m) {
      const h = sha.digest('hex');
      if (h.toLowerCase() !== m[1].toLowerCase()) { try { fs.unlinkSync(file); } catch {} throw new Error('O arquivo baixado não confere com o da Release (SHA-256 diferente). Atualização cancelada.'); }
      log('atualização: SHA-256 conferido');
    } else {
      log('atualização: GitHub não informou SHA-256 para conferir');
    }
  } catch (e) {
    win.setProgressBar(-1);
    dialog.showMessageBox(win, { type: 'error', message: 'Falha ao baixar a atualização.', detail: String(e.message || e) });
    return;
  }

  if (portable) {
    // troca o .exe portátil depois que o app fechar e abre a nova versão
    const target = portableExePath();
    const script = path.join(dir, 'atualizar.cmd');
    fs.writeFileSync(script, [
      '@echo off',
      'chcp 65001 >nul',
      `set "NEW=${batEsc(file)}"`,
      `set "OLD=${batEsc(target)}"`,
      'set /a n=0',
      ':loop',
      'set /a n+=1',
      'if %n% gtr 90 goto fail',
      'timeout /t 1 /nobreak >nul',
      'move /y "%NEW%" "%OLD%" >nul 2>&1 || goto loop',
      'start "" "%OLD%"',
      'goto end',
      ':fail',
      'start "" "%NEW%"',
      ':end',
      'del "%~f0"'
    ].join('\r\n'), 'utf8');
    spawn('cmd.exe', ['/c', script], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } else {
    // o instalador fecharia à força o guardião se ele ainda estivesse trancando o cofre: espera terminar
    const script = path.join(dir, 'instalar.cmd');
    fs.writeFileSync(script, [
      '@echo off', 'chcp 65001 >nul',
      `set "P=${process.pid}"`, `set "L=${batEsc(SEAL_LOCK)}"`,
      'set /a n=0', ':w', 'set /a n+=1',
      'tasklist /FI "PID eq %P%" 2>nul | find "%P%" >nul && if %n% lss 60 (timeout /t 1 /nobreak >nul & goto w)',
      'set /a n=0', ':s', 'set /a n+=1',
      'if exist "%L%" if %n% lss 120 (timeout /t 1 /nobreak >nul & goto s)',
      `start "" "${batEsc(file)}"`, 'del "%~f0"'
    ].join('\r\n'), 'utf8');
    spawn('cmd.exe', ['/c', script], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  }
  quitApp();
}

// ---------------------------------------------------------------------------
// Memória
// ---------------------------------------------------------------------------
function memoryOf(wc) {
  try {
    const pid = wc.getOSProcessId();
    const m = app.getAppMetrics().find((x) => x.pid === pid);
    return m ? Math.round(m.memory.workingSetSize / 1024) : 0;
  } catch { return 0; }
}
// Mede memória e processador de cada parte do app. O uso de processador do Electron é a média
// desde a leitura anterior, então mede duas vezes com 3 s de intervalo.
async function memoryReport() {
  app.getAppMetrics();
  await new Promise((r) => setTimeout(r, 3000));
  const metrics = app.getAppMetrics();
  // % de um núcleo -> % do processador inteiro (como no Gerenciador de Tarefas)
  const cores = Math.max(1, os.cpus().length);
  const cpuOf = (m) => (m ? (m.cpu.percentCPUUsage || 0) / cores : 0);
  const byPid = new Map(metrics.map((m) => [m.pid, m]));
  const pidOf = (wc) => { try { return wc.getOSProcessId(); } catch { return 0; } };
  const total = Math.round(metrics.reduce((a, m) => a + (m.memory.workingSetSize || 0), 0) / 1024);
  const totalCpu = metrics.reduce((a, m) => a + cpuOf(m), 0);
  const perTab = tabs.filter((t) => t.type === 'service').map((t) => {
    const m = t.view ? byPid.get(pidOf(t.view.webContents)) : null;
    return {
      name: (getService(t.serviceId) || {}).name || t.serviceId,
      mb: m ? Math.round(m.memory.workingSetSize / 1024) : 0,
      cpu: cpuOf(m),
      frozen: frozenTabs.has(t.id),
      suspended: !t.view
    };
  });
  const sum = (f) => metrics.filter(f).reduce((a, m) => a + cpuOf(m), 0);
  const ui = win ? pidOf(win.webContents) : 0;
  const system = [
    { name: 'Interface', cpu: cpuOf(byPid.get(ui)) },
    { name: 'Principal', cpu: sum((m) => m.type === 'Browser') },
    { name: 'Vídeo (GPU)', cpu: sum((m) => m.type === 'GPU') },
    { name: 'Som', cpu: sum((m) => /audio/i.test(m.serviceName || m.name || '')) },
    { name: 'Rede', cpu: sum((m) => /network/i.test(m.serviceName || m.name || '')) }
  ];
  log('uso:', JSON.stringify({ total, cpu: totalCpu.toFixed(2), system, perTab: perTab.map((t) => [t.name, t.mb, t.cpu.toFixed(2), t.frozen]) }));
  return { total, cpu: totalCpu, system, perTab };
}

// ---------------------------------------------------------------------------
// Economia de processador em segundo plano
// ---------------------------------------------------------------------------
// Uma aba escondida já roda devagar (o navegador limita os timers), mas cada site continua
// acordando para checar coisas, e o som ligado em silêncio roda sem parar. Com o app
// minimizado ou bloqueado, as redes que não são mensageiros são "congeladas" (o navegador
// pausa a página inteira, como faz com abas de fundo no celular); ao voltar, descongelam.
const frozenTabs = new Set();
let idleTimer = null;
function appIdle() {
  return !!(win && !win.isDestroyed() && (locked || win.isMinimized() || !win.isVisible()));
}
function canFreeze(t) {
  if (t.type !== 'service' || !t.view || keepAlive(t.serviceId) || t.audible || transferring(t)) return false;
  try { if (t.view.webContents.isCurrentlyAudible()) return false; } catch {}
  return true;
}
async function setTabFrozenNow(t, on) {
  const wc = t.view && t.view.webContents;
  if (!wc || wc.isDestroyed()) { frozenTabs.delete(t.id); return; }
  const d = wc.debugger;
  // rede com "2º plano" (YouTube, Twitch, Kick…) tocando algo, mesmo sem som, ou qualquer rede no
  // meio de uma chamada: não congela
  if (on) {
    const live = bgAllowed(t.serviceId) ? 'true' : '(m.srcObject && m.srcObject.active)';
    let playing = false;
    let timer = null;
    try {
      playing = await Promise.race([
        wc.executeJavaScript(`[...document.querySelectorAll('video,audio')].some((m) => !m.paused && !m.ended && !!${live})`, true).catch(() => false),
        new Promise((r) => { timer = setTimeout(() => r(true), 1500); })
      ]);
    } catch {}
    clearTimeout(timer);
    if (playing) { t.frozenWant = false; return; }
  }
  try {
    if (!d.isAttached()) { d.attach('1.3'); t.dbgOwn = true; }
    await d.sendCommand('Page.setWebLifecycleState', { state: on ? 'frozen' : 'active' });
    if (on) frozenTabs.add(t.id);
    else frozenTabs.delete(t.id);
  } catch (e) {
    frozenTabs.delete(t.id);
    t.frozenWant = false;
    if (on) log('não consegui congelar', t.serviceId, String(e && e.message || e));
  }
  // só solta o depurador se fomos nós que o pegamos (DevTools aberto continua funcionando)
  if (!frozenTabs.has(t.id) && t.dbgOwn) { t.dbgOwn = false; try { if (d.isAttached()) d.detach(); } catch {} }
}
// uma operação por aba de cada vez: congelar/descongelar em sequência, sempre para o estado mais recente
function setTabFrozen(t, on) {
  t.frozenWant = on;
  t.freezeChain = (t.freezeChain || Promise.resolve()).then(() => (t.frozenWant === on ? setTabFrozenNow(t, on) : null)).catch(() => {});
  return t.freezeChain;
}
function applyIdle() {
  clearTimeout(idleTimer);
  const idle = appIdle() && store.get('bgFreeze') !== false;
  const jobs = [];
  for (const t of tabs) {
    // aba suspensa (página fechada): esquece o estado, senão a página nova nunca mais congela
    if (!t.view) { frozenTabs.delete(t.id); t.frozenWant = undefined; t.dbgOwn = false; continue; }
    const want = idle && canFreeze(t);
    const cur = t.frozenWant === undefined ? frozenTabs.has(t.id) : t.frozenWant;
    if (want !== cur) jobs.push(setTabFrozen(t, want));
  }
  // envio em andamento: congela essa rede quando terminar
  if (idle && tabs.some((t) => t.view && !keepAlive(t.serviceId) && transferring(t))) idleTimer = setTimeout(applyIdle, 20000);
  if (jobs.length) Promise.all(jobs).then(() => log(idle ? 'redes congeladas' : 'redes descongeladas', frozenTabs.size));
}
// ao ficar em segundo plano espera 30 s (um minimizar rápido não congela nada); ao voltar, na hora
function idleChanged() {
  clearTimeout(idleTimer);
  if (appIdle()) idleTimer = setTimeout(applyIdle, 30000);
  else applyIdle();
}
async function unfreezeTab(t) { if (t && (frozenTabs.has(t.id) || t.frozenWant)) await setTabFrozen(t, false); }

// ---------------------------------------------------------------------------
// Bloqueio por PIN
// ---------------------------------------------------------------------------
let locked = false;
let pinFails = 0;
let pinBlockedUntil = 0;
const hiddenByLock = new Set();
function hasPin() { return !!store.get('pinHash'); }
// app escondido de propósito (bloqueado ou disfarçado): nada pode aparecer na tela
function hiddenMode() { return locked || disguised; }
// páginas das abas e das janelas soltas
function allPages() {
  const s = new Set(tabs.filter((t) => t.view).map((t) => t.view.webContents));
  for (const w of BrowserWindow.getAllWindows()) if (w !== win) s.add(w.webContents);
  return [...s].filter((wc) => !wc.isDestroyed());
}
// fecha o que fica fora da janela principal: ferramentas de desenvolvedor e vídeo flutuante (PiP)
function closeFloating() {
  const pip = 'document.pictureInPictureElement && document.exitPictureInPicture(); window.documentPictureInPicture && documentPictureInPicture.window && documentPictureInPicture.window.close(); 0';
  for (const wc of [...allPages(), win.webContents]) {
    try { if (wc.isDevToolsOpened()) wc.closeDevTools(); } catch {}
    if (wc === win.webContents) continue;
    try { for (const f of wc.mainFrame.framesInSubtree) f.executeJavaScript(pip).catch(() => {}); } catch {}
  }
}
const PIN_N = 1 << 17; // scrypt "caro": ~0,3 s por tentativa (dificulta adivinhar o PIN copiando o config)
function hashPin(pin, salt, N) {
  const n = N || 16384;
  return crypto.scryptSync(String(pin), Buffer.from(salt, 'hex'), 32, { N: n, r: 8, p: 1, maxmem: 256 * n * 8 }).toString('hex');
}
function checkPin(pin) {
  if (!hasPin()) return true;
  const N = store.get('pinN') || 16384;
  const a = Buffer.from(hashPin(pin, store.get('pinSalt'), N), 'hex');
  const b = Buffer.from(store.get('pinHash'), 'hex');
  const ok = a.length === b.length && crypto.timingSafeEqual(a, b);
  if (ok && N < PIN_N) { // PIN antigo: refaz o hash com o custo novo
    const salt = crypto.randomBytes(16).toString('hex');
    store.set('pinSalt', salt); store.set('pinHash', hashPin(pin, salt, PIN_N)); store.set('pinN', PIN_N);
  }
  return ok;
}
function lockApp() {
  if (!hasPin()) { showPinPrompt('pin:create'); return; }
  if (locked) return;
  locked = true;
  settingsUntil = 0;
  pinAskActions = []; // o pedido de PIN some com o bloqueio: o que estava esperando não roda depois
  if (findOpen) closeFind();
  for (const w of BrowserWindow.getAllWindows()) {
    if (w !== win && w.isVisible()) { hiddenByLock.add(w); w.hide(); }
  }
  closeFloating();
  pauseIfNotBg(activeTab()); // como ao minimizar: só continua tocando quem está marcado como "2º plano"
  layout();
  send('lock', true);
  focusPinField();
  idleChanged();
  log('app bloqueado');
}
// ---- PINs errados seguidos: contador que sobrevive a fechar o app e reiniciar o PC.
// Com 15 erros seguidos (opção ligada por padrão) o app apaga tudo e volta como recém-instalado.
const PIN_WIPE_LIMIT = 15;
function pinFailed() {
  const now = Date.now();
  pinFails++;
  if (pinFails >= 5) pinBlockedUntil = now + Math.min(300, 30 * (pinFails - 4)) * 1000;
  const n = (Number(store.get('pinFailCount')) || 0) + 1;
  store.set('pinFailCount', n);
  store.saveNow();
  log('PIN errado', n, 'seguidos');
  send('pin:fails', n);
  if (store.get('wipeAfterFails') !== false && n >= PIN_WIPE_LIMIT) {
    log(`${PIN_WIPE_LIMIT} PINs errados seguidos: apagando tudo`);
    setTimeout(() => wipeAndExit(false), 300);
  }
  return n;
}
function pinSucceeded() {
  pinFails = 0;
  if (Number(store.get('pinFailCount'))) { store.set('pinFailCount', 0); store.saveNow(); send('pin:fails', 0); }
}

// confere o PIN com o mesmo limite de tentativas do desbloqueio (vale para qualquer lugar que peça o PIN)
function checkPinLimited(pin) {
  const now = Date.now();
  if (now < pinBlockedUntil) return { ok: false, error: `Muitas tentativas. Aguarde ${Math.ceil((pinBlockedUntil - now) / 1000)}s.` };
  if (!checkPin(pin)) return { ok: false, fails: pinFailed(), error: 'PIN incorreto.' };
  pinSucceeded();
  return { ok: true };
}

let unlocking = false;
async function unlockApp(pin) {
  const now = Date.now();
  if (now < pinBlockedUntil) return { ok: false, wait: Math.ceil((pinBlockedUntil - now) / 1000) };
  if (unlocking) return { ok: false, busy: true };
  if (!checkPin(pin)) {
    const fails = pinFailed();
    return { ok: false, fails, wait: pinBlockedUntil > now ? Math.ceil((pinBlockedUntil - now) / 1000) : 0 };
  }
  pinSucceeded();
  // cofre fechado: abre os dados das redes com a chave liberada pelo PIN
  if (vaultOn() && !vaultKey) {
    const key = unwrapVaultKey(pin);
    if (!key) { log('cofre: chave não abriu com o PIN'); return { ok: false, error: 'Não foi possível abrir o cofre.' }; }
    unlocking = true;
    clearTimeout(leftoverTimer);
    send('lock:status', 'Abrindo seus dados…');
    try {
      await waitSealHelper();
      const r = await vault.openAll(PARTITIONS_DIR, VAULT_DIR, key, log);
      if (r.busy) {
        const why = r.busy === 'ENOSPC' || r.busy === 'EDQUOT' ? 'O disco está cheio: libere espaço' : 'Um arquivo está em uso por outro programa (antivírus?): espere um pouco';
        return { ok: false, error: `${why} e tente de novo. Nada foi perdido.` };
      }
      if (r.failed.length) {
        const names = r.failed.map((n) => (getService(n.replace(/^ms-/, '').replace(/-g\d+$/, '')) || {}).name || n);
        dialog.showMessageBox(win, { type: 'warning', message: 'Alguns dados não puderam ser abertos.', detail: `Estas redes vão começar deslogadas: ${names.join(', ')}.` });
      }
    } finally { unlocking = false; send('lock:status', ''); }
    vaultKey = key;
    writeVaultCheck();
    startGuardian();
    startSessions();
  }
  locked = false;
  // acabou de digitar o PIN: se estava nas configurações, continuam liberadas
  if (activeTab() && activeTab().type === 'settings') settingsUntil = Date.now() + SETTINGS_GRACE;
  idleChanged();
  touchActivity();
  for (const w of hiddenByLock) if (!w.isDestroyed()) { if (disguised) hiddenByDisguise.add(w); else w.showInactive(); }
  hiddenByLock.clear();
  layout();
  send('lock', false);
  const wc = activeWc();
  if (wc) wc.focus();
  checkLateUpdate();
  return { ok: true };
}
// ---- Configurações protegidas pelo PIN
// O PIN é obrigatório (criado na primeira abertura). O bloqueio automático continua opcional, mas
// entrar nas Configurações (onde ficam as mudanças e o backup) sempre pede o PIN. Depois de
// digitado, vale por 10 minutos sem mexer nas configurações (ou até bloquear/fechar a aba).
const SETTINGS_GRACE = 10 * 60000;
let settingsUntil = 0;
let pinAskActions = []; // o que fazer depois do PIN certo (ex.: abrir as configurações)
function settingsOpen() { return !locked && hasPin() && Date.now() < settingsUntil; }
function touchSettings() { if (settingsOpen()) settingsUntil = Date.now() + SETTINGS_GRACE; }
// A janela do PIN é da interface; a página da aba ativa fica por cima dela e a esconderia.
// Por isso, com uma rede aberta, volta para o início antes de pedir.
function showPinPrompt(ch, reason) {
  const t = activeTab();
  if (t && t.view && !locked) activateTab('home');
  showMain();
  send(ch, reason);
}
function requirePin(action, reason) {
  if (!hasPin()) { pinAskActions = []; showPinPrompt('pin:create'); return false; }
  if (settingsOpen()) { touchSettings(); if (action) action(); return true; }
  if (action && pinAskActions.length < 10) pinAskActions.push(action);
  showPinPrompt('pin:ask', reason || '');
  return false;
}
function confirmPin(pin) {
  const now = Date.now();
  if (now < pinBlockedUntil) return { ok: false, wait: Math.ceil((pinBlockedUntil - now) / 1000) };
  if (!checkPin(pin)) {
    const fails = pinFailed();
    return { ok: false, fails, wait: pinBlockedUntil > now ? Math.ceil((pinBlockedUntil - now) / 1000) : 0 };
  }
  pinSucceeded();
  settingsUntil = now + SETTINGS_GRACE;
  const list = pinAskActions;
  pinAskActions = [];
  for (const a of list) setImmediate(() => { try { a(); } catch (e) { log('ação após PIN falhou', String(e)); } });
  return { ok: true };
}

function setPin(current, next) {
  if (next === null && !(current && current.__internal)) return { ok: false, error: 'O PIN é obrigatório e não pode ser removido (só trocado).' };
  if (hasPin()) {
    // mesmo limite de tentativas do desbloqueio (senão daria para adivinhar o PIN por aqui)
    const now = Date.now();
    if (now < pinBlockedUntil) return { ok: false, error: `Muitas tentativas. Aguarde ${Math.ceil((pinBlockedUntil - now) / 1000)}s.` };
    if (!checkPin(current)) {
      const fails = pinFailed();
      return { ok: false, fails, error: 'PIN atual incorreto.' };
    }
    pinSucceeded();
  }
  if (next === null) {
    if (vaultOn()) disableVault(); // sem PIN não há cofre (os dados já estão abertos agora)
    store.set('pinHash', ''); store.set('pinSalt', ''); store.set('pinN', 0);
    sendConfig();
    return { ok: true };
  }
  if (!/^\d{4,8}$/.test(String(next))) return { ok: false, error: 'O PIN deve ter de 4 a 8 números.' };
  if (vaultOn() && !vaultKey) return { ok: false, error: 'Desbloqueie o app antes de trocar o PIN.' };
  const salt = crypto.randomBytes(16).toString('hex');
  store.set('pinSalt', salt);
  store.set('pinHash', hashPin(next, salt, PIN_N));
  store.set('pinN', PIN_N);
  if (vaultOn()) store.set('vault', wrapVaultKey(vaultKey, next)); // o cofre passa a abrir com o PIN novo
  store.saveNow();
  sendConfig();
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Cofre: dados das redes criptografados com o PIN enquanto o app está fechado
// ---------------------------------------------------------------------------
const vault = require('./vault');
const VAULT_DIR = path.join(app.getPath('userData'), 'Vault');
const SEAL_LOCK = path.join(VAULT_DIR, 'selando.lock');
let vaultKey = null;      // chave do cofre (só na memória, depois do PIN)
let sealStarted = false;
let noSeal = false;       // reset/remoção em andamento
function vaultOn() { const v = store.get('vault'); return !!(v && v.data && hasPin()); }
function wrapVaultKey(key, pin) {
  const salt = crypto.randomBytes(16);
  const kek = crypto.scryptSync(String(pin), salt, 32, { N: PIN_N, r: 8, p: 1, maxmem: 256 * PIN_N * 8 });
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', kek, iv);
  const data = Buffer.concat([c.update(key), c.final()]);
  return { salt: salt.toString('hex'), N: PIN_N, iv: iv.toString('hex'), tag: c.getAuthTag().toString('hex'), data: data.toString('hex') };
}
function unwrapVaultKey(pin) {
  try {
    const v = store.get('vault');
    const N = v.N || PIN_N;
    const kek = crypto.scryptSync(String(pin), Buffer.from(v.salt, 'hex'), 32, { N, r: 8, p: 1, maxmem: 256 * N * 8 });
    const d = crypto.createDecipheriv('aes-256-gcm', kek, Buffer.from(v.iv, 'hex'));
    d.setAuthTag(Buffer.from(v.tag, 'hex'));
    const key = Buffer.concat([d.update(Buffer.from(v.data, 'hex')), d.final()]);
    return key.length === 32 ? key : null;
  } catch { return null; }
}
function writeVaultCheck() {
  try {
    fs.mkdirSync(VAULT_DIR, { recursive: true });
    fs.writeFileSync(path.join(VAULT_DIR, 'chave.check'), vault.checkValue(vaultKey));
    fs.writeFileSync(path.join(VAULT_DIR, 'publica.key'), vault.publicKeyOf(vaultKey)); // só tranca, não abre
  } catch (e) { log('cofre: não consegui gravar os arquivos de controle', String(e)); }
}
function pidAlive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }
// se o app foi reaberto logo depois de fechar, espera o auxiliar terminar de selar
async function waitSealHelper() {
  for (let i = 0; i < 300; i++) {
    let pid = 0;
    try { pid = parseInt(fs.readFileSync(SEAL_LOCK, 'utf8'), 10); } catch { return; }
    if (!pid || !pidAlive(pid)) { try { fs.rmSync(SEAL_LOCK, { force: true }); } catch {} return; }
    await new Promise((r) => setTimeout(r, 300));
  }
}
function enableVault(pin) {
  if (!hasPin()) return { ok: false, error: 'Defina um PIN primeiro.' };
  const c = checkPinLimited(pin);
  if (!c.ok) return c;
  if (vaultOn()) return { ok: true };
  vaultKey = crypto.randomBytes(32);
  store.set('vault', wrapVaultKey(vaultKey, pin));
  store.saveNow();
  writeVaultCheck();
  try { vault.markOpen(VAULT_DIR); } catch (e) { log('cofre: estado não gravado', String(e)); }
  startGuardian();
  log('cofre ativado');
  sendConfig();
  return { ok: true };
}
function disableVault() {
  stopGuardian();
  store.set('vault', null);
  vaultKey = null;
  try { vault.clearState(VAULT_DIR); } catch {}
  for (const f of ['chave.check', 'publica.key']) { try { fs.rmSync(path.join(VAULT_DIR, f), { force: true }); } catch {} }
  store.saveNow();
  log('cofre desativado');
}
// Ao fechar: abre o auxiliar que espera o app sair e sela as pastas (a chave vai pela entrada
// padrão do processo, nunca para o disco).
function startSealHelper(extra, input) {
  // nunca pelo .exe portátil baixado: ele só descompacta e abre outro processo, e a chave não chegaria lá
  const target = app.isPackaged ? launchTarget() : process.execPath;
  const exe = target === process.env.PORTABLE_EXECUTABLE_FILE ? process.execPath : target;
  const args = [
    ...(app.isPackaged ? [] : [app.getAppPath()]),
    ...(process.argv.includes('--no-sandbox') ? ['--no-sandbox'] : []),
    '--ms-vault-seal', ...extra, `--dir=${app.getPath('userData')}`
  ];
  const child = spawn(exe, args, { detached: true, stdio: [input === undefined ? 'ignore' : 'pipe', 'ignore', 'ignore'], windowsHide: true });
  child.on('error', (e) => log('auxiliar do cofre falhou', String(e)));
  if (child.stdin) child.stdin.on('error', () => {});
  child.unref();
  return child;
}
// Guardião: auxiliar que abre junto com o cofre e fica parado. Quando o app fecha, trava ou o Windows
// desliga, ele tranca os dados (ver vault-helper.js).
let guardian = null;
let guardianRetry = null;
function startGuardian(attempt = 0) {
  clearTimeout(guardianRetry);
  if (guardian || quitting || noSeal || !vaultOn() || !vaultKey) return;
  // portátil logo depois de atualizar: espera a cópia rápida ficar pronta (o guardião roda de lá)
  if (app.isPackaged && process.env.PORTABLE_EXECUTABLE_FILE && !runningFromFastCopy && !fastCopyReady() && attempt < 12) {
    guardianRetry = setTimeout(() => startGuardian(attempt + 1), 5000);
    return;
  }
  try {
    writeVaultCheck();
    try { fs.rmSync(path.join(VAULT_DIR, 'desligando'), { force: true }); } catch {}
    const child = startSealHelper(['--guarda', `--ppid=${process.pid}`], true);
    child.stdin.write(vaultKey.toString('hex') + '\n');
    guardian = child;
    child.on('exit', (code) => {
      if (guardian !== child) return;
      guardian = null;
      if (quitting) return;
      log('guardião do cofre fechou', code);
      if (attempt < 20) guardianRetry = setTimeout(() => startGuardian(attempt + 12), 10000);
    });
  } catch (e) { log('guardião do cofre não abriu', String(e)); }
}
function stopGuardian() {
  clearTimeout(guardianRetry);
  const g = guardian;
  guardian = null;
  if (!g) return;
  try { g.stdin.end('cancelar\n'); } catch {}
  try { g.kill(); } catch {} // parado, não está trancando nada: pode encerrar na hora
}
function sealOnExit() {
  if (noSeal) { stopGuardian(); return false; }
  if (sealStarted || !vaultOn() || !vaultKey) return false;
  sealStarted = true;
  try {
    if (guardian && guardian.pid) {
      fs.writeFileSync(SEAL_LOCK, String(guardian.pid));
      guardian.stdin.end(); // ele percebe também se o app cair sem passar por aqui
    } else {
      writeVaultCheck();
      const child = startSealHelper([`--ppid=${process.pid}`], true);
      child.stdin.end(vaultKey.toString('hex'));
      if (child.pid) fs.writeFileSync(SEAL_LOCK, String(child.pid));
    }
    log('cofre: selando ao fechar');
    return true;
  } catch (e) { log('cofre: não consegui selar', String(e)); return false; }
}
// O Windows está desligando, reiniciando ou saindo da conta. O Electron não avisa pelo fechamento
// normal nesse caso, então os dados ficavam destrancados no disco. Aqui o app pede ao Windows para
// esperar, grava o que falta e fecha na hora; o guardião assume e segura até trancar tudo.
let sessionEnding = false;
function onSessionEnd(e) {
  if (sessionEnding) { e.preventDefault(); return; }
  const withVault = vaultOn() && !!vaultKey && !noSeal;
  quitting = true;
  saveTabs();
  store.saveNow();
  if (!withVault) return;
  sessionEnding = true;
  e.preventDefault();
  // O Windows pergunta aos dois quase ao mesmo tempo e espera por quem responder primeiro. Tem que
  // ser o guardião: se fosse o app, o Windows desligaria assim que ele fechasse, com o guardião no
  // meio do trabalho. Então o app só responde depois dele (no máximo 1,5 s).
  if (guardian && !process.env.MS_NOWAIT) {
    const flag = path.join(VAULT_DIR, 'desligando');
    const nap = new Int32Array(new SharedArrayBuffer(4));
    for (let i = 0; i < 75 && !fs.existsSync(flag); i++) Atomics.wait(nap, 0, 0, 20);
    Atomics.wait(nap, 0, 0, 80);
  }
  try { win.setTitle('MultiSocial: trancando seus dados (alguns segundos)'); } catch {}
  log('o Windows está desligando: trancando os dados');
  // grava no disco o que as páginas ainda tinham só na memória
  for (const t of tabs) { try { const ses = t.view && t.view.webContents.session; if (ses) { ses.flushStorageData(); ses.cookies.flushStore().catch(() => {}); } } catch {} }
  setTimeout(() => { sealOnExit(); app.exit(0); }, 400);
}
// Dados que ficaram destrancados na última vez (faltou luz, o Windows forçou o fechamento). Se o PIN
// não for digitado logo, tranca assim mesmo: a chave pública só serve para trancar.
let leftoverTimer = null;
function sealLeftovers(delay = 45000) {
  if (!vaultOn() || vaultKey || !vault.hasOpen(PARTITIONS_DIR) || !fs.existsSync(path.join(VAULT_DIR, 'publica.key'))) return;
  log('cofre: há dados destrancados da última vez');
  clearTimeout(leftoverTimer);
  leftoverTimer = setTimeout(async () => {
    await waitSealHelper();
    if (vaultKey || unlocking || quitting || noSeal || !vault.hasOpen(PARTITIONS_DIR)) return;
    try { const c = startSealHelper(['--sobras']); if (c.pid) fs.writeFileSync(SEAL_LOCK, String(c.pid)); log('cofre: trancando as sobras sem o PIN'); } catch (e) { log('cofre: não consegui trancar as sobras', String(e)); }
  }, delay);
}
function exitApp(code = 0) {
  quitting = true;
  saveTabs();
  store.saveNow();
  sealOnExit();
  app.exit(code);
}

// ---------------------------------------------------------------------------
// Começar do zero / remover do PC
// ---------------------------------------------------------------------------
// Apaga tudo depois que o app fecha (com o app aberto os arquivos ficam em uso): um script
// espera o MultiSocial sair, apaga a pasta e, no reset, abre o app de novo, como recém-instalado.
function ourShortcuts() {
  if (process.platform !== 'win32') return [];
  const dirs = [
    path.join(app.getPath('appData'), 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar'),
    path.join(app.getPath('appData'), 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'StartMenu'),
    path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    app.getPath('desktop')
  ];
  const out = [];
  for (const dir of dirs) {
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.lnk')); } catch { continue; }
    for (const f of files) {
      const lnk = path.join(dir, f);
      try {
        const cur = shell.readShortcutLink(lnk);
        if (cur.appUserModelId === 'com.buno.multisocial' || /multisocial/i.test(path.basename(String(cur.target || '')))) out.push(lnk);
      } catch {}
    }
  }
  return out;
}
function wipeAndExit(remove) {
  const userData = app.getPath('userData');
  if (app.isPackaged && !/multisocial/i.test(userData)) { log('reset recusado: pasta inesperada', userData); return; }
  noSeal = true;
  stopGuardian();
  quitting = true;
  for (const t of [...tabs]) { try { closeTab(t.id); } catch {} }
  store.freeze();
  const fastRoot = FAST_DIR ? path.dirname(FAST_DIR) : '';
  if (remove) {
    try { app.setLoginItemSettings({ openAtLogin: false }); } catch {}
    for (const lnk of ourShortcuts()) { try { fs.rmSync(lnk, { force: true }); } catch {} }
  }
  if (process.platform === 'win32') {
    const portable = portableExePath();
    const uninstaller = !isPortableMode ? path.join(path.dirname(process.execPath), 'Uninstall MultiSocial.exe') : '';
    const lines = [
      '@echo off', 'chcp 65001 >nul',
      `set "P=${process.pid}"`, `set "D=${batEsc(userData)}"`,
      ':w', 'tasklist /FI "PID eq %P%" 2>nul | find "%P%" >nul && (timeout /t 1 /nobreak >nul & goto w)',
      'set /a n=0', ':r', 'set /a n+=1', 'rmdir /s /q "%D%" >nul 2>&1',
      'if exist "%D%" if %n% lss 30 (timeout /t 1 /nobreak >nul & goto r)'
    ];
    if (remove) {
      if (fastRoot) lines.push(`set "F=${batEsc(fastRoot)}"`, 'set /a n=0', ':f', 'set /a n+=1', 'rmdir /s /q "%F%" >nul 2>&1', 'if exist "%F%" if %n% lss 30 (timeout /t 1 /nobreak >nul & goto f)');
      if (portable) lines.push(`set "X=${batEsc(portable)}"`, 'set /a n=0', ':x', 'set /a n+=1', 'del /f /q "%X%" >nul 2>&1', 'if exist "%X%" if %n% lss 30 (timeout /t 1 /nobreak >nul & goto x)');
      if (uninstaller && fs.existsSync(uninstaller)) lines.push(`start "" /wait "${batEsc(uninstaller)}" /S`);
    } else {
      lines.push(`start "" "${batEsc(launchTarget())}"`);
    }
    lines.push('del "%~f0"');
    const script = path.join(app.getPath('temp'), `multisocial-${remove ? 'remover' : 'zerar'}-${process.pid}.cmd`);
    fs.writeFileSync(script, lines.join('\r\n'), 'utf8');
    spawn('cmd.exe', ['/c', script], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } else {
    const sh = `while kill -0 ${process.pid} 2>/dev/null; do sleep 0.3; done; rm -rf "${userData}"` + (remove && fastRoot ? `; rm -rf "${fastRoot}"` : '');
    spawn('sh', ['-c', sh], { detached: true, stdio: 'ignore' }).unref();
  }
  log(remove ? 'removendo o MultiSocial do PC' : 'começando do zero');
  app.exit(0);
}
async function confirmReset(fromLock) {
  const r = await dialog.showMessageBox(win, {
    type: 'warning',
    message: fromLock ? 'Sair de todas as contas e começar do zero?' : 'Sair de TODAS as contas e apagar todos os dados?',
    detail: 'Serão apagados permanentemente deste computador (sem passar pela Lixeira): os logins e dados de todas as redes, '
      + 'configurações, sites personalizados, o PIN e o cofre.\n\nOs arquivos que você baixou não são apagados. '
      + 'O app reinicia como recém-instalado.',
    buttons: ['Apagar tudo', 'Cancelar'], defaultId: 1, cancelId: 1, noLink: true
  });
  if (r.response === 0) wipeAndExit(false);
}
async function confirmRemove() {
  const r = await dialog.showMessageBox(win, {
    type: 'warning', message: 'Remover o MultiSocial deste computador?',
    detail: 'Apaga o app, todos os logins e dados, configurações, atalhos e o ícone fixado na barra de tarefas'
      + (isPortableMode ? ', inclusive o MultiSocial-Portable.exe' : '') + '.\n\nOs arquivos que você baixou não são apagados.',
    buttons: ['Remover', 'Cancelar'], defaultId: 1, cancelId: 1, noLink: true
  });
  if (r.response === 0) wipeAndExit(true);
}

// ---------------------------------------------------------------------------
// Configurações
// ---------------------------------------------------------------------------
function publicConfig() {
  const c = { ...store.all() };
  delete c.lastTabs;
  delete c.windowBounds;
  delete c.pinHash;
  delete c.pinSalt;
  delete c.pinN;
  delete c.vault;
  c.vaultOn = vaultOn();
  c.pinFailCount = Number(store.get('pinFailCount')) || 0;
  c.pinFailLimit = PIN_WIPE_LIMIT;
  c.disguiseImage = !!store.get('disguiseImage');
  c.adblockStatus = adblockStarted ? adblock.status() : null;
  c.configEncrypted = store.encrypted();
  c.hasPin = hasPin();
  c.resolvedDownloadDir = downloadDir();
  return c;
}
function sendConfig() {
  send('config', { config: publicConfig(), services: allServices() });
}

function applyStartup() {
  if (process.platform !== 'win32' && process.platform !== 'darwin') return;
  const exe = launchTarget();
  try {
    app.setLoginItemSettings({
      openAtLogin: !!store.get('startWithWindows'),
      path: exe,
      args: ['--minimized']
    });
  } catch {}
}

function applyTheme() {
  const th = THEMES[store.get('theme')] || THEMES.dark;
  try { win.setTitleBarOverlay({ color: th.bar, symbolColor: th.symbol, height: TAB_H }); } catch {}
  win.setBackgroundColor(th.bg);
}

const FREE_KEYS = new Set(['dock', 'order', 'theme']); // arrastar ícones no início e a chave claro/escuro não pedem PIN
async function setConfig(key, value, fromUi) {
  if (fromUi && !FREE_KEYS.has(key)) {
    if (!settingsOpen()) { requirePin(() => setConfig(key, value), 'Configurações'); return; }
    touchSettings();
  }
  const allowed = ['confirmClose', 'restoreTabs', 'startWithWindows', 'startMinimized', 'notifications', 'flashTaskbar',
    'askDownload', 'hidden', 'dock', 'theme', 'iconSize', 'hwAccel', 'autoUpdateCheck', 'disablePasskeys', 'bgPlay',
    'order', 'mediaBar', 'micMode', 'micDriverProcessing', 'externalLinks', 'suspendMinutes', 'lazyTabs', 'alive', 'lockOnStart', 'lockOnHide', 'autoLockMinutes', 'hideNotifWhenLocked', 'notifNoText', 'spellLang', 'bgFreeze', 'audioSaver', 'linksInApp', 'adblock', 'wipeAfterFails', 'disguiseOn', 'disguiseKey'];
  if (!allowed.includes(key)) return;
  if (key === 'theme' && !Object.keys(THEMES).includes(value)) return;
  if (key === 'spellLang' && !['pt', 'pt-en', 'off'].includes(value)) return;
  if ((key === 'adblock' || key === 'notifNoText') && typeof value !== 'boolean') return;
  if ((key === 'wipeAfterFails' || key === 'disguiseOn') && typeof value !== 'boolean') return;
  if (key === 'disguiseKey' && !DISGUISE_KEYS.includes(value)) return;
  if (key === 'linksInApp') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    // guarda só "desligado" para redes que existem
    const ids = new Set(allServices().map((x) => x.id));
    const clean = {};
    for (const [k, v] of Object.entries(value)) if (v === false && ids.has(k)) clean[k] = false;
    value = clean;
  }
  store.set(key, value);
  if (key === 'spellLang') applySpellAll();
  if (key === 'notifNoText') {
    // vale na hora, sem recarregar as páginas (abas e janelas soltas)
    const wcs = new Set(tabs.filter((t) => t.view).map((t) => t.view.webContents));
    for (const w of BrowserWindow.getAllWindows()) if (w !== win) wcs.add(w.webContents);
    for (const wc of wcs) { try { wc.send('ms:notif-no-text', value); } catch {} }
  }
  if (key === 'bgFreeze' || key === 'alive') applyIdle();
  if (key === 'adblock') { applyAdblockAll(); for (const t of tabs.filter((x) => x.view)) { try { t.view.webContents.reload(); } catch {} } }
  if (key === 'startWithWindows') applyStartup();
  if (key === 'theme') applyTheme();
  if (key === 'hwAccel' || key === 'micDriverProcessing') {
    const r = await dialog.showMessageBox(win, {
      type: 'info', message: 'Reiniciar o MultiSocial para aplicar?', buttons: ['Reiniciar agora', 'Depois'], defaultId: 0, noLink: true
    });
    if (r.response === 0) { relaunchApp(); exitApp(0); }
  }
  sendConfig();
}

// ---------------------------------------------------------------------------
// IPC com a interface
// ---------------------------------------------------------------------------
function registerIpc() {
  // Bloqueado: a interface só pode desbloquear e abrir o navegador padrão
  const LOCK_ALLOWED = new Set(['ui:init', 'ui:unlock', 'ui:open-browser', 'ui:activity', 'ui:icon-chosen', 'ui:lock', 'ui:reset-all', 'ui:disguise-off']);
  const SETTINGS_CH = new Set(['ui:clear-all', 'ui:uninstall', 'ui:vault', 'ui:reset-perms', 'ui:open-logs', 'ui:pick-download-dir',
    'ui:add-custom', 'ui:logout', 'ui:backup-export', 'ui:backup-import', 'ui:adblock-update', 'ui:disguise-image']);
  const _on = ipcMain.on.bind(ipcMain);
  const _handle = ipcMain.handle.bind(ipcMain);
  // Segurança: mensagens "ui:" só valem vindas da interface do app (index.html local);
  // mensagens "web:" só de páginas das redes abertas pelo app.
  const fromUi = (e) => {
    try { return win && e.sender === win.webContents && /^file:/.test(e.senderFrame ? e.senderFrame.url : win.webContents.getURL()); } catch { return false; }
  };
  const fromWeb = (e) => !!tabByWc(e.sender) || BrowserWindow.getAllWindows().some((w) => w !== win && w.webContents === e.sender);
  const trusted = (ch, e) => (ch.startsWith('ui:') ? fromUi(e) : ch.startsWith('web:') ? fromWeb(e) : true);
  const guard = (ch, e, retry) => {
    if (!trusted(ch, e)) { log('bloqueado: mensagem IPC de origem não confiável', ch); return true; }
    if (locked && ch.startsWith('ui:') && !LOCK_ALLOWED.has(ch)) return true;
    // ações das Configurações: só com as configurações liberadas pelo PIN
    if (SETTINGS_CH.has(ch)) {
      // PIN vencido: pede e, com o PIN certo, conclui o que a pessoa tinha clicado (os "invoke" a
      // própria interface repete, porque ela espera a resposta)
      if (!settingsOpen()) { log('pedindo PIN para', ch); requirePin(retry || null, 'Configurações'); return true; }
      touchSettings();
    }
    return false;
  };
  const on = (ch, fn) => _on(ch, (e, ...a) => (guard(ch, e, () => fn(e, ...a)) ? (ch === 'web:flags' ? (e.returnValue = {}) : undefined) : fn(e, ...a)));
  const handle = (ch, fn) => _handle(ch, (e, ...a) => (guard(ch, e) ? null : fn(e, ...a)));
  ipcMain.on = on;
  ipcMain.handle = handle;
  try { registerIpcInner(); } finally { ipcMain.on = _on; ipcMain.handle = _handle; }
  _on('ui:activity', (e) => {
    if (locked || !fromUi(e)) return;
    touchActivity();
    const at = activeTab();
    if (at && at.type === 'settings') touchSettings();
  });
  _on('web:activity', (e) => { if (!locked && fromWeb(e)) touchActivity(); });
}
function registerIpcInner() {
  ipcMain.handle('ui:init', () => ({
    locked,
    disguise: disguised ? { on: true, image: store.get('disguiseImage') || '' } : null,
    config: publicConfig(),
    services: allServices(),
    tabs: { active: activeId, tabs: tabs.map(tabInfo) },
    version: app.getVersion()
  }));
  ipcMain.on('ui:open-service', (_e, id, opts) => openService(id, opts || {}));
  ipcMain.on('ui:activate', (_e, id) => activateTab(id));
  ipcMain.on('ui:close-tab', (_e, id) => closeTab(id));
  ipcMain.on('ui:reorder', (_e, ids) => {
    const map = new Map(tabs.map((t) => [t.id, t]));
    if (!Array.isArray(ids) || new Set(ids).size !== ids.length) return; // ids repetidos derrubariam abas
    const next = ids.map((i) => map.get(i)).filter(Boolean);
    if (next.length === tabs.length) { tabs = next; sendTabs(); }
  });
  ipcMain.on('ui:tab-menu', (_e, id) => tabMenu(id));
  ipcMain.on('ui:home-menu', (_e, id) => homeMenu(id));
  ipcMain.on('ui:downloads-menu', () => downloadsMenu());
  ipcMain.on('ui:open-settings', () => openSettingsTab());
  ipcMain.on('ui:nav', (_e, action) => {
    const wc = activeWc();
    if (!wc) return;
    if (action === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
    if (action === 'forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
    if (action === 'reload') wc.reload();
  });
  ipcMain.handle('ui:set-config', (_e, key, value) => setConfig(key, value, true));
  ipcMain.handle('ui:pick-download-dir', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Pasta de downloads', defaultPath: downloadDir(), properties: ['openDirectory', 'createDirectory'] });
    if (!r.canceled && r.filePaths[0]) { store.set('downloadDir', r.filePaths[0]); sendConfig(); }
  });
  ipcMain.on('ui:icon-chosen', (_e, id, url) => {
    if (!getService(id) || !/^https:\/\//i.test(String(url))) return;
    store.set('iconBest', { ...(store.get('iconBest') || {}), [id]: String(url) });
    sendTabs();
  });
  ipcMain.on('ui:detach-tab', (_e, id, x, y) => detachTab(id, x, y));
  ipcMain.on('ui:open-browser', () => openBrowserNewTab());
  ipcMain.on('ui:toggle-mobile', () => { const t = activeTab(); if (t && t.type === 'service') toggleMobile(t.serviceId); });
  ipcMain.on('ui:lock', () => lockApp());
  ipcMain.handle('ui:unlock', (_e, pin) => unlockApp(pin));
  ipcMain.handle('ui:set-pin', (_e, current, next) => {
    if (next === null) return { ok: false, error: 'O PIN é obrigatório e não pode ser removido (só trocado).' };
    return setPin(current, next);
  });
  ipcMain.handle('ui:pin-confirm', (_e, pin) => confirmPin(pin));
  ipcMain.handle('ui:disguise-image', (_e, clear) => chooseDisguiseImage(!!clear));
  ipcMain.on('ui:disguise-off', () => setDisguise(false));
  ipcMain.on('ui:disguise-test', () => setDisguise(true));
  // pergunta da primeira abertura (só vale enquanto ainda não foi respondida; depois, só nas Configurações)
  ipcMain.on('ui:adblock-choice', (_e, on) => {
    if (store.get('adblock') !== null && store.get('adblock') !== undefined) return;
    store.set('adblock', !!on);
    applyAdblockAll();
    if (on) startAdblock();
    sendConfig();
  });
  ipcMain.handle('ui:adblock-update', async () => {
    if (store.get('adblock') !== true) return { ok: false, error: 'O bloqueador está desligado.' }; // sem o motor iniciado, gravaria as listas fora da pasta do app
    startAdblock();
    try { return { ok: true, ...(await adblock.update(true)) }; } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
  });
  ipcMain.handle('ui:backup-export', (_e, password) => exportBackup(password));
  ipcMain.handle('ui:backup-import', (_e, password) => importBackup(password));
  ipcMain.on('ui:pin-cancel', () => { pinAskActions = []; sendConfig(); });
  ipcMain.handle('ui:memory', () => memoryReport());
  ipcMain.on('web:nav', (e, dir) => {
    const wc = e.sender;
    if (dir === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
    if (dir === 'forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
  });
  ipcMain.on('ui:open-logs', () => {
    try { shell.showItemInFolder(exportLog()); } catch (e) { dialog.showMessageBox(win, { type: 'error', message: 'Não consegui salvar o log.', detail: String(e.message || e) }); }
  });
  ipcMain.on('ui:open-download-dir', () => shell.openPath(downloadDir()));
  ipcMain.on('ui:logout', (_e, id) => logout(id));
  ipcMain.handle('ui:add-custom', (_e, { name, url, color }) => {
    let u = String(url || '').trim();
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    try { new URL(u); } catch { return { ok: false, error: 'Endereço inválido.' }; }
    const n = String(name || '').trim() || new URL(u).hostname.replace(/^www\./, '');
    if (color && !/^#[0-9a-f]{6}$/i.test(String(color))) color = '#6C5CE7';
    const c = {
      id: 'custom-' + Date.now().toString(36),
      name: n.slice(0, 24),
      url: u,
      color: [color || '#6C5CE7', color || '#4834D4'],
      glyph: n.slice(0, 2)
    };
    store.set('custom', [...(store.get('custom') || []), c]);
    sendConfig();
    fillCustomIcon(c.id);
    return { ok: true };
  });
  ipcMain.on('ui:find', (_e, text, opts) => {
    const wc = activeWc();
    if (!wc) return;
    if (!text) { wc.stopFindInPage('clearSelection'); send('find:result', { active: 0, matches: 0 }); return; }
    wc.findInPage(text, opts || {});
  });
  ipcMain.on('ui:find-close', () => closeFind());
  ipcMain.on('ui:clear-all', () => confirmReset(false));
  ipcMain.on('ui:reset-all', () => confirmReset(true));
  ipcMain.on('ui:uninstall', () => confirmRemove());
  ipcMain.handle('ui:vault', (_e, on, pin) => {
    if (on) return enableVault(pin);
    const c = checkPinLimited(pin);
    if (!c.ok) return c;
    disableVault(); sendConfig(); return { ok: true };
  });
  ipcMain.on('ui:check-updates', () => checkForUpdates(true));
  ipcMain.on('ui:external', (_e, url) => { if (/^https?:/.test(url)) shell.openExternal(url); });

  ipcMain.on('web:flags', (e) => {
    const t = tabByWc(e.sender);
    let sid = t ? t.serviceId : null;
    if (!sid) { try { const w = BrowserWindow.fromWebContents(e.sender); sid = w && w.__serviceId; } catch {} }
    const svc = sid ? getService(sid) : null;
    const mode = store.get('mediaBar') || 'auto';
    // auto = em todos os sites, só nos vídeos que não têm linha do tempo própria (verificado vídeo a vídeo)
    const mediaBar = mode !== 'off';
    const mediaAll = mode === 'all';
    e.returnValue = { notifNoText: store.get('notifNoText') === true, audioSaver: store.get('audioSaver') !== false, disablePasskeys: store.get('disablePasskeys') !== false, mic: store.get('micMode') || 'natural', mediaBar, mediaAll, service: svc ? svc.id : '' };
  });
  ipcMain.on('ui:reset-perms', () => { store.set('perms', {}); dialog.showMessageBox(win, { type: 'info', message: 'Permissões redefinidas.', detail: 'Os sites vão perguntar de novo antes de usar câmera, microfone, tela ou área de transferência.' }); });
  let lastNotifClick = 0;
  ipcMain.on('web:notif-click', (e) => {
    // um site pode fingir o clique; limita a 1 a cada 3 s para não ficar roubando o foco
    const now = Date.now();
    if (now - lastNotifClick < 3000) return;
    lastNotifClick = now;
    const t = tabByWc(e.sender);
    showMain();
    if (t && !locked) activateTab(t.id);
  });
}


// Restaura as abas da última vez (com o cofre ativo, só depois de abrir os dados com o PIN)
let sessionsStarted = false;
async function startSessions() {
  if (sessionsStarted) return;
  sessionsStarted = true;
  // lê as abas antes de esperar os cookies: enquanto isso, saveTabs() grava a lista ainda vazia
  const last = store.get('restoreTabs') ? (store.get('lastTabs') || []) : [];
  await applyRestoredCookies(); // backup restaurado: devolve os logins antes de abrir as abas
  for (const t of last) {
    if (!getService(t.serviceId)) continue;
    // mensageiros carregam já (notificações); o resto só quando abrir a aba
    const lazy = store.get('lazyTabs') !== false && !keepAlive(t.serviceId);
    createServiceTab(t.serviceId, t.url || undefined, { activate: false, lazy });
  }
}

// ---------------------------------------------------------------------------
// Modo disfarce: um atalho troca a janela por uma planilha (ou imagem escolhida), silencia as
// redes e esconde as janelas soltas; o mesmo atalho volta. Para quando alguém chega perto.
// ---------------------------------------------------------------------------
const DISGUISE_KEYS = ['ctrl+shift+h', 'ctrl+shift+space', 'ctrl+alt+d', 'f9'];
let disguised = false;
const hiddenByDisguise = new Set();
const mutedByDisguise = new Set();
let titleBeforeDisguise = '';
function matchKey(input, combo) {
  const parts = String(combo).toLowerCase().split('+');
  const key = parts.pop();
  const k = (input.key || '').toLowerCase();
  const want = { ctrl: parts.includes('ctrl'), shift: parts.includes('shift'), alt: parts.includes('alt') };
  if (!!(input.control || input.meta) !== want.ctrl || !!input.shift !== want.shift || !!input.alt !== want.alt) return false;
  if (key === 'space') return k === ' ' || input.code === 'Space';
  return k === key || (key.length === 1 && input.code === 'Key' + key.toUpperCase());
}
function muteForDisguise(wc) {
  if (!wc || wc.isDestroyed() || wc.isAudioMuted()) return;
  wc.setAudioMuted(true);
  mutedByDisguise.add(wc);
}
function setDisguise(on) {
  if (!win || win.isDestroyed() || disguised === on) return;
  disguised = on;
  if (on) {
    titleBeforeDisguise = win.getTitle();
    win.setTitle('Pasta1');
    for (const w of BrowserWindow.getAllWindows()) if (w !== win && w.isVisible()) { hiddenByDisguise.add(w); w.hide(); }
    for (const wc of allPages()) muteForDisguise(wc);
    closeFloating();
    win.flashFrame(false);
    send('disguise', { on: true, image: store.get('disguiseImage') || '' });
  } else {
    win.setTitle(titleBeforeDisguise || 'MultiSocial');
    // ainda bloqueado: as janelas soltas esperam o PIN
    for (const w of hiddenByDisguise) if (!w.isDestroyed()) { if (locked) hiddenByLock.add(w); else w.showInactive(); }
    hiddenByDisguise.clear();
    for (const wc of mutedByDisguise) if (!wc.isDestroyed()) wc.setAudioMuted(false);
    mutedByDisguise.clear();
    send('disguise', { on: false });
  }
  layout();
  updateBadges();
  if (!on) checkLateUpdate();
  log(on ? 'modo disfarce ligado' : 'modo disfarce desligado');
}
async function chooseDisguiseImage(clear) {
  if (clear) { store.set('disguiseImage', ''); sendConfig(); return { ok: true }; }
  const r = await dialog.showOpenDialog(win, { title: 'Imagem do modo disfarce', properties: ['openFile'],
    filters: [{ name: 'Imagens', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] });
  if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
  const file = r.filePaths[0];
  try {
    if (fs.statSync(file).size > 30 * 1024 * 1024) return { ok: false, error: 'Imagem muito grande (máximo 30 MB).' };
    // guarda reduzida (até 2560 px, JPEG): a imagem fica dentro das configurações, que são gravadas a
    // cada mudança; o arquivo original inteiro (até 8 MB) deixava o app lento
    let img = nativeImage.createFromPath(file);
    if (img.isEmpty()) img = nativeImage.createFromBuffer(fs.readFileSync(file));
    let url;
    if (!img.isEmpty()) {
      const { width, height } = img.getSize();
      const k = Math.min(1, 2560 / Math.max(width, height));
      if (k < 1) img = img.resize({ width: Math.round(width * k), height: Math.round(height * k), quality: 'good' });
      url = `data:image/jpeg;base64,${img.toJPEG(88).toString('base64')}`;
    } else { // formato que o Electron não reduz (webp): só se for pequeno
      if (fs.statSync(file).size > 2 * 1024 * 1024) return { ok: false, error: 'Não consegui reduzir esta imagem. Use PNG ou JPG, ou um arquivo de até 2 MB.' };
      const ext = path.extname(file).slice(1).toLowerCase();
      url = `data:image/${ext === 'jpg' ? 'jpeg' : ext};base64,${fs.readFileSync(file).toString('base64')}`;
    }
    store.set('disguiseImage', url);
  } catch (e) { return { ok: false, error: 'Não consegui abrir esta imagem: ' + String(e && e.message || e) }; }
  sendConfig();
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Bloqueador de anúncios (listas do uBlock, sem "Aborrecimentos", exceções de afiliados)
// ---------------------------------------------------------------------------
const adblock = require('./adblock');
const adSessions = new Map(); // serviceId -> sessão
let adblockStarted = false;
function adblockWanted(serviceId) { return store.get('adblock') === true && !(store.get('adblockOff') || {})[serviceId]; }
function startAdblock() {
  if (adblockStarted || store.get('adblock') !== true) return;
  adblockStarted = true;
  adblock.init(app.getPath('userData'), log, sendConfig).then((ok) => { log('bloqueador pronto:', ok); sendConfig(); }).catch((e) => log('bloqueador falhou', String(e)));
}
function applyAdblock(serviceId) {
  const ses = adSessions.get(serviceId);
  if (!ses) return;
  if (adblockWanted(serviceId)) { startAdblock(); adblock.enable(ses); } else adblock.disable(ses);
}
function applyAdblockAll() { for (const id of adSessions.keys()) applyAdblock(id); }
function setAdblockForService(serviceId, on) {
  const off = { ...(store.get('adblockOff') || {}) };
  if (on) delete off[serviceId]; else off[serviceId] = true;
  store.set('adblockOff', off);
  applyAdblock(serviceId);
  for (const t of tabs.filter((x) => x.serviceId === serviceId && x.view)) { try { t.view.webContents.reload(); } catch {} }
  sendConfig();
}

// ---------------------------------------------------------------------------
// Backup: exportar e restaurar logins, dados dos sites e configurações
// ---------------------------------------------------------------------------
const backup = require('./backup');
const RESTORE_DIR = path.join(app.getPath('userData'), 'Restaurar');
const RESTORE_COOKIES = path.join(app.getPath('userData'), 'restaurar-cookies.dat');
// configurações que são deste PC e não vêm do backup
const LOCAL_KEYS = ['shellIcon', 'pinHash', 'pinSalt', 'pinN', 'pinFailCount', 'vault', 'portableExe', 'windowBounds', 'maximized', 'pendingWipe', 'downloadDir'];
let backupBusy = false;

async function exportBackup(password) {
  if (backupBusy) return { ok: false, error: 'Já existe um backup em andamento.' };
  if (typeof password !== 'string' || password.length < 8) return { ok: false, error: 'A senha do backup precisa ter pelo menos 8 caracteres.' };
  const d = new Date();
  const name = `MultiSocial-backup-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.msbackup`;
  const r = await dialog.showSaveDialog(win, {
    title: 'Salvar backup do MultiSocial', defaultPath: path.join(app.getPath('documents'), name),
    filters: [{ name: 'Backup do MultiSocial', extensions: ['msbackup'] }]
  });
  if (r.canceled || !r.filePath) return { ok: false, canceled: true };
  backupBusy = true;
  try {
    send('backup:status', 'Juntando os logins…');
    const config = { ...store.all() };
    for (const k of LOCAL_KEYS) delete config[k];
    const partitions = [];
    const cookies = {};
    for (const svc of allServices()) {
      const name = partitionName(svc.id);
      if (!fs.existsSync(path.join(PARTITIONS_DIR, name))) continue;
      const ses = session.fromPartition(`persist:${name}`);
      try { await ses.flushStorageData(); } catch {}
      try { await ses.cookies.flushStore(); } catch {}
      let list = [];
      try { list = await ses.cookies.get({}); } catch {}
      partitions.push(name);
      cookies[name] = list;
    }
    const manifest = { version: 1, created: new Date().toISOString(), appVersion: app.getVersion(), config, cookies, partitions };
    send('backup:status', 'Criptografando…');
    const size = await backup.createBackup(r.filePath, password, manifest, PARTITIONS_DIR,
      (_n, bytes) => send('backup:status', `Criptografando… ${Math.round(bytes / 1048576)} MB`));
    log('backup criado', partitions.length, 'redes', size, 'bytes');
    send('backup:status', '');
    shell.showItemInFolder(r.filePath);
    return { ok: true, file: r.filePath, size, count: partitions.length };
  } catch (e) {
    log('backup falhou', String(e && e.message || e));
    send('backup:status', '');
    return { ok: false, error: 'Não foi possível criar o backup: ' + String(e && e.message || e) };
  } finally { backupBusy = false; }
}

async function importBackup(password) {
  if (backupBusy) return { ok: false, error: 'Já existe um backup em andamento.' };
  const r = await dialog.showOpenDialog(win, {
    title: 'Restaurar backup do MultiSocial', properties: ['openFile'],
    filters: [{ name: 'Backup do MultiSocial', extensions: ['msbackup'] }]
  });
  if (r.canceled || !r.filePaths || !r.filePaths[0]) return { ok: false, canceled: true };
  backupBusy = true;
  try {
    send('backup:status', 'Conferindo o backup…');
    const manifest = await backup.openBackup(r.filePaths[0], password, RESTORE_DIR);
    send('backup:status', '');
    const names = manifest.partitions.length;
    const c = await dialog.showMessageBox(win, {
      type: 'warning', message: 'Restaurar este backup?',
      detail: `Backup de ${new Date(manifest.created).toLocaleString('pt-BR')} com ${names} rede(s).\n\n`
        + 'Os logins e configurações atuais destas redes serão substituídos pelos do backup. O PIN deste computador continua o mesmo. '
        + 'O app reinicia para concluir. Algumas redes (Google, Instagram) podem pedir para confirmar que é você.',
      buttons: ['Restaurar e reiniciar', 'Cancelar'], defaultId: 0, cancelId: 1, noLink: true
    });
    if (c.response !== 0) { await fsp.rm(RESTORE_DIR, { recursive: true, force: true }).catch(() => {}); return { ok: false, canceled: true }; }
    // só agora marca para aplicar na próxima abertura (antes, fechar o app com a pergunta aberta
    // restaurava o backup sem confirmação)
    await fsp.writeFile(path.join(RESTORE_DIR, 'PRONTO'), '1');
    log('backup pronto para restaurar', names, 'redes');
    relaunchApp();
    exitApp(0);
    return { ok: true };
  } catch (e) {
    send('backup:status', '');
    if (String(e && e.message) === 'SENHA_INCORRETA') return { ok: false, error: 'Senha incorreta (ou o arquivo foi alterado).' };
    log('restaurar backup falhou', String(e && e.message || e));
    return { ok: false, error: 'Não foi possível abrir o backup: ' + String(e && e.message || e) };
  } finally { backupBusy = false; }
}

// Na abertura seguinte, antes de qualquer rede carregar: troca as pastas das redes pelas do
// backup e aplica as configurações. Os cookies são gravados por dentro do app (ficam
// criptografados de novo com a proteção deste PC) em startSessions.
// sites personalizados vindos de um arquivo: só endereços http(s) e códigos no formato do app
function cleanCustom(list) {
  return (Array.isArray(list) ? list : []).filter((c) => c && /^custom-[a-z0-9]{1,24}$/i.test(String(c.id)) && /^https?:\/\//i.test(String(c.url)))
    .map((c) => ({ ...c, name: String(c.name || 'Site').slice(0, 24), glyph: String(c.glyph || '').slice(0, 2) }));
}
function applyRestore() {
  if (!fs.existsSync(path.join(RESTORE_DIR, 'PRONTO'))) {
    try { fs.rmSync(RESTORE_DIR, { recursive: true, force: true }); } catch {}
    return;
  }
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(RESTORE_DIR, 'manifest.json'), 'utf8'));
    const cfg = manifest.config || {};
    const curGen = { ...(store.get('gen') || {}) };
    for (const [k, v] of Object.entries(cfg)) {
      if (LOCAL_KEYS.includes(k) || k === 'gen' || !store.has(k)) continue; // só opções que o app conhece
      store.set(k, k === 'custom' ? cleanCustom(v) : v);
    }
    // pasta de cada rede ("geração" do login): só muda nas redes que vieram no backup. Antes, as
    // outras redes deste PC passavam a apontar para uma pasta inexistente (deslogavam) e as pastas
    // antigas das redes restauradas ficavam esquecidas no disco.
    const gen = { ...curGen };
    const bGen = (cfg.gen && typeof cfg.gen === 'object') ? cfg.gen : {};
    for (const id of new Set([...Object.keys(curGen), ...Object.keys(bGen)])) {
      const g = Number(bGen[id]) || 0;
      const name = g ? `ms-${id}-g${g}` : `ms-${id}`;
      if (!manifest.partitions.includes(name)) continue;
      const old = (curGen[id] || 0) ? `ms-${id}-g${curGen[id]}` : `ms-${id}`;
      if (old !== name && backup.NAME_RE.test(old)) {
        wipeDir(path.join(PARTITIONS_DIR, old));
        try { fs.rmSync(path.join(VAULT_DIR, old + '.msv'), { force: true }); } catch {}
      }
      if (g) gen[id] = g; else delete gen[id];
    }
    store.set('gen', gen);
    fs.mkdirSync(PARTITIONS_DIR, { recursive: true });
    for (const name of manifest.partitions) {
      if (!backup.NAME_RE.test(name)) continue;
      // uma rede que falhar (arquivo em uso) não impede as outras nem os cookies
      try {
        const dest = path.join(PARTITIONS_DIR, name);
        fs.rmSync(dest, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        try { fs.rmSync(path.join(VAULT_DIR, name + '.msv'), { force: true }); } catch {}
        const src = path.join(RESTORE_DIR, 'p', name);
        if (fs.existsSync(src)) fs.renameSync(src, dest); else fs.mkdirSync(dest, { recursive: true });
      } catch (e) { log('falha ao restaurar a pasta', name, String(e && e.message || e)); }
    }
    // cookies esperam a sessão abrir (com o cofre, só depois do PIN); guardados criptografados
    const data = JSON.stringify(manifest.cookies || {});
    fs.writeFileSync(RESTORE_COOKIES, safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(data) : Buffer.from(data));
    store.saveNow();
    log('backup restaurado', manifest.partitions.length, 'redes');
  } catch (e) { log('falha ao aplicar backup', String(e && e.message || e)); }
  try { fs.rmSync(RESTORE_DIR, { recursive: true, force: true }); } catch {}
}
async function applyRestoredCookies() {
  if (!fs.existsSync(RESTORE_COOKIES)) return;
  let all = {};
  try {
    const raw = fs.readFileSync(RESTORE_COOKIES);
    all = JSON.parse(safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(raw) : raw.toString('utf8'));
  } catch (e) { log('cookies do backup ilegíveis', String(e && e.message || e)); }
  let ok = 0; let fail = 0;
  for (const [name, list] of Object.entries(all)) {
    if (!backup.NAME_RE.test(name) || !Array.isArray(list)) continue;
    const ses = session.fromPartition(`persist:${name}`);
    for (const ck of list) {
      try {
        const host = String(ck.domain || '').replace(/^\./, '');
        if (!host) continue;
        const det = {
          url: `${ck.secure ? 'https' : 'http'}://${host}${ck.path || '/'}`,
          name: ck.name, value: ck.value, path: ck.path || '/', secure: !!ck.secure, httpOnly: !!ck.httpOnly
        };
        if (!ck.hostOnly && !String(ck.name).startsWith('__Host-')) det.domain = ck.domain;
        if (ck.expirationDate) det.expirationDate = ck.expirationDate;
        if (ck.sameSite && ck.sameSite !== 'unspecified') det.sameSite = ck.sameSite;
        await ses.cookies.set(det);
        ok++;
      } catch { fail++; }
    }
    try { await ses.cookies.flushStore(); } catch {}
  }
  log('cookies do backup aplicados', ok, 'falharam', fail);
  try { fs.rmSync(RESTORE_COOKIES, { force: true }); } catch {}
}

// ---------------------------------------------------------------------------
// Ciclo de vida
// ---------------------------------------------------------------------------
app.on('second-instance', () => showMain());
app.on('before-quit', () => { quitting = true; saveTabs(); store.saveNow(); });
app.on('will-quit', () => { store.saveNow(); sealOnExit(); }); // só sela quando é certo que o app vai fechar
app.on('window-all-closed', () => { if (quitting) app.quit(); });

app.whenReady().then(async () => {
  store.finishLoad(safeStorage);
  pinFails = Number(store.get('pinFailCount')) || 0; // a espera entre tentativas também continua depois de reabrir
  // quem ainda não tem PIN nunca usou o bloqueio: com o PIN obrigatório, o bloqueio ao abrir começa desligado
  if (!hasPin()) store.set('lockOnStart', false);
  startLog(safeStorage);
  if (store.loadError()) log('config anterior não pôde ser lido (outro PC/usuário?)', store.loadError());
  wipePending();
  // backup a restaurar: com o cofre, o auxiliar que sela as pastas ao fechar ainda pode estar
  // mexendo nelas (o app reinicia logo depois de fechar); espera ele terminar antes de trocá-las
  if (fs.existsSync(path.join(RESTORE_DIR, 'PRONTO'))) await waitSealHelper();
  applyRestore();
  startAdblock();
  installDictionary();
  applySpell(session.defaultSession);
  Menu.setApplicationMenu(null);
  registerIpc();
  createMainWindow();
  applyStartup();

  // sites personalizados antigos sem logo
  for (const c of store.get('custom') || []) if (!c.icon) fillCustomIcon(c.id);

  // atualizações: ao iniciar e a cada 6 horas
  if (app.isPackaged) {
    setTimeout(() => { if (store.get('autoUpdateCheck')) checkForUpdates(false); }, 10000);
    setInterval(() => { if (store.get('autoUpdateCheck')) checkForUpdates(false); }, 6 * 3600 * 1000);
  }

  // logos antigas podiam ter ficado com a logo do Google (tela de login): limpa uma vez
  if ((store.get('faviconsV') || 0) < 2) { store.set('favicons', {}); store.set('faviconsV', 2); }
  setTimeout(() => refreshServiceIcons(false).catch(() => {}), 4000);

  // trava ao iniciar (com o cofre, sempre: os dados só abrem com o PIN)
  if (hasPin() && (store.get('lockOnStart') || vaultOn())) { locked = true; }
  if (!vaultOn()) startSessions(); else sealLeftovers();

  setInterval(hibernateTick, 60000);
  setTimeout(() => syncFastCopy(), 6000);
  // vigia: se a aba visível ficar mais de 30s "carregando", recarrega (até 2 vezes)
  setInterval(() => {
    const t = activeTab();
    if (!t || !t.view || !t.loading || !t.loadStart || locked) return;
    if (Date.now() - t.loadStart > 30000 && (t.stuckRetries || 0) < 2) {
      t.stuckRetries = (t.stuckRetries || 0) + 1;
      log('aba travada carregando, recarregando', t.serviceId, t.stuckRetries);
      try { t.view.webContents.reloadIgnoringCache(); } catch {}
    }
  }, 5000);
  // PC voltou da suspensão / rede voltou: recarrega abas que ficaram na tela de erro
  const recoverAll = (why) => {
    log('recuperando abas:', why);
    for (const t of tabs) {
      if (!t.view) continue;
      const u = t.view.webContents.getURL();
      if (u.startsWith('data:') || t.view.webContents.isCrashed()) {
        try { t.view.webContents.loadURL(tabUrl(t) || (getService(t.serviceId) || {}).url); } catch {}
      }
    }
    const at = activeTab(); if (at) at.shown = false; layout();
  };
  powerMonitor.on('resume', () => setTimeout(() => recoverAll('PC retomou da suspensão'), 3000));
  powerMonitor.on('unlock-screen', () => recoverAll('tela do Windows desbloqueada'));
  // Bloqueio automático: conta o tempo SEM USAR O MULTISOCIAL (antes contava o PC inteiro parado,
  // então se você seguia usando outros programas o app nunca bloqueava).
  const autoLockMs = () => (Number(store.get('autoLockMinutes')) || 0) * 60000;
  setInterval(() => {
    const ms = autoLockMs();
    if (!ms || !hasPin() || locked) return;
    // assistindo algo com a janela na frente conta como uso
    const t = activeTab();
    if (win && win.isFocused() && win.isVisible() && !win.isMinimized() && t && t.audible) touchActivity();
    if (Date.now() - lastActivity >= ms) { log('bloqueio automático por inatividade'); lockApp(); }
  }, 10000);
  // PC suspenso / tela do Windows bloqueada: ao voltar, bloqueia se passou do tempo
  const lockIfAway = () => {
    const ms = autoLockMs();
    if (ms && hasPin() && !locked && Date.now() - lastActivity >= ms) lockApp();
  };
  powerMonitor.on('resume', lockIfAway);
  powerMonitor.on('unlock-screen', lockIfAway);
  powerMonitor.on('lock-screen', () => { if (autoLockMs() && hasPin() && !locked) lockApp(); });
  activateTab('home');
  idleChanged(); // abriu escondido na bandeja (iniciar com o Windows) ou bloqueado: também economiza
});

