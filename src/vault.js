// Cofre do MultiSocial: guarda as pastas de dados das redes (Partitions\ms-*) criptografadas
// com AES-256-GCM enquanto o app está fechado. A chave do cofre fica guardada embrulhada pelo
// PIN (scrypt) dentro do config criptografado; sem o PIN, os arquivos .msv são ilegíveis.
//
// Formato do .msv: "MSV1" + iv(12) + dados criptografados + tag(16)
//        ou        "MSV2" + chave pública avulsa(32) + iv(12) + dados criptografados + tag(16)
// O MSV2 é usado para trancar dados que ficaram abertos (faltou luz, o app foi morto) ANTES de a
// pessoa digitar o PIN: qualquer um consegue trancar com a chave pública, mas só o PIN abre.
// Dados (antes de criptografar): sequência de registros
//   1 = arquivo: tipo(1) tamCaminho(u32) caminho(utf8) tamanho(u64) bytes
//   2 = pasta:   tipo(1) tamCaminho(u32) caminho(utf8)
//   0 = fim
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

const MAGIC = Buffer.from('MSV1');
const MAGIC2 = Buffer.from('MSV2');
const NAME_RE = /^ms-[a-z0-9-]+$/i;
// cache que o navegador refaz sozinho: não vale guardar (só deixa o cofre maior e mais lento)
const SKIP = new Set(['Cache', 'Code Cache', 'GPUCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'GPUPersistentCache', 'Shared Dictionary']);
const CHUNK = 4 * 1024 * 1024;
const TRASH = '.apagando'; // pasta já selada, esperando ser apagada
// falhas passageiras do sistema (disco cheio, arquivo em uso): o cofre está bom, é só tentar de novo
const TRANSIENT = new Set(['ENOSPC', 'EDQUOT', 'EBUSY', 'EPERM', 'EACCES', 'EMFILE', 'ENFILE', 'EIO', 'EROFS', 'ENOMEM', 'ENOTEMPTY']);

function checkValue(key) {
  return crypto.createHash('sha256').update(key).update('multisocial-vault-check').digest('hex');
}

// Par de chaves X25519 tirado da própria chave do cofre (não precisa guardar mais nenhum segredo)
function privateFrom(key) {
  const seed = Buffer.from(crypto.hkdfSync('sha256', key, Buffer.alloc(0), 'multisocial-vault-x25519', 32));
  return crypto.createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b656e04220420', 'hex'), seed]), format: 'der', type: 'pkcs8' });
}
const SPKI = Buffer.from('302a300506032b656e032100', 'hex');
const rawPublic = (k) => (k.type === 'public' ? k : crypto.createPublicKey(k)).export({ format: 'der', type: 'spki' }).subarray(SPKI.length);
const publicFromRaw = (raw) => crypto.createPublicKey({ key: Buffer.concat([SPKI, raw]), format: 'der', type: 'spki' });
function publicKeyOf(key) { return rawPublic(privateFrom(key)).toString('hex'); }
function sharedKey(priv, pub, eph, rcpt) {
  const s = crypto.diffieHellman({ privateKey: priv, publicKey: pub });
  return Buffer.from(crypto.hkdfSync('sha256', s, Buffer.concat([eph, rcpt]), 'multisocial-vault-msv2', 32));
}
// chave e começo do arquivo para trancar: com a chave do cofre (Buffer) ou só com a pública ({ pub })
function sealHead(key) {
  const iv = crypto.randomBytes(12);
  if (Buffer.isBuffer(key)) return { k: key, iv, head: Buffer.concat([MAGIC, iv]) };
  const rcpt = Buffer.from(String(key && key.pub || ''), 'hex');
  if (rcpt.length !== 32) throw new Error('chave pública do cofre inválida');
  const { privateKey, publicKey } = crypto.generateKeyPairSync('x25519');
  const eph = rawPublic(publicKey);
  return { k: sharedKey(privateKey, publicFromRaw(rcpt), eph, rcpt), iv, head: Buffer.concat([MAGIC2, eph, iv]) };
}

// grava tudo mesmo (com o disco quase cheio, uma gravação pode parar no meio sem dar erro)
function writeAll(fd, b) { let o = 0; while (o < b.length) o += fs.writeSync(fd, b, o, b.length - o); }

function safeRel(rel) {
  if (!rel || rel.length > 2048 || path.isAbsolute(rel) || /^[a-z]:/i.test(rel)) return null;
  const parts = rel.split(/[\\/]+/);
  if (parts.some((p) => !p || p === '.' || p === '..')) return null;
  return parts.join(path.sep);
}

// ---------------------------------------------------------------- selar (síncrono, processo auxiliar)
function sealDirSync(src, out, key) {
  const { k, iv, head } = sealHead(key);
  const c = crypto.createCipheriv('aes-256-gcm', k, iv);
  const tmp = out + '.tmp';
  const fd = fs.openSync(tmp, 'w');
  try {
    writeAll(fd, head);
    const put = (b) => { const e = c.update(b); if (e.length) writeAll(fd, e); };
    const header = (type, rel, size) => {
      const p = Buffer.from(rel.split(path.sep).join('/'), 'utf8');
      const h = Buffer.alloc(5 + p.length + (type === 1 ? 8 : 0));
      h[0] = type; h.writeUInt32LE(p.length, 1); p.copy(h, 5);
      if (type === 1) h.writeBigUInt64LE(BigInt(size), 5 + p.length);
      put(h);
    };
    const buf = Buffer.alloc(CHUNK);
    const walk = (dir, rel, top) => {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        if (top && SKIP.has(ent.name)) continue;
        const abs = path.join(dir, ent.name);
        const r = rel ? path.join(rel, ent.name) : ent.name;
        if (ent.isDirectory()) { header(2, r); walk(abs, r, false); }
        else if (ent.isFile()) {
          const f = fs.openSync(abs, 'r');
          try {
            const size = fs.fstatSync(f).size;
            header(1, r, size);
            let left = size;
            while (left > 0) {
              const n = fs.readSync(f, buf, 0, Math.min(CHUNK, left), null);
              if (n <= 0) { put(Buffer.alloc(left)); break; } // arquivo encolheu: completa com zeros
              put(buf.subarray(0, n));
              left -= n;
            }
          } finally { fs.closeSync(f); }
        }
      }
    };
    walk(src, '', true);
    put(Buffer.from([0]));
    const fin = c.final();
    if (fin.length) writeAll(fd, fin);
    writeAll(fd, c.getAuthTag());
    fs.fsyncSync(fd);
  } catch (e) {
    try { fs.closeSync(fd); } catch {}
    try { fs.rmSync(tmp, { force: true }); } catch {}
    throw e;
  }
  fs.closeSync(fd);
  fs.renameSync(tmp, out);
}

// Estado do cofre no disco, para nunca ter que adivinhar qual lado é o mais novo:
//   { aberto: true, selados: [nomes já trancados nesta passada] }  dados em uso nas pastas abertas
//   { aberto: false }                                              tudo trancado
// Sem isso, uma pasta recriada por um processo do navegador que ainda estava terminando (só com
// cache dentro) parecia mais nova que o cofre, e os logins trancados eram descartados.
const stateFile = (vaultDir) => path.join(vaultDir, 'estado.json');
function readState(vaultDir) {
  try { const s = JSON.parse(fs.readFileSync(stateFile(vaultDir), 'utf8')); return { aberto: s.aberto !== false, selados: Array.isArray(s.selados) ? s.selados.map(String) : [] }; } catch { return null; }
}
function writeState(vaultDir, s) {
  const f = stateFile(vaultDir);
  const fd = fs.openSync(f + '.tmp', 'w');
  try { writeAll(fd, Buffer.from(JSON.stringify(s))); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(f + '.tmp', f);
}
function markOpen(vaultDir) { fs.mkdirSync(vaultDir, { recursive: true }); writeState(vaultDir, { aberto: true, selados: [] }); }
function clearState(vaultDir) { fs.rmSync(stateFile(vaultDir), { force: true }); }
// a pasta aberta é só sobra de cache? (o que vale é o .msv já trancado)
function isStray(state, vaultDir, name) {
  return !!state && (state.aberto === false || state.selados.includes(name)) && fs.existsSync(path.join(vaultDir, name + '.msv'));
}
function trashDir(src) {
  const trash = src + TRASH;
  fs.rmSync(trash, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  fs.renameSync(src, trash);
}
// Depois de trancar: joga fora pastas recriadas por processos que ainda estavam terminando
function sweepStray(partitionsDir, vaultDir, log = () => {}) {
  const state = readState(vaultDir);
  let names = [];
  try { names = fs.readdirSync(partitionsDir).filter((n) => NAME_RE.test(n)); } catch { return 0; }
  let n = 0;
  for (const name of names) if (isStray(state, vaultDir, name)) { trashDir(path.join(partitionsDir, name)); n++; log('sobra de cache descartada', name); }
  cleanTrashSync(partitionsDir, vaultDir);
  return n;
}

// Sela todas as pastas de dados das redes. Só apaga a pasta aberta depois que o .msv foi
// gravado por inteiro. Antes de apagar, a pasta muda de nome de uma vez só: se a exclusão parar no
// meio (arquivo em uso, PC desligado), uma pasta pela metade nunca é confundida com os dados
// atuais, que já estão no .msv.
function sealAllSync(partitionsDir, vaultDir, key, log = () => {}) {
  fs.mkdirSync(vaultDir, { recursive: true });
  let names = [];
  try { names = fs.readdirSync(partitionsDir).filter((n) => NAME_RE.test(n)); } catch { return 0; }
  let done = 0;
  const state = readState(vaultDir) || { aberto: true, selados: [] };
  for (const name of names) {
    const src = path.join(partitionsDir, name);
    try { if (!fs.statSync(src).isDirectory()) continue; } catch { continue; }
    if (isStray(state, vaultDir, name)) { trashDir(src); continue; } // já trancada: isto é sobra
    sealDirSync(src, path.join(vaultDir, name + '.msv'), key);
    trashDir(src);
    if (state.aberto) { state.selados.push(name); writeState(vaultDir, state); }
    done++;
    log('selado', name);
  }
  writeState(vaultDir, { aberto: false });
  cleanTrashSync(partitionsDir, vaultDir); // se algo ainda estiver em uso, dá erro e quem chamou tenta de novo
  return done;
}
// Apaga as pastas já seladas. Se o .msv correspondente não existir (não deveria), devolve a pasta.
function cleanTrashSync(partitionsDir, vaultDir) {
  let names = [];
  try { names = fs.readdirSync(partitionsDir).filter((n) => n.endsWith(TRASH)); } catch { return; }
  for (const n of names) {
    const base = n.slice(0, -TRASH.length);
    const dir = path.join(partitionsDir, base);
    if (!NAME_RE.test(base)) continue;
    if (!fs.existsSync(dir) && !fs.existsSync(path.join(vaultDir, base + '.msv'))) { fs.renameSync(path.join(partitionsDir, n), dir); continue; }
    fs.rmSync(path.join(partitionsDir, n), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

// ---------------------------------------------------------------- abrir (assíncrono, app principal)
class Unpacker {
  constructor(root) { this.root = root; this.buf = Buffer.alloc(0); this.fh = null; this.left = 0; this.done = false; }
  async push(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    for (;;) {
      if (this.fh) {
        if (!this.buf.length) return;
        const n = Math.min(this.left, this.buf.length);
        for (let o = 0; o < n;) o += (await this.fh.write(this.buf, o, n - o)).bytesWritten;
        this.buf = this.buf.subarray(n);
        this.left -= n;
        if (!this.left) { await this.fh.close(); this.fh = null; }
        continue;
      }
      if (!this.buf.length) return;
      if (this.done) throw new Error('dados após o fim do cofre');
      const t = this.buf[0];
      if (t === 0) { this.done = true; this.buf = this.buf.subarray(1); continue; }
      if (t !== 1 && t !== 2) throw new Error('registro inválido no cofre');
      if (this.buf.length < 5) return;
      const pl = this.buf.readUInt32LE(1);
      if (pl > 4096) throw new Error('caminho inválido no cofre');
      const need = 5 + pl + (t === 1 ? 8 : 0);
      if (this.buf.length < need) return;
      const rel = safeRel(this.buf.toString('utf8', 5, 5 + pl));
      if (!rel) throw new Error('caminho inválido no cofre');
      const abs = path.join(this.root, rel);
      if (t === 2) { await fsp.mkdir(abs, { recursive: true }); this.buf = this.buf.subarray(need); continue; }
      const size = Number(this.buf.readBigUInt64LE(5 + pl));
      this.buf = this.buf.subarray(need);
      await fsp.mkdir(path.dirname(abs), { recursive: true });
      this.fh = await fsp.open(abs, 'w');
      this.left = size;
      if (!size) { await this.fh.close(); this.fh = null; }
    }
  }
}

async function unsealFile(file, dest, key) {
  const st = await fsp.stat(file);
  if (st.size < 4 + 12 + 16) throw new Error('arquivo do cofre incompleto');
  const fh = await fsp.open(file, 'r');
  const tmp = dest + '.abrindo';
  await fsp.rm(tmp, { recursive: true, force: true });
  await fsp.mkdir(tmp, { recursive: true });
  let up = null;
  try {
    const head = Buffer.alloc(48);
    const got = (await fh.read(head, 0, 48, 0)).bytesRead;
    let k = key;
    let start = 16;
    if (head.subarray(0, 4).equals(MAGIC2) && got === 48 && st.size >= 48 + 16) {
      const priv = privateFrom(key);
      const eph = Buffer.from(head.subarray(4, 36));
      k = sharedKey(priv, publicFromRaw(eph), eph, rawPublic(priv));
      start = 48;
    } else if (!head.subarray(0, 4).equals(MAGIC)) throw new Error('não é um arquivo do cofre');
    const tag = Buffer.alloc(16);
    await fh.read(tag, 0, 16, st.size - 16);
    const d = crypto.createDecipheriv('aes-256-gcm', k, head.subarray(start - 12, start));
    d.setAuthTag(tag);
    up = new Unpacker(tmp);
    const buf = Buffer.alloc(CHUNK);
    let pos = start;
    const end = st.size - 16;
    while (pos < end) {
      const { bytesRead } = await fh.read(buf, 0, Math.min(CHUNK, end - pos), pos);
      if (!bytesRead) break;
      pos += bytesRead;
      await up.push(d.update(buf.subarray(0, bytesRead)));
    }
    await up.push(d.final()); // confere a tag: arquivo alterado ou chave errada = erro
    if (!up.done || up.fh) throw new Error('cofre incompleto');
  } catch (e) {
    await fh.close().catch(() => {});
    if (up && up.fh) await up.fh.close().catch(() => {}); // aberto, o Windows não deixaria apagar a pasta
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
    throw e;
  }
  await fh.close();
  await fsp.rename(tmp, dest);
}

// Abre todos os .msv para a pasta Partitions. Se a pasta aberta já existir, o estado do cofre diz
// qual vale: o app fechou sem selar (vale a pasta) ou é sobra de cache (vale o .msv). Falha passageira do sistema (disco cheio,
// arquivo em uso) devolve "busy": o .msv fica guardado e dá para tentar de novo.
async function openAll(partitionsDir, vaultDir, key, log = () => {}) {
  await fsp.mkdir(partitionsDir, { recursive: true });
  try { cleanTrashSync(partitionsDir, vaultDir); } catch (e) { log('sobra do cofre em uso', String(e && e.message || e)); }
  let files = [];
  try { files = await fsp.readdir(vaultDir); } catch { return { opened: 0, failed: [] }; }
  for (const f of files) if (f.endsWith('.tmp')) await fsp.rm(path.join(vaultDir, f), { force: true }).catch(() => {});
  for (const f of await fsp.readdir(partitionsDir).catch(() => [])) {
    if (f.endsWith('.abrindo')) await fsp.rm(path.join(partitionsDir, f), { recursive: true, force: true }).catch(() => {});
  }
  const state = readState(vaultDir);
  let opened = 0;
  const failed = [];
  for (const f of files) {
    if (!f.endsWith('.msv')) continue;
    const name = f.slice(0, -4);
    if (!NAME_RE.test(name)) continue;
    const file = path.join(vaultDir, f);
    const dest = path.join(partitionsDir, name);
    if (fs.existsSync(dest)) {
      if (!isStray(state, vaultDir, name)) { await fsp.rm(file, { force: true }); continue; }
      log('sobra de cache descartada', name);
      try { await fsp.rm(dest, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { return { opened, failed, busy: e.code || 'EBUSY' }; }
    }
    for (let attempt = 1; ; attempt++) {
      try {
        await unsealFile(file, dest, key);
        await fsp.rm(file, { force: true }).catch(() => {}); // sobrou? na próxima vez a pasta aberta vale
        opened++;
        log('aberto do cofre', name);
        break;
      } catch (e) {
        const transient = TRANSIENT.has(e && e.code);
        log('não consegui abrir do cofre', name, String(e && e.message || e));
        if (transient && attempt < 3) { await new Promise((r) => setTimeout(r, 400 * attempt)); continue; }
        if (transient) return { opened, failed, busy: e.code };
        failed.push(name);
        await fsp.rename(file, file + '.ilegivel').catch(() => {});
        break;
      }
    }
  }
  markOpen(vaultDir);
  return { opened, failed };
}

// Ficou alguma pasta aberta no disco? (o app não conseguiu trancar na última vez)
function hasOpen(partitionsDir) {
  try { return fs.readdirSync(partitionsDir).some((n) => NAME_RE.test(n) || n.endsWith(TRASH)); } catch { return false; }
}

module.exports = { sealAllSync, openAll, sweepStray, markOpen, clearState, checkValue, publicKeyOf, hasOpen, NAME_RE };
