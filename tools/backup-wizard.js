#!/usr/bin/env node
/* =============================================================================
   دستیار پشتیبان‌گیری در مرورگر  (اسپرلوس)
   ─────────────────────────────────────────────────────────────────────────────
   چرا این نسخه؟  چون در پنجره‌ی مشکی ویندوز، اگر کیبورد روی «فارسی» باشد،
   تایپ نام کاربری و رمز خراب می‌شود و هیچ‌کس هم متوجه نمی‌شود. در مرورگر
   این مشکل وجود ندارد و کپی/پیست هم درست کار می‌کند.

   این برنامه یک صفحه‌ی کوچک روی کامپیوتر خودتان (localhost) باز می‌کند،
   اطلاعات را می‌گیرد، پشتیبان می‌سازد و نتیجه را نشان می‌دهد.
   هیچ چیزی به جایی فرستاده نمی‌شود؛ فقط با همان آدرس پنل خودتان حرف می‌زند.

   طرز اجرا:  دوبار کلیک روی «backup.bat»   یا   node tools/backup-wizard.js
   ============================================================================= */

'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const MIGRATE = path.join(__dirname, 'migrate.js');
const PORT = Number(process.env.WIZARD_PORT || 3998);
const DEFAULT_SERVER = process.env.ESP_SERVER || 'https://esperlous.alirezab1307.workers.dev';

/* ---------------- وضعیت برنامه ---------------- */
const state = {
  running: false,
  kind: '',            // 'server' | 'uri'
  lines: [],           // خطوط گزارش
  status: 'idle',      // idle | running | success | fail
  result: null,        // خلاصه‌ی نهایی
  backupDir: null,
  error: null,
};

const push = (s) => {
  String(s).split(/\r?\n/).forEach((line) => { if (line.trim()) state.lines.push(line); });
  if (state.lines.length > 400) state.lines = state.lines.slice(-400);
};

/* ---------------- کمکی: پاسخ JSON ---------------- */
const sendJson = (res, code, obj) => {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
};
const readBody = (req) => new Promise((resolve) => {
  let s = '';
  req.on('data', (c) => { s += c; if (s.length > 1e6) req.destroy(); });
  req.on('end', () => { try { resolve(JSON.parse(s || '{}')); } catch (e) { resolve({}); } });
});

/* ---------------- تست اتصال به سرور ---------------- */
async function checkServer(server) {
  const base = String(server || '').trim().replace(/\/+$/, '');
  if (!base) return { ok: false, message: 'آدرس سرور خالی است.' };
  const out = { ok: false, base, health: null, needsSetup: null, message: '' };
  try {
    const r = await fetch(base + '/api/health', { signal: AbortSignal.timeout(15000) });
    out.health = await r.json().catch(() => null);
    if (!out.health || !out.health.ok) throw new Error('bad_health');
  } catch (e) {
    out.message = 'به این آدرس وصل نشدم. اینترنت را بررسی کنید یا یک‌بار با فیلترشکن امتحان کنید.';
    return out;
  }
  try {
    const r2 = await fetch(base + '/api/setup-status', { signal: AbortSignal.timeout(15000) });
    const j2 = await r2.json().catch(() => null);
    out.needsSetup = j2 ? !!j2.needsSetup : null;
  } catch (e) { /* اختیاری */ }
  out.ok = true;
  out.message = out.health.backend === 'mongo'
    ? 'ارتباط برقرار شد — داده‌ها روی دیتابیس آنلاین هستند.'
    : `ارتباط برقرار شد (حالت: ${out.health.backend}).`;
  return out;
}

/* ---------------- آزمون ورود ---------------- */
async function tryLogin(server, user, pass) {
  const base = String(server).trim().replace(/\/+$/, '');
  const res = await fetch(base + '/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: user, password: pass }),
    signal: AbortSignal.timeout(20000),
  });
  let json = null;
  try { json = await res.json(); } catch (e) {}
  return { status: res.status, json };
}

/* ---------------- خواندن خلاصه‌ی پشتیبان ---------------- */
function summarize(dir) {
  const out = { items: [], photos: 0, accounts: 0, leads: 0 };
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    out.photos = Object.keys(manifest.photos || {}).length;
  } catch (e) {}
  const kvDir = path.join(dir, 'kv');
  const label = {
    sl_files: 'ملک‌ها', sl_contracts_rent: 'قراردادهای اجاره', sl_contracts_sale: 'قراردادهای فروش',
    sl_contracts_mosharekat: 'قراردادهای مشارکت', sl_contracts_other: 'قراردادهای دیگر',
    sl_customers: 'مشتری‌ها', sl_office_customers_v1: 'مشتریان دفتر', sl_office_files_v1: 'فایل‌های دفتر',
    sl_mosharekat_melk: 'مشارکت ملک', sl_mosharekat_sazande_req: 'درخواست سازنده', sl_sazande_bank: 'بانک سازنده',
    sl_opportunities: 'فرصت‌ها', sl_attendance_v1: 'تردد همکاران', sl_activity_v1: 'فعالیت همکاران',
    sl_website_leads_v1: 'درخواست‌های سایت',
  };
  try {
    for (const f of fs.readdirSync(kvDir)) {
      const key = f.replace(/\.json$/, '');
      let n = 0;
      try {
        const v = JSON.parse(fs.readFileSync(path.join(kvDir, f), 'utf8'));
        n = Array.isArray(v) ? v.length : 1;
      } catch (e) { n = 0; }
      if (label[key]) out.items.push({ key, label: label[key], count: n });
    }
    out.items.sort((a, b) => (a.key === 'sl_files' ? -1 : b.key === 'sl_files' ? 1 : b.count - a.count));
  } catch (e) {}
  try {
    out.accounts = JSON.parse(fs.readFileSync(path.join(dir, 'accounts.json'), 'utf8')).length;
  } catch (e) {}
  /* حساب‌های دارای هش رمز (اگر سرور اجازه داده باشد) — یعنی رمزها حفظ می‌شوند */
  try {
    const full = JSON.parse(fs.readFileSync(path.join(dir, 'accounts-full.json'), 'utf8'));
    out.accountsFull = full.length;
    out.accountsWithHash = full.filter((a) => typeof a.passwordHash === 'string' && a.passwordHash.includes(':')).length;
  } catch (e) { out.accountsFull = 0; out.accountsWithHash = 0; }
  return out;
}

/* ---------------- اجرای پشتیبان‌گیری ---------------- */
function runPull({ server, user, pass, uri }) {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const outDir = path.join(ROOT, 'backup-' + stamp);

  state.running = true;
  state.status = 'running';
  state.backupDir = outDir;
  state.kind = uri ? 'uri' : 'server';
  state.lines = [];
  push(`شروع پشتیبان‌گیری... مقصد: ${outDir}`);

  const finish = (code) => {
    state.running = false;
    const text = state.lines.join('\n');
    if (code === 0 && fs.existsSync(path.join(outDir, 'manifest.json'))) {
      state.status = 'success';
      state.result = summarize(outDir);
      push('✅ پشتیبان با موفقیت ساخته شد.');
      return;
    }
    state.status = 'fail';
    // پیام دقیق‌تر بر اساس خطای واقعی
    if (/ورود به سرور ناموفق|invalid_credentials/i.test(text)) {
      state.error = 'نام کاربری یا رمز اشتباه است. (در سرور پنل، حسابی با این مشخصات پیدا نشد.) — راهنماهای پایین صفحه را ببینید.';
    } else if (/fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT/i.test(text)) {
      state.error = 'ارتباط با سرور برقرار نشد. اینترنت را بررسی کنید یا یک‌بار با فیلترشکن امتحان کنید.';
    } else {
      state.error = 'پشتیبان‌گیری کامل نشد. متن گزارش بالا را برای پشتیبانی بفرستید.';
    }
    push('❌ پشتیبان‌گیری کامل نشد.');
  };

  const runMigrate = () => {
    const args = uri
      ? [MIGRATE, 'pull', '--uri', uri, '--out', outDir]
      : [MIGRATE, 'pull', '--server', server, '--out', outDir];
    const child = spawn(process.execPath, args, {
      cwd: ROOT,
      env: { ...process.env, MIGRATE_USER: user || '', MIGRATE_PASS: pass || '' },
    });
    child.stdout.on('data', (b) => push(b.toString('utf8')));
    child.stderr.on('data', (b) => push(b.toString('utf8')));
    child.on('error', (e) => { push('خطا در اجرا: ' + e.message); finish(1); });
    child.on('close', (code) => finish(code));
  };

  if (uri) {
    // حالت دیتابیس: اول باید کتابخانه‌ی mongodb نصب شود
    if (fs.existsSync(path.join(ROOT, 'node_modules', 'mongodb'))) return runMigrate();
    push('در حال نصب پیش‌نیاز (یک‌بار لازم است، چند دقیقه طول می‌کشد)...');
    const npm = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install', '--no-audit', '--no-fund'], { cwd: ROOT, shell: process.platform === 'win32' });
    npm.stdout.on('data', (b) => push(b.toString('utf8')));
    npm.stderr.on('data', (b) => push(b.toString('utf8')));
    npm.on('error', (e) => { push('نصب پیش‌نیاز ناموفق بود: ' + e.message); finish(1); });
    npm.on('close', (code) => { if (code === 0) runMigrate(); else { push('نصب پیش‌نیاز ناموفق بود.'); finish(1); } });
    return;
  }
  runMigrate();
}

/* ---------------- صفحه‌ی مرورگر ---------------- */
const PAGE = (defaultServer) => `<!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>پشتیبان‌گیری از اطلاعات دفتر</title>
<style>
  :root { --bg:#0f172a; --card:#ffffff; --ink:#0f172a; --muted:#64748b; --brand:#1d4ed8; --ok:#15803d; --warn:#b45309; --err:#b91c1c; }
  * { box-sizing:border-box; }
  body { margin:0; padding:28px 16px; font-family:Tahoma, Arial, sans-serif; background:#eef2f7; color:var(--ink); }
  .wrap { max-width:760px; margin:0 auto; }
  .head { text-align:center; margin-bottom:20px; }
  .head h1 { font-size:22px; margin:0 0 6px; }
  .head p { margin:0; color:var(--muted); font-size:14px; line-height:1.7; }
  .card { background:var(--card); border-radius:14px; padding:20px; box-shadow:0 2px 14px rgba(15,23,42,.07); margin-bottom:16px; }
  label { display:block; font-size:14px; font-weight:bold; margin:0 0 6px; }
  input { width:100%; padding:11px 12px; border:1px solid #cbd5e1; border-radius:9px; font-size:15px; font-family:inherit; direction:ltr; text-align:left; }
  input:focus { outline:2px solid #bfdbfe; border-color:#93c5fd; }
  .row { margin-bottom:14px; }
  .hint { font-size:12px; color:var(--muted); margin-top:5px; line-height:1.6; }
  .btns { display:flex; gap:10px; flex-wrap:wrap; }
  button { padding:12px 18px; border-radius:10px; border:0; font-size:15px; font-family:inherit; font-weight:bold; cursor:pointer; }
  .primary { background:var(--brand); color:#fff; }
  .primary[disabled] { background:#94a3b8; cursor:not-allowed; }
  .ghost { background:#f1f5f9; color:#334155; border:1px solid #cbd5e1; }
  .msg { margin-top:14px; padding:12px 14px; border-radius:10px; font-size:14px; line-height:1.8; display:none; }
  .msg.show { display:block; }
  .msg.ok { background:#f0fdf4; border:1px solid #86efac; color:#14532d; }
  .msg.err { background:#fef2f2; border:1px solid #fca5a5; color:#7f1d1d; }
  .msg.warn { background:#fffbeb; border:1px solid #fcd34d; color:#78350f; }
  pre { background:#0b1220; color:#e2e8f0; padding:14px; border-radius:10px; font-size:12.5px; line-height:1.7; max-height:280px; overflow:auto; direction:ltr; text-align:left; white-space:pre-wrap; word-break:break-word; margin:0; }
  table { width:100%; border-collapse:collapse; font-size:14px; }
  th,td { padding:9px 10px; border-bottom:1px solid #e2e8f0; text-align:right; }
  th { background:#f8fafc; font-size:13px; color:#475569; }
  td.num { font-weight:bold; }
  .big { font-size:17px; font-weight:bold; color:var(--ok); }
  .path { direction:ltr; text-align:left; background:#f8fafc; border:1px dashed #cbd5e1; padding:10px; border-radius:8px; font-size:13px; word-break:break-all; }
  details { margin-top:6px; }
  summary { cursor:pointer; font-size:14px; color:var(--brand); font-weight:bold; }
  .spin { display:inline-block; width:13px; height:13px; border:2px solid #fff; border-top-color:transparent; border-radius:50%; animation:sp .7s linear infinite; vertical-align:-2px; margin-left:6px; }
  @keyframes sp { to { transform:rotate(360deg); } }
  ol { padding-right:20px; font-size:14px; line-height:2; margin:8px 0; }
</style>
</head>
<body>
<div class="wrap">

  <div class="head">
    <h1>پشتیبان‌گیری از اطلاعات دفتر</h1>
    <p>این صفحه روی کامپیوتر خودتان اجرا می‌شود. اطلاعات فقط از پنل خودتان خوانده و روی همین کامپیوتر ذخیره می‌شود.</p>
  </div>

  <div class="card">
    <div class="row">
      <label>آدرس سایت</label>
      <input id="server" value="${defaultServer}" spellcheck="false">
      <div class="hint">همان آدرسی که هر روز برای ورود به پنل استفاده می‌کنید. اگر مطمئن نیستید، دست نزنید.</div>
    </div>
    <div class="row">
      <label>نام کاربری</label>
      <input id="user" placeholder="مثلاً: admin" spellcheck="false" autocomplete="off">
      <div class="hint">⚠️ اگر کیبوردتان روی «فارسی» است، حتماً قبل از تایپ آن را به «انگلیسی» تغییر دهید (یا با کپی/پیست وارد کنید).</div>
    </div>
    <div class="row">
      <label>رمز عبور</label>
      <input id="pass" type="password" spellcheck="false" autocomplete="off">
      <div class="hint">رمز روی صفحه دیده نمی‌شود. می‌توانید با Ctrl+V بچسبانید.</div>
    </div>
    <div class="btns">
      <button class="ghost" id="btnCheck" type="button">تست اتصال</button>
      <button class="primary" id="btnGo" type="button">شروع پشتیبان‌گیری</button>
    </div>
    <div class="msg" id="msg"></div>
  </div>

  <div class="card" id="logCard" style="display:none">
    <label>گزارش کار <span id="spin" class="spin" style="display:none"></span></label>
    <pre id="log"></pre>
  </div>

  <div class="card" id="resultCard" style="display:none">
    <div class="big" id="resTitle"></div>
    <div id="resBody" style="margin-top:12px"></div>
    <div style="margin-top:14px" class="btns">
      <button class="ghost" id="btnOpen" type="button">باز کردن پوشه‌ی پشتیبان</button>
    </div>
  </div>

  <div class="card">
    <details>
      <summary>راه دوم (پیشرفته): ورود مستقیم به دیتابیس، بدون نام کاربری و رمز پنل</summary>
      <p class="hint">اگر رمز پنل را ندارید ولی کسی آدرس دیتابیس (<span dir="ltr">MONGODB_URI</span>) را به شما داده، این راه تمام اطلاعات — حتی رمز همکاران — را یک‌جا می‌گیرد.</p>
      <div class="row">
        <input id="uri" placeholder="mongodb+srv://..." spellcheck="false">
      </div>
      <button class="ghost" id="btnUri" type="button">گرفتن پشتیبان از دیتابیس</button>
      <div class="hint">این راه ممکن است چند دقیقه بیشتر طول بکشد (یک کتابخانه هم نصب می‌شود).</div>
    </details>
  </div>

  <div class="card">
    <label>اگر گفت «نام کاربری یا رمز اشتباه است» این ۴ چیز را چک کنید</label>
    <ol>
      <li>کیبورد روی حالت <b>انگلیسی (EN)</b> باشد — نه فارسی.</li>
      <li>دکمه‌ی <b>Caps Lock</b> خاموش باشد.</li>
      <li>در <b>یادداشت (Notepad)</b> تایپ کنید، ببینید حروف درست‌اند، بعد کپی و اینجا بچسبانید.</li>
      <li>با مرورگر خودتان وارد پنل شوید — اگر آنجا هم وارد نشد، رمز عوض شده و باید از سازنده‌ی سایت رمز جدید بگیرید.</li>
    </ol>
  </div>

</div>

<script>
const $ = (id) => document.getElementById(id);
let polling = null;

function show(kind, text) {
  const m = $('msg');
  m.className = 'msg show ' + kind;
  m.innerHTML = text;
}
function hideMsg() { $('msg').className = 'msg'; }

async function post(url, body) {
  const r = await fetch(url, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(body) });
  return r.json();
}

$('btnCheck').onclick = async () => {
  hideMsg();
  const server = $('server').value.trim();
  show('warn', 'در حال بررسی...');
  try {
    const j = await post('/api/check', { server });
    if (!j.ok) { show('err', '❌ ' + j.message); return; }
    let t = '✅ ' + j.message;
    if (j.needsSetup === true) t += '<br>⚠️ ولی این سرور هیچ حساب کاربری ندارد!';
    const user = $('user').value.trim(), pass = $('pass').value;
    if (user && pass) {
      const l = await post('/api/check-login', { server, user, pass });
      if (l.ok) t += '<br>✅ ورود موفق — خوش آمدید ' + (l.account && l.account.name ? l.account.name : '') + '.';
      else t += '<br>❌ ' + l.message;
    }
    show(j.ok ? 'ok' : 'warn', t);
  } catch (e) { show('err', 'خطای غیرمنتظره: ' + e.message); }
};

$('btnGo').onclick = async () => {
  hideMsg();
  const server = $('server').value.trim(), user = $('user').value.trim(), pass = $('pass').value;
  if (!user || !pass) { show('err', 'نام کاربری و رمز را وارد کنید.'); return; }
  $('btnGo').disabled = true; $('btnCheck').disabled = true;
  $('logCard').style.display = 'block'; $('spin').style.display = 'inline-block';
  $('resultCard').style.display = 'none'; $('log').textContent = '';
  show('warn', 'در حال ورود و دریافت اطلاعات... (صفحه را نبندید)');
  await post('/api/start', { server, user, pass });
  polling = setInterval(poll, 700);
};

$('btnUri').onclick = async () => {
  hideMsg();
  const uri = $('uri').value.trim();
  if (!uri) { show('err', 'آدرس دیتابیس را وارد کنید.'); return; }
  $('btnUri').disabled = true;
  $('logCard').style.display = 'block'; $('spin').style.display = 'inline-block';
  $('resultCard').style.display = 'none'; $('log').textContent = '';
  show('warn', 'در حال کار... (ممکن است چند دقیقه طول بکشد)');
  await post('/api/start', { uri });
  polling = setInterval(poll, 700);
};

$('btnOpen').onclick = () => post('/api/open-folder', {});

async function poll() {
  try {
    const r = await fetch('/api/state');
    const s = await r.json();
    $('log').textContent = s.lines.join('\\n');
    $('log').scrollTop = $('log').scrollHeight;
    if (s.status === 'running') return;
    clearInterval(polling); polling = null;
    $('spin').style.display = 'none';
    $('btnGo').disabled = false; $('btnCheck').disabled = false; $('btnUri').disabled = false;
    if (s.status === 'success' && s.result) {
      hideMsg();
      $('resultCard').style.display = 'block';
      $('resTitle').textContent = '✅ پشتیبان شما آماده است';
      let rows = s.result.items.map(i => '<tr><td>' + i.label + '</td><td class="num">' + i.count + '</td></tr>').join('');
      $('resBody').innerHTML =
        '<table><tr><th>بخش</th><th>تعداد</th></tr>' + rows +
        '<tr><td>عکس‌ها</td><td class="num">' + s.result.photos + '</td></tr>' +
        '<tr><td>حساب همکاران</td><td class="num">' + s.result.accounts + (s.result.accountsWithHash ? ' <span style="color:#15803d">(با رمز اصلی ✅)</span>' : '') + '</td></tr></table>' +
        '<p class="hint" style="margin-top:12px">این پوشه را پاک نکنید و یک نسخه هم در فلش یا «پیام‌های ذخیره‌شده» تلگرام خودتان بگذارید:</p>' +
        '<div class="path">' + s.backupDir + '</div>' +
        (s.result.accountsWithHash
          ? '<div style="margin-top:14px;background:#f0fdf4;border:1px solid #86efac;border-radius:10px;padding:12px 14px;font-size:13.5px;line-height:2;color:#14532d">' +
            '<b>🎉 خبر عالی — رمز عبور همکاران هم برداشت شد:</b><br>' +
            'رمز هر ' + s.result.accountsWithHash + ' حساب، رمزنگاری‌شده، داخل همین پوشه ذخیره شد (<code dir="ltr">accounts-full.json</code>).<br>' +
            'یعنی بعد از انتقال به سرور جدید، <b>هرکس با همان نام‌کاربری و رمز قبلی خودش وارد می‌شود</b> — هیچ‌کس لازم نیست رمز عوض کند و کسی هم متوجه انتقال نمی‌شود. ✅' +
            '</div>'
          : '<div style="margin-top:14px;background:#fffbeb;border:1px solid #fcd34d;border-radius:10px;padding:12px 14px;font-size:13.5px;line-height:2;color:#78350f">' +
            '<b>دربارهٔ حساب همکاران:</b><br>' +
            'این بار رمز همکاران از سرور در دسترس نبود، پس در پشتیبان نیامده — ولی مشکلی نیست:<br>' +
            '• <b>هنگام انتقال به سرور جدید، همهٔ حساب‌ها ساخته می‌شوند</b> و هر همکار می‌تواند وارد شود.<br>' +
            '• رمز موقت همه <code dir="ltr">esp1234</code> می‌شود و بعد از ورود، هر کس از پنل رمز اصلی‌اش را می‌گذارد.<br>' +
            '• بعداً می‌توان با <code dir="ltr">pull-accounts.bat</code> دوباره تلاش کرد.' +
            '</div>');
      show('ok', 'پشتیبان‌گیری با موفقیت تمام شد.');
    } else if (s.status === 'fail') {
      show('err', s.error || 'پشتیبان‌گیری کامل نشد.');
    }
  } catch (e) { /* بی‌خیال، دور بعد دوباره */ }
}
</script>
</body></html>`;

/* ---------------- سرور محلی ---------------- */
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      const html = PAGE(DEFAULT_SERVER);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(html);
    }
    if (req.method === 'GET' && url.pathname === '/api/state') return sendJson(res, 200, state);

    if (req.method === 'POST' && url.pathname === '/api/check') {
      const b = await readBody(req);
      return sendJson(res, 200, await checkServer(b.server));
    }
    if (req.method === 'POST' && url.pathname === '/api/check-login') {
      const b = await readBody(req);
      try {
        const r = await tryLogin(b.server, b.user, b.pass);
        if (r.status === 200 && r.json && r.json.token) {
          return sendJson(res, 200, { ok: true, account: r.json.account });
        }
        if (r.status === 401) {
          return sendJson(res, 200, { ok: false, message: 'نام کاربری یا رمز اشتباه است. چیزهایی که در پایین همین صفحه نوشته شده را چک کنید.' });
        }
        return sendJson(res, 200, { ok: false, message: 'پاسخ غیرمنتظره از سرور (کد ' + r.status + ').' });
      } catch (e) {
        return sendJson(res, 200, { ok: false, message: 'ارتباط با سرور برقرار نشد.' });
      }
    }
    if (req.method === 'POST' && url.pathname === '/api/start') {
      if (state.running) return sendJson(res, 200, { ok: false, message: 'یک پشتیبان‌گیری در حال اجراست.' });
      const b = await readBody(req);
      runPull({ server: (b.server || '').trim(), user: (b.user || '').trim(), pass: b.pass || '', uri: (b.uri || '').trim() });
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === 'POST' && url.pathname === '/api/open-folder') {
      if (state.backupDir && fs.existsSync(state.backupDir)) {
        const opener = process.platform === 'win32' ? 'explorer.exe'
          : process.platform === 'darwin' ? 'open' : 'xdg-open';
        try { spawn(opener, [state.backupDir], { detached: true, stdio: 'ignore' }).unref(); } catch (e) {}
      }
      return sendJson(res, 200, { ok: true });
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('not found');
  } catch (e) {
    return sendJson(res, 500, { error: 'server_error', message: e.message });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  const url = `http://localhost:${PORT}/`;
  console.log(`\n✅ دستیار پشتیبان‌گیری باز شد: ${url}`);
  console.log('   اگر مرورگر خودش باز نشد، همین آدرس را دستی در مرورگر بزنید.');
  console.log('   برای بستن، این پنجره را ببندید.\n');
  const opener = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try { spawn(opener[0], opener[1], { detached: true, stdio: 'ignore' }).unref(); } catch (e) {}
});
