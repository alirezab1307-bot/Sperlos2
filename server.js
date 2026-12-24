/**
 * سرور اسپرلوس — بک‌اند واقعی
 * -----------------------------------------------------------------
 * این سرور با Node.js نوشته شده و از دو حالت ذخیره‌سازی پشتیبانی می‌کند:
 *
 *   ۱) حالت فایل (پیش‌فرض): داده‌ها در data/data.json روی دیسک سرور
 *      ذخیره می‌شوند. مناسب برای میزبانی‌هایی که دیسک پایدار (persistent
 *      disk) دارند، مثل لیارا.
 *
 *   ۲) حالت MongoDB: اگر متغیر محیطی MONGODB_URI تنظیم شده باشد، داده‌ها
 *      در یک دیتابیس MongoDB (مثلاً حساب رایگان MongoDB Atlas) ذخیره
 *      می‌شوند. این حالت برای میزبانی‌های رایگانی مثل Render لازم است،
 *      چون دیسک آن‌ها بین ری‌استارت‌ها پاک می‌شود و نمی‌شود به آن اعتماد کرد.
 *
 * در هر دو حالت، بقیه‌ی برنامه (مسیرهای API، احراز هویت و ...) دقیقاً
 * یکسان کار می‌کند؛ فقط لایه‌ی ذخیره‌سازی زیرین فرق دارد.
 *
 * اجرا (حالت فایل):
 *   node server.js
 * اجرا (حالت MongoDB):
 *   MONGODB_URI="mongodb+srv://..." node server.js
 * -----------------------------------------------------------------
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const APP_BUILD = 'site-owner';
const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');
// مسیر فایل برنامه‌ی پنل (مشاوران/مدیر). از این پس پنل روی آدرس /panel بالا می‌آید و
// آدرس اصلی سایت (/) به صفحه‌ی عمومی مشتریان اختصاص دارد.
const PANEL_FILE = path.join(PUBLIC_DIR, 'panel.html');
// درخواست‌های عمومی سایت برای آمار مدیر؛ پرونده‌های ثبت ملک/مشتری در بانک‌های دفتر ذخیره می‌شوند.
const LEADS_KEY = 'sl_website_leads_v1';
const MATCH_PREFERENCES_KEY = 'sl_match_preferences_v1';
const FILES_KEY = 'sl_files';
const CUSTOMERS_KEY = 'sl_customers';
const SESSIONS_KEY = '__sessions__';
const ACCOUNTS_KEY = 'sl_accounts_v1';
const OFFICE_CUSTOMERS_KEY = 'sl_office_customers_v1'; // فقط مدیر اجازه‌ی نوشتن دارد
const OFFICE_FILES_KEY = 'sl_office_files_v1'; // فایل‌های دفتر — فقط مدیر اجازه‌ی نوشتن دارد
const MESSAGES_KEY = 'sl_messages_v1'; // گفتگوی داخلی مدیر/مشاوران — فقط از طریق مسیر اختصاصی /api/messages (نه storage عمومی) در دسترس است تا هر مشاور فقط پیام‌های خودش را ببیند
const ATTENDANCE_KEY = 'sl_attendance_v1'; // ثبت روزانه‌ی ساعت ورود/خروج مشاوران
const ACTIVITY_KEY = 'sl_activity_v1'; // ثبت روزانه‌ی تماس/بازدید/آگهی دیوار مشاوران
const AGENT_PRIVATE_COLLECTION_FIELDS = Object.freeze({
  [CUSTOMERS_KEY]: ['name','phone','addressDetailsWanted','addressWanted','cityWanted','address','city'],
  [FILES_KEY]: ['ownerName','ownerPhone','address','city'],
  sl_opportunities: ['ownerName','ownerPhone','address','city','description','documentNotes'],
  sl_mosharekat_melk: ['ownerName','ownerPhone','address','city','ownerConditions','advantages','description'],
  sl_mosharekat_sazande_req: ['name','phone','address','city','requestDetail'],
  sl_sazande_bank: ['name','phone','resume','notes'],
});
const OFFICE_PRIVATE_COLLECTION_FIELDS = Object.freeze({
  [OFFICE_CUSTOMERS_KEY]: ['name','phone','addressDetailsWanted','addressWanted','cityWanted','address','city'],
  [OFFICE_FILES_KEY]: ['ownerName','ownerPhone','address','city'],
});
const AGENT_PRIVATE_KEYS = Object.keys(AGENT_PRIVATE_COLLECTION_FIELDS);

/* ---------------------------------------------------------------
   لایه ذخیره‌سازی (Store) — یک رابط ساده get/set که پشت آن یا
   فایل روی دیسک است یا MongoDB. بقیه‌ی کد اصلاً نمی‌داند کدام است.
   --------------------------------------------------------------- */
let BACKEND = 'file';
let cache = {}; // آینه‌ی حافظه‌ای از همه‌ی کلیدها، برای خواندن سریع بدون رفت‌وبرگشت به دیتابیس

// --- حالت فایل ---
// نکته‌ی مهم (رفع باگ کندی/گم‌شدن اطلاعات): قبلاً کل داده‌ی برنامه (همه‌ی فایل‌ها، مشتریان،
// قراردادها، تردد، فعالیت‌ها و ...) در یک فایل data.json ذخیره می‌شد و با هر تغییر کوچک —
// حتی تغییر یک فیلد در یک قرارداد — کل این فایل (که با عکس‌های قرارداد می‌تواند چند مگابایت
// باشد) به‌صورت سینک (fs.writeFileSync) دوباره نوشته می‌شد. چون Node.js تک‌رشته‌ای است،
// این نوشتن سینکِ حجیم، کل سرور را برای همه‌ی مشاوران هم‌زمان چند ثانیه «فریز» می‌کرد
// (دقیقاً همان تأخیر ۵ تا ۱۵ ثانیه‌ای که هنگام ذخیره دیده می‌شد) و هرچه داده بزرگ‌تر
// می‌شد، این تأخیر هم بیشتر می‌شد.
// راه‌حل: هر کلید (sl_files، sl_customers و ...) در فایل جداگانه‌ی خودش ذخیره می‌شود، پس
// ذخیره‌ی یک قرارداد فقط همان یک فایل کوچک را می‌نویسد نه کل دیتابیس را؛ و نوشتن روی
// دیسک به‌صورت async (fs.promises) انجام می‌شود تا رویدادحلقه‌ی Node مسدود نشود و
// درخواست‌های هم‌زمان سایر مشاوران معطل نمانند.
function keyFilePath(key) {
  const safe = String(key).replace(/[^a-zA-Z0-9_.-]/g, '_');
  return path.join(DATA_DIR, safe + '.json');
}
function fileLoadAll() {
  const obj = {};
  if (fs.existsSync(DATA_DIR)) {
    for (const fname of fs.readdirSync(DATA_DIR)) {
      if (!fname.endsWith('.json') || fname.endsWith('.tmp.json')) continue;
      const key = fname.slice(0, -5);
      try { obj[key] = JSON.parse(fs.readFileSync(path.join(DATA_DIR, fname), 'utf8')); }
      catch (e) { console.error(`⚠️ فایل «${fname}» خراب بود و نادیده گرفته شد:`, e.message); }
    }
  }
  // سازگاری با نسخه‌ی قدیمی: اگر هنوز data.json تک‌فایلی از قبل مانده، مقادیرش را (فقط
  // برای کلیدهایی که هنوز به قالب جدید مهاجرت نکرده‌اند) بخوان تا چیزی گم نشود.
  const legacyPath = path.join(DATA_DIR, 'data.json');
  if (fs.existsSync(legacyPath)) {
    try {
      const legacy = JSON.parse(fs.readFileSync(legacyPath, 'utf8'));
      Object.keys(legacy).forEach(k => { if (!(k in obj)) obj[k] = legacy[k]; });
    } catch (e) { /* نادیده گرفتن فایل قدیمی خراب */ }
  }
  return obj;
}
const __pendingWrites = new Map(); // key -> {inFlight, queued}
async function persistKeyToDisk(key) {
  let state = __pendingWrites.get(key);
  if (!state) { state = { inFlight: false, queued: false }; __pendingWrites.set(key, state); }
  if (state.inFlight) { state.queued = true; return; } // نوشتن قبلی این کلید هنوز تمام نشده؛ وقتی تمام شد دوباره با آخرین نسخه‌ی cache نوشته می‌شود
  state.inFlight = true;
  try {
    if (!fs.existsSync(DATA_DIR)) await fs.promises.mkdir(DATA_DIR, { recursive: true });
    const fp = keyFilePath(key);
    const tmp = fp + '.tmp.json';
    await fs.promises.writeFile(tmp, JSON.stringify(cache[key]));
    await fs.promises.rename(tmp, fp); // نوشتن اتمیک تا در صورت قطعی برق دیتا خراب نشود
  } catch (e) {
    console.error(`❌ خطا در ذخیره‌ی کلید «${key}» روی دیسک:`, e);
  } finally {
    state.inFlight = false;
    if (state.queued) { state.queued = false; persistKeyToDisk(key); }
  }
}
async function migrateLegacyIfNeeded() {
  const legacyPath = path.join(DATA_DIR, 'data.json');
  if (!fs.existsSync(legacyPath)) return;
  console.log('ℹ️  در حال مهاجرت داده‌ها از قالب قدیمی (یک فایل) به قالب جدید (هر بخش، یک فایل جدا)...');
  await Promise.all(Object.keys(cache).map(k => persistKeyToDisk(k)));
  try { fs.unlinkSync(legacyPath); } catch (e) { /* بی‌اهمیت */ }
  console.log('✅ مهاجرت انجام شد — داده‌ها دیگر به data.json نیاز ندارند.');
}

// --- حالت MongoDB ---
let mongoColl = null;
let gridBucket = null; // برای ذخیره‌ی عکس‌ها به‌صورت فایل جدا (GridFS)، نه داخل سند JSON
let ObjectIdCtor = null;
async function mongoInit(uri) {
  const { MongoClient, GridFSBucket, ObjectId } = require('mongodb'); // فقط وقتی لازم است بارگذاری می‌شود
  ObjectIdCtor = ObjectId;
  const client = new MongoClient(uri);
  await client.connect();
  const db = client.db('esperlous');
  mongoColl = db.collection('kv');
  gridBucket = new GridFSBucket(db, { bucketName: 'photos' });
}
async function mongoLoadAll() {
  const docs = await mongoColl.find({}).toArray();
  const obj = {};
  docs.forEach(d => { obj[d._id] = d.value; });
  return obj;
}
async function mongoSaveKey(key, value) {
  await mongoColl.updateOne({ _id: key }, { $set: { value } }, { upsert: true });
}

/* ---------------------------------------------------------------
   ذخیره‌ی عکس‌ها به‌صورت جدا از سندهای JSON
   -----------------------------------------------------------------
   قبلاً عکس قراردادها مستقیم به‌صورت متن base64 داخل آرایه‌ی همان کلید
   (مثلاً sl_contracts_other) ذخیره می‌شد؛ چون در حالت MongoDB کل آرایه‌ی
   یک کلید در «یک سند» ذخیره می‌شود و MongoDB سقف ۱۶ مگابایت برای هر سند
   دارد، با انباشته شدن عکس‌ها به‌مرور به این سقف می‌رسیدیم و ذخیره‌سازی
   با خطا متوقف می‌شد؛ ضمن این‌که هر ذخیره، کل آرایه (با همه‌ی عکس‌های
   قبلی) را دوباره می‌نوشت و کند و کندتر می‌شد.
   راه‌حل: هر عکس در محل جدای خودش ذخیره می‌شود (در MongoDB با GridFS که
   محدودیت ۱۶ مگابایتی ندارد، در حالت فایل هم در یک پوشه‌ی جدا روی دیسک)
   و فقط یک آدرس کوتاه (مثلاً /api/photos/abc123) داخل آرایه‌ی قرارداد
   ذخیره می‌شود، نه خودِ عکس.
   --------------------------------------------------------------- */
const PHOTOS_DIR = path.join(DATA_DIR, 'photos');

function parseDataUrl(dataUrl) {
  const m = /^data:([\w/+.-]+);base64,([\s\S]+)$/.exec(dataUrl || '');
  if (!m) return null;
  return { mime: m[1], buffer: Buffer.from(m[2], 'base64') };
}
function extForMime(mime) {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  return 'jpg';
}
async function savePhoto(dataUrl) {
  const parsed = parseDataUrl(dataUrl);
  if (!parsed) throw new Error('invalid_image');
  if (BACKEND === 'mongo') {
    return new Promise((resolve, reject) => {
      const uploadStream = gridBucket.openUploadStream('photo', { contentType: parsed.mime });
      uploadStream.end(parsed.buffer, (err) => {
        if (err) return reject(err);
        const id = uploadStream.id.toString();
        resolve({ id, url: '/api/photos/' + id });
      });
    });
  }
  if (!fs.existsSync(PHOTOS_DIR)) await fs.promises.mkdir(PHOTOS_DIR, { recursive: true });
  const id = crypto.randomBytes(12).toString('hex') + '.' + extForMime(parsed.mime);
  await fs.promises.writeFile(path.join(PHOTOS_DIR, id), parsed.buffer);
  return { id, url: '/api/photos/' + id };
}
function servePhoto(req, res, id) {
  if (BACKEND === 'mongo') {
    let objId;
    try { objId = new ObjectIdCtor(id); } catch (e) { res.writeHead(404); return res.end('not found'); }
    gridBucket.find({ _id: objId }).toArray().then((files) => {
      if (!files.length) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'Content-Type': files[0].contentType || 'image/jpeg', 'Cache-Control': 'public, max-age=31536000' });
      gridBucket.openDownloadStream(objId).on('error', () => res.end()).pipe(res);
    }).catch(() => { res.writeHead(404); res.end('not found'); });
    return;
  }
  if (!/^[a-f0-9]+\.(jpg|png|webp)$/.test(id)) { res.writeHead(404); return res.end('not found'); }
  const fp = path.join(PHOTOS_DIR, id);
  fs.readFile(fp, (err, content) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    const ext = path.extname(fp).slice(1);
    const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
    res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'public, max-age=31536000' });
    res.end(content);
  });
}
async function deletePhoto(id) {
  try {
    if (BACKEND === 'mongo') { await gridBucket.delete(new ObjectIdCtor(id)); }
    else { await fs.promises.unlink(path.join(PHOTOS_DIR, id)); }
  } catch (e) { /* اگر از قبل پاک شده بود یا id نامعتبر بود، بی‌اهمیت است */ }
}
const SITE_PHOTO_MAX_BYTES = 500 * 1024;
function validSitePhotoData(dataUrl) {
  if (typeof dataUrl !== 'string' || dataUrl.length > 700000) return null;
  const parsed = parseDataUrl(dataUrl);
  if (!parsed || !['image/jpeg','image/png','image/webp'].includes(parsed.mime) ||
      !parsed.buffer.length || parsed.buffer.length > SITE_PHOTO_MAX_BYTES) return null;
  const b = parsed.buffer;
  const isJpeg = parsed.mime === 'image/jpeg' && b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  const isPng = parsed.mime === 'image/png' && b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  const isWebp = parsed.mime === 'image/webp' && b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP';
  return isJpeg || isPng || isWebp ? parsed : null;
}
async function saveSitePhoto(dataUrl) {
  if (!validSitePhotoData(dataUrl)) throw new Error('invalid_site_photo');
  return savePhoto(dataUrl); // فایل تصویر جداگانه؛ فقط URL کوتاه در رکورد ملک می‌ماند.
}

async function storeGet(key) {
  return cache[key];
}
async function storeSet(key, value) {
  cache[key] = value;
  if (BACKEND === 'mongo') await mongoSaveKey(key, value);
  else await persistKeyToDisk(key);
}

async function initStorage() {
  if (process.env.MONGODB_URI) {
    BACKEND = 'mongo';
    await mongoInit(process.env.MONGODB_URI);
    cache = await mongoLoadAll();
    console.log('✅ اتصال به MongoDB برقرار شد — داده‌ها در دیتابیس ابری ذخیره می‌شوند');
  } else {
    BACKEND = 'file';
    cache = fileLoadAll();
    await migrateLegacyIfNeeded();
    console.log(`ℹ️  حالت فایل فعال است — داده‌ها در ${DATA_DIR} ذخیره می‌شوند (هر بخش در فایل جدای خودش)`);
  }
  if (!cache[SESSIONS_KEY]) cache[SESSIONS_KEY] = {};
  if (!cache[ACCOUNTS_KEY]) cache[ACCOUNTS_KEY] = [];
}

/* ---------------------------------------------------------------
   رمزنگاری رمز عبور (scrypt - داخلی Node، بدون کتابخانه خارجی)
   --------------------------------------------------------------- */
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}
function verifyPassword(password, stored) {
  if (!stored || stored.indexOf(':') === -1) return false;
  const [salt, hash] = stored.split(':');
  const check = crypto.scryptSync(String(password), salt, 64).toString('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(check, 'hex'));
  } catch (e) { return false; }
}
function newToken() { return crypto.randomBytes(32).toString('hex'); }

function getAccounts() { return cache[ACCOUNTS_KEY] || []; }
async function setAccounts(list) { await storeSet(ACCOUNTS_KEY, list); }
function getSessions() { return cache[SESSIONS_KEY] || {}; }
async function setSession(token, accountId) {
  const s = getSessions(); s[token] = accountId; await storeSet(SESSIONS_KEY, s);
}
async function removeSession(token) {
  const s = getSessions(); delete s[token]; await storeSet(SESSIONS_KEY, s);
}

/* ---------------------------------------------------------------
   کمک‌کننده‌های HTTP
   --------------------------------------------------------------- */
function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    // نکته‌ی مهم: باید تکه‌های (chunk) دریافتی را به‌صورت Buffer خام نگه داریم و فقط در پایان،
    // کل بادی را یکجا با UTF-8 دیکد کنیم. اگر هر chunk را جداگانه دیکد کنیم (مثلاً با «data += chunk»
    // که به‌صورت ضمنی chunk.toString() را روی هر تکه صدا می‌زند)، وقتی یک کاراکتر فارسی/چندبایتی
    // درست روی مرز دو chunk شکسته شود، آن کاراکتر و گاهی چند کاراکتر اطرافش به � (کاراکتر جایگزین)
    // تبدیل و برای همیشه در دیتابیس ذخیره می‌شود — دقیقاً همان باگیِ که در نام یکی از مشاوران دیده شد.
    const chunks = [];
    let totalLen = 0;
    req.on('data', (chunk) => {
      chunks.push(chunk);
      totalLen += chunk.length;
      if (totalLen > 25 * 1024 * 1024) { // سقف ۲۵ مگابایت برای هر درخواست (به‌خاطر عکس قراردادها)
        reject(new Error('payload too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!totalLen) return resolve({});
      const data = Buffer.concat(chunks).toString('utf8');
      try { resolve(JSON.parse(data)); } catch (e) { resolve({}); }
    });
    req.on('error', reject);
  });
}
function getAuthAccount(req) {
  const auth = req.headers['authorization'] || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!token) return null;
  const accountId = getSessions()[token];
  if (!accountId) return null;
  const acc = getAccounts().find(a => a.id === accountId);
  return acc ? { acc, token } : null;
}
function publicAccount(acc) {
  return { id: acc.id, name: acc.name, username: acc.username, role: acc.role, createdAt: acc.createdAt };
}
function normalizeIranMobile(value) {
  let digits = String(value || '')
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/\D/g, '');
  if (digits.startsWith('0098')) digits = digits.slice(4);
  else if (digits.startsWith('98')) digits = digits.slice(2);
  if (/^9\d{9}$/.test(digits)) digits = '0' + digits;
  return /^09\d{9}$/.test(digits) ? digits : '';
}
function adminAccount(acc) {
  return Object.assign({}, publicAccount(acc), { phone: normalizeIranMobile(acc.phone) });
}

// بانک‌های دفتر/سایت مشترک‌اند؛ رکوردهای شخصی فقط برای مالک و مدیر کامل هستند.
function isAgentOwnedPrivateRow(key, item, acc) {
  if (!AGENT_PRIVATE_KEYS.includes(key) || !item || !acc) return false;
  // شناسه‌ی پایدار بر نام اولویت دارد؛ رکوردهای قدیمیِ بدون شناسه با نام تطبیق داده می‌شوند.
  if (item.agentId != null && item.agentId !== '') return String(item.agentId) === String(acc.id);
  return item.agentName === acc.name;
}
function canConsultantSeePrivateRecord(key, item, acc) {
  if (!item || !acc) return false;
  if (key === OFFICE_CUSTOMERS_KEY) return !item.agentId || String(item.agentId) === String(acc.id);
  if (key === OFFICE_FILES_KEY) {
    if (item.source !== 'website') return true; // فایلِ ثبت‌شده توسط مدیر برای همه‌ی مشاوران مشترک است.
    return !!item.agentId && String(item.agentId) === String(acc.id); // فایل سایت فقط اگر مسئول صریح داشته باشد برای او کامل است.
  }
  return isAgentOwnedPrivateRow(key, item, acc);
}
function canConsultantSeePrivatePhone(key, item, acc) {
  return canConsultantSeePrivateRecord(key, item, acc);
}
function privateFieldsForKey(key) {
  return AGENT_PRIVATE_COLLECTION_FIELDS[key] || OFFICE_PRIVATE_COLLECTION_FIELDS[key] || [];
}
function prepareAgentRow(key, incoming, existing, acc) {
  if (acc.role === 'admin' || !AGENT_PRIVATE_KEYS.includes(key)) return incoming;
  const safe = Object.assign({}, incoming);
  const ownsExisting = existing && isAgentOwnedPrivateRow(key, existing, acc);
  safe.agentName = existing ? existing.agentName : acc.name;
  safe.agentId = existing && !ownsExisting ? existing.agentId : acc.id;
  if (existing && Object.prototype.hasOwnProperty.call(existing, 'source')) safe.source = existing.source;
  else if (!existing && safe.source === 'website') delete safe.source;
  else if (existing) delete safe.source;
  // نام، تماس و جزئیات نشانی رکورد همکار را حتی در درخواست PATCH دست‌کاری‌شده حفظ کن.
  if (existing && !ownsExisting) {
    privateFieldsForKey(key).forEach(field => {
      if (Object.prototype.hasOwnProperty.call(existing, field)) safe[field] = existing[field];
      else delete safe[field];
    });
  }
  return safe;
}
function protectAgentArrayReplacement(key, incoming, existing, acc) {
  if (acc.role === 'admin' || !AGENT_PRIVATE_KEYS.includes(key) ||
      !Array.isArray(incoming) || !Array.isArray(existing)) return incoming;
  const oldById = new Map(existing.filter(x => x && x.id).map(x => [x.id, x]));
  const seen = new Set();
  const out = incoming.map(item => {
    if (!item || !item.id) return item;
    seen.add(item.id);
    const old = oldById.get(item.id);
    // رکورد همکار/سایت حتی با تلاش برای تغییر agentName دست‌نخورده می‌ماند.
    if (old && !isAgentOwnedPrivateRow(key, old, acc)) return old;
    return prepareAgentRow(key, item, old, acc);
  });
  // مشاور نمی‌تواند هیچ رکورد خصوصیِ همکار را با جایگزینی آرایه حذف کند؛ batch نیز همین قاعده را دارد.
  existing.forEach(item => { if (item && item.id && !seen.has(item.id)) out.push(item); });
  return out;
}

/* ===============================================================
   بخش «سایت عمومی» — تبدیل فایل‌های داخلی دفتر به اطلاعات قابل‌نمایش برای مشتری
   -----------------------------------------------------------------
   ⚠️ قانون امنیتی این بخش (مهم‌ترین قانون کل این فایل):
   هیچ‌وقت رکورد خام ملک از اینجا بیرون نمی‌رود. فقط فیلدهای داخل
   «لیست سفید» تابع toPublicProperty ارسال می‌شوند.
   یعنی نام/شماره‌ی مالک، آدرس دقیق، یادداشت‌های سند و پلاک ثبتی هرگز به سایت عمومی نمی‌رسند.
   تنها نام/شماره‌ی مشاورِ مجاز (برای فایل شخصی، ثبت‌کننده؛ برای فایل دفتر، مشاور منتخب مدیر)
   و عکس‌های تأییدشده در فهرست سفید هستند.
   =============================================================== */

const PUBLIC_STATUS_DEFAULT = ['active', 'negotiating']; // پیش‌فرض: ملک فعال و در حال مذاکره

function publicStatusList() {
  const s = (cache['sl_settings'] || {}).publicStatuses;
  if (Array.isArray(s) && s.length) return s.map(String);
  return PUBLIC_STATUS_DEFAULT;
}

// محدودکننده‌ی ساده‌ی فرم مشاوره (ضد‌اسپم): هر آی‌پی حداکثر ۶ درخواست در هر ۱۰ دقیقه
const __leadHits = new Map(); // ip -> [timestamp, ...]
function leadRateLimited(ip) {
  const now = Date.now();
  const windowMs = 10 * 60 * 1000;
  const arr = (__leadHits.get(ip) || []).filter(t => now - t < windowMs);
  if (arr.length >= 6) { __leadHits.set(ip, arr); return true; }
  arr.push(now);
  __leadHits.set(ip, arr);
  if (__leadHits.size > 5000) __leadHits.clear(); // جلوگیری از رشد بی‌نهایت حافظه
  return false;
}

const PROP_TYPE_LABEL = { apartment: 'آپارتمان', villa: 'ویلایی', office: 'اداری/تجاری', presale: 'پیش‌فروش', garden: 'باغ و زمین' };
const MUNICIPAL_DISTRICT_OPTIONS = new Set(['منطقه یک','منطقه دو','منطقه سه','منطقه چهار','منطقه پنج','منطقه شش','منطقه هفت','منطقه هشت','غیره']);

// شماره‌های تلفن (۸ رقم به هم پیوسته یا بیشتر، با یا بدون جداکننده و با ارقام فارسی) را از
// متن‌های آزاد حذف می‌کند؛ چون مشاور ممکن است شماره‌ی مالک را داخل «توضیحات» هم نوشته باشد.
function scrubContact(s) {
  if (!s) return '';
  return String(s)
    .replace(/(?:\+?98|0)?[\s\-().]*[0-9۰-۹]{3,}[\s\-().]*[0-9۰-۹]{3,}[\s\-().]*[0-9۰-۹]{2,}/g, '—')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

// سایت عمومی فقط منطقه‌ی شهرداری و محله را نشان می‌دهد؛ هرگز از address/جزئیات یا شهر قدیمی fallback نمی‌گیریم.
function publicMunicipalDistrict(item) {
  const selected=String(item.municipalDistrict||'').trim();
  const other=String(item.municipalDistrictOther||'').trim();
  return selected==='غیره' && other ? other : selected;
}
function publicLocation(item) {
  return [publicMunicipalDistrict(item),String(item.neighborhood||'').trim()].filter(Boolean).join('، ');
}

function publicArea(item) {
  if (item.propType === 'garden') return Number(item.totalArea || 0) || 0;
  if (item.propType === 'villa') return Number(item.buildingArea || item.totalArea || 0) || 0;
  return Number(item.area || item.buildingArea || item.totalArea || 0) || 0;
}

// کد کوتاه و یکتا برای هر ملک (برای اینکه مشتری وقتی تماس می‌گیرد، دفتر بداند کدام ملک است)
function publicCode(item) {
  const prefix = item.dealType === 'sale' ? 'F' : 'R'; // فروش / رهن و اجاره
  const h = crypto.createHash('sha1').update(String(item.id || '')).digest('hex').slice(0, 4).toUpperCase();
  return prefix + '-' + h;
}

function buildPublicTags(item) {
  const t = [];
  if (item.propType === 'garden') {
    if (item.landUsageType) t.push('کاربری: ' + (item.landUsageType === 'سایر' ? (item.landUsageOther || 'سایر') : item.landUsageType));
    if (item.waterAccess && item.waterAccess !== 'ندارد') t.push('آب: ' + item.waterAccess);
    if (item.electricityAccess === 'دارد') t.push('برق');
    if (item.roadAccess) t.push('راه: ' + item.roadAccess);
    if (item.fenceStatus === 'دارد') t.push('محصور');
    if (item.treeCount) t.push('درخت: ' + item.treeCount);
  } else {
    if (item.elevator === 'دارد') t.push('آسانسور');
    if (item.propType === 'office' && item.usageType) t.push('کاربری: ' + item.usageType);
  }
  if (item.parking && item.parking !== 'بدون پارکینگ') t.push(item.parking === 'اختصاصی' ? 'پارکینگ اختصاصی' : 'پارکینگ');
  if (item.storage === 'دارد') t.push('انباری');
  if (item.balcony === 'دارد') t.push('بالکن');
  if (item.yearBuilt) t.push('ساخت ' + item.yearBuilt);
  if (String(item.documentStatus || '').startsWith('دارد')) t.push('سند دارد');
  return t.slice(0, 6);
}

function stableIdHash(value) {
  let hash = 2166136261;
  const text = String(value || '');
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}
function publicContactForProperty(item, source) {
  const agents = getAccounts().filter(a => a && a.role === 'agent');
  let account = null;
  if (source === 'office') {
    const settings = cache['sl_settings'] || {};
    const rules = settings.officeContactRules && typeof settings.officeContactRules === 'object' ? settings.officeContactRules : {};
    const key = String(item.dealType || '') + '_' + String(item.propType || '');
    // اگر مدیر هنوز برای این گروه فهرستی ذخیره نکرده، همه‌ی مشاورانِ دارای شماره کاندیدا هستند؛
    // پس از ذخیره‌ی فهرست، فقط همان شناسه‌ها مجازند (آرایه‌ی خالی عمداً به معنی بدون کاندیداست).
    const configured = Object.prototype.hasOwnProperty.call(rules, key) && Array.isArray(rules[key]);
    const allowed = configured ? new Set(rules[key].map(String)) : null;
    const candidates = agents.filter(a => normalizeIranMobile(a.phone) && (!allowed || allowed.has(String(a.id))))
      .sort((a,b) => String(a.id).localeCompare(String(b.id)));
    if (candidates.length) account = candidates[stableIdHash(item.id) % candidates.length];
    if (!account) return { name: '', phone: '' };
    return { name: String(account.name || ''), phone: normalizeIranMobile(account.phone) };
  }

  // فایل شخصی: شماره‌ی مالک هرگز به‌عنوان شماره‌ی مشاور استفاده نمی‌شود.
  account = (item.agentId && agents.find(a => String(a.id) === String(item.agentId))) ||
    agents.find(a => String(a.name || '').trim() === String(item.agentName || '').trim());
  if (!account) return { name: String(item.agentName || ''), phone: '' };
  return { name: String(account.name || item.agentName || ''), phone: normalizeIranMobile(account.phone) };
}
function publicPhotoUrls(item) {
  return (Array.isArray(item.photos) ? item.photos : [])
    .filter(url => typeof url === 'string' && /^\/api\/photos\/[A-Za-z0-9._-]+$/.test(url))
    .slice(0, 4);
}

// تنها دروازه‌ی ورود اطلاعات ملک به سایت عمومی
function toPublicProperty(item, source) {
  const deal = item.dealType === 'sale' ? 'sale' : 'rent';
  const price = deal === 'sale'
    ? { total: Number(item.totalPrice || 0) || 0, perMeter: Number(item.pricePerMeter || 0) || 0 }
    : { rahn: Number(item.rahnPrice || 0) || 0, ejare: Number(item.ejarePrice || 0) || 0 };
  // ملکی که قیمتش ثبت نشده، در سایت عمومی نمایش داده نمی‌شود (کارتِ «۰ تومان» اعتبار دفتر را پایین می‌آورد)
  if (deal === 'sale' ? !(price.total > 0) : !(price.rahn > 0 || price.ejare > 0)) return null;

  const area = publicArea(item);
  const rooms = Number(item.bedrooms || 0) || 0;
  const typeLabel = PROP_TYPE_LABEL[item.propType] || item.propType || '';
  // عنوان کارت: برای زمین/ویلا و واحد اداری، متراژ گویاتر است؛ برای آپارتمان و پیش‌فروش، تعداد خواب.
  const faDigits = (n) => String(n).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);
  const titleByArea = item.propType === 'garden' || item.propType === 'villa' || item.propType === 'office';
  const title = typeLabel + (titleByArea
    ? (area ? ' ' + faDigits(area) + ' متری' : '')
    : (rooms ? ' ' + faDigits(rooms) + ' خوابه' : (area ? ' ' + faDigits(area) + ' متری' : '')));
  const isNew = (() => {
    const d = new Date(item.createdAt || 0).getTime();
    return !!d && (Date.now() - d) < 14 * 24 * 3600 * 1000;
  })();

  const contact = publicContactForProperty(item, source);
  const photos = publicPhotoUrls(item);
  const out = {
    id: item.id,
    code: publicCode(item),
    deal,
    type: item.propType,
    typeLabel,
    title,
    location: publicLocation(item),
    municipalDistrict: publicMunicipalDistrict(item),
    neighborhood: String(item.neighborhood||'').trim(),
    contactName: contact.name,
    contactPhone: contact.phone,
    photos,
    addressHidden: true, // آدرس دقیق فقط هنگام هماهنگی بازدید داده می‌شود
    area,
    totalArea: Number(item.totalArea || 0) || 0,
    buildingArea: Number(item.buildingArea || 0) || 0,
    rooms,
    floor: Number(item.floor || 0) || 0,
    totalFloors: Number(item.totalFloors || 0) || 0,
    yearBuilt: Number(item.yearBuilt || 0) || 0,
    direction: item.direction || '',
    usageType: item.usageType || '',
    landUsageType: item.landUsageType || '',
    documentStatus: item.documentStatus || '',
    parking: item.parking || '',
    balcony: item.balcony || '',
    storage: item.storage || '',
    elevator: item.elevator || '',
    tags: buildPublicTags(item),
    description: scrubContact(item.description),
    createdAt: item.createdAt || null,
    updatedAt: item.updatedAt || item.createdAt || null,
    isNew,
    price,
  };

  // فیلدهای مخصوص هر نوع ملک
  if (item.propType === 'garden') {
    out.landUsageType = item.landUsageType || '';
    out.landUsageOther = item.landUsageType === 'سایر' ? scrubContact(item.landUsageOther) : '';
    out.waterAccess = item.waterAccess || '';
    out.electricityAccess = item.electricityAccess || '';
    out.roadAccess = item.roadAccess || '';
    out.fenceStatus = item.fenceStatus || '';
    out.treeCount = Number(item.treeCount || 0) || 0;
    out.distanceToCity = Number(item.distanceToCity || 0) || 0;
    out.documentStatus = item.documentStatus || ''; // «توضیحات سند» عمداً ارسال نمی‌شود
  }
  if (item.propType === 'presale') {
    out.paymentSchedule = scrubContact(item.paymentSchedule);
    out.constructionStage = item.constructionStage || '';
    out.deliveryTime = item.deliveryTime || '';
    out.documentStatus = item.documentStatus || '';
  }
  if (deal === 'rent') {
    out.vacateDate = item.vacateDate || '';
    out.convertible = !!item.convertible;
    out.convertAmount = Number(item.convertAmount || 0) || 0;
    out.convertRate = Number(item.convertRate || 0) || 0;
  }
  return out;
}

// همه‌ی ملک‌های قابل‌نمایش: فایل‌های مشاوران + فایل‌های دفتر (مدیر)
function collectPublicProperties() {
  const statuses = publicStatusList();
  const out = [];
  const push = (list, source) => {
    (Array.isArray(list) ? list : []).forEach((it) => {
      if (!it || !it.id) return;
      if (it.hideFromSite === true) return;          // مشاور/مدیر خودش خواسته در سایت نباشد
      if (!statuses.includes(it.status || 'active')) return; // فقط وضعیت‌های تأییدشده‌ی تنظیمات
      const p = toPublicProperty(it, source);
      if (p) out.push(p);
    });
  };
  push(cache['sl_files'], 'agent');
  push(cache[OFFICE_FILES_KEY], 'office');
  return out;
}

function primaryPrice(p) {
  return p.deal === 'sale' ? Number(p.price.total || 0) : Number(p.price.rahn || 0);
}
function sortPublicProperties(list, sort) {
  const arr = list.slice();
  if (sort === 'price_asc') arr.sort((a, b) => primaryPrice(a) - primaryPrice(b));
  else if (sort === 'price_desc') arr.sort((a, b) => primaryPrice(b) - primaryPrice(a));
  else if (sort === 'area_desc') arr.sort((a, b) => Number(b.area || 0) - Number(a.area || 0));
  else arr.sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0));
  return arr;
}
function filterPublicProperties(list, q) {
  let arr = list;
  if (q.deal && q.deal !== 'all') arr = arr.filter((p) => p.deal === q.deal);
  if (q.type && q.type !== 'all') {
    const types = String(q.type).split(',').map((s) => s.trim()).filter(Boolean);
    if (types.length) arr = arr.filter((p) => types.includes(p.type));
  }
  if (q.neighborhood) arr = arr.filter((p) => String(p.location || '').includes(q.neighborhood));
  if (q.minPrice) arr = arr.filter((p) => primaryPrice(p) >= Number(q.minPrice));
  if (q.maxPrice) arr = arr.filter((p) => primaryPrice(p) <= Number(q.maxPrice));
  if (q.minArea) arr = arr.filter((p) => Number(p.area || 0) >= Number(q.minArea));
  if (q.maxArea) arr = arr.filter((p) => Number(p.area || 0) <= Number(q.maxArea));
  if (q.bedrooms) arr = arr.filter((p) => Number(p.rooms || 0) >= Number(q.bedrooms));
  if (q.maxEjare) arr = arr.filter((p) => Number(p.price.ejare || 0) <= Number(q.maxEjare));
  if (q.yearMin) arr = arr.filter((p) => Number(p.yearBuilt || 0) >= Number(q.yearMin));
  if (q.yearMax) arr = arr.filter((p) => Number(p.yearBuilt || 0) <= Number(q.yearMax));
  if (q.direction) arr = arr.filter((p) => String(p.direction || '') === String(q.direction));
  if (q.usageType) arr = arr.filter((p) => String(p.usageType || '') === String(q.usageType));
  if (q.landUsageType) arr = arr.filter((p) => String(p.landUsageType || '') === String(q.landUsageType));
  if (q.documentStatus) arr = arr.filter((p) => String(p.documentStatus || '') === String(q.documentStatus));
  if (q.q) {
    const needle = String(q.q).trim().toLowerCase();
    if (needle) {
      // فقط روی همان فیلدهای عمومی جست‌وجو می‌شود (نه آدرس دقیق)، تا کسی نتواند با
      // آزمون‌وخطا نشانی دقیق ملک‌ها را از سایت بیرون بکشد.
      arr = arr.filter((p) => [p.title, p.location, p.description, p.typeLabel, (p.tags || []).join(' ')]
        .join(' ').toLowerCase().includes(needle));
    }
  }
  return arr;
}
function publicListResponse(q) {
  const matched = sortPublicProperties(filterPublicProperties(collectPublicProperties(), q), q.sort);
  const requestAll = ['1', 'true', 'yes'].includes(String(q.all || '').toLowerCase());
  // سایت عمومی حالت «نمایش همه» را برای نتایج فیلترشده درخواست می‌کند؛ حالت صفحه‌بندی
  // قبلی (حداکثر ۴۸ در هر صفحه) برای مصرف‌کننده‌های قدیمی API همچنان حفظ شده است.
  const limit = requestAll ? Math.max(matched.length, 1) : Math.min(Math.max(Number(q.limit) || 12, 1), 48);
  const page = requestAll ? 1 : Math.max(Number(q.page) || 1, 1);
  const start = (page - 1) * limit;
  return {
    total: matched.length,
    page,
    limit,
    hasMore: requestAll ? false : start + limit < matched.length,
    items: matched.slice(start, start + limit),
    generatedAt: new Date().toISOString(),
  };
}

/* ---------------------------------------------------------------
   سرو فایل‌های استاتیک (سایت عمومی روی / و پنل روی /panel)
   --------------------------------------------------------------- */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};
function sendFile(res, filePath, opts) {
  opts = opts || {};
  fs.readFile(filePath, (err, content) => {
    if (err) return sendNotFound(res);
    const ext = path.extname(filePath).toLowerCase();
    const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
    if (opts.noindex) headers['X-Robots-Tag'] = 'noindex, nofollow';
    headers['Cache-Control'] = ext === '.html' ? 'no-cache' : 'public, max-age=3600';
    res.writeHead(200, headers);
    res.end(content);
  });
}
function sendNotFound(res) {
  const body = '<!DOCTYPE html><html lang="fa" dir="rtl"><meta charset="utf-8">'
    + '<title>صفحه پیدا نشد | اسپرلوس</title>'
    + '<body style="font-family:Tahoma,sans-serif;background:#f2f4f6;color:#0d1a2c;display:grid;place-items:center;height:100vh;margin:0">'
    + '<div style="text-align:center"><h1 style="font-size:2rem;margin:0 0 8px">این صفحه پیدا نشد</h1>'
    + '<p style="color:#56657a">شاید آدرس عوض شده است. از صفحه‌ی اصلی شروع کنید.</p>'
    + '<a href="/" style="display:inline-block;margin-top:12px;padding:10px 22px;border-radius:12px;background:#dcc48f;color:#0d1a2c;text-decoration:none;font-weight:700">صفحه‌ی اصلی</a></div></body></html>';
  res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(body);
}
function serveStatic(req, res, pathname) {
  // ۱) پنل مشاوران/مدیر روی /panel (و هر زیرمسیر آن) — با noindex تا گوگل ایندکسش نکند
  if (pathname === '/panel' || pathname === '/panel/' || pathname.startsWith('/panel/') || pathname === '/panel.html') {
    /* حالت «نمایش پشتیبان» (PREVIEW_HINT=1): فقط وقتی پشتیبان را روی کامپیوتر
       خودمان بالا می‌آوریم، یک نوار راهنما بالای پنل تزریق می‌شود تا کاربر بداند
       رمز این نسخه‌ی موقت «esp1234» است و رمز اصلی‌اش اینجا کار نمی‌کند.
       در حالت عادی (سرور واقعی) این متغیر تنظیم نیست و هیچ تغییری وجود ندارد. */
    if (process.env.PREVIEW_HINT === '1') {
      return fs.readFile(PANEL_FILE, (err, content) => {
        if (err) return sendNotFound(res);
        let html = content.toString('utf8');
        const banner = `
<div style="position:fixed;top:0;right:0;left:0;z-index:99999;background:#b45309;color:#fff;font:13px/1.9 Tahoma,Arial,sans-serif;padding:10px 14px;text-align:center;direction:rtl">
  🧪 <b>این نسخهٔ نمایشی است</b> (پشتیبان روی کامپیوتر خودتان) — نام‌کاربری خودتان، ولی رمز ورود:
  <b style="background:#fff;color:#b45309;padding:1px 8px;border-radius:6px;font-family:monospace">esp1234</b>
  <span style="opacity:.85">— رمز اصلی شما روی سرور اصلی کار می‌کند، نه اینجا.</span>
</div>`;
        html = html.replace('<body>', '<body>' + banner);
        const buf = Buffer.from(html, 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-cache' });
        res.end(buf);
      });
    }
    return sendFile(res, PANEL_FILE, { noindex: true });
  }
  // ۲) فایل‌های واقعی سایت عمومی (site.css، site.js، config.js، assets/…)
  const rel = pathname === '/' || /^\/properties\/?$/.test(pathname) ? 'index.html' : pathname.replace(/^\/+/, '');
  const filePath = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(filePath, (err, content) => {
    if (err) return sendNotFound(res); // مسیر ناشناخته = ۴۰۴ واقعی (نه برگرداندن بی‌دلیل صفحه‌ی اصلی)
    const ext = path.extname(filePath).toLowerCase();
    const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
    if (ext === '.html' && path.basename(filePath) !== 'index.html') headers['X-Robots-Tag'] = 'noindex';
    headers['Cache-Control'] = ext === '.html' ? 'no-cache' : 'public, max-age=3600';
    res.writeHead(200, headers);
    res.end(content);
  });
}

/* ---------------------------------------------------------------
   روتر اصلی API
   --------------------------------------------------------------- */
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const pathname = url.pathname;

  if (req.method === 'OPTIONS') { return sendJson(res, 200, { ok: true }); }

  if (pathname === '/api/health' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, backend: BACKEND });
  }

  if (pathname === '/api/version' && req.method === 'GET') {
    return sendJson(res, 200, { build: APP_BUILD });
  }

  /* راهنمای ربات‌های گوگل: سایت عمومی ایندکس شود، پنل و API نه */
  if (pathname === '/robots.txt' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=86400' });
    return res.end('User-agent: *\nDisallow: /panel\nDisallow: /api/\nAllow: /\n');
  }

  /* ---------- نمایش عکس (بدون نیاز به توکن، چون تگ <img> هدر Authorization نمی‌فرستد؛
     آدرس‌ها شامل یک شناسه‌ی تصادفیِ غیرقابل‌حدس هستند، همان سطح امنیتی حالت قبلی) ---------- */
  if (/^\/api\/photos\/[^/]+$/.test(pathname) && req.method === 'GET') {
    const id = pathname.split('/')[3];
    return servePhoto(req, res, id);
  }

  if (!pathname.startsWith('/api/')) {
    return serveStatic(req, res, pathname);
  }

  try {
    /* ---------- راه‌اندازی اولیه: ساخت اولین حساب مدیر ---------- */
    if (pathname === '/api/setup' && req.method === 'POST') {
      const accounts = getAccounts();
      if (accounts.length > 0) return sendJson(res, 400, { error: 'already_setup' });
      const { name, username, password } = await readBody(req);
      if (!name || !username || !password || String(password).length < 4) {
        return sendJson(res, 400, { error: 'invalid_input' });
      }
      const acc = {
        id: 'acc_' + crypto.randomBytes(8).toString('hex'),
        name, username: String(username).toLowerCase(), role: 'admin',
        passwordHash: hashPassword(password), createdAt: new Date().toISOString(),
      };
      await setAccounts([acc]);
      const token = newToken();
      await setSession(token, acc.id);
      return sendJson(res, 200, { token, account: publicAccount(acc) });
    }

    /* ---------- بررسی اینکه سیستم قبلاً راه‌اندازی شده یا نه ---------- */
    if (pathname === '/api/setup-status' && req.method === 'GET') {
      return sendJson(res, 200, { needsSetup: getAccounts().length === 0 });
    }

    /* ---------- ورود ---------- */
    if (pathname === '/api/login' && req.method === 'POST') {
      const { username, password } = await readBody(req);
      const acc = getAccounts().find(a => a.username === String(username || '').toLowerCase());
      if (!acc || !verifyPassword(password, acc.passwordHash)) {
        return sendJson(res, 401, { error: 'invalid_credentials' });
      }
      const token = newToken();
      await setSession(token, acc.id);
      return sendJson(res, 200, { token, account: publicAccount(acc) });
    }

    /* =================================================================
       مسیرهای عمومی (بدون ورود) — سایت مشتریان از این‌ها استفاده می‌کند
       ================================================================= */
    if (pathname === '/api/public/properties' && req.method === 'GET') {
      return sendJson(res, 200, publicListResponse(Object.fromEntries(url.searchParams.entries())));
    }
    if (/^\/api\/public\/properties\/[^/]+$/.test(pathname) && req.method === 'GET') {
      const id = decodeURIComponent(pathname.split('/')[4]);
      const all = collectPublicProperties();
      const item = all.find(p => p.id === id);
      if (!item) return sendJson(res, 404, { error: 'not_found' });
      const similar = sortPublicProperties(
        all.filter(p => p.id !== id && p.deal === item.deal && p.type === item.type), 'newest'
      ).slice(0, 4);
      return sendJson(res, 200, { item, similar });
    }
    /* خلاصه‌ی فیلترهای موجود (محله‌ها، نوع‌ها، بازه‌ی قیمت) — برای ساخت فیلترهای سایت */
    if (pathname === '/api/public/facets' && req.method === 'GET') {
      const all = collectPublicProperties();
      const count = (keyFn) => {
        const m = {};
        all.forEach(p => { const k = keyFn(p); if (k) m[k] = (m[k] || 0) + 1; });
        return Object.entries(m).map(([value, n]) => ({ value, count: n })).sort((a, b) => b.count - a.count);
      };
      const sale = all.filter(p => p.deal === 'sale').map(p => p.price.total).filter(n => n > 0);
      const rent = all.filter(p => p.deal === 'rent').map(p => p.price.rahn).filter(n => n > 0);
      return sendJson(res, 200, {
        total: all.length,
        deals: count(p => p.deal),
        types: count(p => p.type),
        neighborhoods: count(p => p.location),
        priceRange: {
          sale: { min: sale.length ? Math.min(...sale) : 0, max: sale.length ? Math.max(...sale) : 0 },
          rent: { min: rent.length ? Math.min(...rent) : 0, max: rent.length ? Math.max(...rent) : 0 },
        },
        statuses: publicStatusList(),
      });
    }
    /* فرم «درخواست مشاوره» سایت عمومی */
    if (pathname === '/api/leads' && req.method === 'POST') {
      const ip = (String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || 'unknown';
      if (leadRateLimited(ip)) {
        return sendJson(res, 429, { error: 'تعداد درخواست‌ها زیاد است. چند دقیقه بعد دوباره تلاش کنید.' });
      }
      const body = await readBody(req);
      // تله‌ی ربات‌ها: این فیلد در فرم مخفی است و کاربر واقعی هیچ‌وقت پرش نمی‌کند
      if (String(body.website || '').trim()) return sendJson(res, 200, { ok: true });
      const toLatinDigits = (s) => String(s || '')
        .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06f0))
        .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660));
      const name = String(body.name || '').trim();
      const phone = toLatinDigits(body.phone).replace(/[\s\-()]/g, '');
      const kind = String(body.kind || '').trim();
      if (name.length < 2) return sendJson(res, 400, { error: 'نام را کامل وارد کنید.' });
      if (!/^(?:\+98|0098|98|0)?9\d{9}$/.test(phone)) return sendJson(res, 400, { error: 'شماره موبایل باید مثل ۰۹۱۲۳۴۵۶۷۸۹ باشد.' });
      if (!kind) return sendJson(res, 400, { error: 'نوع درخواست را انتخاب کنید.' });
      const list = (await storeGet(LEADS_KEY)) || [];
      const now = new Date().toISOString();
      const lead = {
        id: 'lead_' + crypto.randomBytes(8).toString('hex'),
        name, phone, kind,
        note: String(body.note || '').slice(0, 1000),
        propertyCode: String(body.propertyCode || '').slice(0, 30),
        status: 'new', source: 'website', ip,
        createdAt: now, updatedAt: now,
      };
      list.unshift(lead);
      await storeSet(LEADS_KEY, list.slice(0, 2000)); // فقط ۲۰۰۰ درخواست آخر نگه داشته می‌شود
      return sendJson(res, 200, { ok: true, lead: { id: lead.id, code: lead.propertyCode } });
    }
    /* ثبت عمومی ملک/درخواست ملک؛ پرونده به بانک مشترک دفتر می‌رود و همه‌ی مشاوران آن را برای تطبیق می‌بینند. */
    if (pathname === '/api/site-intakes' && req.method === 'POST') {
      const ip = (String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || 'unknown';
      if (leadRateLimited(ip)) return sendJson(res, 429, { error: 'تعداد درخواست‌ها زیاد است. چند دقیقه بعد دوباره تلاش کنید.' });
      const body = await readBody(req);
      if (String(body.website || '').trim()) return sendJson(res, 200, { ok: true });
      const d = body.data && typeof body.data === 'object' ? body.data : {};
      const hasPhotos = Object.prototype.hasOwnProperty.call(body, 'photos');
      if (hasPhotos && !Array.isArray(body.photos)) return sendJson(res, 400, { error: 'invalid_photos' });
      const photoInputs = Array.isArray(body.photos) ? body.photos : [];
      if (body.kind === 'property') {
        if (photoInputs.length > 4) return sendJson(res, 400, { error: 'too_many_photos', message: 'حداکثر ۴ عکس مجاز است.' });
        if (photoInputs.some(p => !validSitePhotoData(p))) return sendJson(res, 400, { error: 'invalid_site_photo', message: 'فرمت عکس یا حجم آن معتبر نیست.' });
      } else if (photoInputs.length) {
        return sendJson(res, 400, { error: 'photos_not_allowed' });
      }
      const latin = (s) => String(s || '').replace(/[۰-۹]/g, x => String(x.charCodeAt(0)-0x06f0)).replace(/[٠-٩]/g, x => String(x.charCodeAt(0)-0x0660));
      const text = (v, max=300) => String(v == null ? '' : v).trim().slice(0, max);
      const joinAddressDetails = (values, max=500) => {
        const parts=[], normalized=[];
        (values||[]).forEach(value=>{
          const part=text(value,max);
          const key=part.normalize('NFKC').replace(/[يى]/g,'ی').replace(/ك/g,'ک').replace(/[\u200c\s،,؛;ـ]+/g,' ').trim().toLowerCase();
          if(!part||!key||normalized.some(old=>old===key||old.includes(key)||key.includes(old))) return;
          parts.push(part); normalized.push(key);
        });
        return parts.join('، ').slice(0,max);
      };
      const num = (v) => { const n=Number(latin(v).replace(/[٬،,\s]/g,'')); return Number.isFinite(n) && n>0 ? n : 0; };
      const phone = latin(d.phone || d.ownerPhone).replace(/[\s\-()]/g, '');
      const name = text(d.name || d.ownerName, 120);
      if (name.length < 2) return sendJson(res, 400, { error: 'نام را کامل وارد کنید.' });
      if (!/^(?:\+98|0098|98|0)?9\d{9}$/.test(phone)) return sendJson(res, 400, { error: 'شماره موبایل معتبر نیست.' });
      const propTypes = ['apartment','villa','office','presale','garden'];
      const dealType = d.dealType === 'rent' ? 'rent' : d.dealType === 'sale' || d.dealType === 'buy' ? (d.dealType === 'buy' ? 'buy' : 'sale') : '';
      const propType = text(d.propType, 30);
      const now = new Date().toISOString();
      let record, listKey, analyticsKind;
      if (body.kind === 'property') {
        if (!dealType || !propTypes.includes(propType) || (dealType === 'rent' && ['presale','garden'].includes(propType))) {
          return sendJson(res, 400, { error: 'نوع معامله یا نوع ملک را انتخاب کنید.' });
        }
        const originalAddress = text(d.address, 500);
        if (originalAddress.length < 5) return sendJson(res, 400, { error: 'جزئیات آدرس ملک را کامل وارد کنید.' });
        const municipalDistrict=text(d.municipalDistrict,40);
        if(municipalDistrict&&!MUNICIPAL_DISTRICT_OPTIONS.has(municipalDistrict)) return sendJson(res,400,{error:'منطقه شهرداری معتبر نیست.'});
        const municipalDistrictOther=municipalDistrict==='غیره'?text(d.municipalDistrictOther,80):'';
        if(municipalDistrict==='غیره'&&!municipalDistrictOther) return sendJson(res,400,{error:'نام منطقه را وارد کنید.'});
        const neighborhood=text(d.neighborhood,100);
        // پشتیبانی از فرم‌های قدیمی: شهر قدیمی را در جزئیات خصوصی نگه می‌داریم، محله جدا می‌ماند.
        const address=joinAddressDetails([originalAddress,text(d.city,100)],500);
        const totalPrice=num(d.totalPrice), rahnPrice=num(d.rahnPrice), ejarePrice=num(d.ejarePrice);
        if ((dealType === 'sale' && !totalPrice) || (dealType === 'rent' && (!rahnPrice || !ejarePrice))) {
          return sendJson(res, 400, { error: 'قیمت یا مبلغ رهن و اجاره را وارد کنید.' });
        }
        const area=num(d.area), totalArea=num(d.totalArea), buildingArea=num(d.buildingArea);
        if (propType === 'garden' ? !totalArea : !area && !buildingArea) return sendJson(res, 400, { error: 'متراژ ملک را وارد کنید.' });
        record = {
          id:'sitefile_'+crypto.randomBytes(8).toString('hex'), source:'website', agentName:'فایل سایت', locationSchemaVersion:13,
          ownerName:name, ownerPhone:phone, municipalDistrict, municipalDistrictOther, neighborhood, address,
          dealType:dealType === 'buy' ? 'sale' : dealType, propType, status:'active', hideFromSite:true,
          area, totalArea, buildingArea, yearBuilt:num(d.yearBuilt), bedrooms:num(d.bedrooms), direction:text(d.direction,60),
          usageType:text(d.usageType,80), landUsageType:text(d.landUsageType,80), documentStatus:text(d.documentStatus,100),
          parking:text(d.parking,60), elevator:text(d.elevator,30), storage:text(d.storage,30), balcony:text(d.balcony,30),
          totalPrice, rahnPrice, ejarePrice, description:text(d.description,1000), createdAt:now, updatedAt:now,
        };
        if (record.dealType === 'sale') {
          const priceArea = propType === 'garden' ? totalArea : (area || buildingArea);
          record.pricePerMeter = priceArea ? Math.round(totalPrice / priceArea) : 0;
        }
        listKey=OFFICE_FILES_KEY; analyticsKind='ثبت ملک از سایت — '+(record.dealType==='sale'?'فروش':'رهن و اجاره')+' / '+(PROP_TYPE_LABEL[propType]||propType);
      } else if (body.kind === 'customer') {
        if (!dealType || !propTypes.includes(propType) || (dealType === 'rent' && ['presale','garden'].includes(propType))) {
          return sendJson(res, 400, { error: 'نوع درخواست یا نوع ملک را انتخاب کنید.' });
        }
        const budgetMin=num(d.budgetMin), budgetMax=num(d.budgetMax), budgetRahn=num(d.budgetRahn), budgetEjare=num(d.budgetEjare);
        if (dealType === 'sale' && !budgetMax) return sendJson(res, 400, { error: 'حداکثر بودجه را وارد کنید.' });
        if (dealType === 'rent' && (!budgetRahn || !budgetEjare)) return sendJson(res, 400, { error: 'بودجه‌ی رهن و اجاره را وارد کنید.' });
        const areaMinWanted=num(d.areaMinWanted), areaMaxWanted=num(d.areaMaxWanted);
        const yearBuiltMinWanted=num(d.yearBuiltMinWanted), yearBuiltMaxWanted=num(d.yearBuiltMaxWanted);
        if (areaMinWanted && areaMaxWanted && areaMinWanted>areaMaxWanted) return sendJson(res, 400, { error: 'بازه‌ی متراژ درست نیست.' });
        if (yearBuiltMinWanted && yearBuiltMaxWanted && yearBuiltMinWanted>yearBuiltMaxWanted) return sendJson(res, 400, { error: 'بازه‌ی سال ساخت درست نیست.' });
        const municipalDistrictWanted=text(d.municipalDistrictWanted,40);
        if(municipalDistrictWanted&&!MUNICIPAL_DISTRICT_OPTIONS.has(municipalDistrictWanted)) return sendJson(res,400,{error:'منطقه شهرداری معتبر نیست.'});
        const municipalDistrictOtherWanted=municipalDistrictWanted==='غیره'?text(d.municipalDistrictOtherWanted,80):'';
        if(municipalDistrictWanted==='غیره'&&!municipalDistrictOtherWanted) return sendJson(res,400,{error:'نام منطقه را وارد کنید.'});
        const neighborhoodWanted=text(d.neighborhoodWanted,100);
        // فرم قدیمی cityWanted/addressWanted را حفظ می‌کنیم، اما محله در فیلد جدا می‌ماند.
        const addressDetailsWanted=joinAddressDetails([
          text(d.addressDetailsWanted,500),text(d.addressWanted,500),text(d.cityWanted,100)
        ],500);
        record = {
          id:'sitecustomer_'+crypto.randomBytes(8).toString('hex'), source:'website', agentName:'مشتری سایت', locationSchemaVersion:13,
          name, phone, dealType:dealType==='buy'?'buy':'rent', propType,
          municipalDistrictWanted, municipalDistrictOtherWanted, neighborhoodWanted, addressDetailsWanted,
          budgetMin, budgetMax, budgetRahn, budgetEjare,
          areaMinWanted, areaMaxWanted, areaWanted:num(d.areaWanted),
          yearBuiltMinWanted, yearBuiltMaxWanted, bedroomsWanted:num(d.bedroomsWanted), directionWanted:text(d.directionWanted,60),
          usageTypeWanted:text(d.usageTypeWanted,80), landUsageTypeWanted:text(d.landUsageTypeWanted,80), documentStatusWanted:text(d.documentStatusWanted,100),
          description:text(d.description,1000), followupDays:3, lastContact:'', createdAt:now, updatedAt:now,
        };
        listKey=OFFICE_CUSTOMERS_KEY; analyticsKind='درخواست ملک از سایت — '+(record.dealType==='buy'?'خرید':'رهن و اجاره')+' / '+(PROP_TYPE_LABEL[propType]||propType);
      } else {
        return sendJson(res, 400, { error: 'نوع فرم معتبر نیست.' });
      }
      if (body.kind === 'property' && photoInputs.length) {
        const savedPhotos = [];
        try {
          for (const dataUrl of photoInputs) savedPhotos.push(await saveSitePhoto(dataUrl));
          record.photos = savedPhotos.map(photo => photo.url);
        } catch (err) {
          await Promise.all(savedPhotos.map(photo => deletePhoto(photo.id)));
          console.error('site property photo upload failed:', err.message);
          return sendJson(res, 500, { error: 'photo_upload_failed', message: 'ذخیره‌ی عکس‌ها انجام نشد؛ دوباره تلاش کنید.' });
        }
      }
      const saved=(await storeGet(listKey))||[]; saved.unshift(record); await storeSet(listKey,saved);
      const leads=(await storeGet(LEADS_KEY))||[];
      leads.unshift({id:'lead_'+crypto.randomBytes(8).toString('hex'),name,phone,kind:analyticsKind,note:text(d.description||d.address||'',500),source:'website',relatedId:record.id,status:'new',ip,createdAt:now,updatedAt:now});
      await storeSet(LEADS_KEY,leads.slice(0,2000));
      return sendJson(res,200,{ok:true,recordId:record.id,source:record.source});
    }
    /* ---------- از این به بعد، همه چیز نیاز به توکن معتبر دارد ---------- */
    const authed = getAuthAccount(req);
    if (!authed) return sendJson(res, 401, { error: 'unauthorized' });

    /* فهرست محدودِ راه تماس مشاوران برای کارت‌های تطبیق؛ شماره‌ی مالک فایل در این مسیر نیست. */
    if (pathname === '/api/agent-contacts' && req.method === 'GET') {
      const contacts = getAccounts().filter(a => a && a.role === 'agent').map(a => ({
        id: a.id, name: String(a.name || ''), phone: normalizeIranMobile(a.phone),
      }));
      return sendJson(res, 200, { contacts });
    }

    /* تنظیمات تطبیق اختصاصی هر حساب؛ هر مشاور فقط تنظیمات خودش را می‌خواند و ذخیره می‌کند. */
    if (pathname === '/api/matching-preferences' && req.method === 'GET') {
      const all = (await storeGet(MATCH_PREFERENCES_KEY)) || {};
      return sendJson(res,200,{preferences:all[authed.acc.id]||null});
    }
    if (pathname === '/api/matching-preferences' && req.method === 'PUT') {
      const body=await readBody(req), preference=body&&body.preferences||{}, src=preference.factors||{};
      const allowed=['price','address','area','yearBuilt','bedrooms','direction','propType','usageType','landUsageType','documentStatus'];
      const factors={}; allowed.forEach(k=>{factors[k]=src[k]===true;});
      if(!allowed.some(k=>factors[k])) return sendJson(res,400,{error:'select_at_least_one_factor'});
      const score=Number(preference.minScore);
      const minScore=Number.isFinite(score)?Math.min(0.9,Math.max(0.5,score)):0.7;
      const all=(await storeGet(MATCH_PREFERENCES_KEY))||{};
      all[authed.acc.id]={factors,minScore,updatedAt:new Date().toISOString()};
      await storeSet(MATCH_PREFERENCES_KEY,all);
      return sendJson(res,200,{ok:true,preferences:all[authed.acc.id]});
    }

    /* ---------- درخواست‌های سایت عمومی: فقط مدیر آن‌ها را برای آمار و پیگیری می‌بیند ---------- */
    if (pathname === '/api/website-leads' && req.method === 'GET') {
      if (authed.acc.role !== 'admin') return sendJson(res, 403, { error: 'forbidden' });
      const all = (await storeGet(LEADS_KEY)) || [];
      const leads = all.map(l => {
        const safe = Object.assign({}, l);
        delete safe.ip; // داده‌ی ضداسپم است و در گزارش مدیریتی هم لازم نیست
        delete safe.assignedAgentIds; delete safe.assignedAgents;
        if (!safe.status) safe.status = 'new';
        return safe;
      });
      return sendJson(res, 200, { leads });
    }
    if (/^\/api\/website-leads\/[^/]+$/.test(pathname) && (req.method === 'PATCH' || req.method === 'DELETE')) {
      if (authed.acc.role !== 'admin') return sendJson(res, 403, { error: 'forbidden' });
      const id = decodeURIComponent(pathname.split('/')[3]);
      const all = (await storeGet(LEADS_KEY)) || [];
      const idx = all.findIndex(l => l && l.id === id);
      if (idx < 0) return sendJson(res, 404, { error: 'not_found' });
      const lead = all[idx];
      if (req.method === 'DELETE') {
        all.splice(idx, 1); await storeSet(LEADS_KEY, all);
        return sendJson(res, 200, { ok: true });
      }
      const body = await readBody(req);
      if (Object.prototype.hasOwnProperty.call(body, 'assignedAgentIds')) return sendJson(res, 400, { error: 'assignment_disabled' });
      const allowedStatuses = ['new', 'contacted', 'archived'];
      if (Object.prototype.hasOwnProperty.call(body, 'status')) {
        if (!allowedStatuses.includes(body.status)) return sendJson(res, 400, { error: 'invalid_status' });
        lead.status = body.status;
      }
      lead.updatedAt = new Date().toISOString();
      await storeSet(LEADS_KEY, all);
      const safeLead = Object.assign({}, lead); delete safeLead.ip;
      delete safeLead.assignedAgentIds; delete safeLead.assignedAgents;
      return sendJson(res, 200, { ok: true, lead: safeLead });
    }

    /* ---------- آپلود عکس (قرارداد و غیره) — عکس جدا از سند JSON ذخیره می‌شود، فقط آدرسش برمی‌گردد ---------- */
    if (pathname === '/api/photos' && req.method === 'POST') {
      const { data } = await readBody(req);
      try {
        const result = await savePhoto(data);
        return sendJson(res, 200, result);
      } catch (e) {
        return sendJson(res, 400, { error: 'invalid_image' });
      }
    }
    if (/^\/api\/photos\/[^/]+$/.test(pathname) && req.method === 'DELETE') {
      const id = pathname.split('/')[3];
      await deletePhoto(id);
      return sendJson(res, 200, { ok: true });
    }

    if (pathname.startsWith('/api/divar/')) {
      return await require('./divar')(req, res, pathname, { authed, sendJson, readBody, storeGet, storeSet, getAccounts, normalizeIranMobile });
    }
    /* داده‌های دیوار فقط از مسیر اختصاصی خودشان (نه ذخیره‌سازی عمومی) */
    if (decodeURIComponent(pathname).startsWith('/api/storage/sl_divar_')) return sendJson(res, 403, { error: 'forbidden_key' });

    if (pathname === '/api/me' && req.method === 'GET') {
      return sendJson(res, 200, { account: publicAccount(authed.acc) });
    }
    if (pathname === '/api/me' && req.method === 'PUT') {
      if (authed.acc.role !== 'admin') return sendJson(res, 403, { error: 'forbidden' }); // فقط مدیر حق ویرایش اطلاعات ورود خودش را دارد؛ مشاوران هیچ‌وقت
      const body = await readBody(req);
      const accounts = getAccounts();
      const acc = accounts.find(a => a.id === authed.acc.id);
      if (!acc) return sendJson(res, 404, { error: 'not_found' });
      if (body.name) acc.name = body.name;
      if (body.username) {
        const uname = String(body.username).toLowerCase();
        if (accounts.some(a => a.username === uname && a.id !== acc.id)) return sendJson(res, 400, { error: 'username_taken' });
        acc.username = uname;
      }
      if (body.password) {
        if (String(body.password).length < 4) return sendJson(res, 400, { error: 'weak_password' });
        acc.passwordHash = hashPassword(body.password);
      }
      await setAccounts(accounts);
      return sendJson(res, 200, { account: publicAccount(acc) });
    }
    if (pathname === '/api/logout' && req.method === 'POST') {
      await removeSession(authed.token);
      return sendJson(res, 200, { ok: true });
    }

    /* ---------- تغییر رمز خودم (هر کاربری، حتی مشاور) ----------
       برای وقتی که رمز موقت گذاشته شده (مثلاً بعد از انتقال داده به سرور جدید)
       هرکس بتواند رمز خودش را عوض کند، بدون نیاز به مدیر.
       نکته‌ی امنیتی: سایر نشست‌های همان حساب بسته می‌شوند، اما نشست فعلی باز می‌ماند. */
    if (pathname === '/api/my-password' && req.method === 'POST') {
      const body = await readBody(req);
      const current = String(body.currentPassword || '');
      const next = String(body.newPassword || '');
      if (!verifyPassword(current, authed.acc.passwordHash)) {
        return sendJson(res, 401, { error: 'wrong_current_password' });
      }
      if (next.length < 4) return sendJson(res, 400, { error: 'weak_password' });
      if (next === current) return sendJson(res, 400, { error: 'same_password' });
      const accounts = getAccounts();
      const acc = accounts.find(a => a.id === authed.acc.id);
      if (!acc) return sendJson(res, 404, { error: 'not_found' });
      acc.passwordHash = hashPassword(next);
      await setAccounts(accounts);
      // بستن نشست‌های دیگر همین حساب (امنیت)، به‌جز نشست فعلی
      const sessions = getSessions();
      let closed = 0;
      Object.keys(sessions).forEach((t) => {
        if (sessions[t] === acc.id && t !== authed.token) { delete sessions[t]; closed++; }
      });
      if (closed) await storeSet(SESSIONS_KEY, sessions);
      return sendJson(res, 200, { ok: true, closedSessions: closed });
    }

    /* ---------- ساخت/ویرایش/حذف حساب مشاوران (فقط مدیر) ---------- */
    if (pathname === '/api/accounts' && req.method === 'POST') {
      if (authed.acc.role !== 'admin') return sendJson(res, 403, { error: 'forbidden' });
      const body = await readBody(req);
      const { name, username, password } = body;
      const phone = body.phone ? normalizeIranMobile(body.phone) : '';
      if (!name || !username || !password || String(password).length < 4) return sendJson(res, 400, { error: 'invalid_input' });
      if (body.phone && !phone) return sendJson(res, 400, { error: 'invalid_phone' });
      const uname = String(username).toLowerCase();
      const accounts = getAccounts();
      if (accounts.some(a => a.username === uname)) return sendJson(res, 400, { error: 'username_taken' });
      const acc = { id: 'acc_' + crypto.randomBytes(8).toString('hex'), name: String(name).trim(), username: uname, role: 'agent', phone, passwordHash: hashPassword(password), createdAt: new Date().toISOString() };
      accounts.push(acc); await setAccounts(accounts);
      return sendJson(res, 200, { account: adminAccount(acc) });
    }
    if (pathname.startsWith('/api/accounts/') && req.method === 'PUT') {
      if (authed.acc.role !== 'admin') return sendJson(res, 403, { error: 'forbidden' });
      const id = pathname.split('/')[3];
      const accounts = getAccounts();
      const acc = accounts.find(a => a.id === id);
      if (!acc) return sendJson(res, 404, { error: 'not_found' });
      const body = await readBody(req);
      if (body.name) acc.name = String(body.name).trim();
      if (body.username) {
        const uname = String(body.username).toLowerCase();
        if (accounts.some(a => a.username === uname && a.id !== id)) return sendJson(res, 400, { error: 'username_taken' });
        acc.username = uname;
      }
      if (Object.prototype.hasOwnProperty.call(body, 'phone')) {
        const phone = body.phone ? normalizeIranMobile(body.phone) : '';
        if (body.phone && !phone) return sendJson(res, 400, { error: 'invalid_phone' });
        acc.phone = phone;
      }
      if (body.password) {
        if (String(body.password).length < 4) return sendJson(res, 400, { error: 'weak_password' });
        acc.passwordHash = hashPassword(body.password);
      }
      await setAccounts(accounts);
      return sendJson(res, 200, { account: adminAccount(acc) });
    }
    if (pathname.startsWith('/api/accounts/') && req.method === 'DELETE') {
      if (authed.acc.role !== 'admin') return sendJson(res, 403, { error: 'forbidden' });
      const id = pathname.split('/')[3];
      let accounts = getAccounts();
      accounts = accounts.filter(a => a.id !== id);
      await setAccounts(accounts);
      return sendJson(res, 200, { ok: true });
    }
    if (pathname === '/api/accounts' && req.method === 'GET') {
      if (authed.acc.role !== 'admin') return sendJson(res, 403, { error: 'forbidden' });
      return sendJson(res, 200, { accounts: getAccounts().map(adminAccount) });
    }

    /* ---------- گفتگوی داخلی (چت) مدیر ⇄ مشاوران ----------
       هر رشته‌ی گفتگو با agentName مشخص می‌شود (نام همان مشاور طرف گفتگو با مدیر).
       این مسیر عمداً جدا از /api/storage/ عمومی است تا هر مشاور فقط بتواند رشته‌ی
       گفتگوی خودش را بخواند/بنویسد، نه گفتگوی مشاوران دیگر با مدیر را. */
    if (pathname === '/api/messages' && req.method === 'GET') {
      const all = (await storeGet(MESSAGES_KEY)) || [];
      const list = authed.acc.role === 'admin' ? all : all.filter(m => m.agentName === authed.acc.name);
      return sendJson(res, 200, { messages: list });
    }
    if (pathname === '/api/messages' && req.method === 'POST') {
      const body = await readBody(req);
      const text = String(body.text || '').trim();
      if (!text) return sendJson(res, 400, { error: 'empty_message' });
      let agentName;
      if (authed.acc.role === 'admin') {
        agentName = String(body.toAgent || '').trim();
        if (!agentName) return sendJson(res, 400, { error: 'missing_agent' });
      } else {
        agentName = authed.acc.name;
      }
      const all = (await storeGet(MESSAGES_KEY)) || [];
      const msg = {
        id: 'msg_' + crypto.randomBytes(8).toString('hex'),
        agentName,
        senderRole: authed.acc.role,
        senderName: authed.acc.name,
        text,
        createdAt: new Date().toISOString(),
        readByAdmin: authed.acc.role === 'admin',
        readByAgent: authed.acc.role === 'agent',
      };
      all.push(msg);
      await storeSet(MESSAGES_KEY, all);
      return sendJson(res, 200, { message: msg });
    }
    if (pathname === '/api/messages/read' && req.method === 'POST') {
      const body = await readBody(req);
      const all = (await storeGet(MESSAGES_KEY)) || [];
      let changed = false;
      all.forEach(m => {
        if (authed.acc.role === 'admin') {
          if ((!body.agentName || m.agentName === body.agentName) && !m.readByAdmin) { m.readByAdmin = true; changed = true; }
        } else if (m.agentName === authed.acc.name && !m.readByAgent) { m.readByAgent = true; changed = true; }
      });
      if (changed) await storeSet(MESSAGES_KEY, all);
      return sendJson(res, 200, { ok: true });
    }

    /* ---------- خلاصه‌ی سبک وضعیت داده‌ها (برای بررسی دوره‌ای سریع «چیزی عوض شده یا نه؟») ----------
       این مسیر به‌جای برگرداندن کل داده‌ها (که ممکن است شامل عکس‌های حجیم قرارداد باشد)،
       فقط تعداد آیتم‌ها و جدیدترین زمان ویرایش هر بخش را برمی‌گرداند. کلاینت هر چند ثانیه
       این مسیر سبک را صدا می‌زند و فقط وقتی چیزی واقعاً عوض شده، داده‌ی کامل را می‌گیرد. */
    if (pathname === '/api/meta' && req.method === 'GET') {
      const arrayKeys = ['sl_files', 'sl_customers', 'sl_mosharekat_melk', 'sl_mosharekat_sazande_req',
        'sl_sazande_bank', 'sl_contracts_rent', 'sl_contracts_sale', 'sl_contracts_mosharekat',
        'sl_contracts_other', 'sl_opportunities', 'sl_office_customers_v1', 'sl_office_files_v1',
        ATTENDANCE_KEY, ACTIVITY_KEY, MESSAGES_KEY];
      if (authed.acc.role === 'admin') arrayKeys.push(LEADS_KEY);
      const out = {};
      for (const k of arrayKeys) {
        const list = await storeGet(k);
        let maxU = '';
        if (Array.isArray(list)) {
          for (const item of list) { const u = item && item.updatedAt; if (u && u > maxU) maxU = u; }
          out[k] = list.length + '|' + maxU;
        } else out[k] = '0|';
      }
      out.sl_settings = JSON.stringify((await storeGet('sl_settings')) || {});
      out.sl_agent_backup_meta = JSON.stringify((await storeGet('sl_agent_backup_meta')) || {});
      const contactVersion = getAccounts().filter(a => a && a.role === 'agent')
        .map(a => [a.id, a.name, normalizeIranMobile(a.phone)]).sort((a,b) => String(a[0]).localeCompare(String(b[0])));
      out.agentContactsVersion = crypto.createHash('sha256').update(JSON.stringify(contactVersion)).digest('hex');
      return sendJson(res, 200, out);
    }

    /* ---------- تغییر سریع وضعیت یک فایل ملکی (بدون نیاز به ارسال کل آرایه فایل‌ها) ----------
       این مسیر جدا از /api/storage است چون: ۱) فقط یک فیلد کوچک رد و بدل می‌شود (نه کل
       لیست فایل‌ها که ممکن است شامل عکس‌های حجیم قرارداد باشد) پس خیلی سریع‌تر است،
       و ۲) تغییر روی نسخه‌ی معتبر سرور انجام می‌شود، نه نسخه‌ای که کلاینت از قبل نزد
       خودش داشته؛ در نتیجه اگر همزمان کاربر دیگری فایل دیگری را اضافه/ویرایش کرده باشد،
       آن تغییرات با یک ارسال قدیمی از کلاینت این یکی رونویسی (overwrite) نمی‌شوند. */
    if (/^\/api\/files\/[^/]+\/status$/.test(pathname) && (req.method === 'PATCH' || req.method === 'PUT')) {
      const id = pathname.split('/')[3];
      const body = await readBody(req);
      const status = body.status;
      const expiryReason = String(body.expiryReason || '').trim().slice(0, 300);
      const ALLOWED_STATUSES = ['active', 'negotiating', 'contracted', 'closed', 'expired'];
      if (!ALLOWED_STATUSES.includes(status)) return sendJson(res, 400, { error: 'invalid_status' });
      if (status === 'expired' && expiryReason.length < 3) return sendJson(res, 400, { error: 'expiry_reason_required' });
      const key = 'sl_files';
      const list = (await storeGet(key)) || [];
      const item = list.find(f => f.id === id);
      if (!item) return sendJson(res, 404, { error: 'not_found' });
      if (authed.acc.role !== 'admin' && !isAgentOwnedPrivateRow(key,item,authed.acc)) {
        return sendJson(res, 403, { error: 'forbidden' });
      }
      const ARCHIVE_STATUSES = ['closed', 'expired'];
      const wasArchived = ARCHIVE_STATUSES.includes(item.status || 'active');
      item.status = status;
      if (status === 'expired') item.expiryReason = expiryReason;
      item.updatedAt = new Date().toISOString();
      const nowArchived = ARCHIVE_STATUSES.includes(status);
      if (nowArchived && !wasArchived) item.archivedAt = item.updatedAt;
      if (!nowArchived) item.archivedAt = null;
      await storeSet(key, list);
      return sendJson(res, 200, { ok: true, item });
    }

    /* ---------- ذخیره‌ی «تفاوت» به‌جای کل آرایه (رفع باگ گم‌شدن اطلاعات هنگام ذخیره‌ی هم‌زمان) ----------
       قبلاً کلاینت با هر ذخیره، کل آرایه (مثلاً کل sl_files) را که در حافظه‌ی خودش داشت
       به‌جای آرایه‌ی سرور می‌نشاند. اگر دو مشاور هم‌زمان (یا با فاصله‌ی چند ثانیه، به‌خاطر
       کند بودن ذخیره‌ی قبلی) دو چیز متفاوت اضافه/ویرایش می‌کردند، هرکدام که آخر ذخیره
       می‌شد، تغییرات آن‌یکی را که در نسخه‌ی محلی‌اش نبود، کامل پاک می‌کرد — همان باگِ
       «فایلی که ثبت کرده بودم، چند ساعت بعد پریده بود».
       این مسیر به‌جای «کل آرایه را جایگزین کن»، فقط عملیات مشخص (این‌ها را اضافه/ویرایش کن،
       این شناسه‌ها را حذف کن) را روی آخرین نسخه‌ی معتبرِ سرور اعمال می‌کند — نه نسخه‌ی
       قدیمی‌ای که کلاینت از قبل نزد خودش داشت — پس تغییرات هم‌زمان‌ِ بقیه هرگز رونویسی نمی‌شود. */
    if (/^\/api\/storage\/[^/]+\/batch$/.test(pathname) && req.method === 'PATCH') {
      const key = decodeURIComponent(pathname.split('/')[3]);
      if (key === ACCOUNTS_KEY || key === SESSIONS_KEY || key === MESSAGES_KEY || key === MATCH_PREFERENCES_KEY) return sendJson(res, 403, { error: 'forbidden_key' });
      if (key === OFFICE_CUSTOMERS_KEY && authed.acc.role !== 'admin') return sendJson(res, 403, { error: 'forbidden' });
      if (key === OFFICE_FILES_KEY && authed.acc.role !== 'admin') return sendJson(res, 403, { error: 'forbidden' });
      // تغییر درخواست‌های سایت فقط از مسیر اختصاصی انجام می‌شود تا انتساب مشاور و دسترسی‌ها کنترل شود.
      if (key === LEADS_KEY) return sendJson(res, 403, { error: 'use_website_leads_api' });
      const body = await readBody(req);
      const added = Array.isArray(body.added) ? body.added : [];
      const updated = Array.isArray(body.updated) ? body.updated : [];
      let removedIds = Array.isArray(body.removedIds) ? body.removedIds : [];
      // حذفِ فایل ملکی یا مشتری فقط حق مدیر است؛ مشاور فقط اجازه‌ی افزودن/ویرایش دارد.
      // این محدودیت سمت سرور است (نه فقط مخفی‌کردن دکمه در فرانت‌اند) تا با ارسال مستقیم
      // درخواست هم قابل دور زدن نباشد.
      const AGENT_NO_DELETE_KEYS = AGENT_PRIVATE_KEYS;
      if (authed.acc.role !== 'admin' && AGENT_NO_DELETE_KEYS.includes(key)) removedIds = [];
      // نکته: بین این خط (خواندن آخرین نسخه از cache) و ذخیره‌ی نهایی، هیچ await ای روی
      // خودِ آرایه انجام نمی‌شود؛ پس چون Node تک‌رشته‌ای است، درخواست دیگری نمی‌تواند
      // وسط این عملیات فاصله بیندازد و باعث تداخل شود (درست مثل مسیر امن status فایل).
      let list = (await storeGet(key)) || [];
      if (!Array.isArray(list)) list = [];
      if (removedIds.length) {
        const removeSet = new Set(removedIds);
        list = list.filter(it => !removeSet.has(it && it.id));
      }
      updated.forEach(u => {
        if (!u || !u.id) return;
        const idx = list.findIndex(it => it && it.id === u.id);
        const safe = prepareAgentRow(key,u,idx !== -1 ? list[idx] : null,authed.acc);
        if (safe === null) return;
        if (idx !== -1) list[idx] = safe; else list.push(safe); // اگر پیدا نشد (مثلاً هم‌زمان توسط شخص دیگری حذف شده)، دوباره اضافه می‌شود تا ویرایش کاربر گم نشود
      });
      added.forEach(a => {
        if (!a || !a.id) return;
        const idx = list.findIndex(it => it && it.id === a.id);
        const safe = prepareAgentRow(key,a,idx !== -1 ? list[idx] : null,authed.acc);
        if (safe === null) return;
        if (idx !== -1) list[idx] = safe; else list.push(safe);
      });
      await storeSet(key, list);
      return sendJson(res, 200, { ok: true, count: list.length });
    }

    /* ---------- ادغام (merge) به‌جای رونویسی کامل، برای کلیدهایی که آبجکت ساده هستند
       (نه آرایه) مثل تنظیمات یا متادیتای بک‌آپ — همان دلیل امنیتی مسیر batch بالا ---------- */
    if (/^\/api\/storage\/[^/]+\/merge$/.test(pathname) && req.method === 'PATCH') {
      const key = decodeURIComponent(pathname.split('/')[3]);
      if (key === ACCOUNTS_KEY || key === SESSIONS_KEY || key === MESSAGES_KEY || key === MATCH_PREFERENCES_KEY) return sendJson(res, 403, { error: 'forbidden_key' });
      if (key === LEADS_KEY) return sendJson(res, 403, { error: 'use_website_leads_api' });
      const { patch } = await readBody(req);
      if (key === 'sl_settings' && authed.acc.role !== 'admin' && patch &&
          (Object.prototype.hasOwnProperty.call(patch, 'officeContactRules') || Object.prototype.hasOwnProperty.call(patch, 'publicStatuses'))) {
        return sendJson(res, 403, { error: 'forbidden_setting' });
      }
      const current = (await storeGet(key)) || {};
      const merged = Object.assign({}, current, (patch && typeof patch === 'object') ? patch : {});
      await storeSet(key, merged);
      return sendJson(res, 200, { ok: true, value: merged });
    }

    /* ---------- ذخیره‌سازی مشترک key-value (فایل‌ها، مشتریان، قراردادها، تنظیمات و ...) ---------- */
    if (pathname.startsWith('/api/storage/') && req.method === 'GET') {
      const key = decodeURIComponent(pathname.slice('/api/storage/'.length));
      if (key === MESSAGES_KEY || key === MATCH_PREFERENCES_KEY) return sendJson(res, 403, { error: 'forbidden_key' }); // پیام‌ها و تنظیمات شخصی مسیر اختصاصی دارند
      if (key === LEADS_KEY && authed.acc.role !== 'admin') return sendJson(res, 403, { error: 'forbidden' });
      /* حساب‌ها (شامل هش رمزها) و نشست‌ها (توکن‌های ورود) فقط برای مدیر قابل خواندن‌اند.
         پنل مشاور از این کلیدها استفاده نمی‌کند (حساب‌ها از /api/accounts و پیام‌ها از /api/messages می‌آید)،
         پس این محدودیت هیچ چیزی را برای مشاوران نمی‌شکند و جلوی برداشت هش رمزها توسط کاربر عادی را می‌گیرد. */
      if ((key === ACCOUNTS_KEY || key === SESSIONS_KEY) && authed.acc.role !== 'admin') {
        return sendJson(res, 403, { error: 'forbidden' });
      }
      let value = await storeGet(key);
      if (authed.acc.role !== 'admin' && Array.isArray(value) &&
          [...AGENT_PRIVATE_KEYS, OFFICE_CUSTOMERS_KEY, OFFICE_FILES_KEY].includes(key)) {
        value=value.map(item=>{
          if(!item || typeof item!=='object') return item;
          if(canConsultantSeePrivateRecord(key,item,authed.acc)) return item;
          const safe=Object.assign({},item);
          privateFieldsForKey(key).forEach(field=>delete safe[field]);
          // جزئیات قدیمی شهر/نشانی نیز نباید از fallbackهای کلاینتی دوباره وارد متن آدرس شوند.
          if([FILES_KEY,OFFICE_FILES_KEY].includes(key)) delete safe.city;
          else { delete safe.cityWanted; delete safe.address; delete safe.city; }
          safe.__privateMasked=true;
          return safe;
        });
      }
      return sendJson(res, 200, { value: value === undefined ? null : JSON.stringify(value) });
    }
    if (pathname.startsWith('/api/storage/') && req.method === 'PUT') {
      const key = decodeURIComponent(pathname.slice('/api/storage/'.length));
      if (key === ACCOUNTS_KEY || key === SESSIONS_KEY || key === MESSAGES_KEY || key === MATCH_PREFERENCES_KEY) return sendJson(res, 403, { error: 'forbidden_key' });
      if (key === OFFICE_CUSTOMERS_KEY && authed.acc.role !== 'admin') return sendJson(res, 403, { error: 'forbidden' });
      if (key === OFFICE_FILES_KEY && authed.acc.role !== 'admin') return sendJson(res, 403, { error: 'forbidden' });
      if (key === 'sl_settings' && authed.acc.role !== 'admin') return sendJson(res, 403, { error: 'forbidden_setting' });
      if (key === LEADS_KEY) return sendJson(res, 403, { error: 'use_website_leads_api' });
      const { value } = await readBody(req);
      let parsed; try { parsed = JSON.parse(value); } catch (e) { parsed = value; }
      if (authed.acc.role !== 'admin' && AGENT_PRIVATE_KEYS.includes(key)) {
        const current=(await storeGet(key))||[];
        parsed=protectAgentArrayReplacement(key,parsed,current,authed.acc);
      }
      await storeSet(key, parsed);
      return sendJson(res, 200, { ok: true });
    }

    return sendJson(res, 404, { error: 'not_found' });
  } catch (err) {
    console.error(err);
    return sendJson(res, 500, { error: 'server_error' });
  }
});

initStorage().then(() => {
  const HOST = process.env.HOST || '0.0.0.0'; // HOST=127.0.0.1 برای تست محلی (بدون هشدار فایروال ویندوز)
  server.listen(PORT, HOST, () => {
    console.log(`✅ سرور اسپرلوس روی پورت ${PORT} اجرا شد (حالت: ${BACKEND})`);
    console.log(`   در همین سیستم: http://localhost:${PORT}`);
  });
}).catch((err) => {
  console.error('❌ اتصال به دیتابیس برقرار نشد:', err.message);
  process.exit(1);
});

