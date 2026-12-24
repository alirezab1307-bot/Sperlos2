#!/usr/bin/env node
/* =============================================================================
   تعیین/تغییر رمز حساب‌ها روی سرور خودتان (حالت فایل)
   ─────────────────────────────────────────────────────────────────────────────
   کاربرد:  بعد از انتقال به سرور ایرانی، اگر خواستید رمز مدیر یا همکاران را
   یک‌جا و سریع عوض کنید (بدون کلیک‌کردن داخل پنل).

   نمونه‌ها:
     node tools/reset-password.js --list
     node tools/reset-password.js --user admin --new-pass "RamzE-Man-1404"
     node tools/reset-password.js --all --new-pass "esp1234"
     node tools/reset-password.js --user admin --new-pass "..." --data-dir /var/lib/esperlous-data
     node tools/reset-password.js --import ./backup-uri/accounts-full.json   ← برگرداندن رمزهای اصلی

   نکته: فقط روی همین سرور اثر دارد. اگر حساب کاربری پیدا نشود، فهرست همه‌ی
   حساب‌ها را نشان می‌دهد تا نام‌کاربری درست را ببینید.
   ============================================================================= */

'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const args = {};
process.argv.slice(2).forEach((a, i, arr) => {
  if (a.startsWith('--')) {
    const key = a.slice(2);
    const next = arr[i + 1];
    args[key] = (next && !next.startsWith('--')) ? next : true;
  }
});

const DATA_DIR = args['data-dir'] || process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const FILE = path.join(DATA_DIR, 'sl_accounts_v1.json');

const hashPassword = (password) => {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${crypto.scryptSync(String(password), salt, 64).toString('hex')}`;
};

if (!fs.existsSync(FILE)) {
  console.error(`\n❌ فایل حساب‌ها پیدا نشد: ${FILE}`);
  console.error('   پوشه‌ی داده را با --data-dir مشخص کنید (مثلاً --data-dir /var/lib/esperlous-data).\n');
  process.exit(1);
}

let accounts;
try { accounts = JSON.parse(fs.readFileSync(FILE, 'utf8')); }
catch (e) { console.error('❌ فایل حساب‌ها خوانده نشد (خراب است؟)'); process.exit(1); }
if (!Array.isArray(accounts) || !accounts.length) { console.error('❌ هیچ حسابی در فایل نیست.'); process.exit(1); }

const roleFa = (r) => (r === 'admin' ? 'مدیر' : 'مشاور');

/* ---------- وارد کردن رمزهای اصلی (هش‌شده) از پشتیبان دیتابیس ----------
   کاربرد: وقتی «آدرس دیتابیس» (MONGODB_URI) را داریم و پشتیبان کامل گرفته‌ایم،
   با این کار رمز واقعی همه‌ی همکاران — همان قبلی — روی این سرور برمی‌گردد.
   فایل ورودی: accounts-full.json (همان که migrate با --uri می‌سازد) */
if (args.import) {
  const src = path.resolve(String(args.import));
  if (!fs.existsSync(src)) { console.error(`\n❌ فایل پیدا نشد: ${src}\n`); process.exit(1); }
  let incoming;
  try { incoming = JSON.parse(fs.readFileSync(src, 'utf8')); }
  catch (e) { console.error('❌ فایل ورودی خوانده نشد (JSON خراب است؟)'); process.exit(1); }
  if (!Array.isArray(incoming) || !incoming.length) { console.error('❌ فایل ورودی خالی است.'); process.exit(1); }

  const withHash = incoming.filter((a) => a && a.username && /^[a-f0-9]+:[a-f0-9]+$/i.test(String(a.passwordHash || '')));
  if (!withHash.length) {
    console.error('\n❌ در این فایل هیچ رمز هش‌شده‌ای نیست.');
    console.error('   (فایل accounts.json رمز ندارد؛ فایل accounts-full.json لازم است که با pull --uri ساخته می‌شود.)\n');
    process.exit(1);
  }

  // پشتیبان امنیتی از وضعیت فعلی، قبل از هر تغییری
  const safety = FILE.replace(/\.json$/, `-backup-${Date.now()}.json`);
  fs.copyFileSync(FILE, safety);
  console.log(`🛟 نسخه‌ی پشتیبان از حساب‌های فعلی: ${safety}`);

  const byUser = new Map(accounts.map((a) => [String(a.username).toLowerCase(), a]));
  let updated = 0, added = 0;
  withHash.forEach((a) => {
    const uname = String(a.username).toLowerCase();
    const cur = byUser.get(uname);
    if (cur) {
      cur.passwordHash = a.passwordHash;                       // رمز اصلی برمی‌گردد
      if (a.name && !cur.name) cur.name = a.name;
      if (a.role && !cur.role) cur.role = a.role;
      updated++;
    } else {
      accounts.push({                                         // حساب تازه (مثلاً حذف‌شده بود)
        id: a.id || 'acc_' + crypto.randomBytes(8).toString('hex'),
        name: a.name || uname, username: uname, role: a.role || 'agent',
        passwordHash: a.passwordHash, createdAt: a.createdAt || new Date().toISOString(),
      });
      added++;
    }
  });
  fs.writeFileSync(FILE, JSON.stringify(accounts, null, 1));
  console.log(`\n✅ رمزهای اصلی بازگردانده شد — ${updated} حساب به‌روزرسانی، ${added} حساب افزوده شد.`);
  console.log('   از این لحظه هر همکار با همان رمز قبلی خودش وارد می‌شود.\n');
  console.log('   ⚠️ مهم: سرویس برنامه را یک‌بار ری‌استارت کنید تا داده‌ی جدید خوانده شود:');
  console.log('        systemctl restart esperlous\n');
  process.exit(0);
}

if (args.list || (!args.user && !args.all)) {
  console.log(`\n👥 حساب‌های روی این سرور (${accounts.length} حساب):\n`);
  accounts.forEach((a) => {
    console.log(`   • ${a.name}  —  نام‌کاربری: ${a.username}  (${roleFa(a.role)})`);
  });
  console.log(`\n   فایل: ${FILE}\n`);
  if (!args.list) {
    console.log('برای تغییر رمز:  node tools/reset-password.js --user <نام‌کاربری> --new-pass "<رمز جدید>"\n');
  }
  process.exit(0);
}

const newPass = args['new-pass'];
if (!newPass || String(newPass) === 'true') { console.error('❌ رمز جدید را بدهید: --new-pass "..."'); process.exit(1); }
if (String(newPass).length < 4) { console.error('❌ رمز باید حداقل ۴ کاراکتر باشد.'); process.exit(1); }

if (args.all) {
  accounts.forEach((a) => { a.passwordHash = hashPassword(newPass); });
  fs.writeFileSync(FILE, JSON.stringify(accounts, null, 1));
  console.log(`\n✅ رمز هر ${accounts.length} حساب به رمز جدید تغییر کرد.`);
  console.log('   (یادتان باشد به همه اطلاع بدهید و بعداً از پنل رمز هر کس را جدا کنید.)\n');
  process.exit(0);
}

const uname = String(args.user).toLowerCase();
const acc = accounts.find((a) => a.username === uname);
if (!acc) {
  console.error(`\n❌ حسابی با نام کاربری «${args.user}» پیدا نشد.`);
  console.error('   نام‌کاربری‌های موجود:');
  accounts.forEach((a) => console.error(`      - ${a.username}  (${a.name} — ${roleFa(a.role)})`));
  console.error('');
  process.exit(1);
}

acc.passwordHash = hashPassword(newPass);
fs.writeFileSync(FILE, JSON.stringify(accounts, null, 1));
console.log(`\n✅ رمز «${acc.name}» (نام‌کاربری: ${acc.username} — ${roleFa(acc.role)}) عوض شد.`);
console.log('   حالا می‌تواند با نام‌کاربری و رمز جدید وارد شود.\n');
