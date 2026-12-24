'use strict';
(function(){
  const $=(s,r=document)=>r.querySelector(s), modal=$('#siteIntakeModal'), choices=$('#intakeChoices'), wrap=$('#intakeFormWrap'), mount=$('#intakeFormContent');
  const API=String(window.APP_API_BASE||'').replace(/\/+$/,'');
  const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const latin=s=>String(s||'').replace(/[۰-۹]/g,d=>String(d.charCodeAt(0)-0x06f0)).replace(/[٠-٩]/g,d=>String(d.charCodeAt(0)-0x0660));
  const propTypes=[['apartment','آپارتمان'],['villa','ویلایی'],['office','اداری / تجاری'],['presale','پیش‌فروش'],['garden','باغ و زمین']];
  const documents=['دارد (غیر اوقاف)','دارد (اوقاف)','دارد (تک‌برگ)','دارد (مادر/مشاعی)','قولنامه‌ای','کشاورزی/نسقی','ندارد'];
  const directions=['شمالی','جنوبی','شرقی','غربی','شمالی‌شرقی','شمالی‌غربی','جنوبی‌شرقی','جنوبی‌غربی','دوکله'];
  let lastFocus=null;
  const MAX_INTAKE_PHOTOS=4, MAX_SOURCE_PHOTO_BYTES=12*1024*1024, MAX_COMPRESSED_PHOTO_BYTES=450*1024;
  let intakePhotos=[];
  function blobAsDataUrl(blob){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result||''));reader.onerror=()=>reject(new Error('خواندن عکس انجام نشد.'));reader.readAsDataURL(blob);});}
  async function decodePhoto(file){
    if(window.createImageBitmap){try{return await window.createImageBitmap(file);}catch(_){}}
    return new Promise((resolve,reject)=>{
      const url=URL.createObjectURL(file),img=new Image();
      img.onload=()=>{URL.revokeObjectURL(url);resolve(img);};
      img.onerror=()=>{URL.revokeObjectURL(url);reject(new Error('تصویر قابل خواندن نیست.'));};
      img.src=url;
    });
  }
  async function compressIntakePhoto(file){
    if(!file||!/^image\/(jpeg|png|webp)$/i.test(file.type))throw new Error('فقط عکس‌های JPG، PNG یا WebP پذیرفته می‌شوند.');
    if(file.size>MAX_SOURCE_PHOTO_BYTES)throw new Error('حجم هر فایل اصلی باید کمتر از ۱۲ مگابایت باشد.');
    const image=await decodePhoto(file),width=image.width||image.naturalWidth,height=image.height||image.naturalHeight;
    if(!width||!height){if(image.close)image.close();throw new Error('ابعاد تصویر معتبر نیست.');}
    let result=null;
    for(const [maxSide,quality] of [[1600,.78],[1400,.70],[1200,.62]]){
      const scale=Math.min(1,maxSide/Math.max(width,height));
      const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));
      const ctx=canvas.getContext('2d');if(!ctx)break;
      ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));
      if(blob&&blob.size<=MAX_COMPRESSED_PHOTO_BYTES){result=blob;break;}
    }
    if(image.close)image.close();
    if(!result)throw new Error('این عکس پس از فشرده‌سازی هنوز بزرگ است؛ عکس دیگری انتخاب کنید.');
    return blobAsDataUrl(result);
  }
  function renderIntakePhotoPreviews(){
    const preview=$('#intakePhotoPreview',mount);if(!preview)return;
    preview.innerHTML=intakePhotos.map((p,i)=>`<div class="intake-photo"><img src="${esc(p.data)}" alt="${esc(p.name)}"><button type="button" data-remove-photo="${i}" aria-label="حذف عکس">×</button><small>${esc(p.name)}</small></div>`).join('');
  }
  const select=(name,label,options,required=false,extra='')=>`<label class="intake-field ${extra}"><span>${label}${required?' *':''}</span><select name="${name}" ${required?'required':''}>${options.map((o,i)=>`<option value="${esc(o[0])}" ${i===0?'selected':''}>${esc(o[1])}</option>`).join('')}</select></label>`;
  const input=(name,label,type='text',required=false,extra='',hint='')=>`<label class="intake-field ${extra}"><span>${label}${required?' *':''}</span><input name="${name}" type="${type}" ${type==='number'?'inputmode="decimal"':''} ${required?'required':''} ${type==='number'?'min="0"':''} ${hint?`placeholder="${esc(hint)}"`:''}>${hint&&type!=='number'?`<small>${esc(hint)}</small>`:''}</label>`;
  const textarea=(name,label,required=false,extra='',hint='')=>`<label class="intake-field ${extra}"><span>${label}${required?' *':''}</span><textarea name="${name}" maxlength="500" ${required?'required':''}></textarea>${hint?`<small>${esc(hint)}</small>`:''}</label>`;
  const areaOptions=[['','فرقی نمی‌کند'],['1','حداقل ۱ خواب'],['2','حداقل ۲ خواب'],['3','حداقل ۳ خواب'],['4','۴ خواب یا بیشتر']];
  const typeOptions=[['','انتخاب کنید'],...propTypes];
  const municipalDistrictOptions=[['','انتخاب کنید'],...['منطقه یک','منطقه دو','منطقه سه','منطقه چهار','منطقه پنج','منطقه شش','منطقه هفت','منطقه هشت','غیره'].map(x=>[x,x])];
  const districtSelect=name=>select(name,'منطقه شهرداری',municipalDistrictOptions);
  const districtOther=(name,parent)=>`<label class="intake-field" data-district-other="${parent}" hidden><span>نام منطقه (اگر «غیره»)</span><input name="${name}" type="text" maxlength="80" disabled></label>`;
  const docOptions=[['','فرقی نمی‌کند'],...documents.map(x=>[x,x])];
  const dirOptions=[['','فرقی نمی‌کند'],...directions.map(x=>[x,x])];
  function open(){lastFocus=document.activeElement;modal.hidden=false;document.body.classList.add('intake-open');const x=$('[data-intake-close]',modal);if(x)x.focus();}
  function close(){modal.hidden=true;document.body.classList.remove('intake-open');if(lastFocus&&lastFocus.focus)lastFocus.focus();}
  $('#openSiteIntake').addEventListener('click',open);
  modal.addEventListener('click',e=>{if(e.target.closest('[data-intake-close]'))close();});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!modal.hidden)close();});
  $('#intakeBack').addEventListener('click',()=>{intakePhotos=[];wrap.hidden=true;choices.hidden=false;mount.innerHTML='';$('#intakeTitle').textContent='چطور کمکتان کنیم؟';});
  choices.addEventListener('click',e=>{
    const button=e.target.closest('[data-intake-mode]');if(!button)return;
    const mode=button.dataset.intakeMode;
    if(!['property','customer'].includes(mode))return;
    renderForm(mode);choices.hidden=true;wrap.hidden=false;
    const name=mode==='property'?'ثبت ملک':'درخواست پیدا کردن ملک';
    $('#intakeTitle').textContent=name;
    const first=$('input[name="name"]',mount);if(first)first.focus();
  });
  function propertyForm(){
    return `<form class="intake-form" data-mode="property" novalidate>
      <p class="hp" aria-hidden="true"><label>خالی بگذارید <input name="website" tabindex="-1" autocomplete="off"></label></p>
      <div class="intake-form-grid">
        ${input('name','نام و نام خانوادگی','text',true)}${input('phone','شماره موبایل','tel',true,'','مثلاً ۰۹۱۲۳۴۵۶۷۸۹')}
        ${select('dealType','نوع معامله',[['','انتخاب کنید'],['sale','فروش'],['rent','رهن و اجاره']],true)}
        ${select('propType','نوع ملک',typeOptions,true)}
        ${districtSelect('municipalDistrict')}${districtOther('municipalDistrictOther','municipalDistrict')}
        ${input('neighborhood','محله','text')}
        ${textarea('address','جزئیات آدرس',true,'full','نشانی برای هماهنگی بازدید؛ در سایت عمومی منتشر نمی‌شود')}
        <label class="intake-field" data-key="area"><span>متراژ واحد (متر) *</span><input name="area" type="number" min="1" required></label>
        <label class="intake-field" data-key="totalArea"><span>متراژ کل زمین (متر) *</span><input name="totalArea" type="number" min="1"></label>
        <label class="intake-field" data-key="buildingArea"><span>زیربنا (متر)</span><input name="buildingArea" type="number" min="0"></label>
        ${input('yearBuilt','سال ساخت','number')}${select('bedrooms','تعداد خواب',[['','انتخاب کنید'],['1','۱'],['2','۲'],['3','۳'],['4','۴ یا بیشتر']])}
        ${select('direction','جهت ساختمان',[['','انتخاب کنید'],...directions.map(x=>[x,x])])}
        <label class="intake-field" data-key="usageType"><span>کاربری واحد</span><select name="usageType"><option value="">انتخاب کنید</option><option>اداری</option><option>تجاری</option><option>اداری-تجاری</option><option>مطب/کلینیک</option><option>سایر</option></select></label>
        <label class="intake-field" data-key="landUsageType"><span>کاربری زمین</span><select name="landUsageType"><option value="">انتخاب کنید</option><option>دامداری</option><option>مرغداری</option><option>کشاورزی</option><option>طیور</option><option>سایر</option></select></label>
        ${select('documentStatus','وضعیت سند',[['','انتخاب کنید'],...documents.map(x=>[x,x])])}
        ${select('parking','پارکینگ',[['','نامشخص'],['اختصاصی','اختصاصی'],['مشترک','مشترک'],['بدون پارکینگ','بدون پارکینگ']])}
        ${select('elevator','آسانسور',[['','نامشخص'],['دارد','دارد'],['ندارد','ندارد']])}
        ${select('storage','انباری',[['','نامشخص'],['دارد','دارد'],['ندارد','ندارد']])}
        ${select('balcony','بالکن',[['','نامشخص'],['دارد','دارد'],['ندارد','ندارد']])}
        <label class="intake-field" data-deal="sale"><span>قیمت کل فروش (تومان) *</span><input name="totalPrice" type="number" min="1"></label>
        <label class="intake-field" data-deal="rent"><span>مبلغ رهن (تومان) *</span><input name="rahnPrice" type="number" min="1"></label>
        <label class="intake-field" data-deal="rent"><span>اجاره‌ی ماهانه (تومان) *</span><input name="ejarePrice" type="number" min="1"></label>
        <label class="intake-field full"><span>توضیحات (اختیاری)</span><textarea name="description" maxlength="1000"></textarea></label>
        <div class="intake-field full"><span>عکس‌های ملک (اختیاری)</span><input id="intakePhotos" name="photos" type="file" accept="image/jpeg,image/png,image/webp" multiple><small>حداکثر ۴ عکس؛ هر عکس اصلی تا ۱۲ مگابایت، پس از فشرده‌سازی حداکثر ۴۵۰ کیلوبایت ذخیره می‌شود.</small><div id="intakePhotoPreview" class="intake-photo-preview"></div></div>
      </div>
      <p class="hint">پس از ثبت، مدیر و همه‌ی مشاوران دفتر فایل و شماره‌ی مالک را در بانک مشترک می‌بینند؛ شماره‌ی مالک در سایت عمومی نمایش داده نمی‌شود. عکس‌ها پس از بررسی مدیر و انتشار آگهی نمایش داده می‌شوند.</p>
      <div class="intake-form-actions"><button class="btn btn-gold" type="submit">ثبت ملک</button></div><p class="intake-message" role="status" aria-live="polite"></p>
    </form>`;
  }
  function customerForm(){
    return `<form class="intake-form" data-mode="customer" novalidate>
      <p class="hp" aria-hidden="true"><label>خالی بگذارید <input name="website" tabindex="-1" autocomplete="off"></label></p>
      <div class="intake-form-grid">
        ${input('name','نام و نام خانوادگی','text',true)}${input('phone','شماره موبایل','tel',true,'','مثلاً ۰۹۱۲۳۴۵۶۷۸۹')}
        ${select('dealType','نوع درخواست',[['','انتخاب کنید'],['buy','خرید'],['rent','رهن و اجاره']],true)}
        ${select('propType','نوع ملک',typeOptions,true)}
        ${districtSelect('municipalDistrictWanted')}${districtOther('municipalDistrictOtherWanted','municipalDistrictWanted')}
        ${input('neighborhoodWanted','محله','text')}
        ${textarea('addressDetailsWanted','جزئیات آدرس',false,'full','نشانی تکمیلی خصوصی است؛ شرط تطبیق فقط محله است.')}
        <label class="intake-field" data-deal="buy"><span>حداقل بودجه (تومان)</span><input name="budgetMin" type="number" min="0"></label>
        <label class="intake-field" data-deal="buy"><span>حداکثر بودجه (تومان) *</span><input name="budgetMax" type="number" min="1"></label>
        <label class="intake-field" data-deal="rent"><span>بودجه‌ی رهن (تومان) *</span><input name="budgetRahn" type="number" min="1"></label>
        <label class="intake-field" data-deal="rent"><span>حداکثر اجاره‌ی ماهانه (تومان) *</span><input name="budgetEjare" type="number" min="1"></label>
        ${input('areaMinWanted','حداقل متراژ (متر)','number')}${input('areaMaxWanted','حداکثر متراژ (متر)','number')}
        ${input('yearBuiltMinWanted','سال ساخت از','number')}${input('yearBuiltMaxWanted','سال ساخت تا','number')}
        ${select('bedroomsWanted','حداقل تعداد خواب',areaOptions)}
        ${select('directionWanted','جهت ساختمان',[['','فرقی نمی‌کند'],...directions.map(x=>[x,x])])}
        <label class="intake-field" data-key="usageTypeWanted"><span>کاربری واحد</span><select name="usageTypeWanted"><option value="">فرقی نمی‌کند</option><option>اداری</option><option>تجاری</option><option>اداری-تجاری</option><option>مطب/کلینیک</option><option>سایر</option></select></label>
        <label class="intake-field" data-key="landUsageTypeWanted"><span>کاربری زمین</span><select name="landUsageTypeWanted"><option value="">فرقی نمی‌کند</option><option>دامداری</option><option>مرغداری</option><option>کشاورزی</option><option>طیور</option><option>سایر</option></select></label>
        ${select('documentStatusWanted','وضعیت سند',[['','فرقی نمی‌کند'],...documents.map(x=>[x,x])])}
        <label class="intake-field full"><span>توضیحات بیشتر (اختیاری)</span><textarea name="description" maxlength="1000"></textarea></label>
      </div>
      <p class="hint">پس از ثبت، مدیر و همه‌ی مشاوران دفتر درخواست را با برچسب «مشتری سایت» می‌بینند و در تطبیق ملک‌ها شرکت می‌کند.</p>
      <div class="intake-form-actions"><button class="btn btn-gold" type="submit">ثبت درخواست ملک</button></div><p class="intake-message" role="status" aria-live="polite"></p>
    </form>`;
  }
  function renderForm(mode){
    intakePhotos=[];
    mount.innerHTML=mode==='property'?propertyForm():customerForm();
    const form=$('.intake-form',mount);
    if(mode==='property'){
      const photoInput=$('#intakePhotos',form),preview=$('#intakePhotoPreview',form),message=$('.intake-message',form);
      photoInput.addEventListener('change',async e=>{
        const files=Array.from(e.target.files||[]);e.target.value='';
        if(!files.length)return;
        const remaining=MAX_INTAKE_PHOTOS-intakePhotos.length;
        if(files.length>remaining){message.className='intake-message error';message.textContent='حداکثر ۴ عکس می‌توانید انتخاب کنید.';}
        photoInput.disabled=true;
        for(const file of files.slice(0,Math.max(0,remaining))){
          try{const data=await compressIntakePhoto(file);intakePhotos.push({data,name:String(file.name||'تصویر ملک').slice(0,100)});}
          catch(err){message.className='intake-message error';message.textContent=err.message||'پردازش عکس انجام نشد.';}
        }
        photoInput.disabled=false;renderIntakePhotoPreviews();
      });
      preview.addEventListener('click',e=>{
        const button=e.target.closest('[data-remove-photo]');if(!button)return;
        intakePhotos.splice(Number(button.dataset.removePhoto),1);renderIntakePhotoPreviews();
      });
    }
    const update=()=>{
      const deal=form.elements.dealType.value, type=form.elements.propType.value;
      form.querySelectorAll('[data-deal]').forEach(el=>{
        const show=el.dataset.deal===deal;el.hidden=!show;
        el.querySelectorAll('input,select,textarea').forEach(field=>{field.disabled=!show;field.required=show&&el.textContent.includes('*');if(!show)field.value='';});
      });
      form.querySelectorAll('[data-key="usageType"],[data-key="usageTypeWanted"]').forEach(el=>{el.hidden=type!=='office';if(el.hidden){const f=el.querySelector('select');if(f)f.value='';}});
      form.querySelectorAll('[data-key="landUsageType"],[data-key="landUsageTypeWanted"]').forEach(el=>{el.hidden=type!=='garden';if(el.hidden){const f=el.querySelector('select');if(f)f.value='';}});
      form.querySelectorAll('[data-district-other]').forEach(el=>{
        const parent=el.dataset.districtOther, show=!!form.elements[parent]&&form.elements[parent].value==='غیره';
        el.hidden=!show;
        const field=el.querySelector('input'); if(field){field.disabled=!show;field.required=show;if(!show)field.value='';}
      });
      const isGarden=type==='garden';
      const area=form.querySelector('[data-key="area"]'), total=form.querySelector('[data-key="totalArea"]');
      if(area){area.hidden=isGarden;area.querySelector('input').required=!isGarden;if(isGarden)area.querySelector('input').value='';}
      if(total){total.hidden=!isGarden;total.querySelector('input').required=isGarden;if(!isGarden)total.querySelector('input').value='';}
      const building=form.querySelector('[data-key="buildingArea"]'); if(building){building.hidden=!['villa','garden'].includes(type);if(building.hidden)building.querySelector('input').value='';}
      if(deal==='rent'&&['presale','garden'].includes(type)){
        const sel=form.elements.propType;
        const invalid=sel.options[sel.selectedIndex];
        invalid.disabled=true;sel.value='';
      }
      if(deal!=='rent') Array.from(form.elements.propType.options).forEach(o=>o.disabled=false);
    };
    form.elements.dealType.addEventListener('change',update);form.elements.propType.addEventListener('change',update);
    ['municipalDistrict','municipalDistrictWanted'].forEach(key=>{if(form.elements[key])form.elements[key].addEventListener('change',update);});
    update();
    form.addEventListener('submit',submitIntake);
  }
  function formData(form){const out={};new FormData(form).forEach((v,k)=>{if(k!=='website'&&k!=='photos')out[k]=String(v).trim();});return out;}
  async function submitIntake(e){
    e.preventDefault();const form=e.currentTarget,mode=form.dataset.mode,msg=$('.intake-message',form),btn=$('button[type="submit"]',form);
    msg.className='intake-message';msg.textContent='';
    const data=formData(form);
    if(String(form.elements.website.value||'').trim())return;
    if(data.name.length<2){msg.classList.add('error');msg.textContent='نام را کامل وارد کنید.';return;}
    const phone=latin(data.phone).replace(/[\s\-()]/g,'');if(!/^(?:\+98|0098|98|0)?9\d{9}$/.test(phone)){msg.classList.add('error');msg.textContent='شماره موبایل معتبر نیست.';return;}data.phone=phone;
    const districtKey=mode==='property'?'municipalDistrict':'municipalDistrictWanted';
    const otherKey=mode==='property'?'municipalDistrictOther':'municipalDistrictOtherWanted';
    if(data[districtKey]==='غیره'&&!data[otherKey]){msg.classList.add('error');msg.textContent='نام منطقه را در بخش «غیره» وارد کنید.';return;}
    btn.disabled=true;btn.textContent='در حال ثبت…';
    try{
      const requestBody={kind:mode,data,website:form.elements.website.value||''};
      if(mode==='property'&&intakePhotos.length)requestBody.photos=intakePhotos.map(p=>p.data);
      const res=await fetch(API+'/api/site-intakes',{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json'},body:JSON.stringify(requestBody)});
      let body={};try{body=await res.json();}catch(_){}
      if(!res.ok)throw new Error(body.error||'ثبت درخواست انجام نشد.');
      form.reset();
      if(mode==='property'){intakePhotos=[];renderIntakePhotoPreviews();}
      msg.className='intake-message success';
      msg.textContent=mode==='property'?'ملک شما ثبت شد. برای بررسی و پیگیری با شما تماس می‌گیریم.':'درخواست شما ثبت شد؛ دفتر بر اساس مشخصات واردشده ملک‌های مناسب را بررسی می‌کند.';
      const updateEvent=new Event('change');form.elements.dealType.dispatchEvent(updateEvent);form.elements.propType.dispatchEvent(updateEvent);
    }catch(err){msg.className='intake-message error';msg.textContent=err.message||'ارسال انجام نشد؛ لطفاً دوباره تلاش کنید.';}
    finally{btn.disabled=false;btn.textContent=mode==='property'?'ثبت ملک':'ثبت درخواست ملک';}
  }
})();
