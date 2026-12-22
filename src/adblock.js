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
const { ElectronBlocker } = require('@ghostery/adblocker-electron');

const PRELOAD = require.resolve('@ghostery/adblocker-electron-preload');
const DAY = 24 * 3600 * 1000;
const RETRY = [60e3, 3 * 60e3, 10 * 60e3, 30 * 60e3]; // sem internet na primeira vez: tenta de novo nesses intervalos
// listas em dia? (se a maioria falhou ao baixar, tenta de novo em 2 h em vez de esperar um dia)
const isFresh = (m) => !!m && m.v === ENGINE_VERSION && Date.now() - m.at < ((m.fresh === undefined ? m.lists : m.fresh) < LISTS.length * 0.6 ? 2 * 3600 * 1000 : DAY);
const ENGINE_VERSION = 1; // muda quando a lista de listas muda (força reconstruir)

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
  const texts = [];
  let ok = 0;
  for (let i = 0; i < LISTS.length; i += 6) { // baixa de 6 em 6
    const part = await Promise.all(LISTS.slice(i, i + 6).map(downloadList));
    for (const t of part) if (t) { texts.push(t); ok++; }
  }
  if (!ok) throw new Error('nenhuma lista disponível');
  texts.push(AFFILIATE_EXCEPTIONS);
  const engine = ElectronBlocker.parse(texts.join('\n'), {
    loadCosmeticFilters: true, loadNetworkFilters: true, enableMutationObserver: true, guessRequestTypeFromUrl: true
  });
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(path.join(dir, 'motor.bin'), Buffer.from(engine.serialize()));
  await fsp.writeFile(path.join(dir, 'motor.json'), JSON.stringify({ v: ENGINE_VERSION, at: Date.now(), lists: ok, fresh, total: LISTS.length }));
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
    try { blocker = ElectronBlocker.deserialize(new Uint8Array(await fsp.readFile(path.join(dir, 'motor.bin')))); } catch (e) { logFn('adblock: motor salvo ilegível', String(e)); }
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

// Liga/desliga numa sessão (cada rede tem a sua). Os handlers chamam o motor atual, então
// atualizar as listas não precisa religar nada.
function enable(ses) {
  if (sessions.has(ses)) return;
  ses.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (d, cb) => { if (!blocker) return cb({}); try { blocker.onBeforeRequest(d, cb); } catch { cb({}); } });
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

module.exports = { RETRY, init, update, status, enable, disable, LISTS, hostsToFilters, AFFILIATE_EXCEPTIONS };
