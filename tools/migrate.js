#!/usr/bin/env node
/*
  ابزار انتقال داده‌ی اسپرلوس  (tools/migrate.js)
  ============================================================================
  برای بردن اطلاعات از یک سرور/دیتابیس به سرور/دیتابیس دیگر — بدون نیاز به
  دانش فنی یا برنامه‌ی جانبی.

  چهار حالت دارد:

   ۱) pull از سرور زنده (ساده‌ترین راه، از داخل ایران هم کار می‌کند):
      node tools/migrate.js pull --server https://آدرس-قدیمی --user مدیر --pass رمز --out ./backup

   ۲) push به سرور زنده (روی هاست جدید یا همان هاست قبلی):
      node tools/migrate.js push --server https://آدرس-جدید --user مدیر --pass رمز --from ./backup

   ۳) pull/push مستقیم روی MongoDB (کامل‌ترین حالت: رمز مشاوران هم منتقل می‌شود):
      node tools/migrate.js pull --uri "mongodb+srv://..." --out ./backup
      node tools/migrate.js push --uri "mongodb+srv://..." --from ./backup

   ۴) ساخت پوشه‌ی «حالت فایل» (برای هاست ایرانی بدون دیتابیس، مثل لیارا + دیسک):
      node tools/migrate.js push --data-dir ./data --from ./backup

  چه چیزی منتقل می‌شود؟
   - همه‌ی بخش‌های پنل: فایل‌های ملکی، مشتریان، قراردادها، فایل‌های دفتر،
     مشارکت در ساخت، بانک سازنده، تردد، فعالیت‌ها، فرصت‌ها، تنظیمات و
     درخواست‌های سایت عمومی
   - عکس‌های قراردادها (فایل‌ها دانلود و در مقصد دوباره آپلود می‌شوند)
   - حساب مشاوران: در حالت MongoDB رمزها هم منتقل می‌شوند؛ در حالت سرور-به-سرور
     (که API عمداً هش رمز را نمی‌دهد) حساب‌ها با یک رمز موقت ساخته می‌شوند.

  پیش از هر push، یک فایل پشتیبان هم از داده‌ی مقصد گرفته می‌شود (initiative‌ی
  امنیتی: اگر وسط کار چیزی خراب شد، نسخه‌ی قبلی مقصد را داشته باشید).
  ============================================================================
*/
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

/* بخش‌هایی که پنل استفاده می‌کند (بر اساس STORAGE_KEYS خود پنل) */
const KV_KEYS = [
  'sl_files', 'sl_customers', 'sl_mosharekat_melk', 'sl_mosharekat_sazande_req',
  'sl_sazande_bank', 'sl_contracts_rent', 'sl_contracts_sale', 'sl_contracts_mosharekat',
  'sl_contracts_other', 'sl_opportunities', 'sl_office_customers_v1', 'sl_office_files_v1',
  'sl_attendance_v1', 'sl_activity_v1', 'sl_settings', 'sl_agent_backup_meta',
  'sl_website_leads_v1',
];
/* این‌ها هرگز به‌صورت خام منتقل نمی‌شوند */
const SKIP_KEYS = ['__sessions__', 'sl_accounts_v1'];
const PHOTO_RE = /\/api\/photos\/([A-Za-z0-9._-]+)/g;

/* ------------------------------------------------------------------ */
/*  ابزارهای کمکی                                                       */
/* ------------------------------------------------------------------ */
const log = (...a) => console.log(...a);
const fail = (msg) => { console.error('\n❌ ' + msg); process.exit(1); };
const ensureEmptyDir = (dir, force) => {
  if (fs.existsSync(dir) && fs.readdirSync(dir).length && !force) {
    fail(`پوشه‌ی «${dir}» خالی نیست. اگر مطمئنید، با --force اجرا کنید.`);
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(dir, 'kv'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'photos'), { recursive: true });
};

/* همه‌ی ارجاع‌های عکس داخل یک ساختار JSON را پیدا می‌کند */
function collectPhotoIds(value, out) {
  if (typeof value === 'string') {
    let m; PHOTO_RE.lastIndex = 0;
    while ((m = PHOTO_RE.exec(value)) !== null) out.add(m[1]);
  } else if (Array.isArray(value)) {
    value.forEach((v) => collectPhotoIds(v, out));
  } else if (value && typeof value === 'object') {
    Object.values(value).forEach((v) => collectPhotoIds(v, out));
  }
  return out;
}
/* جایگزینی آدرس عکس‌ها در کل ساختار (نقشه‌ی قدیم→جدید) */
function rewritePhotoUrls(value, map) {
  if (typeof value === 'string') {
    return value.replace(PHOTO_RE, (full, id) => map[id] || full);
  }
  if (Array.isArray(value)) return value.map((v) => rewritePhotoUrls(v, map));
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value)) out[k] = rewritePhotoUrls(value[k], map);
    return out;
  }
  return value;
}
const contentTypeExt = (ct) => !ct ? 'jpg'
  : ct.includes('png') ? 'png' : ct.includes('webp') ? 'webp' : 'jpg';
/* نوع MIME کاملِ هر عکس: اول از فهرست پشتیبان، وگرنه از پسوند فایل */
const EXT_MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
function mimeForPhoto(id, manifest) {
  const fromManifest = manifest && manifest.photos && manifest.photos[id] && manifest.photos[id].contentType;
  if (fromManifest && /^image\//.test(fromManifest)) return fromManifest;
  const ext = (path.extname(id).slice(1) || 'jpg').toLowerCase();
  return EXT_MIME[ext] || 'image/jpeg';
}

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) { args[key] = next; i++; }
      else args[key] = true;
    } else args._.push(a);
  }
  return args;
}
async function httpJson(url, opts) {
  const res = await fetch(url, opts);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { json = { raw: text }; }
  return { status: res.status, json };
}
async function login(server, user, pass) {
  const base = String(server).replace(/\/+$/, '');
  const r = await httpJson(base + '/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: user, password: pass }),
  });
  if (r.status !== 200 || !r.json.token) {
    fail('ورود به سرور ناموفق بود (نام‌کاربری/رمز مدیر را بررسی کنید). پاسخ: ' + JSON.stringify(r.json));
  }
  return { base, token: r.json.token, account: r.json.account };
}
const authHeaders = (token) => ({ 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' });

/* =================================================================== */
/*  PULL — از سرور زنده                                                 */
/* =================================================================== */
async function pullFromServer(args) {
  if (!args.server || !args.user || !args.pass) fail('برای pull از سرور، این‌ها لازم است: --server --user --pass');
  const out = args.out || './backup';
  ensureEmptyDir(out, !!args.force);
  const { base, token } = await login(args.server, args.user, args.pass);
  log('🔐 ورود موفق به ' + base);

  const manifest = { type: 'server', source: base, at: new Date().toISOString(), keys: {}, photos: {} };
  let totalItems = 0;

  for (const key of KV_KEYS) {
    const r = await httpJson(base + '/api/storage/' + encodeURIComponent(key), { headers: authHeaders(token) });
    if (r.status !== 200 || !r.json || r.json.value === null || r.json.value === undefined) {
      log(`  · ${key}: ندارد (رد شد)`);
      continue;
    }
    let value;
    try { value = JSON.parse(r.json.value); } catch (e) { value = r.json.value; }
    fs.writeFileSync(path.join(out, 'kv', key + '.json'), JSON.stringify(value, null, 1));
    const n = Array.isArray(value) ? value.length : 1;
    totalItems += Array.isArray(value) ? n : 0;
    manifest.keys[key] = n;
    log(`  ✓ ${key}: ${Array.isArray(value) ? n + ' رکورد' : 'ذخیره شد'}`);
  }

  // حساب مشاوران (فهرست بدون رمز — برای نمایش)
  const accRes = await httpJson(base + '/api/accounts', { headers: authHeaders(token) });
  if (accRes.status === 200 && Array.isArray(accRes.json.accounts)) {
    fs.writeFileSync(path.join(out, 'accounts.json'), JSON.stringify(accRes.json.accounts, null, 1));
    log(`  ✓ حساب‌ها: ${accRes.json.accounts.length} حساب (بدون رمز)`);
  }

  /* حساب‌ها به‌همراه «هش رمز» — کلید طلایی!
     رمزها هش‌شده در دیتابیس‌اند و همان هش روی سرور جدید هم کار می‌کند؛ پس اگر این
     فایل را بگیریم، همه با رمز قبلی خودشان وارد می‌شوند و هیچ‌کس چیزی متوجه نمی‌شود.
     (سرورهای قدیمی‌تر ممکن است این مسیر را بسته باشند → با پیام روشن رد می‌شویم.) */
  const accFullRes = await httpJson(base + '/api/storage/sl_accounts_v1', { headers: authHeaders(token) });
  let accFull = null;
  if (accFullRes.status === 200 && accFullRes.json && accFullRes.json.value != null) {
    accFull = accFullRes.json.value;
    if (typeof accFull === 'string') { try { accFull = JSON.parse(accFull); } catch (e) { accFull = null; } }
  }
  if (Array.isArray(accFull) && accFull.length) {
    fs.writeFileSync(path.join(out, 'accounts-full.json'), JSON.stringify(accFull, null, 1));
    if (!fs.existsSync(path.join(out, 'accounts.json'))) {
      fs.writeFileSync(path.join(out, 'accounts.json'), JSON.stringify(accFull.map((a) => ({
        id: a.id, name: a.name, username: a.username, role: a.role, createdAt: a.createdAt,
      })), null, 1));
    }
    const withHash = accFull.filter((a) => typeof a.passwordHash === 'string' && a.passwordHash.includes(':')).length;
    log(`  ✓ حساب‌ها با رمز: ${accFull.length} حساب (${withHash} حساب هش رمز دارد) 🔑`);
    if (withHash === accFull.length) {
      log('   🎉 رمز همه حفظ می‌شود — بعد از انتقال، همه با همان رمز قبلی خودشان وارد می‌شوند.');
    } else if (withHash) {
      log(`   ⚠️ ${accFull.length - withHash} حساب هش رمز ندارد؛ برای آن‌ها رمز موقت «esp1234» می‌شود.`);
    }
  } else {
    log(`  · رمز همکاران از این سرور در دسترس نبود (کد ${accFullRes.status}) — در انتقال، رمز موقت «esp1234» گذاشته می‌شود.`);
    log('     (می‌توانید بعداً با tools/pull-accounts.js دوباره تلاش کنید.)');
  }

  // گفت‌وگوی داخلی (برای بایگانی؛ در حالت سرور-به-سرور قابل بازگردانی کامل نیست)
  const msgRes = await httpJson(base + '/api/messages', { headers: authHeaders(token) });
  if (msgRes.status === 200 && Array.isArray(msgRes.json.messages) && msgRes.json.messages.length) {
    fs.writeFileSync(path.join(out, 'messages-archive.json'), JSON.stringify(msgRes.json.messages, null, 1));
    log(`  ✓ گفت‌وگوها: ${msgRes.json.messages.length} پیام (در حالت فایل کامل بازگردانی می‌شود)`);
  }

  // عکس‌ها
  const ids = new Set();
  for (const f of fs.readdirSync(path.join(out, 'kv'))) {
    try { collectPhotoIds(JSON.parse(fs.readFileSync(path.join(out, 'kv', f), 'utf8')), ids); } catch (e) {}
  }
  log(`\n📷 ${ids.size} عکس پیدا شد — در حال دانلود...`);
  let okCount = 0;
  for (const id of ids) {
    const res = await fetch(base + '/api/photos/' + id);
    if (!res.ok) { log(`  ✗ عکس ${id} دریافت نشد (HTTP ${res.status})`); continue; }
    const buf = Buffer.from(await res.arrayBuffer());
    let ct = res.headers.get('content-type') || '';
    if (!/^image\//.test(ct)) ct = EXT_MIME[(path.extname(id).slice(1) || 'jpg').toLowerCase()] || 'image/jpeg';
    fs.writeFileSync(path.join(out, 'photos', id), buf);
    manifest.photos[id] = { contentType: ct, bytes: buf.length };
    okCount++;
  }
  log(`  ✓ ${okCount} عکس دانلود شد`);
  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 1));
  log(`\n✅ پشتیبان در «${out}» آماده شد — مجموعه‌ی رکوردها: ${totalItems}`);
}

/* =================================================================== */
/*  PULL — از MongoDB                                                   */
/* =================================================================== */
async function pullFromMongo(args) {
  if (!args.uri) fail('برای pull از دیتابیس، --uri لازم است');
  const out = args.out || './backup';
  ensureEmptyDir(out, !!args.force);
  let MongoClient, GridFSBucket;
  try { ({ MongoClient, GridFSBucket } = require('mongodb')); }
  catch (e) { fail('پکیج mongodb نصب نیست. اول «npm install» را در پوشه‌ی پروژه اجرا کنید.'); }

  const client = new MongoClient(args.uri);
  await client.connect();
  log('🔐 اتصال به دیتابیس برقرار شد');
  const db = client.db('esperlous');
  const kv = db.collection('kv');
  const manifest = { type: 'mongo', at: new Date().toISOString(), keys: {}, photos: {} };

  const docs = await kv.find({}).toArray();
  let n = 0;
  for (const d of docs) {
    if (SKIP_KEYS.includes(d._id)) continue;
    fs.writeFileSync(path.join(out, 'kv', d._id + '.json'), JSON.stringify(d.value, null, 1));
    manifest.keys[d._id] = Array.isArray(d.value) ? d.value.length : 1;
    log(`  ✓ ${d._id}: ${Array.isArray(d.value) ? d.value.length + ' رکورد' : 'ذخیره شد'}`);
    n++;
  }
  // حساب‌ها: اینجا می‌توانیم نسخه‌ی کامل (با هش رمز) را هم برداریم، چون مستقیم از دیتابیس می‌خوانیم.
  // نتیجه: مشاوران با همان رمز قبلی‌شان وارد می‌شوند و لازم نیست رمز کسی عوض شود.
  const accDoc = docs.find((d) => d._id === 'sl_accounts_v1');
  if (accDoc) {
    fs.writeFileSync(path.join(out, 'accounts-full.json'), JSON.stringify(accDoc.value, null, 1));
    log(`  ✓ حساب‌ها: ${(accDoc.value || []).length} حساب — با رمز (مشاوران رمزشان عوض نمی‌شود)`);
  }

  const bucket = new GridFSBucket(db, { bucketName: 'photos' });
  const files = await bucket.find({}).toArray();
  log(`\n📷 ${files.length} عکس در دیتابیس — در حال دانلود...`);
  for (const f of files) {
    const id = String(f._id);
    const buf = await new Promise((resolve, reject) => {
      const chunks = [];
      bucket.openDownloadStream(f._id)
        .on('data', (c) => chunks.push(c))
        .on('end', () => resolve(Buffer.concat(chunks)))
        .on('error', reject);
    });
    fs.writeFileSync(path.join(out, 'photos', id), buf);
    manifest.photos[id] = { contentType: f.contentType || 'image/jpeg', bytes: buf.length };
  }
  log(`  ✓ ${files.length} عکس دانلود شد`);
  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 1));
  await client.close();
  log(`\n✅ پشتیبان کامل (${n} بخش) در «${out}» آماده شد`);
}

/* =================================================================== */
/*  PUSH — به سرور زنده                                                 */
/* =================================================================== */
async function pushToServer(args) {
  if (!args.server || !args.user || !args.pass) fail('برای push به سرور، این‌ها لازم است: --server --user --pass');
  const from = args.from || './backup';
  if (!fs.existsSync(path.join(from, 'kv'))) fail(`پوشه‌ی پشتیبان «${from}» پیدا نشد (باید داخلش پوشه‌ی kv باشد).`);
  const { base, token } = await login(args.server, args.user, args.pass);
  log('🔐 ورود موفق به مقصد: ' + base);

  // ۰) پشتیبان ایمنی از مقصد (اگر داده‌ای دارد)
  const safetyDir = path.join(from, '..', 'backup-before-push-' + Date.now());
  log('\n🛡  گرفتن پشتیبان ایمنی از مقصد قبل از نوشتن...');
  try {
    await pullFromServer({ server: args.server, user: args.user, pass: args.pass, out: safetyDir, force: true });
    log(`  (نسخه‌ی قبلی مقصد در «${safetyDir}» ذخیره شد)`);
  } catch (e) { log('  (مقصد خالی بود یا پشتیبان‌گیری ممکن نشد — ادامه می‌دهیم)'); }

  // ۱) آپلود عکس‌ها و ساختن نقشه‌ی آدرس قدیم→جدید
  const photosDir = path.join(from, 'photos');
  const srcManifest = fs.existsSync(path.join(from, 'manifest.json'))
    ? JSON.parse(fs.readFileSync(path.join(from, 'manifest.json'), 'utf8')) : { photos: {} };
  const map = {};
  if (fs.existsSync(photosDir)) {
    const files = fs.readdirSync(photosDir);
    if (files.length) log(`\n📷 آپلود ${files.length} عکس به مقصد...`);
    for (const id of files) {
      const buf = fs.readFileSync(path.join(photosDir, id));
      // نوع MIME را از فهرست پشتیبان می‌خوانیم تا پسوند/نوع عکس تغییر نکند
      const mime = mimeForPhoto(id, srcManifest);
      const dataUrl = `data:${mime};base64,` + buf.toString('base64');
      const r = await httpJson(base + '/api/photos', { method: 'POST', headers: authHeaders(token), body: JSON.stringify({ data: dataUrl }) });
      if (r.status === 200 && r.json.url) { map[id] = r.json.url; }
      else log(`  ✗ آپلود عکس ${id} ناموفق (HTTP ${r.status})`);
    }
    log(`  ✓ ${Object.keys(map).length} عکس آپلود شد`);
  }

  // ۲) نوشتن بخش‌های داده (با آدرس عکس‌های جدید)
  log('\n📦 انتقال بخش‌های داده...');
  const kvDir = path.join(from, 'kv');
  let done = 0;
  for (const file of fs.readdirSync(kvDir)) {
    const key = file.replace(/\.json$/, '');
    if (SKIP_KEYS.includes(key)) continue;
    let value = JSON.parse(fs.readFileSync(path.join(kvDir, file), 'utf8'));
    if (Object.keys(map).length) value = rewritePhotoUrls(value, map);
    const r = await httpJson(base + '/api/storage/' + encodeURIComponent(key), {
      method: 'PUT', headers: authHeaders(token), body: JSON.stringify({ value: JSON.stringify(value) }),
    });
    if (r.status === 200) { done++; log(`  ✓ ${key}`); }
    else log(`  ✗ ${key} ناموفق (HTTP ${r.status}) ${JSON.stringify(r.json).slice(0, 120)}`);
  }

  // ۳) بازسازی حساب مشاوران با رمز موقت
  const accPath = path.join(from, 'accounts.json');
  let tempPass = args['temp-pass'] || 'esp1234';
  if (fs.existsSync(accPath)) {
    const accounts = JSON.parse(fs.readFileSync(accPath, 'utf8'));
    const existing = await httpJson(base + '/api/accounts', { headers: authHeaders(token) });
    const have = new Set((existing.json.accounts || []).map((a) => a.username));
    const created = [];
    for (const a of accounts) {
      if (a.role !== 'agent' || have.has(a.username)) continue;
      const r = await httpJson(base + '/api/accounts', {
        method: 'POST', headers: authHeaders(token),
        body: JSON.stringify({ name: a.name, username: a.username, password: tempPass }),
      });
      if (r.status === 200) created.push(a.username);
    }
    if (created.length) {
      log(`\n👥 ${created.length} حساب مشاور ساخته شد — رمز موقت همه: «${tempPass}»`);
      log('   (حساب‌ها را به مشاوران بگویید و از پنل، رمزشان را عوض کنید)');
    }
  }

  const health = await httpJson(base + '/api/health');
  const pub = await httpJson(base + '/api/public/properties?limit=1');
  log(`\n✅ انتقال انجام شد. ${done} بخش منتقل شد.`);
  log('   سلامت مقصد: ' + JSON.stringify(health.json));
  if (pub.status === 200) log(`   ملک‌های قابل نمایش در سایت عمومی مقصد: ${pub.json.total}`);
}

/* =================================================================== */
/*  PUSH — به MongoDB                                                   */
/* =================================================================== */
async function pushToMongo(args) {
  if (!args.uri) fail('برای push به دیتابیس، --uri لازم است');
  const from = args.from || './backup';
  if (!fs.existsSync(path.join(from, 'kv'))) fail(`پوشه‌ی پشتیبان «${from}» پیدا نشد.`);
  let MongoClient, GridFSBucket, ObjectId;
  try { ({ MongoClient, GridFSBucket, ObjectId } = require('mongodb')); }
  catch (e) { fail('پکیج mongodb نصب نیست. اول «npm install» را در پوشه‌ی پروژه اجرا کنید.'); }

  const client = new MongoClient(args.uri);
  await client.connect();
  const db = client.db('esperlous');
  const kv = db.collection('kv');
  const bucket = new GridFSBucket(db, { bucketName: 'photos' });
  log('🔐 اتصال به دیتابیس مقصد برقرار شد');

  // عکس‌ها: اگر شناسه‌ی قبلی قابل استفاده در GridFS باشد، با همان شناسه آپلود می‌شود
  // (تا آدرس‌ها دست‌نخورده بمانند)؛ وگرنه شناسه‌ی جدید می‌گیرد و ارجاع‌هایش در داده‌ها
  // به‌طور خودکار به آدرس جدید به‌روزرسانی می‌شود.
  const photosDir = path.join(from, 'photos');
  const manifest = fs.existsSync(path.join(from, 'manifest.json'))
    ? JSON.parse(fs.readFileSync(path.join(from, 'manifest.json'), 'utf8')) : { photos: {} };
  const map = {}; // نام فایل عکس در پشتیبان → آدرس نهایی در مقصد
  let photoCount = 0;
  if (fs.existsSync(photosDir)) {
    for (const id of fs.readdirSync(photosDir)) {
      const ct = mimeForPhoto(id, manifest);
      const buf = fs.readFileSync(path.join(photosDir, id));
      const base = id.replace(/\.(jpg|jpeg|png|webp)$/i, '');
      const usableId = /^[a-f0-9]{24}$/i.test(base) ? new ObjectId(base) : null;
      if (usableId) {
        const existing = await bucket.find({ _id: usableId }).toArray();
        if (existing.length) { map[id] = '/api/photos/' + base; continue; }
      }
      const newId = await new Promise((resolve, reject) => {
        const opt = { contentType: ct };
        const up = usableId
          ? bucket.openUploadStreamWithId(usableId, 'photo', opt)
          : bucket.openUploadStream('photo', opt);
        up.on('error', reject); up.on('finish', () => resolve(String(up.id)));
        up.end(buf);
      });
      map[id] = '/api/photos/' + newId;
      photoCount++;
    }
  }
  log(`📷 ${photoCount} عکس منتقل شد`);

  let n = 0;
  for (const file of fs.readdirSync(path.join(from, 'kv'))) {
    const key = file.replace(/\.json$/, '');
    if (SKIP_KEYS.includes(key)) continue;
    let value = JSON.parse(fs.readFileSync(path.join(from, 'kv', file), 'utf8'));
    if (Object.keys(map).length) value = rewritePhotoUrls(value, map);
    await kv.updateOne({ _id: key }, { $set: { value } }, { upsert: true });
    log(`  ✓ ${key}`);
    n++;
  }
  // حساب‌ها (اگر نسخه‌ی کامل با رمز را داریم، همان را می‌نویسیم؛ وگرنه دست نمی‌زنیم)
  const accFull = path.join(from, 'accounts-full.json');
  if (fs.existsSync(accFull)) {
    const accounts = JSON.parse(fs.readFileSync(accFull, 'utf8'));
    await kv.updateOne({ _id: 'sl_accounts_v1' }, { $set: { value: accounts } }, { upsert: true });
    log(`  ✓ sl_accounts_v1 (${accounts.length} حساب با رمز)`);
  }
  await client.close();
  log(`\n✅ ${n} بخش + ${photoCount} عکس به دیتابیس مقصد منتقل شد.`);
}

/* =================================================================== */
/*  PUSH — ساخت پوشه‌ی «حالت فایل» (برای لیارا/سرور با دیسک)             */
/* =================================================================== */
async function pushToDataDir(args) {
  const from = args.from || './backup';
  const dir = args['data-dir'];
  if (!dir) fail('--data-dir لازم است (مثلاً --data-dir ./data)');
  if (!fs.existsSync(path.join(from, 'kv'))) fail(`پوشه‌ی پشتیبان «${from}» پیدا نشد.`);
  fs.mkdirSync(path.join(dir, 'photos'), { recursive: true });

  const photosDir = path.join(from, 'photos');
  const manifest = fs.existsSync(path.join(from, 'manifest.json'))
    ? JSON.parse(fs.readFileSync(path.join(from, 'manifest.json'), 'utf8')) : { photos: {} };
  const map = {};
  let photoCount = 0;
  if (fs.existsSync(photosDir)) {
    for (const id of fs.readdirSync(photosDir)) {
      const ct = mimeForPhoto(id, manifest);
      let ext = contentTypeExt(ct);
      // در حالت فایل، نام فایل باید «شناسه‌ی هگز + پسوند» باشد
      let baseId = id;
      if (/\.(jpg|png|webp)$/i.test(baseId)) baseId = baseId.replace(/\.(jpg|png|webp)$/i, '');
      if (!/^[a-f0-9]+$/i.test(baseId)) baseId = crypto.randomBytes(12).toString('hex');
      const fname = baseId + '.' + ext;
      fs.copyFileSync(path.join(photosDir, id), path.join(dir, 'photos', fname));
      map[id] = '/api/photos/' + fname;
      photoCount++;
    }
  }
  let n = 0;
  for (const file of fs.readdirSync(path.join(from, 'kv'))) {
    const key = file.replace(/\.json$/, '');
    if (SKIP_KEYS.includes(key)) continue;
    let value = JSON.parse(fs.readFileSync(path.join(from, 'kv', file), 'utf8'));
    if (Object.keys(map).length) value = rewritePhotoUrls(value, map);
    fs.writeFileSync(path.join(dir, key + '.json'), JSON.stringify(value));
    log(`  ✓ ${key}`);
    n++;
  }
  // حساب‌ها: با هش رمز منتقل می‌شوند تا مشاوران با همان رمز قبلی وارد شوند
  const accFullD = path.join(from, 'accounts-full.json');
  const accPlainD = path.join(from, 'accounts.json');
  if (fs.existsSync(accFullD)) {
    fs.copyFileSync(accFullD, path.join(dir, 'sl_accounts_v1.json'));
    const acc = JSON.parse(fs.readFileSync(accFullD, 'utf8'));
    log(`  ✓ sl_accounts_v1 (${acc.length} حساب با رمز)`);
  } else if (fs.existsSync(accPlainD)) {
    // رمزها از سرور زنده بیرون نمی‌آیند (فقط هش‌شده در دیتابیس‌اند) → با رمز موقت بازسازی می‌کنیم
    const tempPass = args['temp-pass'] || 'esp1234';
    const accounts = JSON.parse(fs.readFileSync(accPlainD, 'utf8')).map((a) => ({
      id: a.id || 'acc_' + crypto.randomBytes(8).toString('hex'),
      name: a.name,
      username: a.username,
      role: a.role || 'agent',
      passwordHash: (() => {
        const salt = crypto.randomBytes(16).toString('hex');
        return salt + ':' + crypto.scryptSync(String(tempPass), salt, 64).toString('hex');
      })(),
      createdAt: a.createdAt || new Date().toISOString(),
    }));
    fs.writeFileSync(path.join(dir, 'sl_accounts_v1.json'), JSON.stringify(accounts, null, 1));
    log(`  ✓ sl_accounts_v1 (${accounts.length} حساب — همه با رمز موقت «${tempPass}»)`);
    log('   ⚠️ رمز قبلی مشاوران از سرور زنده قابل استخراج نیست؛ بعد از انتقال، از پنل رمزشان را عوض کنید.');
  }
  // گفت‌وگوی داخلی مدیر/مشاوران — در حالت فایل کامل بازگردانی می‌شود
  const msgArch = path.join(from, 'messages-archive.json');
  if (fs.existsSync(msgArch)) {
    const msgs = JSON.parse(fs.readFileSync(msgArch, 'utf8'));
    fs.writeFileSync(path.join(dir, 'sl_messages_v1.json'), JSON.stringify(msgs));
    log(`  ✓ sl_messages_v1 (${Array.isArray(msgs) ? msgs.length : 0} پیام گفت‌وگو)`);
  }
  log(`\n✅ ${n} بخش + ${photoCount} عکس در پوشه‌ی «${dir}» ساخته شد.`);
  log('   این پوشه را به‌عنوان «دیسک» سرور خودتان (مثلاً DATA_DIR در لیارا) وصل کنید.');
}

/* =================================================================== */
/*  اصلی                                                                */
/* =================================================================== */
(async () => {
  const args = parseArgs(process.argv.slice(2));
  // امکان دادن نام کاربری/رمز از طریق متغیر محیطی (تا در فهرست پردازش‌ها دیده نشوند)
  if (!args.user && process.env.MIGRATE_USER) args.user = process.env.MIGRATE_USER;
  if (!args.pass && process.env.MIGRATE_PASS) args.pass = process.env.MIGRATE_PASS;
  const cmd = args._[0];
  if (!cmd || args.help) {
    console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0].replace(/^\/\*/, ''));
    process.exit(0);
  }
  try {
    if (cmd === 'pull') {
      if (args.uri) return await pullFromMongo(args);
      return await pullFromServer(args);
    }
    if (cmd === 'push') {
      if (args['data-dir']) return await pushToDataDir(args);
      if (args.uri) return await pushToMongo(args);
      return await pushToServer(args);
    }
    fail('دستور نامشخص است: ' + cmd + ' (pull یا push)');
  } catch (err) {
    console.error('\n❌ خطا:', err.message);
    process.exit(1);
  }
})();
