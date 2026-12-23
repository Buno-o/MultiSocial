// Regra com defeito numa lista de filtros não pode impedir as redes de abrir.
// Uso: node_modules/electron/dist/electron --no-sandbox tools/security-tests/bloqueador-test.js
const { app } = require('electron');
const path = require('path');
const a = require(path.join(__dirname, '..', '..', 'src', 'adblock.js'));
const R = (ok, n, d = '') => { console.log((ok ? 'OK    ' : 'FALHA ') + n, d); if (!ok) process.exitCode = 1; };
// a regra real de 22/12/2026 (uBlock filters), que parou WhatsApp, Instagram, Facebook e Gmail
const REAL = String.raw`/^https:\/\/[0-9a-z]{6,12}\.(?:com|de|in)(?:\/[a-z]{2,10}){1,3}(?:\?id=\d+)?$/$script,xhr,3p,match-case,from=~edu|~gov,to=com|de|in,ipaddress=/^64\.120\.116\.15[34]$/`;
const GOOD = ['||anuncio.exemplo^', '/^https:\\/\\/ads[0-9]+\\.exemplo\\.com\\//$script,3p', '##.banner', '/banner/ads/'].join('\n');
app.whenReady().then(() => {
  const raw = require('@ghostery/adblocker-electron').ElectronBlocker.parse(REAL);
  R(!!a.engineProblem(raw), 'a conferência percebe a regra com defeito');
  const c = a.cleanList(`${GOOD}\n${REAL}`);
  R(c === GOOD, 'a limpeza tira só a regra mal lida');
  const b = a.buildEngine([{ id: 'boa', text: GOOD }, { id: 'outra', text: c }]);
  R(!a.engineProblem(b.engine) && !b.skipped.length, 'listas limpas: tudo carrega');
  const x = a.buildEngine([{ id: 'boa', text: GOOD }, { id: 'ruim', text: '/foo|qu/' }]);
  R(x.skipped.join() === 'ruim' && !a.engineProblem(x.engine), 'outra regra ruim no futuro: só a lista dela sai', x.skipped.join());
  let threw = false;
  try { a.buildEngine([{ id: 'ruim', text: '/foo|qu/' }]); } catch { threw = true; }
  R(threw, 'sem nenhuma lista boa: não troca o motor que já funciona');
  const v = a.buildEngine([{ id: 'boa', text: GOOD }, { id: 'visual', text: '##body' }]);
  R(v.skipped.join() === 'visual', 'regra que esconderia a página inteira: fica de fora');
  for (let i = 0; i < 60; i++) a.remember({ url: `https://cdn.meusite.com.br/js/app${i}.js?v=1`, resourceType: 'script' }, 'https://meusite.com.br/');
  const u = a.buildEngine([{ id: 'boa', text: GOOD }, { id: 'uso', text: '/js\\/app[0-9]+/$script' }]);
  R(u.skipped.join() === 'uso', 'regra que quebraria um site adicionado à mão: fica de fora');
  R(a.isCore('https://static.whatsapp.net/rsrc.php/v4/abcde.js', 'script') && !a.isCore('https://www.youtube.com/pagead/x', 'xhr'), 'peças das redes passam sempre; anúncio não');
  app.exit(process.exitCode || 0);
});
