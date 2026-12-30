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
const field = (label,id,value=0,disabled=false) => `<label>${esc(label)}<input id="${esc(id)}" type="number" step="0.01" value="${esc(value)}" ${disabled?'readonly':''}></label>`;
const val = id => document.getElementById(id)?.value ?? '';

function frame(body, title='Калькулятор сделок', workspace=false) {
 const roleLabel=profile?.role==='admin'?'Администратор':'Продавец';
 app.innerHTML=`<header class="topbar"><div><div class="brand">JETOUR</div><small>${esc(title)}</small></div><div class="account">${profile?`<div><b>${esc(profile.full_name)}</b><small>${roleLabel}</small></div>`:''}${user?'<button id="logout" class="light">Выйти</button>':''}</div></header>${workspace?`<nav class="tabs" aria-label="Разделы">${[['calculator','Калькулятор'],['contract','Контракт'],['history','История'],...(profile.role==='admin'?[['staff','Сотрудники'],['settings','Настройки']]:[])].map(([key,title])=>`<button type="button" data-tab="${key}" aria-pressed="false">${title}</button>`).join('')}</nav>`:''}<main>${body}</main><div id="printArea" hidden></div>`;
 document.querySelector('#logout')?.addEventListener('click',async()=>{await db.auth.signOut({scope:'local'});location.reload();});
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
const discounts=[
 ['discount_ti','Скидка за ТИ'],['discount_credit','Скидка за кредит'],
 ['discount_paid_option','Скидка за ДО'],['discount_spk','Скидка от СПК']
];
const contractStatuses=['Черновик','Контракт подписан','Ожидает выдачи','Автомобиль выдан','Расторгнут'];
const sources=['Пешеход','Сервис','Звонок','Рекомендация'];
const byId=id=>document.getElementById(id);
const setText=(id,text)=>{const el=byId(id);if(el)el.textContent=text;};
const status=(id,text,bad=false)=>{const el=byId(id);if(el){el.textContent=text;el.className=bad?'error':'notice';}};
const checked=id=>!!byId(id)?.checked;
const choose=items=>items.map(x=>`<option value="${esc(x)}">${esc(x)}</option>`).join('');
const textField=(label,id,type='text',extra='')=>`<label>${esc(label)}<input id="${id}" type="${type}" ${extra}></label>`;
const dateText=v=>v&&/^\d{4}-\d{2}-\d{2}$/.test(v)?v.split('-').reverse().join('.'):v||'—';
const ts=v=>{const d=new Date(v);return Number.isNaN(d.getTime())?'—':d.toLocaleString('ru-RU');};
const normalizePhone=value=>{
 let digits=String(value??'').replace(/\D/g,'');
 if(digits.length===10)digits='7'+digits;
 else if(digits.length===11&&digits.startsWith('8'))digits='7'+digits.slice(1);
 return /^\d{11,15}$/.test(digits)?digits:'';
};
const moneyOrDash=value=>value===undefined||value===null||value===''||!Number.isFinite(Number(value))?'—':money(value);
const textOrDash=value=>value===undefined||value===null||value===''?'—':String(value);
function selectedTrim(){return trims.find(t=>t.id===chosenTrim&&t.model_id===chosenModel);}
function selectedModel(){return models.find(m=>m.id===chosenModel);}
function selectedRules(trimId=chosenTrim){return rules.filter(r=>r.trim_id===trimId);}
function optionsModels(id){return models.map(m=>`<option value="${esc(m.id)}" ${m.id===id?'selected':''}>${esc(m.model_name)}</option>`).join('');}
function optionsTrims(modelId,id){return trims.filter(t=>t.model_id===modelId).map(t=>`<option value="${esc(t.id)}" ${t.id===id?'selected':''}>${esc(t.trim_name)}</option>`).join('');}
let activeTab='calculator',historyRows=[],historyPhone='',historyRequest=0,historyHasMore=false,staffBusy=false,saveBusy=false,settingsBusy=false,draftRevision=0,lastSavedRevision=-1;
function calc(){
 const t=selectedTrim(); if(!t){result=null;return null;}
 const d=discounts.reduce((s,[id])=>s+n(val(id)),0);
 const price=n(t.rrp)-d;
 const J=price-n(t.cost)+n(t.base_support??0)-n(val('gift_option'));
 const O=n(val('paid_option'))*n(val('paid_margin'))/100;
 const K=n(val('kv'));
 const dmrTotal=selectedRules().filter(r=>checked('rule_'+r.id)).reduce((s,r)=>s+n(r.amount),0);
 result={J,O,K,discount:d,price,paidOption:n(val('paid_option')),dmr:dmrTotal,JOK:J+O+K+dmrTotal};
 for(const [id,x] of Object.entries({j:J,o:O,k:K,discount:d,price,paid:result.paidOption,dmr:dmrTotal,jok:result.JOK,contractPrice:price,contractJok:result.JOK,contractJ:J,contractO:O,contractK:K}))setText(id,money(x));
 const total=J+O+K+dmrTotal;
 setText('percent',price?new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(100*total/price)+'%':'—');
 const components=[J,O,K,dmrTotal].map(v=>Math.max(0,v)),sum=components.reduce((a,b)=>a+b,0);
 document.querySelectorAll('#incomeBar i').forEach((el,i)=>el.style.width=(sum?components[i]/sum*100:0)+'%');
 return result;
}
const calculatorTemplate=()=>`<section class="view" id="view-calculator">
 <h1>Новый расчёт сделки</h1>
 <div class="calculator-layout"><div>
 <section class="panel"><h2>Автомобиль</h2><div class="fields">
 <label>Модель<select id="model">${optionsModels(chosenModel)}</select></label>
 <label>Комплектация<select id="trim">${optionsTrims(chosenModel,chosenTrim)}</select></label></div>
 <div class="fields" id="vehicleFields"></div></section>
 <section class="panel"><h2>Скидки продавца</h2><div class="fields" id="discountFields"></div></section>
 <section class="panel"><h2>Дополнительные параметры</h2><div class="fields" id="optionFields"></div></section>
 <section class="panel"><h2>Поддержка ДМР</h2><div id="ruleFields" class="checks"></div></section>
 </div><aside>
 <section class="hero"><small>Итоговая доходность · ЖОК</small><strong id="jok">—</strong><div class="metric"><span>Цена с подарком</span><b id="price">—</b></div></section>
 <section class="panel"><h2>Структура доходности</h2><div id="incomeBar" class="income-bar" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
 <div class="metric"><span><i class="dot dot-j"></i>Ж</span><b id="j">—</b></div>
 <div class="metric"><span><i class="dot dot-o"></i>О</span><b id="o">—</b></div>
 <div class="metric"><span><i class="dot dot-k"></i>КВ</span><b id="k">—</b></div>
 <div class="metric"><span><i class="dot dot-dmr"></i>ДМР</span><b id="dmr">—</b></div>
 <div class="metric"><span>Скидки продавца</span><b id="discount">—</b></div><div class="metric"><span>Платный опцион</span><b id="paid">—</b></div>
 <div class="metric"><span>Доходность от цены</span><b class="accent" id="percent">—</b></div></section>
 <section class="panel"><h2>Контракт</h2><button class="full" data-go="contract">Заполнить контракт</button><div class="actions"><button id="xlsx" class="light">Excel</button><button id="printCalc" class="light">Расчёт / PDF</button></div><button id="printContract" class="light full">Печатная форма контракта</button><p id="calcMsg" class="notice" role="status"></p></section>
 </aside></div></section>`;
function contractTemplate(){return `<section class="view" id="view-contract" hidden>
 <div class="contract-layout">
 <div class="contract-column contract-client"><section class="panel"><h2>Информация о сделке</h2><div class="fields compact">
 <label class="wide">ФИО клиента<input id="clientName" type="text" autocomplete="off"></label>${textField('Телефон клиента','phone','tel','placeholder="+7..." required autocomplete="off"')}${textField('VIN','vin','text','maxlength="17" autocomplete="off"')}
 <label>Модель<textarea id="contractModel" readonly rows="2"></textarea></label><label>Комплектация<textarea id="contractTrim" readonly rows="2"></textarea></label>
 <label>Источник клиента<select id="source"><option value="">Не выбран</option>${choose(sources)}</select></label>
 <label>Тип клиента<select id="clientType"><option value="person">Физическое лицо</option><option value="company">Юридическое лицо</option></select></label>
 <label class="wide" id="companyField" hidden>Наименование юридического лица<input id="companyName"></label>
 <label>Дней на складе<input id="stockDays" type="number" min="0" step="1"></label>
 <label class="wide">Статус<select id="contractStatus">${choose(contractStatuses)}</select></label>
 <label class="wide">Комментарий<input id="comment" type="text"></label></div></section>
 <section class="panel"><h2>Выдача автомобиля</h2>${textField('Дата выдачи нового автомобиля','deliveryDate','date')}</section></div>
 <div class="contract-column contract-center"><section class="panel"><div class="panel-heading"><h2>Трейд-ин</h2><label class="check"><input id="tradeEnabled" type="checkbox"> Да</label></div>
 <div class="fields compact" id="tradeFields" hidden><label class="wide">Марка и модель<input id="tradeModel"></label>${textField('Дата сдачи','tradeDate','date')}${textField('Цена авто в ТИ, ₽','tradePrice','number','min="0" step="0.01"')}</div></section>
 <section class="panel"><div class="panel-heading"><h2>Кредит</h2><label class="check"><input id="creditEnabled" type="checkbox"> Да</label></div>
 <div class="fields compact" id="creditFields" hidden>${textField('Банк','creditBank')}${textField('Дата подписания','creditDate','date')}${textField('Первоначальный взнос, ₽','creditDown','number','min="0" step="0.01"')}${textField('Сумма кредита, ₽','creditAmount','number','min="0" step="0.01"')}</div></section>
 <aside class="contract-summary"><section class="hero contract-hero"><small>Цена автомобиля с подарком</small><strong id="contractPrice">—</strong>
 <div class="metric total"><span>ЖОК</span><b id="contractJok">—</b></div><div class="metric"><span>Ж</span><b id="contractJ">—</b></div><div class="metric"><span>О</span><b id="contractO">—</b></div><div class="metric"><span>КВ</span><b id="contractK">—</b></div></section>
 <button id="saveDeal" class="full">Сохранить сделку</button><button class="light full" data-go="calculator">К расчёту</button><p id="contractMsg" role="status" class="notice"></p></aside></div>
 <div class="contract-column contract-equipment"><section class="panel"><h2>Список ДО (подарок)</h2><div class="equipment-head"><span>Наименование</span><span>Кол-во</span><span></span></div><div id="equipmentRows"></div><button class="light full" id="addEquipment">+ Добавить позицию</button></section></div>
 </div></section>`;}
function historyTemplate(){return `<section class="view" id="view-history" hidden><h1>История сделок</h1>
 <section class="panel"><form id="historyForm" class="search-form"><label>Номер телефона клиента<input id="searchPhone" placeholder="+7..." type="tel" required autocomplete="off"></label><button type="submit" id="searchBtn">Найти сделки</button></form>
 <p id="historyMsg" role="status" class="notice"></p><div id="historyRows"></div><button id="historyMore" class="light" hidden>Загрузить ещё</button></section><div id="historyDetail" hidden></div></section>`;}
function staffTemplate(){return `<section class="view" id="view-staff" hidden><h1>Сотрудники</h1><div class="two-col"><section class="panel"><h2>Создание продавца</h2><form id="createSellerForm">
 <label>Имя продавца<input id="sellerName" type="text" maxlength="120" required autocomplete="off"></label><label>Email продавца<input id="sellerEmail" type="email" placeholder="seller@example.com" required autocomplete="off"></label><button id="createSellerBtn" type="submit">Создать продавца</button></form>
 <p id="staffMsg" role="status" class="notice"></p><div id="sellerCredentials" hidden><h3>Данные для первого входа</h3><label>Логин<input id="createdSellerEmail" readonly autocomplete="off"></label><label>Временный пароль<input id="createdSellerPassword" readonly autocomplete="off" spellcheck="false"></label><button id="copyCredentials" class="light">Скопировать данные для входа</button><p class="muted">Передайте данные лично или по защищённому каналу. Письмо не отправляется. При первом входе продавец должен сменить пароль.</p><button id="clearCredentials" class="light">Скрыть данные</button></div></section>
 <section class="panel"><h2>Учётные записи</h2><div id="staffList" class="muted">Загрузка...</div></section></div></section>`;}
function settingsTemplate(){return `<section class="view" id="view-settings" hidden><h1>Настройки нормативов</h1><section class="panel"><div class="fields"><label>Модель<select id="am">${optionsModels(chosenModel)}</select></label><label>Комплектация<select id="at">${optionsTrims(chosenModel,chosenTrim)}</select></label></div><div id="adminFields"></div><button id="saveAdmin">Сохранить параметры</button><p id="adminMsg" class="notice" role="status"></p></section></section>`;}
function renderCalculator(){
 if(!selectedTrim()){
  const first=trims.find(t=>models.some(m=>m.id===t.model_id));
  if(!first){frame('<section class="panel">Нет доступных комплектаций.</section>');return;}
  chosenModel=first.model_id;chosenTrim=first.id;
 }
 activeTab='calculator';historyRows=[];historyPhone='';historyHasMore=false;draftRevision=0;lastSavedRevision=-1;
 frame(calculatorTemplate()+contractTemplate()+historyTemplate()+(profile.role==='admin'?staffTemplate()+settingsTemplate():''),'Калькулятор сделок',true);
 document.querySelectorAll('[data-tab],[data-go]').forEach(b=>b.onclick=()=>showTab(b.dataset.tab||b.dataset.go));
 byId('model').onchange=()=>{
  chosenModel=val('model');chosenTrim=trims.find(x=>x.model_id===chosenModel)?.id||'';
  byId('trim').innerHTML=optionsTrims(chosenModel,chosenTrim);renderVehicleFields(true);
 };
 byId('trim').onchange=()=>{chosenTrim=val('trim');renderVehicleFields(true);};
 byId('view-calculator').addEventListener('input',e=>{if(e.target.matches('input:not([readonly])')){markDraft();calc();}});
 byId('view-contract').addEventListener('input',markDraft);
 byId('tradeEnabled').onchange=()=>{byId('tradeFields').hidden=!checked('tradeEnabled');};
 byId('creditEnabled').onchange=()=>{byId('creditFields').hidden=!checked('creditEnabled');};
 byId('clientType').onchange=()=>{byId('companyField').hidden=val('clientType')!=='company';};
 byId('addEquipment').onclick=()=>addEquipment(true);
 byId('saveDeal').onclick=saveDeal;
 byId('xlsx').onclick=()=>{const d=currentSnapshot();if(d)exportXlsx(d);};
 byId('printCalc').onclick=()=>{const d=currentSnapshot();if(d)printSnapshot(d,false);};
 byId('printContract').onclick=()=>{const d=currentSnapshot();if(d)printSnapshot(d,true);};
 byId('historyForm').onsubmit=e=>{e.preventDefault();searchDeals(false);};
 byId('historyMore').onclick=()=>searchDeals(true);
 byId('historyRows').onclick=e=>{const b=e.target.closest('[data-history-id]');if(b){const d=historyRows.find(x=>x.id===b.dataset.historyId);if(d)showHistoricDeal(d);}};
 if(profile.role==='admin'){bindStaff();bindSettings();}
 addEquipment(false);
 renderVehicleFields(true);
 showTab('calculator');
}
function markDraft(){draftRevision++;const b=byId('saveDeal');if(b&&!saveBusy){b.disabled=false;const el=byId('contractMsg');if(el?.textContent==='Сделка сохранена.')el.textContent='';}}
function showTab(tab){
 if(!['calculator','contract','history','staff','settings'].includes(tab))return;
 if(['staff','settings'].includes(tab)&&profile?.role!=='admin')return;
 if(staffBusy&&tab!==activeTab)return;
 // Never silently hide a just-generated password.
 if(activeTab==='staff'&&tab!=='staff'&&byId('sellerCredentials')&&!byId('sellerCredentials').hidden){
  status('staffMsg','Скопируйте данные и нажмите «Скрыть данные» перед переходом.',true);return;
 }
 activeTab=tab;
 document.querySelectorAll('.view').forEach(el=>el.hidden=el.id!=='view-'+tab);
 document.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tab===tab)));
 if(tab==='contract'){syncVehicle();calc();}
 if(tab==='staff')loadStaff();
 if(tab==='settings'&&!settingsBusy){/* Settings selection is independent of the draft. */}
}
function syncVehicle(){if(byId('contractModel'))byId('contractModel').value=selectedModel()?.model_name||'';if(byId('contractTrim'))byId('contractTrim').value=selectedTrim()?.trim_name||'';}
function renderVehicleFields(reset){
 const t=selectedTrim(),oldRuleSelection=new Set(selectedRules().filter(r=>checked('rule_'+r.id)).map(r=>r.id));
 const savedOptions=Object.fromEntries(['kv','gift_option','paid_option','paid_margin'].map(k=>[k,val(k)]));
 const savedDiscounts=Object.fromEntries(discounts.map(([id])=>[id,val(id)]));
 if(!t){
  byId('vehicleFields').innerHTML='<p class="notice wide">Для модели нет комплектаций.</p>';
  byId('discountFields').innerHTML='';byId('optionFields').innerHTML='';byId('ruleFields').innerHTML='';result=null;
  ['j','o','k','discount','price','paid','dmr','jok','contractPrice','contractJok','contractJ','contractO','contractK','percent'].forEach(id=>setText(id,'—'));
  syncVehicle();markDraft();byId('saveDeal').disabled=true;return;
 }
 byId('vehicleFields').innerHTML=field('РРЦ, ₽','rrp',t.rrp,true)+field('Себестоимость, ₽','cost',t.cost,true)+field('Поддержка, ₽','base_support',t.base_support??0,true);
 byId('discountFields').innerHTML=discounts.map(([id,label])=>field(label,id,reset?0:savedDiscounts[id])).join('');
 byId('optionFields').innerHTML=[['КВ, ₽','kv'],['Подарочный опцион, ₽','gift_option'],['Платный опцион, ₽','paid_option'],['Маржа платного опциона, %','paid_margin']].map(([label,id])=>field(label,id,reset?t[id]??0:savedOptions[id])).join('');
 byId('ruleFields').innerHTML=selectedRules().map(r=>`<label class="check"><input type="checkbox" id="rule_${esc(r.id)}" ${!reset&&oldRuleSelection.has(r.id)?'checked':''}><span>${esc(r.rule_label)}</span><b>${money(r.amount)}</b></label>`).join('')||'<span class="muted">Для комплектации нет правил ДМР.</span>';
 syncVehicle();markDraft();calc();
}
function addEquipment(focus){
 const row=document.createElement('div');row.className='equipment-row';
 row.innerHTML='<textarea rows="1" class="equipment-name" aria-label="Наименование подарочного оборудования" placeholder="Наименование"></textarea><input class="equipment-qty" aria-label="Количество" type="number" min="1" step="1" value="1"><button type="button" class="light remove-equipment" aria-label="Удалить позицию">×</button>';
 row.querySelector('button').onclick=()=>{row.remove();markDraft();};
 const area=row.querySelector('textarea');area.addEventListener('input',()=>{area.style.height='auto';area.style.height=Math.max(32,area.scrollHeight)+'px';});
 byId('equipmentRows').append(row);
 if(focus){markDraft();area.focus();}
}
function contractData(){
 const trade=checked('tradeEnabled'),credit=checked('creditEnabled');
 const numeric=id=>val(id)===''?null:n(val(id));
 return {version:1,source:val('source'),client_type:val('clientType'),company_name:val('clientType')==='company'?val('companyName').trim():'',stock_days:numeric('stockDays'),status:val('contractStatus'),delivery_date:val('deliveryDate'),
  trade_in:{enabled:trade,model:trade?val('tradeModel').trim():'',date:trade?val('tradeDate'):'',price:trade?numeric('tradePrice'):null},
  credit:{enabled:credit,bank:credit?val('creditBank').trim():'',sign_date:credit?val('creditDate'):'',down_payment:credit?numeric('creditDown'):null,amount:credit?numeric('creditAmount'):null},
  equipment:Array.from(document.querySelectorAll('.equipment-row')).map(row=>({name:row.querySelector('.equipment-name').value.trim(),quantity:n(row.querySelector('.equipment-qty').value)})).filter(item=>item.name)};
}
function currentSnapshot(){
 const t=selectedTrim(),m=selectedModel(),r=calc();
 if(!t||!m||!r){status('calcMsg','Выберите комплектацию.',true);status('contractMsg','Выберите комплектацию.',true);return null;}
 const allRules=selectedRules().map(rule=>({code:rule.rule_code,label:rule.rule_label,amount:n(rule.amount),selected:checked('rule_'+rule.id)}));
 const chosen=allRules.filter(x=>x.selected).map(({code,label,amount})=>({code,label,amount}));
 return {created_by:user.id,seller_name_snapshot:profile.full_name,client_phone_snapshot:val('phone').trim(),client_name:val('clientName').trim(),comment:val('comment'),vin:val('vin').trim(),model_name_snapshot:m.model_name,trim_name_snapshot:t.trim_name,trim_id:t.id,selected_support:chosen,
 inputs:{rrp:n(t.rrp),cost:n(t.cost),base_support:n(t.base_support??0),kv:n(val('kv')),gift_option:n(val('gift_option')),paid_option:n(val('paid_option')),paid_margin:n(val('paid_margin')),
 discounts:Object.fromEntries(discounts.map(([id,label])=>[id,{label,amount:n(val(id))}])),support_rules:chosen,all_support_rules:allRules,contract:contractData()},results:{...r},formula_version:'2.0'};
}
async function saveDeal(){
 if(saveBusy||lastSavedRevision===draftRevision)return;
 const normalized=normalizePhone(val('phone'));
 if(!normalized){status('contractMsg','Укажите полный номер телефона клиента.',true);byId('phone').focus();return;}
 // Validate only currently visible contract fields, so switched-off trade/credit fields cannot block saving.
 const invalid=Array.from(byId('view-contract').querySelectorAll('input,textarea,select')).find(e=>!e.closest('[hidden]')&&!e.checkValidity());
 if(invalid){invalid.reportValidity();return;}
 const snapshot=currentSnapshot();if(!snapshot)return;
 if(snapshot.inputs.contract.equipment.some(x=>!Number.isInteger(x.quantity)||x.quantity<1)){status('contractMsg','Укажите целое количество подарочного оборудования больше нуля.',true);return;}
 const revision=draftRevision,button=byId('saveDeal');saveBusy=true;button.disabled=true;status('contractMsg','Сохраняем сделку...');
 try{
  // Server-side lookup preserves existing client rows and handles legacy phone formats.
  const {data:clientId,error:clientError}=await db.rpc('get_or_create_deal_client_v3',{p_display:snapshot.client_phone_snapshot});
  if(clientError||!clientId)throw clientError||new Error('Не удалось получить запись клиента.');
  const {error:dealError}=await db.from('deals').insert({...snapshot,client_id:clientId});
  if(dealError)throw dealError;
  lastSavedRevision=revision;
  status('contractMsg',revision===draftRevision?'Сделка сохранена.':'Предыдущий вариант сохранён. Текущие изменения ещё не сохранены.');
  byId('searchPhone').value=snapshot.client_phone_snapshot;
  if(activeTab==='history')await searchDeals(false);
 }catch(e){status('contractMsg',e.message||'Не удалось сохранить сделку.',true);}
 finally{saveBusy=false;button.disabled=lastSavedRevision===draftRevision||!selectedTrim();}
}
const historyPageSize=50;
async function searchDeals(more=false){
 const normalized=normalizePhone(val('searchPhone'));
 if(!normalized){status('historyMsg','Введите полный номер телефона клиента.',true);return;}
 if(more&&normalized!==historyPhone){more=false;}
 const token=++historyRequest;
 if(!more){historyRows=[];historyPhone=normalized;byId('historyDetail').hidden=true;byId('historyRows').innerHTML='';}
 byId('searchBtn').disabled=true;byId('historyMore').hidden=true;
 status('historyMsg','Ищем сохранённые расчёты...');
 try{
  const {data,error}=await db.rpc('search_client_deals_v3',{p_phone:normalized,p_offset:more?historyRows.length:0,p_limit:historyPageSize});
  if(token!==historyRequest)return;
  if(error)throw error;
  const page=Array.isArray(data)?data:[];
  historyRows=historyRows.concat(page.filter(d=>!historyRows.some(x=>x.id===d.id)));
  historyHasMore=page.length===historyPageSize;
  status('historyMsg',historyRows.length?'Найдено расчётов: '+historyRows.length+(historyHasMore?' (показаны не все)':''):'Сделок по этому номеру нет.');
  byId('historyRows').innerHTML=historyRows.map(d=>`<div class="history-record"><div><strong>${esc(d.model_name_snapshot)} — ${esc(d.trim_name_snapshot)}</strong><small>${esc(ts(d.created_at))} · ${esc(d.seller_name_snapshot)} · ${esc(d.client_name||'Клиент')}</small></div><div><span class="pill">${esc(d.inputs?.contract?.status||'Расчёт')}</span><div class="history-price"><b>${moneyOrDash(d.results?.price)}</b><small>ЖОК ${moneyOrDash(d.results?.JOK)}</small></div></div><button class="light" type="button" aria-pressed="false" data-history-id="${esc(d.id)}">Открыть расчёт</button></div>`).join('');
  byId('historyMore').hidden=!historyHasMore;
  if(historyRows.length&&!more)showHistoricDeal(historyRows[0]);
 }catch(e){if(token===historyRequest)status('historyMsg',e.message||'Ошибка поиска.',true);}
 finally{if(token===historyRequest)byId('searchBtn').disabled=false;}
}
const metric=(label,value)=>`<div class="metric"><span>${esc(label)}</span><b>${esc(textOrDash(value))}</b></div>`;
const currencyMetric=(label,value)=>metric(label,moneyOrDash(value));
function storedRules(d){
 const i=d.inputs||{};
 if(Array.isArray(i.all_support_rules))return i.all_support_rules.map(r=>({label:r.label,amount:r.amount,selected:r.selected===true,known:true}));
 const selected=Array.isArray(i.support_rules)?i.support_rules:Array.isArray(d.selected_support)?d.selected_support:[];
 return selected.map(r=>({label:r.label??r.rule_label??r.code,amount:r.amount,selected:true,known:false}));
}
function calcRows(d){
 const i=d.inputs||{},r=d.results||{};
 return [['РРЦ',i.rrp],['Себестоимость',i.cost],['Поддержка',i.base_support],...discounts.map(([id,label])=>[label,i.discounts?.[id]?.amount]),['Сумма скидок',r.discount],['КВ',i.kv],['Подарочный опцион',i.gift_option],['Платный опцион',i.paid_option],['Маржа платного опциона, %',i.paid_margin],['ДМР',r.dmr],['Цена с подарком',r.price],['Ж',r.J],['О',r.O],['КВ (результат)',r.K],['ЖОК',r.JOK]];
}
function contractRows(d){
 const c=d.inputs?.contract,t=c?.trade_in,k=c?.credit;
 return [
 ['ФИО клиента',d.client_name],['Телефон',d.client_phone_snapshot],['Модель',d.model_name_snapshot],['Комплектация',d.trim_name_snapshot],['VIN',d.vin],['Продавец',d.seller_name_snapshot],
 ['Источник клиента',c?.source],['Тип клиента',c?c.client_type==='company'?'Юридическое лицо':'Физическое лицо':null],
 ...(c?.client_type==='company'?[['Наименование юридического лица',c.company_name]]:[]),
 ['Дней на складе',c?.stock_days],['Статус',c?.status],['Цена с подарком',d.results?.price==null?'—':money(d.results.price)],
 ['Трейд-ин',t?t.enabled?'Да':'Нет':null],...(t?.enabled?[['Марка и модель ТИ',t.model],['Дата сдачи',dateText(t.date)],['Цена авто в ТИ',moneyOrDash(t.price)]]:[]),
 ['Кредит',k?k.enabled?'Да':'Нет':null],...(k?.enabled?[['Банк',k.bank],['Дата подписания',dateText(k.sign_date)],['Первоначальный взнос',moneyOrDash(k.down_payment)],['Сумма кредита',moneyOrDash(k.amount)]]:[]),
 ['Дата выдачи',c?dateText(c.delivery_date):null],['Комментарий',d.comment]
 ];
}
function equipmentTable(d){
 const items=d.inputs?.contract?.equipment;
 return Array.isArray(items)&&items.length?`<table class="data-table"><thead><tr><th>Наименование</th><th>Кол-во</th></tr></thead><tbody>${items.map(x=>`<tr><td>${esc(x.name)}</td><td>${esc(x.quantity)}</td></tr>`).join('')}</tbody></table>`:'<div class="muted">Нет сохранённых позиций.</div>';
}
function contractDetails(d){
 return `<div class="contract-details"><div>${contractRows(d).map(([label,v])=>metric(label,v)).join('')}</div><div><h3>Список ДО (подарок)</h3>${equipmentTable(d)}</div></div>`;
}
function showHistoricDeal(d){
 document.querySelectorAll('[data-history-id]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.historyId===d.id)));
 const i=d.inputs||{},r=d.results||{},savedRules=storedRules(d);
 byId('historyDetail').hidden=false;
 byId('historyDetail').innerHTML=`<div class="detail-heading"><div><h1>${esc(d.model_name_snapshot)} — ${esc(d.trim_name_snapshot)}</h1><p class="muted">${esc(ts(d.created_at))} · ${esc(d.seller_name_snapshot)} · ${esc(d.client_name||'Клиент')} · ${esc(d.client_phone_snapshot)}</p></div><span class="pill">Сохранённый расчёт</span></div>
 <div class="history-detail-layout">
 <div><section class="panel"><h2>Автомобиль</h2>${metric('VIN',d.vin)}${currencyMetric('РРЦ',i.rrp)}${currencyMetric('Себестоимость',i.cost)}${currencyMetric('Поддержка',i.base_support)}</section><section class="panel"><h2>Скидки продавца</h2>${discounts.map(([id,label])=>currencyMetric(label,i.discounts?.[id]?.amount)).join('')}${currencyMetric('Итого скидок',r.discount)}</section></div>
 <div><section class="panel"><h2>Дополнительные параметры</h2>${currencyMetric('КВ',i.kv)}${currencyMetric('Подарочный опцион',i.gift_option)}${currencyMetric('Платный опцион',i.paid_option)}${metric('Маржа платного опциона',i.paid_margin==null?'—':i.paid_margin+'%')}</section>
 <section class="panel"><h2>Поддержка ДМР</h2>${savedRules.length?savedRules.map(rule=>metric((rule.selected?'☑ ':'☐ ')+rule.label,rule.selected?moneyOrDash(rule.amount):'Не выбрано')).join(''):'<p class="muted">Нет сохранённых выбранных правил.</p>'}${currencyMetric('Итого ДМР',r.dmr)}${Array.isArray(i.all_support_rules)?'':'<small class="muted">В старом расчёте сохранены только выбранные правила.</small>'}</section></div>
 <div><section class="hero"><small>Итоговая доходность · ЖОК</small><strong>${moneyOrDash(r.JOK)}</strong>${currencyMetric('Цена с подарком',r.price)}${currencyMetric('Ж',r.J)}${currencyMetric('О',r.O)}${currencyMetric('КВ',r.K)}${currencyMetric('ДМР',r.dmr)}</section><div class="panel"><p class="muted">Цены и нормативы на момент сохранения. Только просмотр.</p><div class="actions"><button id="historyExcel" class="light">Excel</button><button id="historyPrint" class="light">PDF</button></div></div></div>
 </div><details class="panel"><summary>Информация из контракта</summary>${i.contract?'':'<p class="muted">Расчёт создан до добавления контракта. Отображаются имеющиеся данные.</p>'}${contractDetails(d)}</details>`;
 byId('historyExcel').onclick=()=>exportXlsx(d);
 byId('historyPrint').onclick=()=>printSnapshot(d,false);
}
function exportXlsx(d){
 try{
  const r=d.results||{};
  const rows=[['Показатель','Значение'],['Клиент',d.client_name||''],['Телефон',d.client_phone_snapshot||''],['Продавец',d.seller_name_snapshot||''],['Модель',d.model_name_snapshot],['Комплектация',d.trim_name_snapshot],['VIN',d.vin||''],['Дата',d.created_at?ts(d.created_at):ts(new Date())],...calcRows(d).map(([k,v])=>[k,v??'—']),['Комментарий',d.comment||''],...storedRules(d).map(x=>[x.label,x.selected?x.amount:'Не выбрано'])];
  const ws=XLSX.utils.aoa_to_sheet(rows);ws['!cols']=[{wch:35},{wch:42}];
  const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,'Расчёт');
  const contractSheet=XLSX.utils.aoa_to_sheet([['Показатель','Значение'],...contractRows(d).map(([k,v])=>[k,v??'—']),[],['Подарочное оборудование','Количество'],...(d.inputs?.contract?.equipment||[]).map(x=>[x.name,x.quantity])]);contractSheet['!cols']=[{wch:34},{wch:42}];XLSX.utils.book_append_sheet(wb,contractSheet,'Контракт');XLSX.writeFile(wb,'deal.xlsx');
 }catch(e){status(activeTab==='history'?'historyMsg':'calcMsg','Ошибка Excel: '+e.message,true);}
}
function printSnapshot(d,onlyContract){
 const pa=byId('printArea');
 pa.innerHTML=`<article class="print-sheet"><div class="print-brand">JETOUR</div><h1>${onlyContract?'Информация о сделке':'Расчёт сделки'}</h1><div class="muted">${esc(d.created_at?ts(d.created_at):ts(new Date()))}</div>
 ${onlyContract?'':`<table class="data-table"><tbody>${calcRows(d).map(([label,v])=>`<tr><td>${esc(label)}</td><td>${esc(label.includes('%')?textOrDash(v):moneyOrDash(v))}</td></tr>`).join('')}${storedRules(d).map(x=>`<tr><td>${esc(x.label)}</td><td>${esc(x.selected?moneyOrDash(x.amount):'Не выбрано')}</td></tr>`).join('')}</tbody></table><h2>Контракт</h2>`}
 ${contractDetails(d)}<div class="signatures"><span>Продавец: __________________</span><span>Дата: __________________</span></div></article>`;
 pa.hidden=false;document.body.classList.add('printing');
 const cleanup=()=>{document.body.classList.remove('printing');pa.hidden=true;pa.innerHTML='';};
 window.addEventListener('afterprint',cleanup,{once:true});
 try{window.print();}catch(e){window.removeEventListener('afterprint',cleanup);cleanup();status(activeTab==='history'?'historyMsg':'calcMsg','Ошибка печати: '+e.message,true);}
}
async function loadStaff(){
 if(profile?.role!=='admin'||!byId('staffList'))return;
 const target=byId('staffList');
 try{
  const {data,error}=await db.from('profiles').select('user_id,full_name,role,active,must_change_password').order('full_name');
  if(error)throw error;
  if(!target.isConnected)return;
  target.innerHTML=(data||[]).map(p=>`<div class="staff-row"><div><b>${esc(p.full_name)}</b><small>${p.role==='admin'?'Администратор':'Продавец'}</small></div><span class="pill ${p.active?'':'inactive'}">${!p.active?'Не активен':p.must_change_password?'Ожидает смены пароля':'Активен'}</span></div>`).join('')||'Нет сотрудников.';
 }catch(e){target.textContent=e.message||'Ошибка загрузки сотрудников.';}
}
function bindStaff(){
 const form=byId('createSellerForm'),button=byId('createSellerBtn'),credentials=byId('sellerCredentials'),emailOut=byId('createdSellerEmail'),passwordOut=byId('createdSellerPassword');
 const clear=()=>{emailOut.value='';passwordOut.value='';credentials.hidden=true;};
 byId('clearCredentials').onclick=()=>{clear();status('staffMsg','Данные для входа скрыты.');};
 byId('copyCredentials').onclick=async()=>{
  try{await navigator.clipboard.writeText('Калькулятор: '+location.origin+'\nЛогин: '+emailOut.value+'\nВременный пароль: '+passwordOut.value);status('staffMsg','Данные скопированы.');}
  catch{passwordOut.select();status('staffMsg','Скопируйте логин и пароль вручную.',true);}
 };
 form.onsubmit=async e=>{
  e.preventDefault();if(staffBusy||profile?.role!=='admin')return;
  if(!credentials.hidden){status('staffMsg','Сначала передайте предыдущие данные и нажмите «Скрыть данные».',true);return;}
  const full_name=val('sellerName').trim(),email=val('sellerEmail').trim().toLowerCase();
  if(!full_name||full_name.length>120||!/^\S+@\S+\.\S+$/.test(email)){status('staffMsg','Укажите имя и корректный email продавца.',true);return;}
  staffBusy=true;button.disabled=true;const logout=byId('logout');if(logout)logout.disabled=true;
  status('staffMsg','Создаём учётную запись...');
  try{
   const data=await invokeStaffFunction('create-seller',{email,full_name});
   if(typeof data.temporary_password!=='string'||!data.temporary_password)throw new Error('Учётная запись могла быть создана, но временный пароль не получен. Не создавайте её повторно без проверки.');
   if(!form.isConnected)return;
   emailOut.value=data.email||email;passwordOut.value=data.temporary_password;credentials.hidden=false;form.reset();status('staffMsg','Продавец успешно создан.');await loadStaff();
  }catch(e){if(form.isConnected)status('staffMsg',e.message||'Не удалось создать продавца.',true);}
  finally{staffBusy=false;button.disabled=false;if(logout)logout.disabled=false;}
 };
}
function bindSettings(){
 const am=byId('am'),at=byId('at'),button=byId('saveAdmin');
 const fill=()=>{
  const t=trims.find(x=>x.id===val('at')&&x.model_id===val('am'));
  if(!t){byId('adminFields').innerHTML='Нет комплектации.';button.disabled=true;return;}
  const rr=selectedRules(t.id);button.disabled=false;
  byId('adminFields').innerHTML=`<h2>Цены</h2><div class="fields">${field('РРЦ, ₽','a_rrp',t.rrp)}${field('Себестоимость, ₽','a_cost',t.cost)}</div><h2>Суммы поддержки ДМР</h2><div class="fields">${rr.map(r=>field(r.rule_label,'admin_rule_'+r.id,r.amount)).join('')}</div>`;
 };
 am.onchange=()=>{at.innerHTML=optionsTrims(val('am'),'');fill();};
 at.onchange=fill;fill();
 button.onclick=async()=>{
  if(settingsBusy||profile?.role!=='admin')return;
  const t=trims.find(x=>x.id===val('at')&&x.model_id===val('am'));if(!t)return;
  const patch={rrp:n(val('a_rrp')),cost:n(val('a_cost'))};
  const changes=selectedRules(t.id).map(r=>({r,amount:n(val('admin_rule_'+r.id))}));
  button.disabled=am.disabled=at.disabled=true;settingsBusy=true;
  status('adminMsg','Сохраняем параметры...');
  let changed=false;
  try{
   const {error}=await db.from('vehicle_trims').update(patch).eq('id',t.id);if(error)throw error;Object.assign(t,patch);changed=true;
   for(const {r,amount} of changes){const {error:e}=await db.from('support_rules').update({amount}).eq('id',r.id);if(e)throw e;r.amount=amount;}
   status('adminMsg','Параметры комплектации сохранены.');
  }catch(e){status('adminMsg',(changed?'Часть параметров могла сохраниться. Проверьте значения: ':'')+(e.message||'Ошибка сохранения.'),true);}
  finally{
   settingsBusy=false;button.disabled=am.disabled=at.disabled=false;
   if(changed&&chosenTrim===t.id)renderVehicleFields(false);
  }
 };
}
boot();
