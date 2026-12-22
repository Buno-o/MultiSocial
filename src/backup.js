// Backup do MultiSocial: logins (cookies), dados guardados pelos sites e configurações num único
// arquivo criptografado com uma senha escolhida pela pessoa (AES-256-GCM, chave por scrypt).
//
// Formato: "MSBK1" + sal(16) + N(u32) + iv(12) + verificação da senha(32) + dados criptografados + tag(16)
// Dados: os mesmos registros do cofre (vault.js): o primeiro arquivo é "manifest.json"; os
// arquivos dos sites ficam em "p/<pasta da rede>/<caminho>".
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

const MAGIC = Buffer.from('MSBK1');
const SCRYPT_N = 1 << 17;
const CHUNK = 4 * 1024 * 1024;
const HEAD = 5 + 16 + 4 + 12 + 32;
const checkOf = (key) => crypto.createHmac('sha256', key).update('multisocial-backup-senha').digest();
const NAME_RE = /^ms-[a-z0-9-]+$/i;
// só o que guarda login e dados dos sites; cache e arquivos ligados a este PC ficam de fora
const KEEP_DIRS = new Set(['Local Storage', 'IndexedDB', 'WebStorage', 'File System', 'databases']);

function deriveKey(password, salt, N) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(String(password), salt, 32, { N, r: 8, p: 1, maxmem: 256 * N * 8 }, (e, k) => (e ? reject(e) : resolve(k)));
  });
}

function safeRel(rel) {
  if (!rel || rel.length > 2048 || path.isAbsolute(rel) || /^[a-z]:/i.test(rel)) return null;
  const parts = rel.split(/[\\/]+/);
  if (parts.some((p) => !p || p === '.' || p === '..')) return null;
  return parts.join(path.sep);
}

function header(type, rel, size) {
  const p = Buffer.from(rel.split(path.sep).join('/'), 'utf8');
  const h = Buffer.alloc(5 + p.length + (type === 1 ? 8 : 0));
  h[0] = type; h.writeUInt32LE(p.length, 1); p.copy(h, 5);
  if (type === 1) h.writeBigUInt64LE(BigInt(size), 5 + p.length);
  return h;
}

// lista os arquivos que entram no backup de uma pasta de rede
async function listPartition(dir) {
  const out = [];
  const walk = async (abs, rel) => {
    let ents = [];
    try { ents = await fsp.readdir(abs, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const a = path.join(abs, e.name);
      const r = path.join(rel, e.name);
      if (e.isDirectory()) await walk(a, r);
      else if (e.isFile() && e.name !== 'LOCK') out.push({ abs: a, rel: r });
    }
  };
  for (const d of KEEP_DIRS) await walk(path.join(dir, d), d);
  return out;
}

// manifest: { version, created, appVersion, config, cookies: {pasta: [...]}, partitions: [...] }
async function createBackup(file, password, manifest, partitionsDir, onProgress = () => {}) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = await deriveKey(password, salt, SCRYPT_N);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const tmp = file + '.criando';
  const fh = await fsp.open(tmp, 'w');
  let bytes = 0;
  try {
    const n = Buffer.alloc(4); n.writeUInt32LE(SCRYPT_N);
    await fh.write(Buffer.concat([MAGIC, salt, n, iv, checkOf(key)]));
    const put = async (b) => { const e = c.update(b); if (e.length) await fh.write(e); };
    const man = Buffer.from(JSON.stringify(manifest), 'utf8');
    await put(header(1, 'manifest.json', man.length));
    await put(man);
    const buf = Buffer.alloc(CHUNK);
    for (const name of manifest.partitions) {
      const files = await listPartition(path.join(partitionsDir, name));
      for (const f of files) {
        let src;
        try { src = await fsp.open(f.abs, 'r'); } catch { continue; } // arquivo sumiu ou está em uso exclusivo
        try {
          const size = (await src.stat()).size;
          await put(header(1, path.join('p', name, f.rel), size));
          let left = size;
          while (left > 0) {
            const { bytesRead } = await src.read(buf, 0, Math.min(CHUNK, left), null);
            if (!bytesRead) { // arquivo encolheu durante a leitura: completa com zeros, em partes
              buf.fill(0);
              while (left > 0) { const n = Math.min(CHUNK, left); await put(buf.subarray(0, n)); left -= n; }
              break;
            }
            await put(buf.subarray(0, bytesRead));
            left -= bytesRead;
            bytes += bytesRead;
          }
        } finally { await src.close(); }
      }
      onProgress(name, bytes);
    }
    await put(Buffer.from([0]));
    const fin = c.final();
    if (fin.length) await fh.write(fin);
    await fh.write(c.getAuthTag());
    await fh.sync();
  } catch (e) {
    await fh.close().catch(() => {});
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
  await fh.close();
  await fsp.rename(tmp, file); // troca de uma vez: se falhar, um backup antigo com o mesmo nome continua inteiro
  return (await fsp.stat(file)).size;
}

// Abre o backup numa pasta temporária. Só devolve o manifest se o arquivo inteiro conferir
// (senha certa e nada alterado); senão apaga o que extraiu e dá erro.
async function openBackup(file, password, destDir) {
  const st = await fsp.stat(file);
  if (st.size < HEAD + 16) throw new Error('arquivo de backup inválido');
  const fh = await fsp.open(file, 'r');
  await fsp.rm(destDir, { recursive: true, force: true });
  await fsp.mkdir(destDir, { recursive: true });
  let manifest = null;
  try {
    const head = Buffer.alloc(HEAD);
    await fh.read(head, 0, HEAD, 0);
    if (!head.subarray(0, 5).equals(MAGIC)) throw new Error('não é um backup do MultiSocial');
    const salt = head.subarray(5, 21);
    const N = head.readUInt32LE(21);
    if (N < 16384 || N > (1 << 20) || (N & (N - 1))) throw new Error('arquivo de backup inválido');
    const iv = head.subarray(25, 37);
    const tag = Buffer.alloc(16);
    await fh.read(tag, 0, 16, st.size - 16);
    const key = await deriveKey(password, salt, N);
    if (!crypto.timingSafeEqual(checkOf(key), head.subarray(37, 69))) throw new Error('SENHA_INCORRETA');
    const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
    d.setAuthTag(tag);
    // leitor de registros
    let buf = Buffer.alloc(0); let out = null; let left = 0; let done = false; let isManifest = false; let manParts = [];
    const push = async (chunk) => {
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
      for (;;) {
        if (left > 0 || out || isManifest) {
          if (!buf.length && left > 0) return;
          const n = Math.min(left, buf.length);
          if (isManifest) manParts.push(buf.subarray(0, n)); else if (n) await out.write(buf.subarray(0, n));
          buf = buf.subarray(n); left -= n;
          if (left === 0) {
            if (isManifest) { manifest = JSON.parse(Buffer.concat(manParts).toString('utf8')); isManifest = false; manParts = []; }
            if (out) { await out.close(); out = null; }
          } else return;
          continue;
        }
        if (!buf.length) return;
        if (done) throw new Error('dados após o fim do backup');
        const t = buf[0];
        if (t === 0) { done = true; buf = buf.subarray(1); continue; }
        if (t !== 1 && t !== 2) throw new Error('backup corrompido');
        if (buf.length < 5) return;
        const pl = buf.readUInt32LE(1);
        if (pl > 4096) throw new Error('backup corrompido');
        const need = 5 + pl + (t === 1 ? 8 : 0);
        if (buf.length < need) return;
        const rel = safeRel(buf.toString('utf8', 5, 5 + pl));
        if (!rel) throw new Error('backup corrompido');
        const size = t === 1 ? Number(buf.readBigUInt64LE(5 + pl)) : 0;
        buf = buf.subarray(need);
        if (t === 2) { // pastas também só dentro de "p/" (nada de criar "PRONTO" ou "manifest.json")
          if (!rel.startsWith('p' + path.sep)) throw new Error('backup corrompido');
          await fsp.mkdir(path.join(destDir, rel), { recursive: true });
          continue;
        }
        if (rel === 'manifest.json') {
          if (size > 50 * 1024 * 1024) throw new Error('backup corrompido');
          isManifest = true; left = size;
          if (!size) throw new Error('backup corrompido');
          continue;
        }
        if (!rel.startsWith('p' + path.sep)) throw new Error('backup corrompido');
        const abs = path.join(destDir, rel);
        await fsp.mkdir(path.dirname(abs), { recursive: true });
        out = await fsp.open(abs, 'w');
        left = size;
        if (!size) { await out.close(); out = null; }
      }
    };
    const chunk = Buffer.alloc(CHUNK);
    let pos = HEAD;
    const end = st.size - 16;
    while (pos < end) {
      const { bytesRead } = await fh.read(chunk, 0, Math.min(CHUNK, end - pos), pos);
      if (!bytesRead) break;
      pos += bytesRead;
      await push(d.update(chunk.subarray(0, bytesRead)));
    }
    try { await push(d.final()); } catch (e) {
      if (/auth|unable to authenticate/i.test(String(e && e.message))) throw new Error('SENHA_INCORRETA');
      throw e;
    }
    if (!done || !manifest || out || left) throw new Error('backup incompleto');
    if (!Array.isArray(manifest.partitions) || !manifest.partitions.every((n) => NAME_RE.test(n))) throw new Error('backup corrompido');
  } catch (e) {
    await fh.close().catch(() => {});
    await fsp.rm(destDir, { recursive: true, force: true }).catch(() => {});
    throw e;
  }
  await fh.close();
  await fsp.writeFile(path.join(destDir, 'manifest.json'), JSON.stringify(manifest));
  // o marcador "PRONTO" (aplicar na próxima abertura) só é gravado por quem chamou, depois que a
  // pessoa confirma a restauração
  return manifest;
}

module.exports = { createBackup, openBackup, NAME_RE };
