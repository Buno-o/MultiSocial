const { app, dialog, nativeImage } = require('electron'); const http=require('http'); const fs=require('fs');
const UD=process.argv.find(a=>a.startsWith('--user-data-dir=')).slice(16);
http.createServer((q,s)=>{ s.writeHead(200,{'Content-Type':'text/html'}); s.end(`<canvas id=c width=200 height=150></canvas><video id=v muted autoplay width=300></video><script>const x=c.getContext('2d');let i=0;setInterval(()=>{x.fillStyle=i++%2?'red':'blue';x.fillRect(0,0,200,150)},50);v.srcObject=c.captureStream(20);v.play()</script>`); }).listen(8797);
fs.mkdirSync(UD,{recursive:true}); fs.writeFileSync(UD+'/config.json',JSON.stringify({confirmClose:false,autoUpdateCheck:false,adblock:false,externalLinks:false,custom:[{id:'custom-a',name:'A',url:'http://localhost:8797/a',color:['#111111','#222222'],glyph:'a'}]}));
dialog.showMessageBox=async()=>({response:1}); const sl=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{ const X=global.__x; await sl(2500); X('setPin')('','1234'); const t=X('createServiceTab')('custom-a'); await sl(1500); const p=()=>t.view.webContents.executeJavaScript('document.getElementById("v").paused');
 const a=await p(); X('activateTab')('home'); await sl(400); const b=await p(); console.log(!a&&!b?'OK    trocar de aba não pausa a chamada de vídeo':'FALHA trocar de aba pausa a chamada', a,b);
 X('activateTab')(t.id); await sl(400); X('lockApp')(); X('applyIdle')(); await sl(2500); console.log(X('frozenTabs').has(t.id)?'FALHA congelou no meio da chamada':'OK    não congela no meio da chamada');
 t.lastActive=1; X('activeId="home"'); X('store').set('suspendMinutes',5); await X('hibernateTick')(); await sl(3000); console.log(t.view?'OK    não suspende no meio da chamada':'FALHA suspendeu no meio da chamada'); app.exit(0); });
