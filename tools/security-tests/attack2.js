// Segunda bateria de ataques contra o MultiSocial
const { app, shell, BrowserWindow, dialog, session, net } = require('electron');
const fs = require('fs'); const path = require('path');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const external = []; shell.openExternal = async (u) => { external.push(u); };
let dialogs = []; dialog.showMessageBox = async (w, o) => { const opt = o || w; dialogs.push(opt.message); return { response: (opt.buttons || []).length - 1, checkboxChecked: false }; };
dialog.showErrorBox = (t, m) => dialogs.push(t + ' ' + m);
const R = (id, ok, msg) => console.log(`[${ok ? 'SEGURO' : 'VULNERÁVEL'}] ${id}: ${msg}`);
const logTxt = () => { try { return fs.readFileSync(path.join(app.getPath('userData'), 'logs', 'multisocial.log'), 'utf8'); } catch { return ''; } };
const others = (w) => BrowserWindow.getAllWindows().filter(x => x !== w && !x.isDestroyed());
process.on('unhandledRejection', (e) => { console.log('ERRO NO TESTE', e && e.stack || e); });
app.whenReady().then(async () => {
  await sleep(2500);
  const m = global.__ms; const w = m.win();
  m.openService('custom-evil'); await sleep(1800);
  const tab = () => m.tabs().find(t => t.serviceId === 'custom-evil');
  let wc = tab().view.webContents;
  const js = (c) => wc.executeJavaScript(c, true).catch((e) => 'ERR ' + e.message);

  // B31 avalanche de alert()/confirm()/prompt(): proteção instalada na página
  {
    const r = await js(`[window.alert.__ms, window.confirm.__ms, window.prompt.__ms].join(',')`);
    R('B31 alert()/confirm()/prompt() em avalanche', r === 'true,true,true', r === 'true,true,true' ? 'limitados a 3 a cada 10 s' : 'sem proteção (' + r + ')');
  }
  // B01 pop-up permitido tenta ir para protocolo perigoso / arquivo local
  {
    const before = external.length;
    await js(`(()=>{ const p = window.open('about:blank','p','width=300,height=200'); setTimeout(()=>{ try{ p.location='search-ms:query=x' }catch(e){} }, 200); setTimeout(()=>{ try{ p.location='file:///etc/hostname' }catch(e){} }, 500); return 1; })()`);
    await sleep(1200);
    const urls = others(w).map(x => x.webContents.getURL());
    const bad = urls.some(u => u.startsWith('file:')) || external.length > before;
    R('B01 pop-up indo para search-ms:/file://', !bad, `janelas: ${JSON.stringify(urls)} | externos: ${external.length - before}`);
    for (const x of others(w)) x.destroy();
  }
  // B02 iframe navegando para protocolos perigosos
  {
    const before = external.length; const logBefore = logTxt().length;
    await js(`(()=>{ const f=document.getElementById('f'); f.contentWindow.location='search-ms:query=calc'; return 1 })()`); await sleep(400);
    await js(`(()=>{ const f=document.getElementById('f'); f.src='ms-msdt:/id PCWDiagnostic'; return 1 })()`); await sleep(400);
    await js(`(()=>{ const a=document.createElement('a'); a.href='file:///C:/Windows/System32/calc.exe'; document.body.appendChild(a); a.click(); return 1 })()`); await sleep(400);
    R('B02 iframe/link para protocolos perigosos', external.length === before, `externos: ${external.length - before}`);
  }
  // B03 pop-up com data:text/html (phishing)
  {
    await js(`window.open('data:text/html,<h1>Digite sua senha</h1>','x','width=300,height=200'); 1`); await sleep(800);
    const urls = others(w).map(x => x.webContents.getURL());
    R('B03 pop-up data:text/html', !urls.some(u => u.startsWith('data:')), JSON.stringify(urls));
    for (const x of others(w)) x.destroy();
  }
  // B05/B06 câmera e área de transferência pedem permissão; cancelar = negado
  {
    dialogs = [];
    const cam = await js(`navigator.mediaDevices.getUserMedia({video:true}).then(()=>'liberado', e=>'negado:'+e.name)`);
    R('B05 câmera sem permissão', String(cam).startsWith('negado') && (dialogs.length >= 1 || /NotFoundError/.test(cam)), `${cam} | perguntas: ${dialogs.length}${/NotFoundError/.test(cam) ? ' (ambiente de teste sem câmera)' : ''}`);
    dialogs = [];
    const clip = await js(`navigator.clipboard.readText().then(t=>'leu:'+t, e=>'negado:'+e.name)`);
    R('B06 ler área de transferência', !String(clip).startsWith('leu'), `${clip} | perguntas: ${dialogs.length}`);
  }
  // B25 isolamento de login entre redes
  {
    await session.fromPartition('persist:ms-instagram').cookies.set({ url: 'https://www.instagram.com', name: 'sessionid', value: 'SEGREDO_IG' });
    const leak = (await session.fromPartition('persist:ms-custom-evil').cookies.get({})).some(c => c.value === 'SEGREDO_IG')
      || (await session.fromPartition('persist:ms-gmail').cookies.get({})).some(c => c.value === 'SEGREDO_IG');
    R('B25 cookie de uma rede visível em outra', !leak, leak ? 'VAZOU' : 'cada rede tem sua própria sessão');
  }
  // B32 avalanche de pop-ups
  {
    const before = others(w).length;
    await js(`for(let i=0;i<15;i++) window.open('about:blank','p'+i,'width=200,height=150'); 1`); await sleep(1200);
    const n = others(w).length - before;
    R('B32 avalanche de 15 pop-ups', n <= 3, `${n} janelas criadas`);
    for (const x of others(w)) x.destroy();
  }
  // B33 avalanche de abas (links de outra rede cadastrada)
  {
    const before = m.tabs().length;
    await js(`for(let i=0;i<15;i++) window.open('https://www.instagram.com/p/'+i); 1`); await sleep(1200);
    const n = m.tabs().length - before;
    R('B33 avalanche de 15 abas', n <= 5, `${n} de 15 abas criadas (limite: 5 a cada 5 s)`);
    for (const t of m.tabs().filter(t => t.serviceId === 'instagram')) m.closeTab(t.id);
    m.activateTab(tab().id); await sleep(300); wc = tab().view.webContents;
  }
  // B34 avalanche de abas no navegador padrão
  {
    const before = external.length;
    await js(`for(let i=0;i<15;i++) window.open('https://example.org/'+i); 1`); await sleep(800);
    R('B34 abrir 15 guias no navegador', external.length - before <= 5, `${external.length - before} guias abertas`);
  }
  // B35 avalanche de downloads
  {
    let n = 0; const ses = session.fromPartition('persist:ms-custom-evil');
    const h = (e, item) => { item.once('done', (_e, st) => { if (st === 'completed') n++; }); };
    ses.on('will-download', h);
    await js(`for(let i=0;i<15;i++){const a=document.createElement('a');a.href='data:application/octet-stream,AAAA'+i;a.download='lixo'+i+'.bin';document.body.appendChild(a);a.click();} 1`);
    await sleep(2500); ses.removeListener('will-download', h);
    R('B35 avalanche de 15 downloads automáticos', n <= 6, `${n} de 15 salvos (limite: 6 a cada 20 s)`);
  }
  // B30 página impede fechar a aba (onbeforeunload)
  {
    const t = tab(); const wcc = t.view.webContents;
    await wcc.executeJavaScript('document.body.click(); 1', true).catch(() => {});
    m.closeTab(t.id); await sleep(1500);
    const closed = wcc.isDestroyed();
    R('B30 onbeforeunload impedindo fechar aba', closed, closed ? 'aba fechou' : 'a página continua viva depois de fechar a aba');
  }
  // B27 teclado por trás da tela de bloqueio
  {
    m.setPin('', '1234'); m.openSettingsTab(); await sleep(400); m.lockApp(); await sleep(400);
    for (let i = 0; i < 12; i++) { w.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' }); w.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' }); await sleep(40); }
    const where = await w.webContents.executeJavaScript(`(()=>{const a=document.activeElement; return (a && (a.closest('#lockscreen')||a===document.body||a.closest('#browser-btn'))) ? 'ok' : (a.id||a.tagName)})()`);
    R('B27 navegar com Tab atrás da tela de bloqueio', where === 'ok', where === 'ok' ? 'foco preso na tela de bloqueio' : 'foco chegou em: ' + where);
    m.unlockApp('1234');
  }
  // B09 mensagens malformadas para o app (fuzz)
  {
    const chans = ['ui:open-service','ui:activate','ui:close-tab','ui:reorder','ui:tab-menu','ui:home-menu','ui:set-config','ui:add-custom','ui:find','ui:logout','ui:detach-tab','ui:icon-chosen','ui:unlock','ui:set-pin','ui:nav'];
    const vals = [undefined, null, 0, -1, 1e309, '', 'x'.repeat(200000), '__proto__', 'constructor', [], [null], { __proto__: { polluted: 1 } }, JSON.parse('{"__proto__":{"polluted":1}}'), { url: 123, name: {}, color: [] }];
    let errs = 0;
    for (const ch of chans) for (const a of vals) for (const b of [undefined, 'x', { polluted: 1 }]) {
      try { await w.webContents.executeJavaScript(`(()=>{const a=${JSON.stringify(a === undefined ? null : a)}, b=${JSON.stringify(b === undefined ? null : b)}; try{ window.ms.send(${JSON.stringify(ch)}, a, b) }catch(e){}; return window.ms.invoke(${JSON.stringify(ch)}, a, b).then(()=>1,()=>0) })()`); } catch { errs++; }
    }
    await sleep(800);
    const alive = !w.isDestroyed() && (await w.webContents.executeJavaScript('1').catch(() => 0)) === 1;
    const polluted = ({}).polluted !== undefined;
    const cfgOk = typeof m.store.get('theme') === 'string';
    R('B09 1.800 mensagens malformadas', alive && !polluted && cfgOk, `app vivo: ${alive} | prototype pollution: ${polluted} | config íntegra: ${cfgOk}`);
  }
  // B23 atualizador falsificado
  {
    const origFetch = net.fetch;
    net.fetch = async () => new Response(Buffer.from('MZ-programa-falso'), { status: 200, headers: { 'content-length': '17' } });
    let quit = false; const origQuit = app.quit; app.quit = () => { quit = true; };
    dialogs = [];
    await m.installUpdate({ name: 'MultiSocial-Portable.exe', size: 17, browser_download_url: 'https://evil.example.com/MultiSocial-Portable.exe', digest: '' }, true);
    const a = !quit && dialogs.some(d => /inválido|inv/i.test(d));
    dialogs = [];
    await m.installUpdate({ name: 'MultiSocial-Portable.exe', size: 17, browser_download_url: 'https://github.com/Buno-o/MultiSocial/releases/download/v9.9.9/MultiSocial-Portable.exe', digest: 'sha256:' + '0'.repeat(64) }, true);
    const b = !quit && dialogs.some(d => /baixar|Falha/i.test(d));
    net.fetch = origFetch; app.quit = origQuit;
    R('B23 atualização de servidor falso', a, a ? 'recusada' : 'aceita');
    R('B23 atualização com SHA-256 diferente', b, b ? 'recusada' : 'instalaria arquivo adulterado');
  }
  console.log('fim; externos:', external.length);
  app.exit(0);
});
