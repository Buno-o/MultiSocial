// roda dentro do app (na sessão do usuário de teste)
const fs = require('fs'), path = require('path'), http = require('http'), cp = require('child_process'), crypto = require('crypto');
const { app, dialog } = require('electron');
const T = 'C:\\t'; const L = (...a) => fs.appendFileSync(T + '\\app.log', `[${new Date().toISOString()}] ${a.join(' ')}\n`);
const x = global.__x; const CC = fs.readFileSync(T + '\\cenario.txt', 'utf8'); if (/^tarde/.test(CC)) process.env.MS_GD = '1'; if (/sem/.test(CC)) process.env.MS_NOWAIT = '1'; const sl = (ms) => new Promise((r) => setTimeout(r, ms));
dialog.showMessageBox = async (...a) => { L('CAIXA', a[a.length - 1].message); return { response: 1 }; };
process.on('uncaughtException', (e) => L('EX', e.stack)); process.on('unhandledRejection', (e) => L('RJ', e && e.stack || e));
http.createServer((q, s) => { s.writeHead(200, { 'Content-Type': 'text/html' }); s.end('x'); }).listen(8796);
app.whenReady().then(async () => {
  try {
    await sl(4000); L('app aberto', app.getPath('userData'), process.execPath, 'sessão', process.env.SESSIONNAME);
    x("setPin")('', '1234'); L('cofre', JSON.stringify(x("enableVault")('1234')));
    fs.writeFileSync(T + '\\key.txt', x('vaultKey').toString('hex'));
    x("store").set('custom', [{ id: 'custom-a', name: 'A', url: 'http://localhost:8796/a', color: ['#111111', '#222222'], glyph: 'a' }]);
    const t = x("createServiceTab")('custom-a'); await sl(2500);
    await t.view.webContents.executeJavaScript(`localStorage.login='sim';document.cookie='c=1;max-age=99999'`);
    const d = path.join(app.getPath('userData'), 'Partitions', 'ms-custom-a', 'Peso'); fs.mkdirSync(d, { recursive: true });
    for (let i = 0; i < 5; i++) fs.writeFileSync(path.join(d, 'g' + i), crypto.randomBytes(100 * 1024 * 1024));
    for (let i = 0; i < 2500; i++) fs.writeFileSync(path.join(d, 'p' + i), crypto.randomBytes(9000));
    await sl(6000);
    x("win").on('query-session-end', (e) => L('query-session-end', JSON.stringify(e.reasons))); x("win").on('session-end', (e) => L('session-end', JSON.stringify(e.reasons)));
    const C = fs.readFileSync(T + '\\cenario.txt', 'utf8').trim(); L('guardião', x('guardian') && x('guardian').pid, 'cenário', C, 'visível', x("win").isVisible(), 'minimizada', x("win").isMinimized());
    if (C.includes('motivo')) {
      const koffi = require('C:\\t\\nm\\node_modules\\koffi'); const u32 = koffi.load('user32.dll');
      const fn = u32.func('bool __stdcall ShutdownBlockReasonCreate(void *hWnd, str16 reason)');
      const h = x("win").getNativeWindowHandle().readBigUInt64LE(0); L('motivo registrado', fn(h, 'Trancando seus dados'));
    }
    process.on('exit', () => L('app saiu'));
    L('pronto; pedindo para sair da conta'); fs.writeFileSync(T + '\\PRONTO', '1'); await sl(500);
    if (C.includes('matar')) { await sl(3000); L('app morto à força'); process.kill(process.pid, 'SIGKILL'); }
    if (C.includes('shutdownl')) cp.spawn('shutdown.exe', ['/l'], { detached: true, stdio: 'ignore' });
  } catch (e) { L('ERRO', e.stack); }
});
