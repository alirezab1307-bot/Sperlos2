'use strict';
(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  /* ---------- تنظیمات (از config.js) ---------- */
  // API: اگر سایت و پنل روی یک سرور باشند، خالی است و همه‌چیز از همین دامنه خوانده می‌شود.
  // اگر این صفحه‌ی استاتیک جای دیگری (مثلاً Netlify) باشد، در config.js آدرس سرور را بنویسید.
  const API = String(window.APP_API_BASE || '').replace(/\/+$/, '');
  const C = Object.assign({
    phone: '09183307646', phoneDisplay: '۰۹۱۸۳۳۰۷۶۴۶', whatsapp: '', telegram: '', instagram: 'amlak.sperlos.ker',
    address: 'کرمانشاه - ۲۲بهمن - سیمتری دوم - بعد از چهارراه آل آقا - روبه‌رو پارک درخشان - طبقه فوقانی دفترخانه 367',
    hours: 'شنبه تا پنجشنبه، ۹ تا ۲۰'
  }, window.APP_CONTACT || {});

  /* ---------- ابزارها ---------- */
  const toFa = (s) => String(s).replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[d]).replace(/\./g, '٫');
  const toLatin = (s) => String(s)
    .replace(/[۰-۹]/g, (d) => d.charCodeAt(0) - 0x06f0)
    .replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 0x0660)
    .replace(/[٫،,]/g, '.');
  const trim = (n, d = 1) => String(Number(n.toFixed(d)));
  const money = (toman) => (toman >= 1e9 ? toFa(trim(toman / 1e9)) + ' میلیارد' : toFa(trim(toman / 1e6, 0)) + ' میلیون');
  const moneyM = (m) => (m >= 1000 ? toFa(trim(m / 1000, 2)) + ' میلیارد تومان' : toFa(trim(m, 2)) + ' میلیون تومان');

  /* ---------- منوی موبایل ---------- */
  const menuBtn = $('#menuBtn'), navLinks = $('#navLinks');
  menuBtn.addEventListener('click', () => {
    const open = navLinks.classList.toggle('open');
    menuBtn.setAttribute('aria-expanded', String(open));
  });
  $$('#navLinks a').forEach((a) => a.addEventListener('click', () => {
    navLinks.classList.remove('open'); menuBtn.setAttribute('aria-expanded', 'false');
  }));

  /* ---------- پلان تعاملی ---------- */
  const cap = $('#planCap');
  const capDefault = cap.innerHTML;
  $$('.room').forEach((r) => {
    const show = () => {
      $$('.room').forEach((x) => x.classList.toggle('on', x === r));
      cap.innerHTML = '<b>' + esc(r.dataset.name) + '</b>، ' + esc(r.dataset.area) + ' متر مربع';
    };
    const hide = () => { r.classList.remove('on'); cap.innerHTML = capDefault; };
    r.addEventListener('mouseenter', show); r.addEventListener('mouseleave', hide);
    r.addEventListener('focus', show); r.addEventListener('blur', hide);
    r.addEventListener('click', show);
  });

  /* =========================================================================
     ملک‌ها — داده‌ی واقعی از پنل دفتر
     -------------------------------------------------------------------------
     این بخش قبلاً یک آرایه‌ی نمونه‌ی ثابت داخل همین فایل بود. حالا از سرور
     (همان سروری که پنل مشاوران روی آن کار می‌کند) خوانده می‌شود؛ یعنی هر ملکی
     که مشاور/مدیر در پنل ثبت یا ویرایش کند، همین‌جا به مشتری نشان داده می‌شود.
     سرور فقط اطلاعات قابل‌نمایش را می‌فرستد: نام و شماره‌ی مالک و جزئیات آدرس
     هرگز به این صفحه نمی‌رسد (موقعیت فقط منطقه‌ی شهرداری و محله است).
     ========================================================================= */
  const state = {
    deal: 'all', type: 'all',
    filters: { q: '', neighborhood: '', minArea: '', maxArea: '', minPrice: '', maxPrice: '', bedrooms: '', maxEjare: '', yearMin: '', yearMax: '', direction: '', usageType: '', landUsageType: '', documentStatus: '' },
    total: 0, items: [], homeVisible: 16, loading: false, error: false, requestId: 0
  };
  const track = $('#track');
  const countEl = $('#lsCount');
  const allPropertiesPage = /^\/properties\/?$/.test(window.location.pathname);
  if (allPropertiesPage) {
    document.body.classList.add('all-properties-page');
    $('#propertiesPageHeading').hidden = false;
    $('#propertiesFinderMount').appendChild($('#finder'));
    $('#ls-t').textContent = 'همه‌ی ملک‌های موجود';
    document.title = 'همه‌ی ملک‌های موجود | اسپرلوس';
  } else {
    track.classList.add('home-rail');
  }
  let slowTimer = null, activeController = null;

  const TYPE_LABEL = { apartment: 'آپارتمان', villa: 'ویلایی', office: 'اداری/تجاری', presale: 'پیش‌فروش', garden: 'باغ و زمین' };
  const TYPE_OPTIONS = [
    ['all', 'همه‌ی انواع ملک'],
    ['apartment', 'آپارتمان'],
    ['villa', 'ویلایی'],
    ['office', 'اداری / تجاری'],
    ['presale', 'پیش‌فروش'],
    ['garden', 'باغ و زمین'],
  ];
  const grouped = (value) => {
    const n = Number(value || 0);
    return Number.isFinite(n) ? new Intl.NumberFormat('fa-IR', { useGrouping: true, maximumFractionDigits: 2 }).format(n) : toFa(value);
  };
  const groupText = (text) => String(text == null ? '' : text).replace(/[0-9۰-۹٠-٩]{4,}/g, digits => {
    const latin = digits.replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06f0)).replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660));
    return grouped(Number(latin));
  });
  const filterNumber = (value) => {
    let s = String(value == null ? '' : value)
      .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06f0))
      .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
      .replace(/[٬،,\s]/g, '').replace(/٫/g, '.')
      .replace(/[^0-9.\-]/g, '');
    if (!s || s === '-' || s === '.') return '';
    const n = Number(s);
    return Number.isFinite(n) && n > 0 ? String(n) : '';
  };

  // پلان کوچک برای هر ملک؛ تعداد اتاق‌ها، چیدمان را مشخص می‌کند
  function miniPlan(rooms) {
    const walls = {
      0: 'M100 10V120M10 65H100M100 65H190',
      1: 'M120 10V50M120 70V120M120 65H190',
      2: 'M110 10V45M110 65V120M110 65H190M150 65V120',
      3: 'M10 60H45M65 60H95M115 60H145M165 60H190M70 60V120M130 60V120M100 10V60',
      4: 'M10 55H35M55 55H85M105 55H135M155 55H190M57 55V120M105 55V120M152 55V120M100 10V55'
    }[Math.min(Number(rooms) || 0, 4)];
    const tint = '<rect x="10" y="10" width="180" height="110" fill="rgba(220,196,143,.08)"/>';
    return '<svg viewBox="0 0 200 130" aria-hidden="true">' + tint +
      '<path d="M10 10H190V120H10Z" fill="none" stroke="#dcc48f" stroke-width="2.6" stroke-linejoin="round"/>' +
      '<path d="' + walls + '" fill="none" stroke="#b39868" stroke-width="1.6"/></svg>';
  }
  const ICON = {
    area: '<svg viewBox="0 0 24 24"><path d="M4 4h16v16H4zM4 10h6v10"/></svg>',
    bed: '<svg viewBox="0 0 24 24"><path d="M3 18V7M3 14h18v4M21 14v-2a3 3 0 0 0-3-3h-7v5"/></svg>',
    floor: '<svg viewBox="0 0 24 24"><path d="M3 20h18M6 20V9h12v11M9 13h2M13 13h2"/></svg>'
  };

  function priceHtml(l) {
    if (l.deal === 'sale') {
      return '<div class="price">' + money(l.price.total) + ' <small>تومان</small></div>' +
        '<small class="per-meter">' + (l.price.perMeter ? 'هر متر: ' + grouped(l.price.perMeter) + ' تومان' : '&nbsp;') + '</small>';
    }
    return '<div class="price">رهن ' + money(l.price.rahn) + ' <small>تومان</small></div>' +
      '<small class="per-meter">اجاره‌ی ماهانه ' + money(l.price.ejare) + ' تومان</small>';
  }

  function publicPhotos(l){return (Array.isArray(l.photos)?l.photos:[]).filter(p=>typeof p==='string'&&/^\/api\/photos\/[A-Za-z0-9._-]+$/.test(p)).slice(0,4);}
  function publicContact(l){
    // شماره‌ی عمومی دفتر فقط برای فوتر است؛ اگر API برای این آگهی مشاور تخصیص نداده، جایگزینش نکن.
    const phone=String(l.contactPhone||'').replace(/[^0-9+]/g,'');
    const name=String(l.contactName||'').trim()||'مشاور تعیین‌نشده';
    return {name,phone,display:phone?toFa(phone):'شماره ثبت نشده'};
  }
  function cardHtml(l) {
    const meta = (l.area ? '<span>' + ICON.area + toFa(l.area) + ' متر</span>' : '') +
      (l.rooms ? '<span>' + ICON.bed + grouped(l.rooms) + ' خواب</span>' : '') +
      (l.floor ? '<span>' + ICON.floor + 'طبقه ' + toFa(l.floor) + '</span>' : '');
    const cover=publicPhotos(l)[0];
    const visual=cover?'<img class="prop-photo" src="'+esc(cover)+'" alt="تصویر '+esc(l.title)+'">':miniPlan(l.rooms);
    const contact=publicContact(l);
    return '<article class="prop" data-id="' + esc(l.id) + '" tabindex="0" role="button" ' +
      'aria-label="' + esc(l.title) + ' — مشاهده‌ی جزئیات">' +
      '<div class="prop-plan '+(cover?'has-photo':'')+'">' + visual +
      '<span class="tag ' + (l.deal === 'rent' ? 'rent' : '') + '">' + (l.deal === 'sale' ? 'فروش' : 'رهن و اجاره') + '</span>' +
      (l.isNew ? '<span class="tag new">جدید</span>' : '') +
      '</div>' +
      '<div class="prop-body"><h3>' + esc(l.title) + '</h3>' +
      '<p class="prop-loc">' + esc(l.typeLabel || TYPE_LABEL[l.type] || '') +
      (l.location ? '، ' + esc(l.location) : '') + '</p>' +
      priceHtml(l) +
      '<div class="meta">' + meta + '</div>' +
      (l.tags && l.tags.length ? '<div class="meta meta-tags"><span>' + esc(l.tags.join(' · ')) + '</span></div>' : '') +
      '<div class="prop-agent"><span>مشاور: <b>' + esc(contact.name) + '</b></span>' + (contact.phone ? '<a href="tel:' + esc(contact.phone) + '">☎ ' + esc(contact.display) + '</a>' : '<span class="phone-missing">شماره ثبت نشده</span>') + '</div>' +
      '<div class="card-cta">جزئیات بیشتر ›</div>' +
      '</div></article>';
  }

  function renderListings() {
    const moreBtn=$('#moreBtn'), viewAll=$('#viewAllProperties'), progress=$('#listingProgress');
    if (!state.items.length) {
      track.innerHTML = '<p class="empty">' + (state.error
        ? 'دریافت ملک‌ها ناموفق بود. <button type="button" class="link-btn" id="retryBtn">تلاش دوباره</button>'
        : 'با این فیلتر، ملکی برای نمایش ثبت نشده است. فیلترها را تغییر دهید یا با دفتر تماس بگیرید.') + '</p>';
      const retry = $('#retryBtn'); if (retry) retry.addEventListener('click', () => loadListings());
      if (countEl) countEl.textContent = '';
      if (progress) progress.textContent='';
      if (moreBtn) moreBtn.hidden=true;
      if (viewAll) viewAll.hidden=allPropertiesPage;
      return;
    }
    const visible=allPropertiesPage?state.items:state.items.slice(0,state.homeVisible);
    track.innerHTML = visible.map(cardHtml).join('');
    if (countEl) countEl.textContent = allPropertiesPage
      ? 'همه‌ی ' + grouped(state.total) + ' ملکِ مطابق فیلتر نمایش داده می‌شود.'
      : 'از ' + grouped(state.total) + ' ملکِ مطابق فیلتر، ' + grouped(visible.length) + ' ملک در ریل خانه نمایش داده شده است.';
    if (progress) progress.textContent=allPropertiesPage?'تعداد نتیجه‌ها: '+grouped(state.total):'نمایش '+grouped(visible.length)+' از '+grouped(state.total)+' ملک';
    if (moreBtn) moreBtn.hidden=allPropertiesPage||visible.length>=state.total;
    if (viewAll) viewAll.hidden=allPropertiesPage;
  }

  function showLoading() {
    state.loading = true;
    track.innerHTML = '<p class="empty loading"><span class="spin" aria-hidden="true"></span> در حال جستجو در ملک‌ها…</p>';
    if (countEl) countEl.textContent = '';
    clearTimeout(slowTimer);
    slowTimer = setTimeout(() => {
      const p = track.querySelector('.loading');
      if (p && state.loading) p.insertAdjacentHTML('beforeend',
        ' <small class="slow">جستجو کمی بیشتر از معمول طول می‌کشد؛ لطفاً همین صفحه را باز نگه دارید.</small>');
    }, 4000);
  }

  function buildSearchParams() {
    const params = new URLSearchParams({ deal: state.deal, type: state.type, all: '1', sort: 'newest' });
    Object.entries(state.filters).forEach(([key, value]) => { if (value !== '') params.set(key, value); });
    return params;
  }
  function updateViewAllHref() {
    const link=$('#viewAllProperties');
    if (link && !allPropertiesPage) link.href='/properties?'+buildSearchParams().toString();
  }
  async function loadListings(resetVisible=true) {
    if (resetVisible && !allPropertiesPage) state.homeVisible=16;
    const requestId = ++state.requestId;
    if (activeController) activeController.abort();
    const controller = new AbortController();
    activeController = controller;
    showLoading();
    const params = buildSearchParams();
    updateViewAllHref();
    try {
      const res = await fetch(API + '/api/public/properties?' + params.toString(), {
        headers: { 'Accept': 'application/json' }, signal: controller.signal
      });
      if (!res.ok) throw new Error('http ' + res.status);
      const data = await res.json();
      if (requestId !== state.requestId) return;
      state.items = data.items || [];
      state.total = Number(data.total || 0);
      state.error = false;
    } catch (e) {
      if (requestId !== state.requestId || e.name === 'AbortError') return;
      state.error = true;
      state.items = [];
      state.total = 0;
    } finally {
      if (requestId === state.requestId) {
        state.loading = false;
        activeController = null;
        clearTimeout(slowTimer);
        renderListings();
      }
    }
  }

  function syncDealButtons() {
    $$('#filters .chip').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.deal === state.deal)));
    $$('.seg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.deal === state.deal)));
  }
  function setDeal(deal) {
    state.deal = deal;
    syncDealButtons();
    const isSale = deal === 'sale', isRent = deal === 'rent';
    $('#finderMinPriceLabel').textContent = isSale ? 'حداقل قیمت فروش (تومان)' : isRent ? 'حداقل مبلغ رهن (تومان)' : 'حداقل مبلغ (فروش یا رهن، تومان)';
    $('#finderMaxPriceLabel').textContent = isSale ? 'حداکثر قیمت فروش (تومان)' : isRent ? 'حداکثر مبلغ رهن (تومان)' : 'حداکثر مبلغ (فروش یا رهن، تومان)';
    $('#finderMaxEjareField').hidden = !isRent;
  }
  function readFinderValues() {
    state.type = $('#finderType').value || 'all';
    state.filters = {
      q: $('#finderQuery').value.trim(),
      neighborhood: $('#finderLocation').value.trim(),
      minArea: filterNumber($('#finderMinArea').value),
      maxArea: filterNumber($('#finderMaxArea').value),
      minPrice: filterNumber($('#finderMinPrice').value),
      maxPrice: filterNumber($('#finderMaxPrice').value),
      bedrooms: $('#finderBedrooms').value || '',
      maxEjare: filterNumber($('#finderMaxEjare').value),
      yearMin: filterNumber($('#finderYearMin').value),
      yearMax: filterNumber($('#finderYearMax').value),
      direction: $('#finderDirection').value || '',
      usageType: $('#finderUsage').value || '',
      landUsageType: $('#finderLandUsage').value || '',
      documentStatus: $('#finderDocument').value || ''
    };
    updateViewAllHref();
  }
  $('#finderType').innerHTML = TYPE_OPTIONS.map(([v, label]) => '<option value="' + v + '">' + label + '</option>').join('');
  function restoreQueryFilters() {
    const params=new URLSearchParams(window.location.search);
    const get=k=>params.get(k)||'';
    const deal=get('deal');
    if(['sale','rent','all'].includes(deal)) state.deal=deal;
    const type=get('type');
    if(TYPE_OPTIONS.some(([v])=>v===type)) $('#finderType').value=type;
    $('#finderQuery').value=get('q');
    $('#finderLocation').value=get('neighborhood');
    $('#finderMinArea').value=get('minArea'); $('#finderMaxArea').value=get('maxArea');
    $('#finderMinPrice').value=get('minPrice'); $('#finderMaxPrice').value=get('maxPrice');
    $('#finderBedrooms').value=get('bedrooms'); $('#finderMaxEjare').value=get('maxEjare');
    $('#finderYearMin').value=get('yearMin'); $('#finderYearMax').value=get('yearMax');
    $('#finderDirection').value=get('direction'); $('#finderUsage').value=get('usageType');
    $('#finderLandUsage').value=get('landUsageType'); $('#finderDocument').value=get('documentStatus');
    syncDealButtons(); setDeal(state.deal);
    readFinderValues();
  }
  restoreQueryFilters();
  $$('.seg button').forEach((b) => b.addEventListener('click', () => setDeal(b.dataset.deal)));
  $$('#filters .chip').forEach((b) => b.addEventListener('click', () => {
    readFinderValues();
    setDeal(b.dataset.deal);
    loadListings();
  }));
  $('#finder').addEventListener('submit', (e) => {
    e.preventDefault();
    readFinderValues();
    loadListings();
    $('#listings').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth' });
  });
  $('#clearFinder').addEventListener('click', () => {
    $('#finder').reset();
    readFinderValues();
    setDeal('all');
    loadListings();
  });
  $('#moreBtn').addEventListener('click', () => {
    state.homeVisible=Math.min(state.homeVisible+16,state.items.length);
    renderListings();
  });
  $('#viewAllProperties').addEventListener('click', (e) => {
    if(allPropertiesPage) return;
    e.preventDefault(); readFinderValues();
    window.location.href='/properties?'+buildSearchParams().toString();
  });
  $('#finder').addEventListener('input', readFinderValues);
  $('#finder').addEventListener('change', readFinderValues);

  /* ---------- پنجره‌ی جزئیات ملک ---------- */
  const sheet = $('#sheet'), sheetBody = $('#sheetBody');
  let lastFocus = null;

  function detailRows(l) {
    const rows = [];
    if (l.type === 'garden') {
      if (l.totalArea) rows.push(['متراژ کل زمین', grouped(l.totalArea) + ' متر']);
      if (l.buildingArea) rows.push(['بنای موجود', grouped(l.buildingArea) + ' متر']);
      const usage = l.landUsageType === 'سایر' ? (l.landUsageOther || 'سایر') : l.landUsageType;
      if (usage) rows.push(['کاربری زمین', usage]);
      if (l.waterAccess) rows.push(['دسترسی به آب', l.waterAccess]);
      if (l.electricityAccess) rows.push(['دسترسی به برق', l.electricityAccess]);
      if (l.roadAccess) rows.push(['نوع راه دسترسی', l.roadAccess]);
      if (l.fenceStatus) rows.push(['حصارکشی', l.fenceStatus]);
      if (l.treeCount) rows.push(['تعداد درخت', grouped(l.treeCount)]);
      if (l.distanceToCity) rows.push(['فاصله تا شهر', grouped(l.distanceToCity) + ' کیلومتر']);
    } else if (l.type === 'villa') {
      if (l.buildingArea) rows.push(['زیربنا', grouped(l.buildingArea) + ' متر']);
      if (l.totalArea) rows.push(['متراژ زمین', grouped(l.totalArea) + ' متر']);
    } else if (l.area) {
      rows.push(['متراژ', grouped(l.area) + ' متر']);
    }
    if (l.rooms) rows.push(['تعداد خواب', grouped(l.rooms)]);
    if (l.floor) rows.push(['طبقه', grouped(l.floor) + (l.totalFloors ? ' از ' + grouped(l.totalFloors) : '')]);
    if (l.yearBuilt) rows.push(['سال ساخت', grouped(l.yearBuilt)]);
    if (l.direction) rows.push(['جهت نور', l.direction]);
    if (l.parking) rows.push(['پارکینگ', l.parking]);
    if (l.elevator) rows.push(['آسانسور', l.elevator]);
    if (l.storage) rows.push(['انباری', l.storage]);
    if (l.balcony) rows.push(['بالکن', l.balcony]);
    if (l.deal === 'rent' && l.vacateDate) rows.push(['تاریخ تخلیه', l.vacateDate]);
    if (l.deal === 'rent' && l.convertible && l.convertAmount) rows.push(['تبدیل رهن به اجاره', 'تا ' + grouped(l.convertAmount) + ' تومان' + (l.convertRate ? ' (نرخ ' + toFa(l.convertRate) + '٪)' : '')]);
    if (l.type === 'presale') {
      if (l.constructionStage) rows.push(['مرحله ساخت', l.constructionStage]);
      if (l.deliveryTime) rows.push(['زمان تحویل', l.deliveryTime]);
    }
    if (l.documentStatus) rows.push(['وضعیت سند', l.documentStatus]);
    return rows;
  }

  function openSheet(l, similar) {
    lastFocus = document.activeElement;
    const priceBox = l.deal === 'sale'
      ? '<div class="price">' + grouped(l.price.total) + ' <small>تومان</small></div>' +
        (l.price.perMeter ? '<div class="sheet-sub">هر متر مربع: ' + grouped(l.price.perMeter) + ' تومان</div>' : '')
      : '<div class="price">رهن ' + grouped(l.price.rahn) + ' <small>تومان</small></div>' +
        '<div class="sheet-sub">اجاره‌ی ماهانه: ' + grouped(l.price.ejare) + ' تومان</div>' +
        (l.convertible ? '<div class="sheet-sub">قابل تبدیل رهن و اجاره</div>' : '');
    const rows = detailRows(l);
    const contact=publicContact(l),photos=publicPhotos(l);
    const photoHtml=photos.length?'<div class="sheet-photos">'+photos.map((src,i)=>'<img src="'+esc(src)+'" alt="تصویر '+(i+1)+' از '+esc(l.title)+'">').join('')+'</div>':'';
    sheetBody.innerHTML =
      '<div class="sheet-head">' +
        '<span class="tag ' + (l.deal === 'rent' ? 'rent' : '') + '">' + (l.deal === 'sale' ? 'فروش' : 'رهن و اجاره') + '</span>' +
        '<button type="button" class="sheet-close" data-close aria-label="بستن">×</button>' +
      '</div>' +
      '<h3 id="sheetTitle">' + esc(groupText(l.title)) + '</h3>' +
      '<p class="prop-loc">' + esc(l.typeLabel || '') + (l.location ? '، ' + esc(l.location) : '') +
        ' &nbsp;·&nbsp; کد ملک: <b>' + esc(l.code) + '</b></p>' +
      photoHtml +
      '<div class="sheet-price">' + priceBox + '</div>' +
      '<div class="sheet-agent prop-agent"><span>مشاور مرتبط: <b>' + esc(contact.name) + '</b></span>' + (contact.phone ? '<a href="tel:' + esc(contact.phone) + '">☎ ' + esc(contact.display) + '</a>' : '<span class="phone-missing">شماره ثبت نشده</span>') + '</div>' +
      '<div class="sheet-grid">' + rows.map(([k, v]) =>
        '<div class="row"><span>' + esc(k) + '</span><b>' + esc(v) + '</b></div>').join('') + '</div>' +
      (l.tags && l.tags.length ? '<div class="sheet-tags">' + l.tags.map((t) => '<span>' + esc(groupText(t)) + '</span>').join('') + '</div>' : '') +
      (l.description ? '<div class="sheet-desc"><b>توضیحات:</b> ' + esc(l.description) + '</div>' : '') +
      '<p class="sheet-warn">📍 برای حفظ حریم خصوصی مالک، آدرس دقیق ملک در سایت منتشر نمی‌شود؛ ' +
        'هنگام هماهنگی بازدید، آدرس کامل و جزئیات در اختیار شما قرار می‌گیرد.</p>' +
      '<div class="sheet-actions">' +
        (contact.phone ? '<a class="btn btn-gold" href="tel:' + esc(contact.phone) + '">☎ تماس با ' + esc(contact.name) + '</a>' : '<span class="hint">شماره‌ی مشاور این آگهی در دسترس نیست.</span>') +
      '</div>' +
      (similar && similar.length ? '<div class="sheet-more"><b>ملک‌های مشابه:</b><div class="sheet-more-list">' +
        similar.map((s) => '<button type="button" class="mini-prop" data-sim="' + esc(s.id) + '">' +
          esc(groupText(s.title)) + ' — ' + (s.deal === 'sale' ? grouped(s.price.total) + ' تومان' : 'رهن ' + grouped(s.price.rahn)) +
          (s.location ? ' — ' + esc(s.location) : '') + '</button>').join('') + '</div></div>' : '');
    sheet.hidden = false;
    document.body.classList.add('sheet-open');
    const closeBtn = sheet.querySelector('.sheet-close'); if (closeBtn) closeBtn.focus();
    $$('[data-sim]', sheet).forEach((b) => b.addEventListener('click', () => openById(b.dataset.sim)));
  }

  function closeSheet() {
    sheet.hidden = true;
    document.body.classList.remove('sheet-open');
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  // بستن پنجره: هم با کلیک روی پس‌زمینه، هم با دکمه‌ی × (که محتوایش هر بار از نو ساخته می‌شود)
  sheet.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeSheet(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !sheet.hidden) closeSheet(); });

  function openById(id) {
    const local = state.items.find((x) => x.id === id);
    if (local) { openSheet(local, null); }
    fetch(API + '/api/public/properties/' + encodeURIComponent(id))
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d && d.item) openSheet(d.item, d.similar || []); })
      .catch(() => { /* اگر شبکه قطع بود، نسخه‌ی محلی همان کارت نشان داده می‌شود */ });
  }
  track.addEventListener('click', (e) => {
    if(e.target.closest('a[href^="tel:"]')) return;
    const card = e.target.closest('.prop'); if (card) openById(card.dataset.id);
  });
  track.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('prop')) {
      e.preventDefault(); openById(e.target.dataset.id);
    }
  });

  /* ---------- ماشین‌حساب تبدیل رهن به اجاره ---------- */
  const cRahn = $('#cRahn'), cConv = $('#cConv'), cRate = $('#cRate');
  function calc() {
    const rahn = parseFloat(toLatin(cRahn.value)), conv = parseFloat(toLatin(cConv.value)), rate = parseFloat(cRate.value);
    $('#cRateVal').textContent = toFa(rate.toFixed(1)) + '٪';
    if (!(rahn > 0) || !(conv >= 0)) { $('#rEjare').textContent = '—'; $('#rLeft').textContent = '—'; return; }
    const c = Math.min(conv, rahn);
    $('#rEjare').textContent = moneyM(c * rate / 100);
    $('#rLeft').textContent = moneyM(rahn - c);
  }
  [cRahn, cConv, cRate].forEach((el) => el.addEventListener('input', calc));
  calc();

  /* ---------- اسلایدر نظرات ---------- */
  const slides = $$('.rv-slide'), dotsEl = $('#dots'), rv = $('#rv');
  let idx = 0, timer = null;
  slides.forEach((_, i) => {
    const d = document.createElement('button');
    d.className = 'dot'; d.type = 'button'; d.setAttribute('aria-label', 'نظر ' + toFa(i + 1));
    d.addEventListener('click', () => { show(i); restart(); });
    dotsEl.append(d);
  });
  function show(i) {
    idx = (i + slides.length) % slides.length;
    slides.forEach((s, k) => { s.classList.toggle('active', k === idx); s.setAttribute('aria-hidden', String(k !== idx)); });
    $$('.dot', dotsEl).forEach((d, k) => d.setAttribute('aria-current', String(k === idx)));
  }
  function restart() { clearInterval(timer); if (!reduce) timer = setInterval(() => show(idx + 1), 7000); }
  $('#rvNext').addEventListener('click', () => { show(idx + 1); restart(); });
  $('#rvPrev').addEventListener('click', () => { show(idx - 1); restart(); });
  rv.addEventListener('mouseenter', () => clearInterval(timer)); rv.addEventListener('mouseleave', restart);
  let x0 = null;
  rv.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; clearInterval(timer); }, { passive: true });
  rv.addEventListener('touchend', (e) => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0;
    if (Math.abs(dx) > 40) show(idx + (dx < 0 ? 1 : -1));
    x0 = null; restart();
  });
  show(0); restart();

  /* ---------- اطلاعات تماس ---------- */
  const svg = (p) => '<svg viewBox="0 0 24 24" aria-hidden="true">' + p + '</svg>';
  const info = [];
  info.push('<div>' + svg('<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/>') + '<a href="tel:' + esc(C.phone) + '">' + esc(C.phoneDisplay) + '</a></div>');
  info.push('<div>' + svg('<path d="M12 21s7-6.2 7-11a7 7 0 0 0-14 0c0 4.8 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>') + '<span>' + esc(C.address) + '</span></div>');
  info.push('<div>' + svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>') + '<span>' + esc(C.hours) + '</span></div>');
  if (C.whatsapp) info.push('<div>' + svg('<path d="M4 20l1.3-4.2A8 8 0 1 1 8.4 18.8z"/>') + '<a href="https://wa.me/' + esc(C.whatsapp) + '">واتساپ</a></div>');
  if (C.telegram) info.push('<div>' + svg('<path d="M21 4 3 11l6 2 2 6 3-4 5 3z"/>') + '<a href="https://t.me/' + esc(C.telegram) + '">تلگرام</a></div>');
  $('#info').innerHTML = info.join('');
  const footerPhone=$('#footerPhone');
  if(footerPhone){footerPhone.href='tel:'+esc(C.phone); const phoneLabel=footerPhone.querySelector('span'); if(phoneLabel) phoneLabel.textContent=C.phoneDisplay||C.phone;}
  const footerInstagram=$('#footerInstagram');
  const instagramHandle=String(C.instagram||'').trim().replace(/^@/,'');
  if(footerInstagram){
    if(instagramHandle){footerInstagram.href='https://instagram.com/'+encodeURIComponent(instagramHandle); const label=footerInstagram.querySelector('span'); if(label) label.textContent=instagramHandle;}
    else footerInstagram.hidden=true;
  }
  const footerAddress=$('#footerAddress'); if(footerAddress) footerAddress.textContent=C.address;
  /* ---------- فرم درخواست مشاوره ---------- */
  const form = $('#leadForm'), msg = $('#leadMsg'), btn = $('#leadBtn');
  const setErr = (n, t) => {
    const el = $('[data-for="' + n + '"]', form), input = form.elements[n];
    if (el) el.textContent = t || '';
    if (input) input.setAttribute('aria-invalid', t ? 'true' : 'false');
  };
  function validate() {
    let ok = true;
    const phone = toLatin(form.elements.phone.value).replace(/[\s\-]/g, '');
    ['name', 'phone', 'kind'].forEach((n) => setErr(n, ''));
    if (form.elements.name.value.trim().length < 2) { setErr('name', 'نام را کامل وارد کنید.'); ok = false; }
    if (!/^(\+98|0098|98|0)?9\d{9}$/.test(phone)) { setErr('phone', 'شماره موبایل باید مثل ۰۹۱۲۳۴۵۶۷۸۹ باشد.'); ok = false; }
    if (!form.elements.kind.value) { setErr('kind', 'یکی از گزینه‌ها را انتخاب کنید.'); ok = false; }
    return ok;
  }
  function fallbackText() {
    const text = 'سلام، ' + form.elements.name.value.trim() + ' هستم. ' + form.elements.kind.value + '. شماره‌ی من: ' + form.elements.phone.value.trim();
    if (C.whatsapp) return ' می‌توانید مستقیم در <a href="https://wa.me/' + C.whatsapp + '?text=' + encodeURIComponent(text) + '">واتساپ</a> پیام بدهید.';
    return ' می‌توانید با <a href="tel:' + C.phone + '">' + C.phoneDisplay + '</a> تماس بگیرید.';
  }
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    msg.className = 'form-msg'; msg.textContent = '';
    if (!validate()) { msg.className = 'form-msg err'; msg.textContent = 'لطفاً خطاهای فرم را اصلاح کنید.'; return; }
    btn.disabled = true; btn.textContent = 'در حال ارسال...';
    try {
      const res = await fetch(API + '/api/leads', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.elements.name.value, phone: form.elements.phone.value, kind: form.elements.kind.value,
          note: form.elements.note.value, website: form.elements.website.value,
          propertyCode: form.dataset.propertyCode || ''
        })
      });
      if (!res.ok) {
        let t = ''; try { t = (await res.json()).error || ''; } catch (_) {}
        throw Object.assign(new Error(t), { http: true, status: res.status });
      }
      form.reset();
      delete form.dataset.propertyCode;
      msg.className = 'form-msg ok';
      msg.textContent = 'درخواست شما برای پیگیری مدیر دفتر ثبت شد. به‌زودی با شما تماس می‌گیریم.';
    } catch (err) {
      msg.className = 'form-msg err';
      if (err.http && err.status === 429) msg.textContent = err.message || 'تعداد درخواست‌ها زیاد است. کمی بعد دوباره تلاش کنید.';
      else if (err.http && err.status === 400) msg.textContent = err.message || 'اطلاعات واردشده درست نیست.';
      else msg.innerHTML = 'ارسال انجام نشد.' + fallbackText();
    } finally {
      btn.disabled = false; btn.textContent = 'ثبت درخواست مشاوره';
    }
  });

  /* ---------- شروع ---------- */
  loadListings();
})();
