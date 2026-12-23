const v = require('../../src/vault.js'), fs = require('fs'), path = require('path'); const u = process.argv[2];
(async () => { try { const key = Buffer.from(fs.readFileSync('C:\\t\\key.txt', 'utf8').trim(), 'hex'); const r = await v.openAll('C:\\t\\abre', path.join(u, 'Vault'), key); console.log('abrir', JSON.stringify(r));
  const d = 'C:\\t\\abre\\ms-custom-a'; const n = fs.readdirSync(d + '\\Peso'); const ls = fs.readdirSync(d + '\\Local Storage\\leveldb').map((f) => fs.readFileSync(d + '\\Local Storage\\leveldb\\' + f).toString('latin1')).join('');
  console.log(n.length === 2504 && /login/.test(ls) ? 'RESULTADO: TRANCOU no desligamento e abre inteiro' : 'RESULTADO: dados incompletos ' + n.length); } catch (e) { console.log('RESULTADO: FALHOU', e.message); } })();
