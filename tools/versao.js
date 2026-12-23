// Numeração do MultiSocial: o último número tem no máximo UM dígito (v1.13.9 -> v1.14.0, nunca v1.13.10).
//   node tools/versao.js            confere a versão atual (usado antes de compilar)
//   node tools/versao.js proxima    grava a próxima versão no package.json e no package-lock.json
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const pkgFile = path.join(root, 'package.json');
const lockFile = path.join(root, 'package-lock.json');
function next(v) {
  let [a, b, c] = v.split('.').map(Number);
  if (c < 9) c++; else { c = 0; b++; }
  return [a, b, c].join('.');
}
const valid = (v) => /^\d+\.\d+\.\d$/.test(v);
module.exports = { next, valid };
if (require.main === module) {
  const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
  if (process.argv[2] === 'proxima') {
    const v = next(pkg.version);
    for (const f of [pkgFile, lockFile]) {
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      j.version = v;
      if (j.packages && j.packages['']) j.packages[''].version = v;
      fs.writeFileSync(f, JSON.stringify(j, null, 2) + '\n');
    }
    console.log(`${pkg.version} -> ${v}`);
  } else {
    const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8')).version;
    if (!valid(pkg.version)) { console.error(`Versão ${pkg.version} inválida: o último número só pode ter um dígito. Use ${next(pkg.version.replace(/\d+$/, '9'))}.`); process.exit(1); }
    if (lock !== pkg.version) { console.error(`package-lock.json está em ${lock} e package.json em ${pkg.version}.`); process.exit(1); }
    console.log('versão ok:', pkg.version);
  }
}
