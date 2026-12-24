/*
  ⚠️ هشدار: این اسکریپت فقط برای «تست» است و داده‌های نمونه (جعلی) می‌سازد.
  برای اینکه اشتباهی روی داده‌های واقعی دفتر نوشته نشود:
    ۱) باید DATA_DIR را صریحاً بدهید (پیش‌فرض: /tmp/esp-test)
    ۲) اگر در آن پوشه فایلی از قبل باشد، بدون ALLOW_SEED=yes اجرا نمی‌شود
  نمونه‌ی درست اجرا:
    DATA_DIR=/tmp/esp-test node tools/seed-demo-data.js
*/
const fs = require('fs');
const path = require('path');
const DATA_DIR = process.env.DATA_DIR || '/tmp/esp-test';
if (!process.env.DATA_DIR) {
  console.error('❌ لطفاً مسیر داده‌ی تستی را صریحاً بدهید:  DATA_DIR=/tmp/esp-test node tools/seed-demo-data.js');
  process.exit(1);
}
if (fs.existsSync(path.join(DATA_DIR, 'sl_files.json')) && process.env.ALLOW_SEED !== 'yes') {
  console.error('❌ در «' + DATA_DIR + '» از قبل داده وجود دارد. اگر مطمئنید داده‌ی واقعی نیست، با ALLOW_SEED=yes اجرا کنید.');
  process.exit(1);
}
fs.mkdirSync(DATA_DIR, { recursive: true });

const hoods = ['سعادت‌آباد', 'پونک', 'شهرک غرب', 'ونک', 'صادقیه', 'نیاوران', 'جردن', 'لواسان', 'سیمتری دوم'];
const files = [];
for (let i = 0; i < 300; i++) {
  const isSale = i % 3 !== 0;
  const propType = ['apartment', 'villa', 'office', 'presale', 'garden'][i % 5];
  const area = 60 + (i % 12) * 15;
  const base = {
    id: 'file_' + String(i).padStart(4, '0'),
    dealType: isSale ? 'sale' : 'rent',
    propType,
    status: ['active', 'active', 'active', 'negotiating', 'contracted', 'closed'][i % 6],
    agentName: ['رضا محمدی', 'سارا احمدی', 'امیر کاظمی'][i % 3],
    // ⚠️ این‌ها هیچ‌وقت نباید در سایت عمومی دیده شوند:
    ownerName: 'مالک شماره ' + i + ' (محرمانه)',
    ownerPhone: '0918' + String(1000000 + i),
    address: hoods[i % hoods.length] + '، خیابان نمونه، کوچه ' + (i % 20) + '، پلاک ' + (i % 50) + '، واحد ' + ((i % 8) + 1),
    documentNotes: 'سند دست وکیل مالک است — محرمانه',
    plaqueNumber: 'پلاک ثبتی محرمانه ' + i,
    description: 'ملک مناسب سکونت با نور عالی. تماس: 09121234567',
    bedrooms: 1 + (i % 4),
    floor: 1 + (i % 8),
    totalFloors: 8,
    yearBuilt: 1390 + (i % 12),
    parking: ['اختصاصی', 'مشاع', 'بدون پارکینگ'][i % 3],
    storage: i % 2 ? 'دارد' : 'ندارد',
    balcony: i % 3 ? 'دارد' : 'ندارد',
    elevator: i % 4 ? 'دارد' : 'ندارد',
    direction: 'شمالی',
    createdAt: new Date(Date.now() - i * 36e5).toISOString(),
    updatedAt: new Date(Date.now() - i * 36e5).toISOString(),
  };
  if (isSale) {
    base.totalPrice = (3 + (i % 30)) * 1e9;
    base.pricePerMeter = Math.round(base.totalPrice / 100);
    base.documentStatus = ['دارد (غیر اوقاف)', 'دارد (اوقاف)', 'ندارد'][i % 3];
  } else {
    base.rahnPrice = (200 + (i % 15) * 100) * 1e6;
    base.ejarePrice = (5 + (i % 20)) * 1e6;
    base.vacateDate = '1405/09/01';
    base.convertible = i % 2 === 0;
    base.convertAmount = 100e6;
  }
  if (propType === 'garden') { base.totalArea = 500 + i; base.landUsageType = 'کشاورزی'; base.waterAccess = 'چاه آب'; base.treeCount = 40; }
  if (propType === 'villa') { base.totalArea = 300; base.buildingArea = area; }
  else { base.area = area; }
  if (propType === 'office') base.usageType = 'اداری';
  if (propType === 'presale') { base.constructionStage = 'اسکلت'; base.deliveryTime = 'بهار ۱۴۰۶'; }
  files.push(base);
}
// چند ملک خاص برای تست لبه‌ها
files.push({ id: 'file_noprice', dealType: 'sale', propType: 'apartment', status: 'active', agentName: 'رضا محمدی', ownerName: 'م', ownerPhone: '09180000000', address: 'پونک', area: 90, totalPrice: 0, createdAt: new Date().toISOString() });
files.push({ id: 'file_hidden', dealType: 'sale', propType: 'apartment', status: 'active', agentName: 'رضا محمدی', ownerName: 'م', ownerPhone: '09180000001', address: 'ونک', area: 100, totalPrice: 5e9, hideFromSite: true, city: 'تهران', neighborhood: 'ونک', createdAt: new Date().toISOString() });
files.push({ id: 'file_hood', dealType: 'rent', propType: 'apartment', status: 'active', agentName: 'سارا احمدی', ownerName: 'م', ownerPhone: '09180000002', address: 'کرمانشاه، سیمتری دوم، نبش خیابان شیخ بهایی، پلاک ۱۲', city: 'کرمانشاه', neighborhood: 'سیمتری دوم', rahnPrice: 300e6, ejarePrice: 9e6, bedrooms: 2, area: 95, createdAt: new Date().toISOString() });

const officeFiles = [
  { id: 'of_1', dealType: 'sale', propType: 'villa', status: 'active', agentName: 'مدیریت دفتر', ownerName: 'مالک محرمانه', ownerPhone: '09181234567', address: 'لواسان، بلوار امام، پلاک ۳', buildingArea: 220, totalArea: 400, totalPrice: 35e9, createdAt: new Date().toISOString() },
];

fs.writeFileSync(path.join(DATA_DIR, 'sl_files.json'), JSON.stringify(files));
fs.writeFileSync(path.join(DATA_DIR, 'sl_office_files_v1.json'), JSON.stringify(officeFiles));
fs.writeFileSync(path.join(DATA_DIR, 'sl_settings.json'), JSON.stringify({ conversionRate: 2.5, defaultFollowupDays: 3 }));
console.log('seed ok:', files.length, 'agent files +', officeFiles.length, 'office files →', DATA_DIR);
