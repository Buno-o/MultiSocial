// Configurações persistentes em %APPDATA%/MultiSocial (config.dat criptografado)
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  confirmClose: true,         // perguntar antes de fechar no X
  restoreTabs: true,
  lastTabs: [],
  startWithWindows: false,
  startMinimized: false,
  notifications: true,
  flashTaskbar: true,
  downloadDir: '',
  askDownload: false,
  hidden: [],                 // redes ocultas no início
  dock: ['whatsapp', 'instagram', 'gmail', 'telegram', 'youtube'],
  custom: [],                 // sites personalizados {id,name,url,color,glyph}
  favicons: {},
  theme: 'dark',              // 'dark' | 'light'
  iconSize: 'medium',         // 'small' | 'medium' | 'large'
  hwAccel: true,
  order: [],                  // ordem dos ícones no início (drag & drop)
  mediaBar: 'auto',           // barra de tempo/volume nos vídeos: 'auto' | 'all' | 'off'
  spellLang: 'pt',            // corretor ortográfico: 'pt' | 'pt-en' | 'off'
  micMode: 'natural',         // 'natural' | 'balanced' | 'studio' | 'site' (processamento do microfone)
  micDriverProcessing: true,  // usa a redução de ruído do driver/Windows (desliga captura RAW do Chromium)
  externalLinks: true,        // links para outros sites abrem no navegador padrão
  linksInApp: {},             // { serviceId: false } = links desse site sempre no navegador padrão
  portableExe: '',            // último .exe portátil usado (para o atualizador e os atalhos)
  shellIcon: '',              // último ícone aplicado na barra de tarefas/atalhos
  pinFailCount: 0,             // PINs errados seguidos (não zera ao fechar/reiniciar)
  wipeAfterFails: true,       // apagar tudo com 15 PINs errados seguidos
  disguiseOn: true,           // modo disfarce (atalho troca a tela por uma planilha/imagem)
  disguiseKey: 'ctrl+shift+h',
  disguiseImage: '',          // imagem escolhida (data URL); vazio = planilha padrão
  adblock: null,               // bloqueador de anúncios: null = ainda não perguntou
  adblockOff: {},             // { serviceId: true } = bloqueador desligado nessa rede
  bgFreeze: true,             // congela redes (não mensageiros) com o app minimizado/bloqueado
  audioSaver: true,           // pausa o áudio parado das páginas em segundo plano
  suspendMinutes: 15,         // suspende abas inativas (0 = nunca) para economizar RAM
  lazyTabs: true,             // abas restauradas só carregam quando abertas
  alive: {},                  // por rede: true = nunca suspender
  mobile: {},                 // por rede: true = modo celular
  icons: {},                  // logos buscadas dos sites
  iconBest: {},               // melhor logo escolhida entre várias fontes
  iconsFetchedAt: 0,
  faviconsV: 0,
  gen: {},                    // geração da pasta de dados de cada rede (muda ao sair da conta)
  pendingWipe: [],            // pastas a apagar na próxima abertura
  pinN: 0,
  notifNoText: false,         // notificações sem a prévia do texto (só o nome e "Nova notificação")
  hideNotifWhenLocked: false, // não mostrar notificações com o app bloqueado
  pinHash: '',                // PIN (scrypt)
  pinSalt: '',
  lockOnStart: false,          // bloquear ao abrir (o PIN é obrigatório, o bloqueio automático é opcional)
  lockOnHide: false,
  autoLockMinutes: 0,
  bgPlay: {},                 // por rede: true = continua tocando em 2º plano (sobrepõe o padrão)
  disablePasskeys: true,      // bloqueia popup de chave de acesso/pendrive
  perms: {},                  // permissões lembradas por rede
  autoUpdateCheck: true,
  skipVersion: '',
  lastUpdateCheck: 0,
  zoom: {},
  windowBounds: null,
  maximized: false,
  vault: null                 // cofre: chave embrulhada pelo PIN {salt,N,iv,tag,data}
};

// O config fica criptografado (config.dat) com a proteção de dados do Windows (DPAPI), ligada à
// conta do usuário: copiado para outro PC ou outra conta, é ilegível. Como essa proteção só
// funciona depois que o app termina de iniciar, as poucas opções lidas antes disso (aceleração
// de vídeo, microfone) ficam também em boot.json, sem nada pessoal.
const BOOT_KEYS = ['hwAccel', 'micDriverProcessing'];

let file = null;      // config.json (versões antigas / sem criptografia disponível)
let encFile = null;   // config.dat (criptografado)
let bootFile = null;  // boot.json
let data = null;
let timer = null;
let encReady = false; // config.dat já foi lido (ou não existe)
let safe = null;      // safeStorage do Electron
let frozen = false;   // reset em andamento: não grava mais nada
let early = {};       // valores definidos antes de ler o config.dat
let loadError = '';
let savedTxt = '';    // último conteúdo gravado (não regrava se nada mudou)
let savedBoot = '';

const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

function init(userDataDir) {
  file = path.join(userDataDir, 'config.json');
  encFile = path.join(userDataDir, 'config.dat');
  bootFile = path.join(userDataDir, 'boot.json');
  data = Object.assign({}, DEFAULTS);
  try { Object.assign(data, readJson(file)); } catch {}
  try { const b = readJson(bootFile); for (const k of BOOT_KEYS) if (k in b) data[k] = b[k]; } catch {}
  return data;
}

// Chamado quando o app termina de iniciar: lê o config criptografado e passa a gravar só nele.
function finishLoad(safeStorage) {
  try { safe = safeStorage && safeStorage.isEncryptionAvailable() ? safeStorage : null; } catch { safe = null; }
  const bak = encFile + '.bak';
  if (fs.existsSync(encFile) || fs.existsSync(bak)) {
    if (!safe) { loadError = 'criptografia do Windows indisponível'; encReady = true; return; }
    let obj = null;
    try { obj = readEnc(encFile); } catch (e) {
      loadError = String(e && e.message || e);
      // arquivo estragado (ex.: faltou luz bem na hora de gravar): usa a cópia de segurança
      try { obj = readEnc(bak); loadError += ' (recuperado da cópia de segurança)'; } catch {}
      try { fs.renameSync(encFile, encFile + '.ilegivel'); } catch {}
      // nem a cópia abre: não é desta conta do Windows (copiado de outro PC/usuário)
      if (!obj) { try { fs.renameSync(bak, bak + '.ilegivel'); } catch {} }
    }
    data = Object.assign({}, DEFAULTS, obj || {}, early);
  }
  encReady = true;
  saveNow();
}

// lê e abre o config criptografado; se o arquivo estiver em uso (antivírus), tenta por ~2 s
function readEnc(f) {
  for (let i = 0; ; i++) {
    let raw;
    try { raw = fs.readFileSync(f); } catch (e) {
      if (!['EBUSY', 'EPERM', 'EACCES'].includes(e.code) || i >= 10) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
      continue;
    }
    const obj = JSON.parse(safe.decryptString(raw));
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('config inválido');
    return obj;
  }
}

// Grava num arquivo temporário, espera chegar ao disco e só então troca: com queda de energia
// fica o arquivo antigo ou o novo, nunca um pela metade.
function writeAtomic(f, buf) {
  const tmp = f + '.tmp';
  const fd = fs.openSync(tmp, 'w');
  try { fs.writeFileSync(fd, buf); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, f);
}

function saveNow() {
  clearTimeout(timer);
  if (frozen) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const boot = {};
    for (const k of BOOT_KEYS) boot[k] = data[k];
    const bootTxt = JSON.stringify(boot);
    if (bootTxt !== savedBoot) { writeAtomic(bootFile, bootTxt); savedBoot = bootTxt; }
    if (!encReady) return;
    if (safe) {
      const txt = JSON.stringify(data);
      if (txt === savedTxt) return; // nada mudou
      const enc = safe.encryptString(txt);
      writeAtomic(encFile, enc);
      savedTxt = txt;
      writeAtomic(encFile + '.bak', enc); // cópia de segurança (sempre igual, também criptografada)
      try { fs.rmSync(file, { force: true }); } catch {}
    } else if (!fs.existsSync(encFile)) {
      writeAtomic(file, JSON.stringify(data, null, 2));
    }
  } catch (e) { console.error('config save failed', e); }
}

function save() {
  clearTimeout(timer);
  timer = setTimeout(saveNow, 300);
}

module.exports = {
  init,
  finishLoad,
  get: (k) => data[k],
  has: (k) => Object.prototype.hasOwnProperty.call(DEFAULTS, k),
  set: (k, v) => { data[k] = v; if (!encReady) early[k] = v; save(); },
  all: () => data,
  saveNow,
  freeze: () => { frozen = true; clearTimeout(timer); },
  encrypted: () => !!safe,
  loadError: () => loadError
};
