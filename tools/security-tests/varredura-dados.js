// Uso: node vault_store.js <pasta src>
const path=require('path'),fs=require('fs'),crypto=require('crypto'),os=require('os');
const S=path.resolve(process.argv[2]);
const out=(n,ok,d='')=>console.log(ok?'OK   ':'FALHA',n,d);
const mk=()=>{const d=fs.mkdtempSync(path.join(os.tmpdir(),'vt-'));fs.mkdirSync(d+'/P/ms-a/Local Storage',{recursive:true});fs.mkdirSync(d+'/V');fs.writeFileSync(d+'/P/ms-a/Cookies','LOGIN');fs.writeFileSync(d+'/P/ms-a/Local Storage/x','DADOS');return d;};
(async()=>{
 const vault=require(S+'/vault.js');const key=crypto.randomBytes(32);
 // 1: rm falha no meio e tenta de novo
 { const d=mk(); const rm=fs.rmSync; let fail=true;
   fs.rmSync=(p,o)=>{ if(fail&&/ms-a/.test(String(p))&&!/\.msv|\.tmp/.test(String(p))&&fs.existsSync(p)&&fs.statSync(p).isDirectory()){fail=false; rm(path.join(p,'Cookies'),{force:true}); const e=new Error('EBUSY');e.code='EBUSY';throw e;} return rm(p,o);};
   for(let i=0;i<3;i++){try{vault.sealAllSync(d+'/P',d+'/V',key);break;}catch(e){}}
   fs.rmSync=rm; await vault.openAll(d+'/P',d+'/V',key);
   out('arquivo em uso ao apagar não perde login',fs.existsSync(d+'/P/ms-a/Cookies')); }
 // 2: PC desliga no meio do rm
 { const d=mk(); const rm=fs.rmSync;
   fs.rmSync=(p,o)=>{ if(/ms-a/.test(String(p))&&!/\.msv|\.tmp/.test(String(p))&&fs.existsSync(p)){rm(path.join(p,'Cookies'),{force:true}); const e=new Error('desligou');e.code='XX';throw e;} return rm(p,o);};
   try{vault.sealAllSync(d+'/P',d+'/V',key);}catch{} fs.rmSync=rm;
   await vault.openAll(d+'/P',d+'/V',key);
   out('desligar no meio não perde login',fs.existsSync(d+'/P/ms-a/Cookies')); 
   out('sem sobras',!fs.readdirSync(d+'/P').some(x=>/apagando|abrindo/.test(x)),fs.readdirSync(d+'/P').join()); }
 // 3: disco cheio ao abrir
 { const d=mk(); vault.sealAllSync(d+'/P',d+'/V',key);
   const op=fs.promises.open; let full=true;
   fs.promises.open=async(p,f,...r)=>{ if(full&&f==='w'){const e=new Error('ENOSPC');e.code='ENOSPC';throw e;} return op(p,f,...r);};
   let r; try{r=await vault.openAll(d+'/P',d+'/V',key);}catch(e){r=e;} full=false; fs.promises.open=op;
   const r2=await vault.openAll(d+'/P',d+'/V',key).catch(e=>e);
   out('disco cheio ao abrir não descarta o cofre',fs.existsSync(d+'/P/ms-a/Cookies'),JSON.stringify(r)); }
 // 4: arquivo mesmo corrompido continua sendo separado
 { const d=mk(); vault.sealAllSync(d+'/P',d+'/V',key); const f=d+'/V/ms-a.msv'; const b=fs.readFileSync(f); b[b.length-1]^=1; fs.writeFileSync(f,b);
   const r=await vault.openAll(d+'/P',d+'/V',key).catch(e=>e); out('cofre alterado vira .ilegivel',r.failed&&r.failed[0]==='ms-a'&&fs.existsSync(f+'.ilegivel')); }
 // 5: store
 const fake={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from('E'+Buffer.from(s).toString('base64')),decryptString:b=>{const s=b.toString();if(s[0]!=='E')throw new Error('x');return Buffer.from(s.slice(1),'base64').toString();}};
 const load=()=>{delete require.cache[require.resolve(S+'/store.js')];return require(S+'/store.js');};
 { const d=fs.mkdtempSync(path.join(os.tmpdir(),'st-')); let s=load(); s.init(d); s.finishLoad(fake); s.set('pinHash','abc'); s.set('vault',{data:'k'}); s.saveNow(); s.set('theme','light'); s.saveNow();
   fs.writeFileSync(d+'/config.dat',Buffer.alloc(300)); // queda de energia: arquivo cheio de zeros
   s=load(); s.init(d); s.finishLoad(fake); out('config zerado por queda de energia se recupera',s.get('pinHash')==='abc'&&!!s.get('vault'),s.loadError()); s.saveNow();
   s=load(); s.init(d); s.finishLoad(fake); out('  e continua bom depois',s.get('pinHash')==='abc'&&!s.loadError()); }
 { const d=fs.mkdtempSync(path.join(os.tmpdir(),'st-')); let s=load(); s.init(d); s.finishLoad(fake); s.set('pinHash','abc'); s.saveNow();
   const rd=fs.readFileSync; let n=1; fs.readFileSync=(f,...a)=>{ if(/config\.dat$/.test(String(f))&&n-->0){const e=new Error('EBUSY');e.code='EBUSY';throw e;} return rd(f,...a);};
   s=load(); s.init(d); s.finishLoad(fake); fs.readFileSync=rd; out('config em uso (antivírus) não zera tudo',s.get('pinHash')==='abc'); }
 process.exit(0);
})();
