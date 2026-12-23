// Processo auxiliar que tranca (sela) o cofre depois que o MultiSocial fecha.
// O app principal não consegue criptografar as próprias pastas enquanto está aberto (o
// navegador embutido mantém os arquivos em uso), então quem faz isso é este auxiliar. A chave vem
// pela entrada padrão (nunca por linha de comando nem por arquivo). Não usa a pasta de dados do app.
//
//  --ms-vault-seal --guarda   abre junto com o cofre e fica parado esperando (sem janela na tela, sem
//                             gastar processador). Quando o app fecha, trava ou é encerrado, tranca
//                             tudo. Se o Windows estiver desligando, segura o desligamento pelos
//                             segundos necessários. Precisa já estar aberto: durante o desligamento o
//                             Windows não deixa abrir programas novos (testado no Windows Server).
//  --ms-vault-seal            reserva, se o guardião não estiver aberto: aberto na hora de fechar
//  --ms-vault-seal --sobras   pastas que ficaram abertas (faltou luz): tranca com a chave pública
const { app, BaseWindow } = require('electron');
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
try { app.disableHardwareAcceleration(); app.commandLine.appendSwitch('in-process-gpu'); } catch {}

const VAULT_DIR = path.join(dir, 'Vault');
const LOCK = path.join(VAULT_DIR, 'selando.lock');
const HOLDING = path.join(VAULT_DIR, 'desligando'); // avisa o app que o guardião já respondeu "espere"
const note = (...a) => { try { fs.appendFileSync(path.join(VAULT_DIR, 'cofre.log'), `[${new Date().toISOString()}] ${a.join(' ')}\n`); } catch {} };
function finish(code) {
  try { const cur = fs.readFileSync(LOCK, 'utf8').trim(); if (cur === String(process.pid)) fs.rmSync(LOCK, { force: true }); } catch {}
  try { fs.rmSync(HOLDING, { force: true }); } catch {}
  process.exit(code);
}

function guard() {
  let key = '';
  let started = false; // já está trancando
  let done = false;
  let asked = false;   // o Windows está desligando
  let w = null;
  const end = (code) => {
    if (done) return;
    done = true;
    if (asked) note('desligamento: pronto, o Windows pode desligar');
    finish(code);
  };
  const seal = () => {
    if (started) return;
    started = true;
    if (!key) return end(3);
    try { fs.writeFileSync(LOCK, String(process.pid)); } catch {}
    const job = { dir, ppid, key, fast: asked };
    // em outra linha de execução, para esta continuar respondendo ao Windows
    try {
      const wk = new Worker(path.join(__dirname, 'vault-seal.js'), { workerData: { msVaultSeal: job } });
      wk.on('message', end);
      wk.on('error', () => { let c = 1; try { c = run(job); } catch {} end(c); });
      wk.on('exit', () => end(1));
    } catch { let c = 1; try { c = run(job); } catch {} end(c); }
  };
  // 1ª linha: a chave. "cancelar": cofre desligado ou app sendo apagado. Fim: o app fechou.
  const buf = Buffer.alloc(256);
  let text = '';
  const next = () => fs.read(0, buf, 0, buf.length, null, (e, n) => {
    if (e || !n) return seal();
    text += buf.toString('utf8', 0, n);
    for (let i; (i = text.indexOf('\n')) >= 0;) {
      const line = text.slice(0, i).trim();
      text = text.slice(i + 1);
      if (line === 'cancelar') { if (!started) finish(0); } else if (!key && /^[0-9a-f]{64}$/.test(line)) key = line;
    }
    next();
  });
  next();
  app.on('window-all-closed', () => {});
  app.whenReady().then(() => {
    // janela escondida: é por ela que o Windows avisa que vai desligar
    w = new BaseWindow({ width: 420, height: 90, show: false, frame: false, resizable: false, center: true, skipTaskbar: true, title: 'MultiSocial: trancando seus dados (alguns segundos)', backgroundColor: '#050606' });
    w.on('close', (e) => { if (!done) e.preventDefault(); });
    w.on('query-session-end', (e) => {
      if (process.env.MS_GD && !asked) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400);
      note('guardião: pergunta; pronto', done);
      if (done) return;
      e.preventDefault(); // "espere": só até terminar de trancar
      if (!asked) { asked = true; note('desligamento: segurando o Windows até trancar os dados'); try { w.showInactive(); } catch {} }
      try { fs.writeFileSync(HOLDING, String(process.pid)); } catch {}
    });
  });
}

if (!dir || !path.isAbsolute(dir) || !fs.existsSync(VAULT_DIR)) finish(2);
else if (has('guarda')) guard();
else {
  let code = 1;
  try {
    code = has('sobras') ? run({ dir, pub: fs.readFileSync(path.join(VAULT_DIR, 'publica.key'), 'utf8').trim() })
      : run({ dir, ppid, key: fs.readFileSync(0, 'utf8').trim() });
  } catch (e) { note('erro', String(e && e.message || e)); }
  finish(code);
}
