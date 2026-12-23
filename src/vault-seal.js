// Tranca as pastas de dados das redes. Usado pelo processo auxiliar (vault-helper.js), direto ou
// numa linha separada (worker) quando há uma janela na tela durante o desligamento do Windows.
const fs = require('fs');
const path = require('path');
const { isMainThread, parentPort, workerData } = require('worker_threads');
const vault = require('./vault');

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

// key: chave do cofre em hexadecimal, ou pub: só a chave pública (tranca sem poder abrir)
// fast: o Windows está desligando, não espera mais que o necessário
function run({ dir, ppid, key, pub, fast }) {
  const VAULT_DIR = path.join(dir, 'Vault');
  const logFile = path.join(VAULT_DIR, 'cofre.log');
  try { if (fs.statSync(logFile).size > 256 * 1024) fs.renameSync(logFile, logFile + '.antigo'); } catch {}
  const log = (...a) => { try { fs.appendFileSync(logFile, `[${new Date().toISOString()}] ${a.join(' ')}\n`); } catch {} };
  let k;
  if (pub) k = { pub };
  else {
    k = Buffer.from(String(key || ''), 'hex');
    if (k.length !== 32) return 3;
    let check = '';
    try { check = fs.readFileSync(path.join(VAULT_DIR, 'chave.check'), 'utf8').trim(); } catch {}
    if (check !== vault.checkValue(k)) { log('chave não confere; nada foi selado'); return 4; }
  }
  // espera o MultiSocial fechar de verdade
  for (let i = 0; ppid && alive(ppid) && i < 600; i++) sleep(200);
  // ainda aberto depois de 2 min: selar agora apagaria dados em uso. Deixa como está; na próxima
  // abertura as pastas abertas continuam valendo e são seladas ao fechar.
  if (ppid && alive(ppid)) { log('o app não fechou; nada foi selado'); return 6; }
  // os processos do navegador terminam um instante depois do app (e ainda gravam cache)
  if (ppid) sleep(700);
  // e podem segurar arquivos por mais alguns segundos
  for (let attempt = 1; attempt <= 60; attempt++) {
    try {
      const n = vault.sealAllSync(path.join(dir, 'Partitions'), VAULT_DIR, k, log);
      log('cofre selado:', n, 'pasta(s)', pub ? '(sobras, sem o PIN)' : '');
      for (const ms of fast ? [300] : [500, 1000, 1500]) {
        sleep(ms);
        try { vault.sweepStray(path.join(dir, 'Partitions'), VAULT_DIR, log); } catch (e) { log('sobra de cache em uso', String(e && e.message || e)); }
      }
      return 0;
    } catch (e) {
      if (!['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'].includes(e.code) || attempt === 60) { log('falha ao selar', String(e && e.message || e)); return 5; }
      sleep(attempt < 10 ? 300 : 1500);
    }
  }
  return 5;
}

if (!isMainThread && workerData && workerData.msVaultSeal) {
  let code = 1;
  try { code = run(workerData.msVaultSeal); } catch {}
  parentPort.postMessage(code);
}
module.exports = { run };
