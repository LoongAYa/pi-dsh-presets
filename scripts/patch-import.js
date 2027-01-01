/*  通用导入表改名补丁（Windows 7 兼容）
 *
 *  用法：
 *    node patch-import.js <exe> <旧函数名> <新函数名> [--dll kernel32.dll]
 *    node patch-import.js --restore <exe>
 *
 *  原理：PE 导入表里每个导入函数的名字是文件内的 C 字符串。只要新名字不更长，
 *        就可以原地改写 + 剩余字节清零，不需要改动任何 RVA/大小字段。
 *  只改导入表命中的那几处，不做全局字符串替换（避免误伤数据/代码）。
 *
 *  所有改动记录在 patches.json（文件 + 偏移 + 原始字节），--restore 可完整回滚，
 *  因此不必为 100~400MB 的 exe 保留整份备份。
 */
const fs = require('fs');
const path = require('path');

const LEDGER = path.join(__dirname, 'patches.json');
const args = process.argv.slice(2);
const restoreMode = args[0] === '--restore';

function loadLedger() {
  try { return JSON.parse(fs.readFileSync(LEDGER, 'utf8')); } catch { return {}; }
}
function saveLedger(l) { fs.writeFileSync(LEDGER, JSON.stringify(l, null, 2)); }

function parsePE(buf) {
  const p = buf.readUInt32LE(0x3c);
  if (buf.readUInt32LE(p) !== 0x00004550) throw new Error('not a PE');
  const nsec = buf.readUInt16LE(p + 6);
  const opt = p + 24;
  const is64 = buf.readUInt16LE(opt) === 0x20b;
  const dd = opt + (is64 ? 112 : 96);
  const secOff = opt + buf.readUInt16LE(p + 20);
  const secs = [];
  for (let i = 0; i < nsec; i++) {
    const o = secOff + i * 40;
    secs.push({ va: buf.readUInt32LE(o + 12), vs: buf.readUInt32LE(o + 8), raw: buf.readUInt32LE(o + 20), rawSize: buf.readUInt32LE(o + 16) });
  }
  const r2o = r => { for (const s of secs) if (r >= s.va && r < s.va + Math.max(s.vs, s.rawSize, 1)) return r - s.va + s.raw; return -1; };
  const readStr = rva => { let o = r2o(rva); if (o < 0) return ''; let s = ''; while (o < buf.length && buf[o]) s += String.fromCharCode(buf[o++]); return s; };
  return { is64, dd, r2o, readStr };
}

/* 返回 [{ dll, nameOff }] —— 每个导入函数名字符串在文件中的偏移 */
function importNameOffsets(buf) {
  const { is64, dd, r2o, readStr } = parsePE(buf);
  const out = [];
  const impRva = buf.readUInt32LE(dd + 8);
  if (!impRva) return out;
  let o = r2o(impRva);
  while (o > 0 && o + 20 <= buf.length) {
    const ilt = buf.readUInt32LE(o);
    const nameRva = buf.readUInt32LE(o + 12);
    const iat = buf.readUInt32LE(o + 16);
    if (!nameRva && !iat) break;
    const dll = readStr(nameRva);
    if (!dll) break;
    let t = r2o(ilt || iat);
    if (t > 0) {
      while (t + (is64 ? 8 : 4) <= buf.length) {
        const v = is64 ? buf.readBigUInt64LE(t) : BigInt(buf.readUInt32LE(t));
        if (v === 0n) break;
        const isOrd = is64 ? (v & (1n << 63n)) : (v & 0x80000000n);
        if (!isOrd) {
          const rva = Number(v & 0x7fffffffn);
          const off = r2o(rva) + 2; // 跳过 2 字节 Hint
          out.push({ dll, name: readStr(rva + 2), nameOff: off });
        }
        t += is64 ? 8 : 4;
      }
    }
    o += 20;
  }
  return out;
}

if (restoreMode) {
  const exe = args[1];
  const ledger = loadLedger();
  const recs = ledger[exe] || [];
  if (!recs.length) { console.log('无补丁记录: ' + exe); process.exit(0); }
  const buf = fs.readFileSync(exe);
  for (const r of recs) {
    Buffer.from(r.orig, 'hex').copy(buf, r.offset);
  }
  fs.writeFileSync(exe, buf);
  delete ledger[exe];
  saveLedger(ledger);
  console.log(`已回滚 ${recs.length} 处补丁: ${exe}`);
  process.exit(0);
}

const [exe, oldName, newName] = args;
const dllFilter = (() => {
  const i = args.indexOf('--dll');
  return i >= 0 ? args[i + 1].toLowerCase() : null;
})();
if (!exe || !oldName || !newName) {
  console.error('用法: node patch-import.js <exe> <旧函数名> <新函数名> [--dll kernel32.dll]');
  process.exit(1);
}
if (newName.length > oldName.length) {
  console.error(`新名字更长，无法原地改写: ${oldName}(${oldName.length}) -> ${newName}(${newName.length})`);
  process.exit(1);
}

const buf = fs.readFileSync(exe);
const hits = importNameOffsets(buf).filter(h =>
  h.name === oldName && (!dllFilter || h.dll.toLowerCase() === dllFilter));

if (!hits.length) { console.log(`未命中（可能已打过补丁）: ${exe}`); process.exit(0); }

const ledger = loadLedger();
ledger[exe] = ledger[exe] || [];
const touched = [];
for (const h of hits) {
  const origLen = oldName.length + 1;
  const orig = Buffer.from(buf.subarray(h.nameOff, h.nameOff + origLen));
  ledger[exe].push({ offset: h.nameOff, orig: orig.toString('hex') });
  buf.fill(0, h.nameOff, h.nameOff + origLen);
  buf.write(newName, h.nameOff, 'latin1');
  touched.push(`${h.dll}!${oldName}@0x${h.nameOff.toString(16)}`);
}
fs.writeFileSync(exe, buf);
saveLedger(ledger);
console.log(`已补丁 ${hits.length} 处: ${touched.join(', ')}`);
