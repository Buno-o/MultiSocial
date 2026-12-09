// Testes do cofre (rodar com Node, sem o app): node tools/security-tests/cofre-test.js
const v = require('../../src/vault'); const fs = require('fs'); const os = require('os'); const path = require('path'); const crypto = require('crypto');
const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-cofre-'));
fs.mkdirSync(path.join(d, 'Partitions', 'ms-x', 'sub'), { recursive: true }); fs.mkdirSync(path.join(d, 'Vault'));
fs.writeFileSync(path.join(d, 'Partitions', 'ms-x', 'sub', 'a.txt'), 'SEGREDO');
fs.writeFileSync(path.join(d, 'Partitions', 'ms-x', 'big.bin'), crypto.randomBytes(5e6));
const md5 = (f) => crypto.createHash('md5').update(fs.readFileSync(f)).digest('hex');
const h1 = md5(path.join(d, 'Partitions', 'ms-x', 'big.bin'));
const key = crypto.randomBytes(32);
v.sealAllSync(path.join(d, 'Partitions'), path.join(d, 'Vault'), key);
const f = path.join(d, 'Vault', 'ms-x.msv'); const good = fs.readFileSync(f);
const R = (id, ok, msg) => console.log(`[${ok ? 'SEGURO' : 'VULNERÁVEL'}] ${id}: ${msg}`);
(async () => {
  R('C10 texto aberto no cofre', !good.toString('latin1').includes('SEGREDO') && !fs.existsSync(path.join(d, 'Partitions', 'ms-x')), 'conteúdo criptografado e pasta aberta apagada');
  const bad = Buffer.from(good); bad[100] ^= 1; fs.writeFileSync(f, bad);
  let r = await v.openAll(path.join(d, 'Partitions'), path.join(d, 'Vault'), key);
  R('C11 cofre adulterado', r.failed.length === 1 && !fs.existsSync(path.join(d, 'Partitions', 'ms-x')), 'recusado, nada extraído');
  fs.rmSync(f + '.ilegivel'); fs.writeFileSync(f, good);
  r = await v.openAll(path.join(d, 'Partitions'), path.join(d, 'Vault'), crypto.randomBytes(32));
  R('C12 chave errada', r.failed.length === 1, 'recusada');
  fs.renameSync(f + '.ilegivel', f);
  r = await v.openAll(path.join(d, 'Partitions'), path.join(d, 'Vault'), key);
  console.log(`[${md5(path.join(d, 'Partitions', 'ms-x', 'big.bin')) === h1 ? 'OK' : 'FALHA'}] C13 abrir com a chave certa: arquivos idênticos`);
  fs.rmSync(d, { recursive: true, force: true });
})();
