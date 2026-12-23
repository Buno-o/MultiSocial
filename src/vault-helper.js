// Processo auxiliar que sela o cofre depois que o MultiSocial fecha.
// O app principal não consegue criptografar as próprias pastas enquanto está aberto (o
// navegador embutido mantém os arquivos em uso), então ele abre este auxiliar, passa a chave
// pela entrada padrão (nunca por linha de comando nem por arquivo) e fecha. O auxiliar espera o
// app terminar, sela as pastas e sai. Não usa a pasta de dados do app.
//
//  --ms-vault-seal                 fechamento normal: sem janela
//  --ms-vault-seal --desligando    o Windows está desligando: mostra uma janelinha e segura o
//                                  desligamento pelos segundos necessários para trancar tudo
//  --ms-vault-seal --sobras        pastas que ficaram abertas (faltou luz): tranca com a chave pública
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Worker } = require('worker_threads');
const { run } = require('./vault-seal');

const arg = (k) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : ''; };
const has = (k) => process.argv.includes(`--${k}`);
const dir = arg('dir');
const ppid = parseInt(arg('ppid'), 10) || 0;
try { app.setPath('userData', path.join(os.tmpdir(), 'MultiSocial-cofre')); } catch {}
try { app.disableHardwareAcceleration(); } catch {}

const VAULT_DIR = path.join(dir, 'Vault');
const LOCK = path.join(VAULT_DIR, 'selando.lock');
const READY = path.join(VAULT_DIR, 'desligando.pronto');
const note = (...a) => { try { fs.appendFileSync(path.join(VAULT_DIR, 'cofre.log'), `[${new Date().toISOString()}] ${a.join(' ')}\n`); } catch {} };
function finish(code) {
  try { const cur = fs.readFileSync(LOCK, 'utf8').trim(); if (cur === String(process.pid)) fs.rmSync(LOCK, { force: true }); } catch {}
  try { fs.rmSync(READY, { force: true }); } catch {}
  process.exit(code);
}

let job = null;
if (dir && path.isAbsolute(dir) && fs.existsSync(VAULT_DIR)) {
  try {
    if (has('sobras')) job = { dir, pub: fs.readFileSync(path.join(VAULT_DIR, 'publica.key'), 'utf8').trim() };
    else job = { dir, ppid, key: fs.readFileSync(0, 'utf8').trim() };
  } catch {}
}

if (!job) finish(2);
else if (!has('desligando')) {
  let code = 1;
  try { code = run(job); } catch {}
  finish(code);
} else {
  let done = false;
  app.on('window-all-closed', () => {});
  app.whenReady().then(() => {
    const w = new BrowserWindow({
      width: 440, height: 150, frame: false, resizable: false, minimizable: false, alwaysOnTop: true, center: true,
      title: 'MultiSocial: trancando seus dados (alguns segundos)', backgroundColor: '#050606',
      webPreferences: { sandbox: true, contextIsolation: true, javascript: false }
    });
    w.on('page-title-updated', (e) => e.preventDefault());
    w.on('close', (e) => { if (!done) e.preventDefault(); });
    // segura o desligamento só enquanto estiver trancando
    w.on('query-session-end', (e) => { note('desligamento: o Windows perguntou ao auxiliar; segurando:', !done); if (!done) e.preventDefault(); });
    w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<meta charset="utf-8"><body style="margin:0;height:100vh;display:grid;place-content:center;text-align:center;background:#050606;color:#e8ecef;font:15px Segoe UI,sans-serif"><b style="font-size:17px">Trancando seus dados…</b><p style="color:#8a929c;margin:8px 0 0">O computador desliga em seguida, em alguns segundos.</p>'));
    try { fs.writeFileSync(READY, String(process.pid)); } catch {}
    note('desligamento: auxiliar na tela');
    const end = (code) => { if (done) return; done = true; finish(code); };
    try {
      const wk = new Worker(path.join(__dirname, 'vault-seal.js'), { workerData: { msVaultSeal: job } });
      wk.on('message', end);
      wk.on('error', () => end(1));
      wk.on('exit', () => end(1));
    } catch { let c = 1; try { c = run(job); } catch {} end(c); }
  });
}
