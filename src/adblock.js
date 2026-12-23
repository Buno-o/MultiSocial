// Bloqueador de anúncios do MultiSocial.
// O uBlock Origin não roda direito dentro do Electron, então usamos o motor da Ghostery
// (@ghostery/adblocker), que entende a mesma sintaxe e as MESMAS listas do uBlock.
// Listas: tudo o que o uBlock oferece de anúncios, privacidade, malware, avisos de cookies e
// widgets sociais + lista regional do Brasil — MENOS os "Aborrecimentos" (que costumam quebrar
// funções dos sites). Exceções embutidas para links e rastreio de afiliados (Awin, Lomadee,
// Mercado Livre, KaBuM), para não perder comissão.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { ipcMain, net } = require('electron');
const { ElectronBlocker, Request } = require('@ghostery/adblocker-electron');

const PRELOAD = require.resolve('@ghostery/adblocker-electron-preload');
const DAY = 24 * 3600 * 1000;
const RETRY = [60e3, 3 * 60e3, 10 * 60e3, 30 * 60e3]; // sem internet na primeira vez: tenta de novo nesses intervalos
// listas em dia? (se a maioria falhou ao baixar, tenta de novo em 2 h em vez de esperar um dia)
const isFresh = (m) => !!m && m.v === ENGINE_VERSION && Date.now() - m.at < ((m.fresh === undefined ? m.lists : m.fresh) < LISTS.length * 0.6 ? 2 * 3600 * 1000 : DAY);
const ENGINE_VERSION = 2; // muda quando a lista de listas ou o jeito de montar muda (força reconstruir)

const GH = 'https://raw.githubusercontent.com/uBlockOrigin/uAssetsCDN/main';
const CDN = (p) => [`${GH}/${p}`, `https://ublockorigin.github.io/uAssetsCDN/${p}`, `https://cdn.jsdelivr.net/gh/uBlockOrigin/uAssetsCDN@main/${p}`];
const ADG = (n) => [`https://filters.adtidy.org/extension/ublock/filters/${n}.txt`];
const LISTS = [
  // embutidos do uBlock
  { id: 'ublock-filters', name: 'uBlock filters – Anúncios', urls: CDN('filters/filters.min.txt') },
  { id: 'ublock-badware', name: 'uBlock filters – Riscos de badware', urls: CDN('filters/badware.min.txt') },
  { id: 'ublock-privacy', name: 'uBlock filters – Privacidade', urls: CDN('filters/privacy.min.txt') },
  { id: 'ublock-quick-fixes', name: 'uBlock filters – Correções rápidas', urls: CDN('filters/quick-fixes.min.txt') },
  { id: 'ublock-unbreak', name: 'uBlock filters – Unbreak', urls: CDN('filters/unbreak.min.txt') },
  { id: 'ublock-experimental', name: 'uBlock filters – Experimental', urls: CDN('filters/experimental.min.txt') },
  // anúncios
  { id: 'easylist', name: 'EasyList', urls: CDN('thirdparties/easylist.txt') },
  { id: 'adguard-generic', name: 'AdGuard – Ads', urls: ADG('2_without_easylist') },
  { id: 'adguard-mobile', name: 'AdGuard – Mobile Ads', urls: ADG(11) },
  // privacidade
  { id: 'easyprivacy', name: 'EasyPrivacy', urls: CDN('thirdparties/easyprivacy.txt') },
  { id: 'adguard-spyware-url', name: 'AdGuard/uBO – URL Tracking Protection', urls: CDN('filters/privacy-removeparam.txt') },
  { id: 'block-lan', name: 'Block Outsider Intrusion into LAN', urls: CDN('filters/lan-block.txt') },
  // malware e golpes
  { id: 'urlhaus-1', name: 'Online Malicious URL Blocklist', urls: ['https://malware-filter.gitlab.io/urlhaus-filter/urlhaus-filter-agh-online.txt', 'https://curbengh.github.io/malware-filter/urlhaus-filter-agh-online.txt'] },
  { id: 'curben-phishing', name: 'Phishing URL Blocklist', urls: ['https://malware-filter.gitlab.io/phishing-filter/phishing-filter-agh.txt', 'https://curbengh.github.io/phishing-filter/phishing-filter-agh.txt'] },
  // multiuso (formato hosts)
  { id: 'plowe-0', name: "Peter Lowe's Ad and tracking server list", urls: ['https://pgl.yoyo.org/adservers/serverlist.php?hostformat=hosts&showintro=1&mimetype=plaintext'], hosts: true },
  { id: 'dpollock-0', name: "Dan Pollock's hosts file", urls: ['https://someonewhocares.org/hosts/hosts'], hosts: true },
  // avisos de cookies
  { id: 'fanboy-cookiemonster', name: 'EasyList – Cookie Notices', urls: CDN('thirdparties/easylist-cookies.txt') },
  { id: 'ublock-cookies', name: 'uBlock filters – Cookie Notices', urls: CDN('filters/annoyances-cookies.txt') },
  { id: 'adguard-cookies', name: 'AdGuard – Cookie Notices', urls: ADG(18) },
  // widgets sociais
  { id: 'fanboy-social', name: 'EasyList – Social Widgets', urls: CDN('thirdparties/easylist-social.txt') },
  { id: 'adguard-social', name: 'AdGuard – Social Widgets', urls: ADG(4) },
  { id: 'fanboy-thirdparty_social', name: 'Fanboy – Anti-Facebook', urls: ['https://secure.fanboy.co.nz/fanboy-antifacebook.txt'] },
  // região: Brasil/Portugal
  { id: 'spa-1', name: 'AdGuard Spanish/Portuguese', urls: ADG(9) }
];

// Afiliados: nunca bloquear (senão a venda não é registrada para quem divulgou o link)
const AFFILIATE_EXCEPTIONS = [
  '@@||awin1.com^', '@@||awin.com^', '@@||zenaps.com^', '@@||lomadee.com^', '@@||ads.lomadee.com^',
  '@@||pmssrv.mercadolivre.com.br^', '@@||dejavu.mercadolivre.com.br^', '@@||events.mercadolibre.com^',
  '@@||udrvvx.kabum.com.br^', '@@||mercadolivre.com.br^$removeparam', '@@||mercadolivre.com^$removeparam',
  '@@||mercadolibre.com^$removeparam', '@@||kabum.com.br^$removeparam', '@@||awin1.com^$removeparam'
].join('\n');

// ---------------------------------------------------------------- proteção contra regra com defeito
// O motor da Ghostery não entende regras do uBlock do tipo /expressão/$opções,ipaddress=/outra$/ :
// lê a linha inteira como uma expressão só, sem as opções. Em 22/12/2026 uma delas tinha
// "to=com|de|in", que virou "bloquear todo endereço com as letras 'de'", e nenhuma rede carregava.
// Essas regras dependem de opções que o motor não tem, então nunca funcionariam: ficam de fora.
const MISREAD = /^(?:@@)?\/.*\/\$~?[a-z0-9_-]+(?:[=,].*)?\/$/i;
function cleanList(text) {
  return text.split(/\r?\n/).filter((l) => !MISREAD.test(l)).join('\n');
}
// Arquivos sem os quais as redes não abrem. Lista nova só entra em uso se deixar todos passarem.
// O nome do arquivo tem todos os pares de letras e números, para pegar qualquer regra curta demais.
const PAIRS = (() => {
  let s = '';
  const a = 'abcdefghijklmnopqrstuvwxyz';
  for (const x of a) for (const y of a) s += x + y;
  for (let i = 0; i < 100; i++) s += String(i).padStart(2, '0');
  return s;
})();
const ESSENTIAL = [
  ['https://web.whatsapp.com/', ['https://static.whatsapp.net/rsrc.php/v4/yH/r/', 'https://web.whatsapp.com/assets/']],
  ['https://www.instagram.com/', ['https://static.cdninstagram.com/rsrc.php/v4/yH/r/', 'https://www.instagram.com/static/bundles/']],
  ['https://www.facebook.com/', ['https://static.xx.fbcdn.net/rsrc.php/v4/yH/r/', 'https://www.facebook.com/rsrc.php/v4/yH/r/']],
  ['https://www.messenger.com/', ['https://static.xx.fbcdn.net/rsrc.php/v4/yH/r/']],
  ['https://mail.google.com/mail/u/0/', ['https://mail.google.com/_/scs/mail-static/_/js/', 'https://www.gstatic.com/_/mss/boq-identity/_/js/']],
  ['https://accounts.google.com/', ['https://www.gstatic.com/_/mss/boq-identity/_/js/', 'https://ssl.gstatic.com/accounts/']],
  ['https://drive.google.com/', ['https://www.gstatic.com/_/apps-fileview/_/js/']],
  ['https://www.youtube.com/', ['https://www.youtube.com/s/desktop/', 'https://www.youtube.com/s/_/ytmainappweb/_/js/']],
  ['https://x.com/', ['https://abs.twimg.com/responsive-web/client-web/']],
  ['https://www.tiktok.com/', ['https://lf16-tiktok-web.tiktokcdn-us.com/obj/tiktok-web-tx/']],
  ['https://web.telegram.org/', ['https://web.telegram.org/a/']],
  ['https://discord.com/app', ['https://discord.com/assets/']],
  ['https://www.twitch.tv/', ['https://assets.twitch.tv/assets/']],
  ['https://kick.com/', ['https://kick.com/_next/static/chunks/']],
  ['https://www.linkedin.com/', ['https://static.licdn.com/aero-v1/sc/h/']],
  ['https://www.reddit.com/', ['https://www.redditstatic.com/shreddit/']],
  ['https://www.pinterest.com/', ['https://s.pinimg.com/webapp/']],
  ['https://chatgpt.com/', ['https://chatgpt.com/cdn/assets/']],
  ['https://claude.ai/', ['https://claude.ai/_next/static/chunks/']],
  ['https://chat.deepseek.com/', ['https://chat.deepseek.com/static/']],
  ['https://outlook.live.com/mail/', ['https://res.cdn.office.net/owamail/']]
];
// Peças que montam as próprias redes (não são anúncio): passam sempre, digam o que disserem as listas.
// É a última proteção: mesmo que uma regra ruim escape das conferências, as redes principais abrem.
const CORE = [
  /^https:\/\/(?:static\.whatsapp\.net|static\.cdninstagram\.com|static\.xx\.fbcdn\.net|www\.facebook\.com|www\.instagram\.com|www\.messenger\.com)\/rsrc\.php\//,
  /^https:\/\/web\.whatsapp\.com\/(?:$|\?|sw\.js|assets\/|serviceworker)/,
  /^https:\/\/mail\.google\.com\/(?:_\/scs\/mail-static\/|mail\/u\/)/,
  /^https:\/\/(?:www|ssl)\.gstatic\.com\/(?:_\/mss\/|_\/apps-|_\/mail-static|_\/boq|accounts\/)/,
  /^https:\/\/www\.youtube\.com\/s\/(?:desktop|player|_)\//,
  /^https:\/\/abs\.twimg\.com\/(?:responsive-web|x-web)\//,
  /^https:\/\/web\.telegram\.org\/[ak]\//,
  /^https:\/\/discord\.com\/assets\//,
  /^https:\/\/assets\.twitch\.tv\/assets\//,
  /^https:\/\/(?:kick\.com|claude\.ai)\/_next\/static\//,
  /^https:\/\/static\.licdn\.com\/aero-v1\//,
  /^https:\/\/www\.redditstatic\.com\/shreddit\//,
  /^https:\/\/s\.pinimg\.com\/webapp\//,
  /^https:\/\/chatgpt\.com\/cdn\/assets\//,
  /^https:\/\/res\.cdn\.office\.net\/owamail\//
];
const CORE_TYPES = new Set(['mainFrame', 'script', 'stylesheet', 'font', 'webSocket', 'xhr', 'other']);
const isCore = (url, type) => CORE_TYPES.has(type) && CORE.some((re) => re.test(url));

// Amostra do uso real: scripts e estilos que carregaram bem nas redes da pessoa (só na memória, sem
// os parâmetros). Lista nova que passaria a bloquear vários deles de uma vez está com defeito. Vale
// para qualquer site, inclusive os adicionados à mão, que não estão na lista de essenciais.
const seen = new Map(); // endereço -> { page, type }
function remember(d, page) {
  if (d.resourceType !== 'script' && d.resourceType !== 'stylesheet') return;
  if (!/^https:/.test(d.url) || !/^https?:/.test(page || '')) return;
  const url = d.url.split(/[?#]/)[0];
  if (seen.has(url)) return;
  if (seen.size >= 800) seen.delete(seen.keys().next().value);
  seen.set(url, { page, type: d.resourceType });
}
function sampleProblem(engine) {
  if (seen.size < 25) return '';
  let bad = 0;
  let first = '';
  for (const [url, s] of seen) {
    const r = engine.match(Request.fromRawDetails({ url, sourceUrl: s.page, type: s.type }));
    if (r.match || r.redirect) { bad++; if (!first) first = new URL(url).hostname + ' por ' + String(r.filter || '').slice(0, 120); }
  }
  return bad >= 3 && bad / seen.size > 0.03 ? `bloquearia ${bad} de ${seen.size} arquivos que funcionam hoje (${first})` : '';
}
// Regra visual larga demais (esconderia a página inteira)
const WHOLE_PAGE = /^(?:html|body|main|div|span|a|button|input|img|video|section|\*|#app|#root|#react-root|#__next|\[role="main"\])$/i;
function hidesPage(engine, url) {
  const { hostname } = new URL(url);
  const css = engine.getCosmeticsFilters({ url, hostname, domain: hostname.split('.').slice(-2).join('.') }).styles || '';
  for (const [, selectors, rules] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!/display\s*:\s*none|visibility\s*:\s*hidden/i.test(rules)) continue; // as outras só ajustam (ex.: liberar a rolagem)
    const bad = selectors.split(/,(?![^(\[]*[)\]])/).map((x) => x.trim()).find((x) => WHOLE_PAGE.test(x));
    if (bad) return `esconderia a página ${hostname} (${bad})`;
  }
  return '';
}

// devolve o primeiro problema que o motor causaria nas redes ('' = tudo certo)
function engineProblem(engine) {
  const hit = (url, sourceUrl, type) => {
    const r = engine.match(Request.fromRawDetails({ url, sourceUrl, type }));
    return r.match || r.redirect ? `${url.slice(0, 90)} (${type}) por ${String(r.filter || '').slice(0, 160)}` : '';
  };
  for (const [page, bases] of ESSENTIAL) {
    const p = hit(page, page, 'document') || hidesPage(engine, page);
    if (p) return p;
    for (const b of bases) {
      const x = hit(`${b}${PAIRS}.js`, page, 'script') || hit(`${b}${PAIRS}.css`, page, 'stylesheet') || hit(`${b}${PAIRS}`, page, 'xhr');
      if (x) return x;
    }
  }
  return sampleProblem(engine);
}
const parseEngine = (texts) => ElectronBlocker.parse(texts.join('\n'), {
  loadCosmeticFilters: true, loadNetworkFilters: true, enableMutationObserver: true, guessRequestTypeFromUrl: true
});
// monta o motor e confere; se alguma lista estragar os sites, deixa só ela de fora
function buildEngine(items) {
  const make = (list) => parseEngine([...list.map((x) => x.text), AFFILIATE_EXCEPTIONS]);
  let engine = make(items);
  let why = engineProblem(engine);
  if (!why) return { engine, used: items, skipped: [] };
  logFn('adblock: regra com defeito nas listas novas', why);
  const skipped = [];
  const used = items.filter((x) => { const bad = !!engineProblem(parseEngine([x.text])); if (bad) skipped.push(x.id); return !bad; });
  engine = make(used);
  why = engineProblem(engine);
  if (why || !used.length) throw new Error('as listas novas bloqueariam os próprios sites; mantendo as anteriores. ' + why);
  logFn('adblock: listas deixadas de fora', skipped.join(', '));
  return { engine, used, skipped };
}

let dir = '';
let blocker = null;
let logFn = () => {};
const sessions = new Map(); // session -> preloadId
let ipcReady = false;
let updating = null;

function hostsToFilters(text) {
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 2 || !/^(0\.0\.0\.0|127\.0\.0\.1|::1?)$/.test(parts[0])) continue;
    for (const h of parts.slice(1)) {
      if (/^(localhost|localhost\.localdomain|local|broadcasthost|0\.0\.0\.0)$/i.test(h)) continue;
      if (/^[a-z0-9.-]+$/i.test(h)) out.push(`||${h}^`);
    }
  }
  return out.join('\n');
}

function fetchText(url) {
  return new Promise((resolve, reject) => {
    const req = net.request({ url, redirect: 'follow' });
    const timer = setTimeout(() => { try { req.abort(); } catch {} reject(new Error('tempo esgotado')); }, 30000);
    const chunks = [];
    let size = 0;
    req.on('response', (res) => {
      if (res.statusCode !== 200) { clearTimeout(timer); reject(new Error('HTTP ' + res.statusCode)); return; }
      res.on('data', (c) => { size += c.length; if (size > 40 * 1024 * 1024) { try { req.abort(); } catch {} } else chunks.push(c); });
      res.on('end', () => { clearTimeout(timer); resolve(Buffer.concat(chunks).toString('utf8')); });
      res.on('error', (e) => { clearTimeout(timer); reject(e); });
    });
    req.on('error', (e) => { clearTimeout(timer); reject(e); });
    req.end();
  });
}

async function downloadList(l) {
  const file = path.join(dir, 'listas', l.id + '.txt');
  for (const url of l.urls) {
    try {
      let text = await fetchText(url);
      if (text.length < 200 || /^\s*<(!doctype|html)/i.test(text)) throw new Error('resposta inválida');
      if (l.hosts) text = hostsToFilters(text);
      await fsp.mkdir(path.dirname(file), { recursive: true });
      await fsp.writeFile(file, text);
      fresh++;
      return text;
    } catch (e) { logFn('adblock: lista falhou', l.id, url, String(e && e.message || e)); }
  }
  // sem internet / servidor fora: usa a cópia anterior, se houver
  try { return await fsp.readFile(file, 'utf8'); } catch { return ''; }
}

let fresh = 0; // listas realmente baixadas agora (as outras vieram da cópia guardada)
async function build() {
  fresh = 0;
  const items = [];
  for (let i = 0; i < LISTS.length; i += 6) { // baixa de 6 em 6
    const chunk = LISTS.slice(i, i + 6);
    const part = await Promise.all(chunk.map(downloadList));
    part.forEach((t, k) => { if (t) items.push({ id: chunk[k].id, text: cleanList(t) }); });
  }
  if (!items.length) throw new Error('nenhuma lista disponível');
  const { engine, used, skipped } = buildEngine(items);
  const ok = used.length;
  await fsp.mkdir(dir, { recursive: true });
  const put = async (name, data) => { const f = path.join(dir, name); await fsp.writeFile(f + '.tmp', data); await fsp.rename(f + '.tmp', f); };
  await put('motor.bin', Buffer.from(engine.serialize()));
  await put('motor.json', JSON.stringify({ v: ENGINE_VERSION, at: Date.now(), lists: ok, fresh, total: LISTS.length, skipped }));
  logFn('adblock: listas atualizadas', ok, 'de', LISTS.length);
  return engine;
}

function registerIpc() {
  if (ipcReady) return;
  ipcReady = true;
  ipcMain.handle('@ghostery/adblocker/inject-cosmetic-filters', (e, url, msg) => (blocker ? blocker.onInjectCosmeticFilters(e, url, msg) : undefined));
  ipcMain.handle('@ghostery/adblocker/is-mutation-observer-enabled', () => !!blocker);
}

// Carrega o motor salvo (rápido) e atualiza as listas uma vez por dia em segundo plano.
async function init(userDataDir, log, onReady) {
  dir = path.join(userDataDir, 'Bloqueador');
  if (log) logFn = log;
  registerIpc();
  let meta = null;
  try { meta = JSON.parse(await fsp.readFile(path.join(dir, 'motor.json'), 'utf8')); } catch {}
  if (meta && meta.v === ENGINE_VERSION) {
    try {
      const e = ElectronBlocker.deserialize(new Uint8Array(await fsp.readFile(path.join(dir, 'motor.bin'))));
      const why = engineProblem(e);
      if (why) logFn('adblock: motor salvo bloquearia os próprios sites; montando de novo', why); else blocker = e;
    } catch (e) { logFn('adblock: motor salvo ilegível', String(e)); }
  }
  if (!blocker) {
    // primeira vez: monta as listas agora
    try { await update(true); } catch (e) { logFn('adblock: não consegui atualizar', String(e && e.message || e)); }
  } else if (!isFresh(meta)) {
    // já tem as listas de antes: atualiza com calma depois de o app abrir (montar trava ~1 s)
    setTimeout(() => update().catch(() => {}), 90 * 1000).unref();
  }
  setInterval(() => update().catch(() => {}), 6 * 3600 * 1000).unref();
  // sem internet na primeira vez (o PC acabou de ligar): antes só tentava de novo depois de 6 horas
  const again = (i) => {
    if (blocker) return;
    setTimeout(async () => {
      if (blocker) return;
      try { await update(true); if (onReady) onReady(); } catch { again(i + 1); }
    }, RETRY[Math.min(i, RETRY.length - 1)]).unref();
  };
  again(0);
  return !!blocker;
}

async function update(force) {
  if (updating) return updating;
  updating = (async () => {
    try {
      if (!force) {
        try {
          const meta = JSON.parse(await fsp.readFile(path.join(dir, 'motor.json'), 'utf8'));
          if (blocker && isFresh(meta)) return status();
        } catch {}
      }
      blocker = await build();
      return status();
    } finally { updating = null; }
  })();
  return updating;
}

function status() {
  let meta = {};
  try { meta = JSON.parse(fs.readFileSync(path.join(dir, 'motor.json'), 'utf8')); } catch {}
  return { ready: !!blocker, at: meta.at || 0, lists: meta.lists || 0, total: LISTS.length };
}

// uma regra tentou bloquear uma peça da própria rede: deixa passar e anota (sem encher o log)
let coreWarns = 0;
function warnCore(url) {
  if (++coreWarns <= 5) logFn('adblock: regra ignorada, ela bloquearia a própria rede', url.split('?')[0].slice(0, 120));
}

// Liga/desliga numa sessão (cada rede tem a sua). Os handlers chamam o motor atual, então
// atualizar as listas não precisa religar nada.
function enable(ses) {
  if (sessions.has(ses)) return;
  ses.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (d, cb) => {
    if (!blocker) return cb({});
    let answered = false;
    const reply = (r) => {
      if (answered) return;
      answered = true;
      if (r && (r.cancel || r.redirectURL)) {
        if (isCore(d.url, d.resourceType)) { warnCore(d.url); return cb({}); }
      } else { try { remember(d, d.referrer || (d.webContents && d.webContents.getURL())); } catch {} }
      cb(r || {});
    };
    try { blocker.onBeforeRequest(d, reply); } catch { reply({}); }
  });
  ses.webRequest.onHeadersReceived({ urls: ['<all_urls>'] }, (d, cb) => { if (!blocker) return cb({}); try { blocker.onHeadersReceived(d, cb); } catch { cb({}); } });
  let id;
  try { id = ses.registerPreloadScript({ type: 'frame', filePath: PRELOAD }); } catch (e) { logFn('adblock: preload falhou', String(e)); }
  sessions.set(ses, id);
}
function disable(ses) {
  if (!sessions.has(ses)) return;
  const id = sessions.get(ses);
  sessions.delete(ses);
  try { ses.webRequest.onBeforeRequest(null); } catch {}
  try { ses.webRequest.onHeadersReceived(null); } catch {}
  try { if (id) ses.unregisterPreloadScript(id); } catch {}
}

module.exports = { remember, seen, isCore, cleanList, buildEngine, engineProblem, RETRY, init, update, status, enable, disable, LISTS, hostsToFilters, AFFILIATE_EXCEPTIONS };
