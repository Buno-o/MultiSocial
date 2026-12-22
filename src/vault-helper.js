// Processo auxiliar que sela o cofre depois que o MultiSocial fecha.
// O app principal não consegue criptografar as próprias pastas enquanto está aberto (o
// navegador embutido mantém os arquivos em uso), então ele abre este auxiliar, passa a chave
// pela entrada padrão (nunca por linha de comando nem por arquivo) e fecha. O auxiliar espera o
// app terminar, sela as pastas e sai. Não abre janelas nem usa a pasta de dados do app.
const { app } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vault = require('./vault');

const arg = (k) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : ''; };
const dir = arg('dir');
const ppid = parseInt(arg('ppid'), 10);
try { app.setPath('userData', path.join(os.tmpdir(), 'MultiSocial-cofre')); } catch {}
try { app.disableHardwareAcceleration(); } catch {}

const VAULT_DIR = path.join(dir, 'Vault');
const LOCK = path.join(VAULT_DIR, 'selando.lock');
const logFile = path.join(VAULT_DIR, 'cofre.log');
try { if (fs.statSync(logFile).size > 256 * 1024) fs.renameSync(logFile, logFile + '.antigo'); } catch {}
const log = (...a) => { try { fs.appendFileSync(logFile, `[${new Date().toISOString()}] ${a.join(' ')}\n`); } catch {} };
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

function main() {
  if (!dir || !path.isAbsolute(dir) || !fs.existsSync(VAULT_DIR)) return 2;
  let key;
  try { key = Buffer.from(fs.readFileSync(0, 'utf8').trim(), 'hex'); } catch { return 3; }
  if (key.length !== 32) return 3;
  let check = '';
  try { check = fs.readFileSync(path.join(VAULT_DIR, 'chave.check'), 'utf8').trim(); } catch {}
  if (check !== vault.checkValue(key)) { log('chave não confere; nada foi selado'); return 4; }
  // espera o MultiSocial fechar de verdade
  for (let i = 0; ppid && alive(ppid) && i < 600; i++) sleep(200);
  // ainda aberto depois de 2 min: selar agora apagaria dados em uso. Deixa como está; na próxima
  // abertura as pastas abertas continuam valendo e são seladas ao fechar.
  if (ppid && alive(ppid)) { log('o app não fechou; nada foi selado'); return 6; }
  // os processos do navegador podem segurar arquivos por mais alguns segundos
  for (let attempt = 1; attempt <= 40; attempt++) {
    try {
      const n = vault.sealAllSync(path.join(dir, 'Partitions'), VAULT_DIR, key, log);
      log('cofre selado:', n, 'pasta(s)');
      return 0;
    } catch (e) {
      if (!['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'].includes(e.code) || attempt === 40) { log('falha ao selar', String(e && e.message || e)); return 5; }
      sleep(1500);
    }
  }
  return 5;
}

let code = 1;
try { code = main(); } catch (e) { log('erro', String(e && e.stack || e)); }
try { const cur = fs.readFileSync(LOCK, 'utf8').trim(); if (cur === String(process.pid)) fs.rmSync(LOCK, { force: true }); } catch {}
process.exit(code);
