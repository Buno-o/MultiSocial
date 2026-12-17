const { app, dialog, session } = require('electron'); const fs=require('fs'); const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
const P=process.env.PHASE;
dialog.showSaveDialog = async () => ({ canceled:false, filePath:'/tmp/bk/teste.msbackup' });
dialog.showOpenDialog = async () => ({ canceled:false, filePaths:['/tmp/bk/teste.msbackup'] });
dialog.showMessageBox = async () => ({ response: 0 });
app.relaunch = () => console.log('R (relaunch)');
app.whenReady().then(async () => {
  await sleep(2500); const m = global.__ms; const w = m.win(); const ui=(js)=>w.webContents.executeJavaScript(js);
  if (P==='A') {
    m.setPin('', '1111');
    m.openService('custom-s'); await sleep(2000);
    const t=m.tabs().find(x=>x.serviceId==='custom-s'); console.log('R salvar', await t.view.webContents.executeJavaScript('save()'));
    await t.view.webContents.session.cookies.set({ url:'https://conta.exemplo.com', name:'sessao', value:'LOGADO', secure:true, httpOnly:true, expirationDate: Date.now()/1000+86400 });
    m.store.set('theme','light');
    console.log('R backup sem PIN liberado:', JSON.stringify(await ui(`ms.invoke('ui:backup-export','senhaforte1')`)));
    await ui(`ms.invoke('ui:pin-confirm','1111')`);
    console.log('R senha curta:', JSON.stringify(await ui(`ms.invoke('ui:backup-export','123')`)));
    const r = await ui(`ms.invoke('ui:backup-export','senhaforte1')`); console.log('R backup:', JSON.stringify(r));
    const raw = fs.readFileSync('/tmp/bk/teste.msbackup').toString('latin1'); console.log('R texto aberto no arquivo?', /TOKEN-123|LOGADO|CHAVE-SECRETA/.test(raw));
    app.exit(0);
  }
  if (P==='B1') {
    m.setPin('', '2222'); await ui(`ms.invoke('ui:pin-confirm','2222')`);
    console.log('R senha errada:', JSON.stringify(await ui(`ms.invoke('ui:backup-import','errada123')`)));
    await ui(`ms.invoke('ui:backup-import','senhaforte1')`); await sleep(3000);
  }
  if (P==='B2') {
    console.log('R tema veio do backup:', m.store.get('theme'), '| sites personalizados:', (m.store.get('custom')||[]).map(c=>c.id).join(','));
    console.log('R PIN deste PC mantido (2222)?', (await ui(`ms.invoke('ui:pin-confirm','2222')`)).ok);
    m.openService('custom-s'); await sleep(2500);
    const t=m.tabs().find(x=>x.serviceId==='custom-s');
    console.log('R dados do site restaurados:', await t.view.webContents.executeJavaScript('load()'));
    const ck = await t.view.webContents.session.cookies.get({ name:'sessao' }); console.log('R cookie de login restaurado:', ck.map(c=>c.value+' httpOnly='+c.httpOnly).join(','));
    app.exit(0);
  }
});
