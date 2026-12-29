import { createClient } from '@supabase/supabase-js';
import * as XLSX from 'xlsx';
import './style.css';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
const app = document.querySelector('#app');
const money = n => new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(Number(n)||0)+' ₽';
const n = v => Number(v)||0;
const db = url && key ? createClient(url,key) : null;
const recoveryParams = new URLSearchParams(location.hash.replace(/^#/, ''));
const recoveryQuery = new URLSearchParams(location.search);
let user=null, profile=null, models=[], trims=[], rules=[], chosenModel='', chosenTrim='', result=null, recoveryMode=(recoveryParams.get('type')==='recovery' || recoveryQuery.get('type')==='recovery');

// Show a dedicated password form when Supabase processes a recovery link.
if (db) {
 db.auth.onAuthStateChange((event) => {
  if (event === 'PASSWORD_RECOVERY') {
   recoveryMode = true;
   setTimeout(boot, 0);
  }
 });
}

const esc = s => String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const msg = (s, bad=false) => { const el=document.querySelector('#msg'); if(el){el.textContent=s;el.className=bad?'error':'notice';} };
const field = (label,id,value=0,disabled=false) => `<label>${label}<input id="${id}" type="number" step="0.01" value="${esc(value)}" ${disabled?'disabled':''}></label>`;
const val = id => document.getElementById(id)?.value ?? '';

function frame(body, title='Калькулятор сделок') {
 app.innerHTML=`<header><div><b>${title}</b><small>${profile?esc(profile.full_name)+' · '+profile.role:''}</small></div>${user?'<button id="logout" class="light">Выйти</button>':''}</header><main>${body}</main><footer>Сохранённые сделки содержат снимок исходных параметров и результатов.</footer>`;
 document.querySelector('#logout')?.addEventListener('click',async()=>{await db.auth.signOut();location.reload();});
}
function login(){
 frame(`<section class="panel narrow"><h2>Вход в калькулятор</h2><label>Email<input id="email" type="email" autocomplete="username"></label><label>Пароль<input id="password" type="password" autocomplete="current-password"></label><button id="login">Войти</button><button id="forgot" class="light">Забыли пароль?</button><p id="msg"></p></section>`);
 document.querySelector('#login').onclick=async()=>{const {error}=await db.auth.signInWithPassword({email:val('email'),password:val('password')});if(error){msg(error.message,true);return;}await boot();};
 document.querySelector('#forgot').onclick=async()=>{const email=val('email').trim();if(!email){msg('Сначала укажи email учётной записи.',true);return;}const {error}=await db.auth.resetPasswordForEmail(email,{redirectTo:location.origin+'/reset-password'});if(error){msg(error.message,true);return;}msg('Письмо для восстановления отправлено. Открой ссылку из письма на этом устройстве.');};
}

function renderPasswordUpdate(){
 frame(`<section class="panel narrow"><h2>Установка нового пароля</h2><p>Придумайте новый пароль для своей учётной записи.</p><label>Новый пароль<input id="newPassword" type="password" autocomplete="new-password" minlength="8"></label><label>Повтори новый пароль<input id="confirmPassword" type="password" autocomplete="new-password" minlength="8"></label><button id="updatePassword">Сохранить новый пароль</button><p id="msg"></p></section>`, 'Калькулятор сделок · Новый пароль');
 document.querySelector('#updatePassword').onclick=async()=>{
  const password=val('newPassword'), confirm=val('confirmPassword');
  if(password.length<8){msg('Пароль должен содержать не менее 8 символов.',true);return;}
  if(password!==confirm){msg('Пароли не совпадают.',true);return;}
  const {error}=await db.auth.updateUser({password});
  if(error){msg(error.message,true);return;}
  recoveryMode=false;
  await db.auth.signOut({scope:'local'});
  user=null; profile=null;
  history.replaceState(null,document.title,'/');
  login();
  msg('Пароль изменён. Теперь войди с новым паролем.');
 };
}


// Edge Functions use the signed-in user's token; no privileged keys in browser code.
async function invokeStaffFunction(name, body){
 const {data:{session},error:sessionError}=await db.auth.getSession();
 if(sessionError||!session?.access_token||session.user.id!==user?.id){
  throw new Error('Сессия истекла. Выйдите и войдите снова.');
 }
 const {data,error}=await db.functions.invoke(name,{
  body,
  headers:{Authorization:'Bearer '+session.access_token}
 });
 if(error){
  let detail='';
  try {
   const payload=await error.context?.json();
   if(typeof payload?.error==='string')detail=payload.error;
   else if(typeof payload?.message==='string')detail=payload.message;
  } catch {}
  throw new Error(detail||error.message||'Ошибка связи с сервером.');
 }
 if(data?.success!==true){
  throw new Error(typeof data?.error==='string'?data.error:'Сервер не подтвердил выполнение операции.');
 }
 return data;
}

function renderMandatoryPasswordChange(){
 frame(`<section class="panel narrow"><h2>Первый вход</h2><p>Для начала работы замените временный пароль на собственный.</p>
 <form id="mandatoryPasswordForm">
 <label>Текущий временный пароль<input id="currentPassword" type="password" autocomplete="current-password" required></label>
 <label>Новый пароль<input id="newPassword" type="password" autocomplete="new-password" minlength="8" required></label>
 <label>Повторите новый пароль<input id="confirmPassword" type="password" autocomplete="new-password" minlength="8" required></label>
 <button id="changePasswordBtn" type="submit">Сохранить новый пароль</button>
 </form><p id="msg" role="status" aria-live="polite"></p></section>`, 'Калькулятор сделок · Первый вход');
 const form=document.querySelector('#mandatoryPasswordForm');
 const button=document.querySelector('#changePasswordBtn');
 form.onsubmit=async e=>{
  e.preventDefault();
  if(button.disabled)return;
  const current_password=val('currentPassword'), password=val('newPassword'), confirm=val('confirmPassword');
  if(!current_password){msg('Введите текущий пароль.',true);return;}
  if(password.length<8||new TextEncoder().encode(password).length>72){msg('Новый пароль: минимум 8 символов и не более 72 байт.',true);return;}
  if(password!==confirm){msg('Пароли не совпадают.',true);return;}
  if(password===current_password){msg('Новый пароль должен отличаться от временного.',true);return;}
  button.disabled=true;
  msg('Сохраняем новый пароль...');
  try{
   await invokeStaffFunction('change-password',{current_password,password});
   form.reset();
   const {error}=await db.auth.signOut({scope:'local'});
   if(error){
    msg('Пароль изменён. Нажмите «Выйти» и войдите с новым паролем.',false);
    return;
   }
   user=null;profile=null;recoveryMode=false;
   history.replaceState(null,document.title,'/');
   login();
   msg('Пароль изменён. Войдите с новым паролем.');
  }catch(error){
   if(form.isConnected)msg(error.message||'Не удалось сменить пароль.',true);
  }finally{button.disabled=false;}
 };
}

async function boot(){
 if(!db){frame('<section class="panel"><h2>Не настроено подключение</h2><p>Добавьте VITE_SUPABASE_URL и VITE_SUPABASE_ANON_KEY в переменные окружения Vercel.</p></section>');return;}
 const {data:{session}}=await db.auth.getSession();
 if(!session){user=null;profile=null;recoveryMode=false;login();return;}
 user=session.user;
 const {data:p,error:pe}=await db.from('profiles').select('full_name,role,active,must_change_password').eq('user_id',user.id).maybeSingle();
 if(pe||!p||!p.active){await db.auth.signOut();frame('<section class="panel"><h2>Нет доступа</h2><p>Учётная запись не активирована администратором.</p></section>');return;}
 profile=p;
 if(recoveryMode){renderPasswordUpdate();return;}
 if(p.must_change_password===true){renderMandatoryPasswordChange();return;}
 if(p.must_change_password!==false){frame('<section class="panel"><h2>Нет доступа</h2><p>Не удалось проверить статус пароля. Обратитесь к администратору.</p></section>');return;}
 await loadCatalog();
}
async function loadCatalog(){
 const [mr,tr,sr]=await Promise.all([
  db.from('vehicle_models').select('id,model_name,active').eq('active',true).order('model_name'),
  db.from('vehicle_trims').select('*').eq('active',true).order('trim_name'),
  db.from('support_rules').select('*').eq('active',true).order('rule_code')
 ]);
 if(mr.error||tr.error||sr.error){frame(`<section class="panel"><h2>Ошибка загрузки справочников</h2><p>${esc(mr.error?.message||tr.error?.message||sr.error?.message)}</p></section>`);return;}
 models=mr.data||[];trims=tr.data||[];rules=sr.data||[];
 if(!models.length||!trims.length){frame('<section class="panel"><h2>Справочник пуст</h2><p>Проверьте таблицы моделей и комплектаций.</p></section>');return;}
 chosenModel=models[0].id; chosenTrim=trims.find(t=>t.model_id===chosenModel)?.id||'';
 renderCalculator();
}
const discounts = [
 ['discount_ti','Скидка за ТИ'],
 ['discount_credit','Скидка за кредит'],
 ['discount_paid_option','Скидка за ДО'],
 ['discount_spk','Скидка от СПК']
];
function selectedTrim(){return trims.find(t=>t.id===chosenTrim)||trims.find(t=>t.model_id===chosenModel);}
function selectedRules(){return rules.filter(r=>r.trim_id===chosenTrim);}
function calc(){
 const t=selectedTrim(); if(!t)return;
 const d=discounts.reduce((s,[id])=>s+n(val(id)),0);
 const price=n(val('rrp'))-d;
 const J=price-n(val('cost'))+n(val('base_support'))-n(val('gift_option'));
 const O=n(val('paid_option'))*n(val('paid_margin'))/100;
 const K=n(val('kv'));
 const dmr=selectedRules().reduce((s,r)=>s?(s):s,0); // checkbox amounts are added below
 const dmrTotal=selectedRules().filter(r=>document.getElementById('rule_'+r.id)?.checked).reduce((s,r)=>s+n(r.amount),0);
 result={J,O,K,discount:d,price,paidOption:n(val('paid_option')),dmr:dmrTotal,JOK:J+O+K+dmrTotal};
 for(const [id,x] of Object.entries({j:J,o:O,k:K,discount:d,price:result.price,paid:result.paidOption,dmr:dmrTotal,jok:result.JOK}))document.getElementById(id).textContent=money(x);
}
function renderCalculator(){
 const t=selectedTrim(); if(!t){frame('<section class="panel">Для выбранной модели пока нет комплектаций.</section>');return;}
 const model=models.find(m=>m.id===chosenModel);
 const r=selectedRules();
 frame(`<div class="layout"><section class="panel">
 <h2>Параметры сделки</h2>
 <label>Модель<select id="model">${models.map(m=>`<option value="${m.id}" ${m.id===chosenModel?'selected':''}>${esc(m.model_name)}</option>`).join('')}</select></label>
 <label>Комплектация<select id="trim">${trims.filter(x=>x.model_id===chosenModel).map(x=>`<option value="${x.id}" ${x.id===chosenTrim?'selected':''}>${esc(x.trim_name)}</option>`).join('')}</select></label>
 <div class="fields">
 ${field('РРЦ, ₽','rrp',t.rrp,true)}
 ${field('Себестоимость, ₽','cost',t.cost,true)}
 ${field('Поддержка, ₽','base_support',t.base_support??0,true)}
 ${field('КВ, ₽','kv',t.kv)}
 ${field('Подарочный опцион, ₽','gift_option',t.gift_option)}
 ${field('Платный опцион, ₽','paid_option',t.paid_option)}
 ${field('Маржа платного опциона, %','paid_margin',t.paid_margin??0)}
 </div>
 <h3>Скидки продавца</h3><div class="fields">${discounts.map(([id,label])=>field(label,id,0)).join('')}</div>
 <h3>Поддержка ДМР</h3><p class="muted">Выбранные суммы увеличивают ЖОК и не изменяют цену автомобиля.</p>
 <div class="checks">${r.map(x=>`<label class="check"><input type="checkbox" id="rule_${x.id}"><span>${esc(x.rule_label)} — ${money(x.amount)}</span></label>`).join('')||'Правила ДМР для комплектации не настроены.'}</div>
 <h3>Клиент и сделка</h3><div class="fields">
 <label>Телефон клиента<input id="phone" type="tel" placeholder="+7..." required></label>
 <label>Имя клиента<input id="clientName" type="text"></label>
 <label>Комментарий<input id="comment" type="text"></label>
 <label>VIN<input id="vin" type="text"></label>
 </div>
 <div class="actions"><button id="save">Сохранить сделку</button><button id="xlsx" class="light">Выгрузить Excel</button><button id="print" class="light">Печать / PDF</button></div><p id="msg"></p>
 </section>
 <section class="panel result"><h2>Результат расчёта</h2><div class="hero"><small>ЖОК с поддержкой ДМР</small><strong id="jok">—</strong></div>
 <div class="stats"><div><small>Ж</small><b id="j">—</b></div><div><small>О</small><b id="o">—</b></div><div><small>КВ</small><b id="k">—</b></div><div><small>Скидки</small><b id="discount">—</b></div><div><small>Цена с подарком</small><b id="price">—</b></div><div><small>Платный опцион</small><b id="paid">—</b></div><div><small>Поддержка ДМР</small><b id="dmr">—</b></div></div>
 
 </section></div>
 ${profile.role==='admin'?'<section class="panel"><h2>Администрирование</h2><p>Редактирование цен, нормативов и сумм ДМР по каждой комплектации.</p><button id="admin">Открыть настройки</button><h3>Сотрудники</h3><button id="createSellerPanel" type="button">Создать продавца</button></section>':''}
 <section class="panel"><h2>История сделок</h2><label>Поиск по телефону клиента<input id="searchPhone" type="tel" placeholder="+7..."></label><button id="search">Найти сделки</button><div id="history"></div></section>`);
 document.querySelector('#model').onchange=e=>{chosenModel=e.target.value;chosenTrim=trims.find(x=>x.model_id===chosenModel)?.id||'';renderCalculator();};
 document.querySelector('#trim').onchange=e=>{chosenTrim=e.target.value;renderCalculator();};
 document.querySelectorAll('input[type=number],input[type=checkbox]').forEach(x=>x.addEventListener('input',calc));
 calc();
 document.querySelector('#save').onclick=saveDeal;
 document.querySelector('#xlsx').onclick=exportXlsx;
 document.querySelector('#print').onclick=()=>window.print();
 document.querySelector('#search').onclick=searchDeals;
 if(profile.role==='admin'){
  document.querySelector('#admin').onclick=adminPanel;
  document.querySelector('#createSellerPanel').onclick=renderCreateSeller;
 }
}

function renderCreateSeller(){
 if(profile?.role!=='admin'||profile.active!==true||profile.must_change_password!==false)return;
 frame(`<section class="panel narrow">
 <h2>Создание продавца</h2>
 <form id="createSellerForm">
 <label>Имя продавца<input id="sellerName" type="text" maxlength="120" autocomplete="off" required></label>
 <label>Email продавца<input id="sellerEmail" type="email" placeholder="seller@example.com" autocomplete="off" required></label>
 <button id="createSellerBtn" type="submit">Создать продавца</button>
 </form>
 <p id="msg" role="status" aria-live="polite"></p>
 <div id="sellerCredentials" hidden>
 <style>@media print { #sellerCredentials { display:none !important; } }</style>
 <h3>Данные для первого входа</h3>
 <label>Логин<input id="createdSellerEmail" type="text" readonly autocomplete="off"></label>
 <label>Временный пароль<input id="createdSellerPassword" type="text" readonly autocomplete="off" spellcheck="false"></label>
 <button id="copyCredentials" type="button" class="light">Скопировать данные для входа</button>
 <p>Передайте продавцу данные лично или по защищённому каналу. Письмо не отправляется. Пароль показывается только сейчас; при первом входе продавец должен его сменить.</p>
 <button id="clearCredentials" type="button" class="light">Скрыть данные</button>
 </div>
 <button id="back" type="button" class="light">Вернуться к калькулятору</button>
 </section>`, 'Калькулятор сделок · Сотрудники');
 const form=document.querySelector('#createSellerForm');
 const button=document.querySelector('#createSellerBtn');
 const back=document.querySelector('#back');
 const logout=document.querySelector('#logout');
 const credentials=document.querySelector('#sellerCredentials');
 const emailOut=document.querySelector('#createdSellerEmail');
 const passwordOut=document.querySelector('#createdSellerPassword');
 const clear=()=>{emailOut.value='';passwordOut.value='';credentials.hidden=true;};
 back.onclick=()=>{clear();renderCalculator();};
 document.querySelector('#clearCredentials').onclick=()=>{clear();msg('Данные для входа скрыты.');};
 document.querySelector('#copyCredentials').onclick=async()=>{
  try{
   await navigator.clipboard.writeText('Калькулятор: '+location.origin+'\nЛогин: '+emailOut.value+'\nВременный пароль: '+passwordOut.value);
   msg('Данные скопированы.');
  }catch{passwordOut.select();msg('Скопируйте логин и пароль вручную.',true);}
 };
 form.onsubmit=async e=>{
  e.preventDefault();
  if(button.disabled)return;
  if(!credentials.hidden){msg('Сначала передайте или скопируйте предыдущие данные и нажмите «Скрыть данные».',true);return;}
  const full_name=val('sellerName').trim(),email=val('sellerEmail').trim().toLowerCase();
  if(!full_name||full_name.length>120||!/^\S+@\S+\.\S+$/.test(email)){
   msg('Укажите имя и корректный email продавца.',true);return;
  }
  button.disabled=true;back.disabled=true;if(logout)logout.disabled=true;
  msg('Создаём учётную запись...');
  try{
   const data=await invokeStaffFunction('create-seller',{email,full_name});
   if(typeof data.temporary_password!=='string'||!data.temporary_password){
    throw new Error('Учётная запись могла быть создана, но временный пароль не получен. Не создавайте её повторно без проверки.');
   }
   if(!form.isConnected)return;
   emailOut.value=data.email||email;
   passwordOut.value=data.temporary_password;
   credentials.hidden=false;
   form.reset();
   msg('Продавец успешно создан.');
  }catch(error){
   if(form.isConnected)msg(error.message||'Не удалось создать продавца.',true);
  }finally{
   button.disabled=false;back.disabled=false;if(logout)logout.disabled=false;
  }
 };
}
async function saveDeal(){
 calc();const phone=val('phone').trim();if(!phone){msg('Укажи обязательный телефон клиента.',true);return;}
 const normalized=phone.replace(/\D/g,'');if(normalized.length<10){msg('Проверь номер телефона.',true);return;}
 const {data:client,error:ce}=await db.from('clients').upsert({phone_normalized:normalized,phone_display:phone,created_by:user.id},{onConflict:'phone_normalized'}).select().single();
 if(ce){msg(ce.message,true);return;}
 const t=selectedTrim(),m=models.find(x=>x.id===chosenModel);
 const chosen=selectedRules().filter(r=>document.getElementById('rule_'+r.id)?.checked).map(r=>({code:r.rule_code,label:r.rule_label,amount:n(r.amount)}));
 const inputs={rrp:n(val('rrp')),cost:n(val('cost')),base_support:n(val('base_support')),kv:n(val('kv')),gift_option:n(val('gift_option')),paid_option:n(val('paid_option')),paid_margin:n(val('paid_margin')),discounts:Object.fromEntries(discounts.map(([id,label])=>[id,{label,amount:n(val(id))}])),support_rules:chosen};
 const {error}=await db.from('deals').insert({created_by:user.id,seller_name_snapshot:profile.full_name,client_id:client.id,client_phone_snapshot:phone,client_name:val('clientName'),comment:val('comment'),vin:val('vin'),model_name_snapshot:m.model_name,trim_name_snapshot:t.trim_name,trim_id:t.id,selected_support:chosen,inputs,results:result,formula_version:'2.0'});
 if(error){msg(error.message,true);return;}msg('Сделка сохранена.');
}
async function searchDeals(){
 const phone=val('searchPhone').replace(/\D/g,'');if(phone.length<10){msg('Введи полный номер телефона для поиска.',true);return;}
 const {data,error}=await db.from('deals').select('created_at,seller_name_snapshot,model_name_snapshot,trim_name_snapshot,results,client_phone_snapshot').eq('client_phone_snapshot',val('searchPhone').trim()).order('created_at',{ascending:false});
 if(error){document.querySelector('#history').textContent=error.message;return;}
 document.querySelector('#history').innerHTML=(data||[]).map(d=>`<div class="historyrow"><b>${esc(d.model_name_snapshot)} — ${esc(d.trim_name_snapshot)}</b><span>${new Date(d.created_at).toLocaleString('ru-RU')} · ${esc(d.seller_name_snapshot)} · ЖОК ${money(d.results?.JOK)}</span></div>`).join('')||'Сделок по этому номеру нет.';
}
function exportXlsx(){
 calc();
 const t=selectedTrim(), m=models.find(x=>x.id===chosenModel);
 const chosen=selectedRules().filter(r=>document.getElementById('rule_'+r.id)?.checked);
 const rows=[
  ['Показатель','Значение'],
  ['Клиент',val('clientName')],
  ['Телефон',val('phone')],
  ['Продавец',profile.full_name],
  ['Модель',m?.model_name||''],
  ['Комплектация',t?.trim_name||''],
  ['Ж',result.J],['О',result.O],['КВ',result.K],
  ['Скидки продавца',result.discount],['Поддержка ДМР',result.dmr],
  ['ЖОК',result.JOK],['Цена с подарком',result.price],
  ['Платный опцион',result.paidOption],
  ['Комментарий',val('comment')],['VIN',val('vin')],
  ...chosen.map(r=>[r.rule_label,n(r.amount)])
 ];
 const ws=XLSX.utils.aoa_to_sheet(rows);
 ws['!cols']=[{wch:28},{wch:32}];
 const wb=XLSX.utils.book_new();
 XLSX.utils.book_append_sheet(wb,ws,'Сделка');
 XLSX.writeFile(wb,'deal.xlsx');
}
async function adminPanel(){
 const t=selectedTrim();
 frame(`<section class="panel"><h2>Настройки комплектации</h2><label>Модель<select id="am">${models.map(m=>`<option value="${m.id}" ${m.id===chosenModel?'selected':''}>${esc(m.model_name)}</option>`).join('')}</select></label><label>Комплектация<select id="at">${trims.filter(x=>x.model_id===chosenModel).map(x=>`<option value="${x.id}" ${x.id===chosenTrim?'selected':''}>${esc(x.trim_name)}</option>`).join('')}</select></label><div id="adminFields"></div><button id="saveAdmin">Сохранить параметры</button><button id="back" class="light">Назад</button><p id="msg"></p></section>`);
 const fill=()=>{
  chosenModel=val('am');chosenTrim=val('at');const x=selectedTrim();const rr=selectedRules();
  document.querySelector('#adminFields').innerHTML=`<div class="fields">
  ${field('РРЦ','a_rrp',x.rrp)}${field('Себестоимость','a_cost',x.cost)}
  </div><h3>Суммы поддержки ДМР</h3><div class="fields">${rr.map(r=>field(r.rule_label,'rule_'+r.id,r.amount)).join('')}</div>`
 };
 document.querySelector('#am').onchange=()=>{chosenModel=val('am');const first=trims.find(x=>x.model_id===chosenModel);chosenTrim=first?.id||'';document.querySelector('#at').innerHTML=trims.filter(x=>x.model_id===chosenModel).map(x=>`<option value="${x.id}">${esc(x.trim_name)}</option>`).join('');fill();};
 document.querySelector('#at').onchange=()=>{chosenTrim=val('at');fill();};
 document.querySelector('#back').onclick=renderCalculator;fill();
 document.querySelector('#saveAdmin').onclick=async()=>{
  const patch={rrp:n(val('a_rrp')),cost:n(val('a_cost'))};
  const {error}=await db.from('vehicle_trims').update(patch).eq('id',chosenTrim);if(error){msg(error.message,true);return;}
  for(const r of selectedRules()){const amount=n(val('rule_'+r.id));const {error:e}=await db.from('support_rules').update({amount}).eq('id',r.id);if(e){msg(e.message,true);return;}r.amount=amount;}
  Object.assign(selectedTrim(),patch);msg('Параметры комплектации сохранены.');
 };
}
boot();
