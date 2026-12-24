import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import JSZip from 'jszip';
import { buildGramJsStringSession, convertSessionInputToGramJs } from '../src/engine/omniLogic';

const TELEGRAM_DC_HOSTS: Record<number, { ip: string; port: number }> = {
  1: { ip: '149.154.175.53', port: 443 },
  2: { ip: '149.154.167.51', port: 443 },
  3: { ip: '149.154.175.100', port: 443 },
  4: { ip: '149.154.167.91', port: 443 },
  5: { ip: '91.108.56.130', port: 443 },
};

const TDF_MAGIC = Buffer.from('TDF$', 'ascii');
const TDF_VERSION = 4016000;
const DBI_MTP_AUTHORIZATION = 0x4b;
const ACCOUNT_DATA_KEY = 'D877F783D5D3EF8C'; // MD5("data")[0..8] byte-swapped per Telegram Desktop

function parseGramJsSessionBytes(gramJsSession: string): {
  dcId: number;
  serverAddress: string;
  port: number;
  authKey: Buffer;
} {
  const normalized = convertSessionInputToGramJs(gramJsSession, 'StringSession').sessionString;
  const raw = Buffer.from(normalized.slice(1), 'base64');
  if (raw.length !== 263 && raw.length !== 275) {
    throw new Error('طول بايتات جلسة GramJS غير قياسي (يجب أن يكون 263 أو 275 بايت).');
  }
  const dcId = raw.readUInt8(0);
  if (dcId < 1 || dcId > 5) {
    throw new Error(`معرف مركز البيانات غير صالح: ${dcId}`);
  }
  const ipLen = raw.length === 275 ? 16 : 4;
  let serverAddress = TELEGRAM_DC_HOSTS[dcId]?.ip || '149.154.167.51';
  if (ipLen === 4) {
    serverAddress = `${raw[1]}.${raw[2]}.${raw[3]}.${raw[4]}`;
  } else {
    const parts: string[] = [];
    for (let i = 0; i < 16; i += 2) {
      parts.push(raw.readUInt16BE(1 + i).toString(16));
    }
    serverAddress = parts.join(':');
  }
  const port = raw.readUInt16BE(1 + ipLen);
  const authKey = raw.subarray(1 + ipLen + 2, 1 + ipLen + 2 + 256);
  if (authKey.length !== 256) {
    throw new Error('مفتاح AuthKey يجب أن يكون 256 بايت.');
  }
  return { dcId, serverAddress, port, authKey: Buffer.from(authKey) };
}

function withTempSqlitePath<T>(prefix: string, fn: (filePath: string) => T): T {
  const baseDir = path.resolve(os.tmpdir(), 'ak-telehup-sessions');
  fs.mkdirSync(baseDir, { recursive: true });
  const fileName = `${prefix}-${crypto.randomUUID()}.session`;
  const resolved = path.resolve(baseDir, fileName);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('مسار الملف المؤقت غير مسموح.');
  }
  try {
    return fn(resolved);
  } finally {
    try {
      if (fs.existsSync(resolved)) fs.unlinkSync(resolved);
    } catch {
      // ignore cleanup errors
    }
  }
}

// ============================================================
// 1. REAL SQLITE .SESSION EXPORT & IMPORT (Telethon + Pyrogram v2)
// ============================================================

export function exportTelethonSqliteSession(
  gramJsSession: string,
  _options?: { apiId?: number }
): Buffer {
  const { dcId, serverAddress, port, authKey } = parseGramJsSessionBytes(gramJsSession);
  return withTempSqlitePath('telethon-out', (filePath) => {
    const db = new DatabaseSync(filePath);
    try {
      db.exec(`
        CREATE TABLE version (version INTEGER PRIMARY KEY);
        CREATE TABLE sessions (
          dc_id INTEGER PRIMARY KEY,
          server_address TEXT,
          port INTEGER,
          auth_key BLOB,
          takeout_id INTEGER
        );
        CREATE TABLE entities (
          id INTEGER PRIMARY KEY,
          hash INTEGER NOT NULL,
          username TEXT,
          phone INTEGER,
          name TEXT,
          date INTEGER
        );
        CREATE TABLE sent_files (
          md5_digest BLOB,
          file_size INTEGER,
          type INTEGER,
          id INTEGER,
          hash INTEGER,
          PRIMARY KEY(md5_digest, file_size, type)
        );
        CREATE TABLE update_state (
          id INTEGER PRIMARY KEY,
          pts INTEGER,
          qts INTEGER,
          date INTEGER,
          seq INTEGER
        );
      `);
      db.prepare('INSERT INTO version (version) VALUES (?)').run(7);
      db.prepare(
        'INSERT INTO sessions (dc_id, server_address, port, auth_key, takeout_id) VALUES (?, ?, ?, ?, ?)'
      ).run(dcId, serverAddress, port, authKey, null);
    } finally {
      db.close();
    }
    return fs.readFileSync(filePath);
  });
}

export function exportPyrogramSqliteSession(
  gramJsSession: string,
  options?: { apiId?: number; userId?: string | number | bigint; testMode?: boolean; isBot?: boolean }
): Buffer {
  const { dcId, authKey } = parseGramJsSessionBytes(gramJsSession);
  const apiId = Number.isFinite(options?.apiId) && Number(options?.apiId) > 0 ? Math.floor(Number(options?.apiId)) : 0;
  let userId = 0;
  if (options?.userId !== undefined && options?.userId !== null && `${options.userId}`.trim() !== '') {
    const parsed = Number(options.userId);
    if (Number.isSafeInteger(parsed) && parsed > 0) userId = parsed;
  }
  const nowSec = Math.floor(Date.now() / 1000);
  return withTempSqlitePath('pyrogram-out', (filePath) => {
    const db = new DatabaseSync(filePath);
    try {
      db.exec(`
        CREATE TABLE sessions (
          dc_id INTEGER PRIMARY KEY,
          api_id INTEGER,
          test_mode INTEGER,
          auth_key BLOB,
          date INTEGER NOT NULL,
          user_id INTEGER,
          is_bot INTEGER
        );
        CREATE TABLE peers (
          id INTEGER PRIMARY KEY,
          access_hash INTEGER,
          type INTEGER NOT NULL,
          username TEXT,
          phone_number TEXT,
          last_update_on INTEGER NOT NULL DEFAULT (CAST(STRFTIME('%s', 'now') AS INTEGER))
        );
        CREATE TABLE version (
          number INTEGER PRIMARY KEY
        );
      `);
      db.prepare('INSERT INTO version (number) VALUES (?)').run(3);
      db.prepare(
        'INSERT INTO sessions (dc_id, api_id, test_mode, auth_key, date, user_id, is_bot) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(dcId, apiId, options?.testMode ? 1 : 0, authKey, nowSec, userId, options?.isBot ? 1 : 0);
    } finally {
      db.close();
    }
    return fs.readFileSync(filePath);
  });
}

export function importSqliteSessionBuffer(buffer: Buffer): {
  sessionString: string;
  detectedFormat: 'Telethon' | 'Pyrogram';
  dcId: number;
  apiId?: number;
  userId?: string;
} {
  if (!Buffer.isBuffer(buffer) || buffer.length < 100) {
    throw new Error('ملف .session تالف أو فارغ.');
  }
  const magic = buffer.subarray(0, 16).toString('ascii');
  if (!magic.startsWith('SQLite format 3')) {
    throw new Error('الملف المرفوع ليس قاعدة SQLite صالحة (.session).');
  }
  if (buffer.length > 15 * 1024 * 1024) {
    throw new Error('حجم ملف .session يتجاوز الحد الآمن (15MB).');
  }

  return withTempSqlitePath('session-in', (filePath) => {
    fs.writeFileSync(filePath, buffer);
    const db = new DatabaseSync(filePath, { readOnly: true });
    try {
      const colsRows = db.prepare('PRAGMA table_info(sessions)').all() as Array<{ name: string }>;
      const colNames = new Set(colsRows.map((c) => c.name));
      if (!colNames.has('dc_id') || !colNames.has('auth_key')) {
        throw new Error('جدول sessions غير موجود أو لا يحتوي الأعمدة القياسية (dc_id, auth_key).');
      }
      const row = db.prepare('SELECT * FROM sessions LIMIT 1').get() as Record<string, unknown> | undefined;
      if (!row) {
        throw new Error('لا توجد جلسة مسجلة داخل جدول sessions.');
      }
      const dcId = Number(row.dc_id ?? 2);
      const rawKey = row.auth_key;
      const authKey = rawKey instanceof Uint8Array ? Buffer.from(rawKey) : Buffer.from([]);
      if (authKey.length !== 256) {
        throw new Error(`طول مفتاح auth_key داخل الملف غير مكتمل (${authKey.length} بايت، المتوقع 256).`);
      }

      const isPyrogram = colNames.has('api_id') || colNames.has('test_mode');
      const dcInfo = TELEGRAM_DC_HOSTS[dcId] ?? TELEGRAM_DC_HOSTS[2];
      const serverAddress =
        typeof row.server_address === 'string' && /^\d{1,3}(\.\d{1,3}){3}$/.test(row.server_address)
          ? row.server_address
          : dcInfo.ip;
      const port = Number(row.port ?? dcInfo.port) || dcInfo.port;
      const sessionString = buildGramJsStringSession(dcId, serverAddress, port, authKey);

      return {
        sessionString,
        detectedFormat: isPyrogram ? 'Pyrogram' : 'Telethon',
        dcId,
        apiId: row.api_id ? Number(row.api_id) : undefined,
        userId: row.user_id !== undefined && row.user_id !== null && Number(row.user_id) !== 0 ? String(row.user_id) : undefined,
      };
    } finally {
      db.close();
    }
  });
}

// ============================================================
// 2. REAL BINARY TELEGRAM DESKTOP TDATA (TDF$ + AES-256-IGE)
// ============================================================

function xor16(a: Buffer, b: Buffer): Buffer {
  const out = Buffer.allocUnsafe(16);
  for (let i = 0; i < 16; i++) out[i] = a[i] ^ b[i];
  return out;
}

function aes256EcbBlock(key: Buffer, block: Buffer, encrypt: boolean): Buffer {
  const cipher = encrypt
    ? crypto.createCipheriv('aes-256-ecb', key, null)
    : crypto.createDecipheriv('aes-256-ecb', key, null);
  cipher.setAutoPadding(false);
  return Buffer.concat([cipher.update(block), cipher.final()]);
}

function aes256IgeEncrypt(data: Buffer, key: Buffer, iv: Buffer): Buffer {
  if (data.length % 16 !== 0) {
    throw new Error('AES-IGE input length must be a multiple of 16 bytes.');
  }
  let iv1 = Buffer.from(iv.subarray(0, 16));
  let iv2 = Buffer.from(iv.subarray(16, 32));
  const out = Buffer.allocUnsafe(data.length);
  for (let offset = 0; offset < data.length; offset += 16) {
    const plain = data.subarray(offset, offset + 16);
    const xored = xor16(plain, iv1);
    const enc = aes256EcbBlock(key, xored, true);
    const cipherBlock = xor16(enc, iv2);
    cipherBlock.copy(out, offset);
    iv2 = Buffer.from(plain);
    iv1 = Buffer.from(cipherBlock);
  }
  return out;
}

function aes256IgeDecrypt(data: Buffer, key: Buffer, iv: Buffer): Buffer {
  if (data.length % 16 !== 0) {
    throw new Error('بيانات TData المشفرة ذات طول غير صالح (ليس من مضاعفات 16).');
  }
  let iv1 = Buffer.from(iv.subarray(0, 16));
  let iv2 = Buffer.from(iv.subarray(16, 32));
  const out = Buffer.allocUnsafe(data.length);
  for (let offset = 0; offset < data.length; offset += 16) {
    const cipherBlock = data.subarray(offset, offset + 16);
    const xored = xor16(cipherBlock, iv2);
    const dec = aes256EcbBlock(key, xored, false);
    const plain = xor16(dec, iv1);
    plain.copy(out, offset);
    iv1 = Buffer.from(cipherBlock);
    iv2 = Buffer.from(plain);
  }
  return out;
}

function sha1(buf: Buffer): Buffer {
  return crypto.createHash('sha1').update(buf).digest();
}

function sha512(buf: Buffer): Buffer {
  return crypto.createHash('sha512').update(buf).digest();
}

function createTDataLocalKey(passcode: Buffer, salt: Buffer): Buffer {
  const hash = sha512(Buffer.concat([salt, passcode, salt]));
  const iterations = passcode.length === 0 ? 1 : 100000;
  return crypto.pbkdf2Sync(hash, salt, iterations, 256, 'sha512');
}

function prepareAesOldMtp(localKey: Buffer, msgKey: Buffer): { key: Buffer; iv: Buffer } {
  const a = sha1(Buffer.concat([msgKey, localKey.subarray(8, 40)]));
  const b = sha1(Buffer.concat([localKey.subarray(40, 56), msgKey, localKey.subarray(56, 72)]));
  const c = sha1(Buffer.concat([localKey.subarray(72, 104), msgKey]));
  const d = sha1(Buffer.concat([msgKey, localKey.subarray(104, 136)]));
  const key = Buffer.concat([a.subarray(0, 8), b.subarray(8, 20), c.subarray(4, 16)]);
  const iv = Buffer.concat([a.subarray(8, 20), b.subarray(0, 8), c.subarray(16, 20), d.subarray(0, 8)]);
  return { key, iv };
}

function tdataEncryptLocal(payload: Buffer, localKey: Buffer): Buffer {
  const lenBuf = Buffer.allocUnsafe(4);
  lenBuf.writeUInt32LE(payload.length + 4, 0);
  const body = Buffer.concat([lenBuf, payload]);
  const padLen = (16 - (body.length % 16)) % 16;
  const padded = padLen > 0 ? Buffer.concat([body, crypto.randomBytes(padLen)]) : body;
  const msgKey = sha1(padded).subarray(0, 16);
  const { key, iv } = prepareAesOldMtp(localKey, msgKey);
  const encrypted = aes256IgeEncrypt(padded, key, iv);
  return Buffer.concat([msgKey, encrypted]);
}

function tdataDecryptLocal(encrypted: Buffer, localKey: Buffer): Buffer {
  if (encrypted.length < 32 || (encrypted.length - 16) % 16 !== 0) {
    throw new Error('كتلة TData المحلية غير مكتملة.');
  }
  const msgKey = encrypted.subarray(0, 16);
  const cipherData = encrypted.subarray(16);
  const { key, iv } = prepareAesOldMtp(localKey, msgKey);
  const decrypted = aes256IgeDecrypt(cipherData, key, iv);
  const check = sha1(decrypted).subarray(0, 16);
  if (!check.equals(msgKey)) {
    throw new Error('فشل التحقق من مفتاح TData المحلي (تحقق من كلمة المرور إن وجدت).');
  }
  const fullLen = decrypted.readUInt32LE(0);
  if (fullLen < 4 || fullLen > decrypted.length) {
    throw new Error('طول بيانات TData الداخلية غير صالح.');
  }
  return decrypted.subarray(4, fullLen);
}

function writeQByteArray(bytes: Buffer): Buffer {
  const len = Buffer.allocUnsafe(4);
  len.writeUInt32BE(bytes.length, 0);
  return Buffer.concat([len, bytes]);
}

function readQByteArray(buf: Buffer, offset: number): { value: Buffer; next: number } {
  if (offset + 4 > buf.length) throw new Error('نهاية غير متوقعة أثناء قراءة QByteArray.');
  const len = buf.readUInt32BE(offset);
  if (len === 0xffffffff) return { value: Buffer.alloc(0), next: offset + 4 };
  if (offset + 4 + len > buf.length) throw new Error('طول QByteArray يتجاوز حجم الملف.');
  return { value: buf.subarray(offset + 4, offset + 4 + len), next: offset + 4 + len };
}

function packTdfFile(data: Buffer, version = TDF_VERSION): Buffer {
  const verBuf = Buffer.allocUnsafe(4);
  verBuf.writeUInt32LE(version, 0);
  const lenBuf = Buffer.allocUnsafe(4);
  lenBuf.writeUInt32LE(data.length, 0);
  const md5 = crypto
    .createHash('md5')
    .update(data)
    .update(lenBuf)
    .update(verBuf)
    .update(TDF_MAGIC)
    .digest();
  return Buffer.concat([TDF_MAGIC, verBuf, data, md5]);
}

function unpackTdfFile(buf: Buffer): { version: number; data: Buffer } {
  if (buf.length < 24 || !buf.subarray(0, 4).equals(TDF_MAGIC)) {
    throw new Error('رأس ملف TDF$ غير صالح.');
  }
  const version = buf.readUInt32LE(4);
  const data = buf.subarray(8, buf.length - 16);
  const expectedMd5 = buf.subarray(buf.length - 16);
  const verBuf = buf.subarray(4, 8);
  const lenBuf = Buffer.allocUnsafe(4);
  lenBuf.writeUInt32LE(data.length, 0);
  const actualMd5 = crypto
    .createHash('md5')
    .update(data)
    .update(lenBuf)
    .update(verBuf)
    .update(TDF_MAGIC)
    .digest();
  if (!actualMd5.equals(expectedMd5)) {
    throw new Error('بصمة MD5 لملف TData غير مطابقة (ملف تالف).');
  }
  return { version, data };
}

export interface TDataExportAccountInput {
  sessionString: string;
  userId?: string | number | bigint;
  phone?: string;
  label?: string;
}

export async function exportTDataZipBuffer(
  account: TDataExportAccountInput,
  options?: { passcode?: string }
): Promise<Buffer> {
  const { dcId, authKey } = parseGramJsSessionBytes(account.sessionString);
  const passcode = Buffer.from(options?.passcode || '', 'utf8');
  const salt = crypto.randomBytes(32);
  const passcodeKey = createTDataLocalKey(passcode, salt);
  const localKey = crypto.randomBytes(256);

  // key_datas payload
  const keyEncrypted = tdataEncryptLocal(localKey, passcodeKey);
  const infoPlain = Buffer.allocUnsafe(8);
  infoPlain.writeUInt32BE(1, 0); // accounts count = 1
  infoPlain.writeUInt32BE(0, 4); // active index = 0
  const infoEncrypted = tdataEncryptLocal(infoPlain, localKey);
  const keyDatasPayload = Buffer.concat([
    writeQByteArray(salt),
    writeQByteArray(keyEncrypted),
    writeQByteArray(infoEncrypted),
  ]);

  // Account auth payload (modern Qt format inside dbiMtpAuthorization = 0x4b)
  let userIdBig = 0n;
  if (account.userId !== undefined && account.userId !== null && `${account.userId}`.trim() !== '') {
    try {
      const parsed = BigInt(account.userId);
      if (parsed > 0n) userIdBig = parsed;
    } catch {
      userIdBig = 0n;
    }
  }
  const authHeader = Buffer.allocUnsafe(4 + 4 + 4 + 8 + 4 + 4 + 4);
  authHeader.writeUInt32BE(DBI_MTP_AUTHORIZATION, 0);
  authHeader.writeUInt32BE(0xffffffff, 4); // modern marker low
  authHeader.writeUInt32BE(0xffffffff, 8); // modern marker high
  authHeader.writeBigUInt64BE(userIdBig, 12);
  authHeader.writeUInt32BE(dcId, 20);
  authHeader.writeUInt32BE(1, 24); // keys count = 1
  authHeader.writeUInt32BE(dcId, 28);
  const authRaw = Buffer.concat([authHeader, authKey]);

  // Wrap inside encrypted QByteArray for D877F783D5D3EF8Cs
  const authFilePayload = writeQByteArray(tdataEncryptLocal(authRaw, localKey));

  // Minimal map file inside tdata/D877F783D5D3EF8C/maps
  const mapPlain = Buffer.alloc(12); // empty valid map block
  const mapFilePayload = Buffer.concat([
    writeQByteArray(salt),
    writeQByteArray(Buffer.alloc(0)),
    writeQByteArray(tdataEncryptLocal(mapPlain, localKey)),
  ]);

  const zip = new JSZip();
  const root = zip.folder('tdata')!;
  root.file('key_datas', packTdfFile(keyDatasPayload));
  root.file(`${ACCOUNT_DATA_KEY}s`, packTdfFile(authFilePayload));
  root.folder(ACCOUNT_DATA_KEY)!.file('maps', packTdfFile(mapFilePayload));

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

export async function importTDataZipBuffer(
  zipBuffer: Buffer,
  options?: { passcode?: string }
): Promise<{
  sessionString: string;
  dcId: number;
  userId?: string;
  sourceFile: string;
}> {
  if (!Buffer.isBuffer(zipBuffer) || zipBuffer.length < 32) {
    throw new Error('أرشيف TData غير صالح أو فارغ.');
  }
  if (zipBuffer.length > 35 * 1024 * 1024) {
    throw new Error('حجم أرشيف TData يتجاوز الحد الآمن (35MB).');
  }
  const zip = await JSZip.loadAsync(zipBuffer);
  const files = Object.keys(zip.files).filter((k) => !zip.files[k].dir && !k.includes('..'));

  const keyDataPath = files.find((p) => /(^|\/)key_datas?$/i.test(p));
  if (!keyDataPath) {
    throw new Error('لم يتم العثور على ملف key_datas داخل أرشيف TData.');
  }

  const keyTdf = unpackTdfFile(await zip.files[keyDataPath].async('nodebuffer'));
  let off = 0;
  const saltRes = readQByteArray(keyTdf.data, off);
  off = saltRes.next;
  const keyEncRes = readQByteArray(keyTdf.data, off);

  const passcode = Buffer.from(options?.passcode || '', 'utf8');
  const passcodeKey = createTDataLocalKey(passcode, saltRes.value);
  const localKey = tdataDecryptLocal(keyEncRes.value, passcodeKey);

  // Locate account auth file (e.g. D877F783D5D3EF8Cs)
  const dirPrefix = path.posix.dirname(keyDataPath);
  const authFile = files.find((p) => {
    const base = path.posix.basename(p);
    return /^[0-9A-Fa-f]{16}s?$/.test(base) && (dirPrefix === '.' || p.startsWith(dirPrefix));
  });
  if (!authFile) {
    throw new Error('لم يتم العثور على ملف مصادقة الحساب (D877F783D5D3EF8Cs) داخل أرشيف TData.');
  }

  const authTdf = unpackTdfFile(await zip.files[authFile].async('nodebuffer'));
  const encAuthRes = readQByteArray(authTdf.data, 0);
  const authRaw = tdataDecryptLocal(encAuthRes.value, localKey);

  let pos = 0;
  let blockId = authRaw.readUInt32BE(pos);
  // Handle nested QByteArray wrapper if produced by another exporter
  if (blockId !== DBI_MTP_AUTHORIZATION && pos + 8 < authRaw.length) {
    const inner = readQByteArray(authRaw, 0);
    if (inner.value.length >= 28) {
      return extractMtpAuthFromBuffer(inner.value, authFile);
    }
  }
  return extractMtpAuthFromBuffer(authRaw, authFile);
}

function extractMtpAuthFromBuffer(
  authRaw: Buffer,
  sourceFile: string
): { sessionString: string; dcId: number; userId?: string; sourceFile: string } {
  let pos = 0;
  const blockId = authRaw.readUInt32BE(pos);
  pos += 4;
  if (blockId !== DBI_MTP_AUTHORIZATION) {
    throw new Error('كتلة مصادقة MTProto غير موجودة داخل ملف TData.');
  }
  let userId = 0n;
  const markerA = authRaw.readUInt32BE(pos);
  const markerB = authRaw.readUInt32BE(pos + 4);
  if (markerA === 0xffffffff && markerB === 0xffffffff) {
    pos += 8;
    userId = authRaw.readBigUInt64BE(pos);
    pos += 8;
  } else {
    userId = BigInt(markerA);
    pos += 4;
  }

  const mainDcId = authRaw.readUInt32BE(pos);
  pos += 4;
  const keysCount = authRaw.readUInt32BE(pos);
  pos += 4;

  let chosenDc = mainDcId;
  let chosenKey: Buffer | null = null;
  for (let i = 0; i < Math.min(keysCount, 10); i++) {
    if (pos + 4 + 256 > authRaw.length) break;
    const dc = authRaw.readUInt32BE(pos);
    pos += 4;
    const k = authRaw.subarray(pos, pos + 256);
    pos += 256;
    if (dc === mainDcId || !chosenKey) {
      chosenDc = dc;
      chosenKey = Buffer.from(k);
    }
  }
  if (!chosenKey || chosenKey.length !== 256) {
    throw new Error('لم يتم العثور على مفتاح AuthKey (256 بايت) داخل TData.');
  }
  const dcInfo = TELEGRAM_DC_HOSTS[chosenDc] ?? TELEGRAM_DC_HOSTS[2];
  return {
    sessionString: buildGramJsStringSession(chosenDc, dcInfo.ip, dcInfo.port, chosenKey),
    dcId: chosenDc,
    userId: userId > 0n ? userId.toString() : undefined,
    sourceFile,
  };
}

export async function exportSessionPlusJsonZip(params: {
  accounts: Array<{
    phone: string;
    displayName: string;
    username?: string;
    sessionString: string;
    apiId?: number;
    apiHash?: string;
    userId?: string;
    twoFaPassword?: string;
    fingerprint?: unknown;
  }>;
  format: 'telethon_sqlite' | 'pyrogram_sqlite' | 'tdata';
  passcode?: string;
}): Promise<Buffer> {
  const outer = new JSZip();
  for (const acc of params.accounts.slice(0, 50)) {
    const safeName = (acc.phone || acc.displayName || 'account').replace(/[^a-zA-Z0-9_+.-]/g, '_');
    const folder = outer.folder(safeName)!;
    const companionJson = {
      phone: acc.phone,
      display_name: acc.displayName,
      username: acc.username || '',
      app_id: acc.apiId || undefined,
      app_hash: acc.apiHash || undefined,
      twoFA: acc.twoFaPassword || undefined,
      device_fingerprint: acc.fingerprint || undefined,
      exported_at: new Date().toISOString(),
    };
    folder.file(`${safeName}.json`, JSON.stringify(companionJson, null, 2));

    if (params.format === 'telethon_sqlite') {
      const bin = exportTelethonSqliteSession(acc.sessionString, { apiId: acc.apiId });
      folder.file(`${safeName}.session`, bin);
    } else if (params.format === 'pyrogram_sqlite') {
      const bin = exportPyrogramSqliteSession(acc.sessionString, {
        apiId: acc.apiId,
        userId: acc.userId,
      });
      folder.file(`${safeName}.session`, bin);
    } else {
      const tdataZip = await exportTDataZipBuffer(
        { sessionString: acc.sessionString, userId: acc.userId, phone: acc.phone, label: acc.displayName },
        { passcode: params.passcode }
      );
      folder.file(`${safeName}_tdata.zip`, tdataZip);
    }
  }
  return outer.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
