#!/usr/bin/env node
/* =============================================================================
   تبدیل خروجی MongoDB Atlas به پشتیبان آماده‌ی سرور  (اسپرلوس)
   ─────────────────────────────────────────────────────────────────────────────
   کاربرد: شما از پنل Atlas (بخش Browse Collections) مجموعه‌ی «kv» را به‌صورت
   JSON دانلود کرده‌اید. این ابزار آن فایل را به پوشه‌ی پشتیبان تبدیل می‌کند —
   با این مزیت بزرگ که «رمز عبور» همه‌ی مدیران و مشاوران هم داخلش هست، پس
   بعد از انتقال، هر کس با همان رمز قبلی خودش وارد می‌شود.

   طریقه‌ی اجرا:
     node tools/from-atlas-export.js --file "C:\Users\...\Downloads\kv.json"
     node tools/from-atlas-export.js --file kv.json --out ./backup-atlas
     node tools/from-atlas-export.js --dir ./atlas-exports      ← اگر چند فایل داری

   خروجی:
     <out>/kv/<کلید>.json          ← همه‌ی بخش‌ها (ملک‌ها، قراردادها، ...)
     <out>/accounts-full.json      ← حساب‌ها با رمز هش‌شده (کلید طلایی!)
     <out>/manifest.json           ← خلاصه
   ============================================================================= */

'use strict';
const fs = require('fs');
const path = require('path');

const args = {};
process.argv.slice(2).forEach((a, i, arr) => {
  if (a.startsWith('--')) {
    const key = a.slice(2);
    const next = arr[i + 1];
    args[key] = (next && !next.startsWith('--')) ? next : true;
  }
});

const C = { g: '\x1b[1;32m', y: '\x1b[1;33m', r: '\x1b[1;31m', c: '\x1b[1;36m', d: '\x1b[2m', x: '\x1b[0m' };
const ok = (s) => console.log(`${C.g}✓${C.x} ${s}`);
const warn = (s) => console.log(`${C.y}!${C.x} ${s}`);
const bad = (s) => console.log(`${C.r}✗ ${s}${C.x}`);
const head = (s) => console.log(`\n${C.c}── ${s} ${'─'.repeat(Math.max(0, 44 - s.length))}${C.x}`);

const SKIP_KEYS = ['__sessions__'];
const LABELS = {
  sl_files: 'ملک‌ها', sl_contracts_rent: 'قراردادهای اجاره', sl_contracts_sale: 'قراردادهای فروش',
  sl_contracts_mosharekat: 'قراردادهای مشارکت', sl_contracts_other: 'قراردادهای دیگر',
  sl_customers: 'مشتری‌ها', sl_office_customers_v1: 'مشتریان دفتر', sl_office_files_v1: 'فایل‌های دفتر',
  sl_mosharekat_melk: 'مشارکت ملک', sl_mosharekat_sazande_req: 'درخواست سازنده',
  sl_sazande_bank: 'بانک سازنده', sl_opportunities: 'فرصت‌ها', sl_attendance_v1: 'تردد همکاران',
  sl_activity_v1: 'فعالیت همکاران', sl_website_leads_v1: 'درخواست‌های سایت', sl_settings: 'تنظیمات',
  sl_agent_backup_meta: 'اطلاعات پشتیبان', sl_messages_v1: 'پیام‌های داخلی',
};

/* ---------- تبدیل قالب Extended JSON مونگو به JSON ساده ---------- */
function deExtended(v, depth) {
  depth = depth || 0;
  if (depth > 60) return v;
  if (Array.isArray(v)) return v.map((x) => deExtended(x, depth + 1));
  if (v && typeof v === 'object') {
    // {$oid: "..."} → رشته
    if (typeof v.$oid === 'string') return v.$oid;
    // {$date: "..."} یا {$date: {$numberLong:"..."}} → رشته‌ی ISO
    if (v.$date !== undefined) {
      const d = v.$date;
      if (typeof d === 'string') return d;
      if (d && typeof d === 'object' && d.$numberLong) return new Date(Number(d.$numberLong)).toISOString();
      if (typeof d === 'number') return new Date(d).toISOString();
      return String(d);
    }
    if (v.$numberInt !== undefined) return Number(v.$numberInt);
    if (v.$numberLong !== undefined) return Number(v.$numberLong);
    if (v.$numberDouble !== undefined) return Number(v.$numberDouble);
    if (v.$numberDecimal !== undefined) return Number(v.$numberDecimal);
    if (v.$binary !== undefined) {
      const b = v.$binary;
      return (b && b.base64) ? b.base64 : String(b);
    }
    const out = {};
    for (const k of Object.keys(v)) out[k] = deExtended(v[k], depth + 1);
    return out;
  }
  return v;
}

/* ---------- خواندن یک فایل خروجی Atlas ---------- */
function readExport(file) {
  const raw = fs.readFileSync(file, 'utf8').trim();
  let data;
  try { data = JSON.parse(raw); }
  catch (e) {
    // بعضی خروجی‌ها «یک سند در هر خط» هستند (mongoexport)
    const lines = raw.split(/\r?\n/).filter((l) => l.trim().startsWith('{'));
    if (!lines.length) throw new Error('فایل JSON خوانده نشد: ' + path.basename(file));
    data = lines.map((l) => JSON.parse(l));
  }
  let docs = null;
  if (Array.isArray(data)) docs = data;
  else if (data && Array.isArray(data.documents)) docs = data.documents;
  else if (data && data._id) docs = [data];                     // یک سند تنها
  else if (data && typeof data === 'object') {
    // احتیاط: آبجکتی که کلیدهایش نام بخش‌هاست و مقدارش خودِ داده
    const keys = Object.keys(data);
    if (keys.some((k) => k.startsWith('sl_') || k === '__sessions__')) {
      docs = keys.map((k) => ({ _id: k, value: data[k] }));
    }
  }
  if (!docs) throw new Error('ساختار این فایل شبیه خروجی Atlas نیست: ' + path.basename(file));
  return docs.map((d) => deExtended(d));
}

/* ---------- اصلی ---------- */
console.log(`\n${C.c}╔══════════════════════════════════════════════════════════╗`);
console.log(`║   تبدیل خروجی MongoDB Atlas به پشتیبان آماده‌ی سرور       ║`);
console.log(`╚══════════════════════════════════════════════════════════╝${C.x}`);

head('۱) فایل‌های ورودی');
const files = [];
if (args.file && args.file !== true) {
  if (!fs.existsSync(args.file)) { bad(`فایل پیدا نشد: ${args.file}`); process.exit(1); }
  files.push(args.file);
} else if (args.dir && args.dir !== true) {
  if (!fs.existsSync(args.dir)) { bad(`پوشه پیدا نشد: ${args.dir}`); process.exit(1); }
  fs.readdirSync(args.dir).filter((f) => /\.json$/i.test(f)).forEach((f) => files.push(path.join(args.dir, f)));
} else {
  // جست‌وجوی خودکار در پوشه‌ی جاری، دسکتاپ‌مانند و Downloads
  const roots = [process.cwd(), path.join(process.cwd(), '..'), process.env.USERPROFILE || '', process.env.HOME || ''];
  const names = [];
  roots.forEach((r) => { if (r && fs.existsSync(r)) names.push(r); });
  const found = [];
  names.forEach((r) => {
    try {
      fs.readdirSync(r).forEach((f) => {
        if (/^(kv|esperlous).*\.json$/i.test(f) || /atlas.*\.json$/i.test(f)) found.push(path.join(r, f));
      });
    } catch (e) {}
  });
  if (!found.length) {
    bad('فایلی برای تبدیل پیدا نشد.');
    console.log('   این‌طور استفاده کنید:  node tools/from-atlas-export.js --file "مسیر فایل.json"');
    process.exit(1);
  }
  files.push(found[0]);
  warn(`فایل به‌صورت خودکار پیدا شد: ${found[0]}`);
}
files.forEach((f) => console.log(`   • ${f}`));

head('۲) خواندن و تبدیل');
const all = {};
let docsCount = 0;
for (const f of files) {
  let docs;
  try { docs = readExport(f); }
  catch (e) { bad(e.message); process.exit(1); }
  docs.forEach((d) => {
    if (!d || !d._id) return;
    if (!('value' in d)) return;                 // مثل fs.files که ساختار دیگری دارد
    all[String(d._id)] = d.value;
    docsCount++;
  });
  ok(`${path.basename(f)} — ${docs.length} سند خوانده شد`);
}
const keys = Object.keys(all).filter((k) => !SKIP_KEYS.includes(k));
if (!keys.length) {
  bad('هیچ داده‌ای پیدا نشد. مطمئن شوید مجموعه‌ی «kv» را از دیتابیس «esperlous» دانلود کرده‌اید.');
  process.exit(1);
}

head('۳) نوشتن پشتیبان');
const out = path.resolve(args.out && args.out !== true ? args.out : './backup-atlas');
fs.mkdirSync(path.join(out, 'kv'), { recursive: true });
fs.mkdirSync(path.join(out, 'photos'), { recursive: true });

const manifest = { type: 'atlas-export', source: 'MongoDB Atlas', at: new Date().toISOString(), keys: {}, photos: {} };
keys.forEach((k) => {
  let value = all[k];
  // اگر مقدار به‌شکل رشته‌ی JSON ذخیره شده بود، بازش کن
  if (typeof value === 'string') {
    const t = value.trim();
    if ((t.startsWith('[') && t.endsWith(']')) || (t.startsWith('{') && t.endsWith('}'))) {
      try { value = JSON.parse(t); } catch (e) { /* بماند */ }
    }
  }
  fs.writeFileSync(path.join(out, 'kv', k + '.json'), JSON.stringify(value, null, 1));
  const n = Array.isArray(value) ? value.length : 1;
  manifest.keys[k] = n;
  const label = LABELS[k] || k;
  console.log(`   ✓ ${label.padEnd(22)} ${n}`);
});

// حساب‌ها با رمز هش‌شده — کلید طلایی
let accounts = null;
if (all['sl_accounts_v1']) {
  accounts = all['sl_accounts_v1'];
  if (typeof accounts === 'string') { try { accounts = JSON.parse(accounts); } catch (e) {} }
  if (Array.isArray(accounts)) {
    fs.writeFileSync(path.join(out, 'accounts-full.json'), JSON.stringify(accounts, null, 1));
    fs.writeFileSync(path.join(out, 'accounts.json'), JSON.stringify(accounts.map((a) => ({
      id: a.id, name: a.name, username: a.username, role: a.role, createdAt: a.createdAt,
    })), null, 1));
  }
}
// اگر پوشه‌ی خروجی از قبل پشتیبانی داشت (مثلاً پشتیبان تازه‌ی پنل)، فهرست عکس‌ها را
// حفظ می‌کنیم تا هنگام انتقال، نوع فایل عکس‌ها (png/jpeg) درست منتقل شود.
const manifestPath = path.join(out, 'manifest.json');
let prevManifest = null;
try { prevManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch (e) { prevManifest = null; }
if (prevManifest && prevManifest.photos && Object.keys(prevManifest.photos).length) {
  manifest.photos = prevManifest.photos;
  manifest.mergedWith = prevManifest.type || 'backup';
  ok(`فهرست ${Object.keys(prevManifest.photos).length} عکس از پشتیبان قبلی حفظ شد`);
}
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 1));

head('۴) نتیجه');
console.log(`\n${C.g}${'═'.repeat(58)}`);
console.log(`   ✅ تبدیل با موفقیت انجام شد`);
console.log(`${'═'.repeat(58)}${C.x}\n`);

const props = (manifest.keys['sl_files'] || 0);
console.log(`   ملک‌ها:  ${props}`);
const ordered = Object.keys(manifest.keys).sort((a, b) => (a === 'sl_files' ? -1 : b === 'sl_files' ? 1 : 0));
ordered.slice(0, 8).forEach((k) => {
  if (k === 'sl_files') return;
  console.log(`   ${(LABELS[k] || k)}:  ${manifest.keys[k]}`);
});
if (accounts) {
  const admins = accounts.filter((a) => a.role === 'admin');
  const agents = accounts.filter((a) => a.role !== 'admin');
  const withHash = accounts.filter((a) => /^[a-f0-9]+:[a-f0-9]+$/i.test(String(a.passwordHash || '')));
  console.log('');
  ok(`حساب‌ها: ${accounts.length} — ${admins.length} مدیر، ${agents.length} مشاور`);
  if (withHash.length === accounts.length) {
    ok(`رمز هر ${withHash.length} حساب هم داخل فایل هست ← هیچ‌کس لازم نیست رمز عوض کند 🎉`);
  } else {
    warn(`فقط ${withHash.length} حساب از ${accounts.length} حساب رمز دارد.`);
  }
}
console.log(`\n   ${C.c}پوشه‌ی خروجی:${C.x}`);
console.log(`   ${out}\n`);
console.log(`${C.y}قدم بعدی:${C.x}`);
console.log('   ۱. اگر پشتیبان تازه از پنل هم داری (برای عکس‌ها)، اول آن را بفرست:');
console.log(`      node tools/migrate.js push --data-dir <پوشه‌ی داده‌ی سرور> --from <پشتیبان پنل> --force`);
console.log('   ۲. بعد رمزهای اصلی را برگردان:');
console.log(`      node tools/reset-password.js --data-dir <پوشه‌ی داده‌ی سرور> --import "${path.join(out, 'accounts-full.json')}"`);
console.log('   ۳. و سرویس را ری‌استارت کن:  systemctl restart esperlous\n');
