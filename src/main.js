import { createClient } from '@supabase/supabase-js';
import './style.css';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
const db = createClient(url, key);
const app = document.querySelector('#app');
const money = n => new Intl.NumberFormat('ru-RU',{maximumFractionDigits:0}).format(Number(n)||0)+' ₽';
const num = v => Number(v)||0;
let models=[], norms=[], selected=null, admin=false, session=null, latest=null;

const input = (label,id,value,type='number') => `<label>${label}<input id="${id}" type="${type}" value="${value ?? ''}" ${type==='number'?'step="1"':''}></label>`;
function shell(content){app.innerHTML=`<header><div><b>Калькулятор сделок</b><small>Расчёт по нормативам из Excel</small></div><button id="adminToggle" class="ghost">${admin?'Режим сотрудника':'Вход администратора'}</button></header><main>${content}</main><footer>Сохранённые расчёты хранят снимок исходных значений и результатов.</footer>`;document.querySelector('#adminToggle').onclick=()=>admin?employeeView():loginView();}
function error(msg){const el=document.querySelector('#message'); if(el) el.textContent=msg;}
async function load(){
  const recovery = new URLSearchParams(location.hash.replace(/^#/, '')).get('type') === 'recovery';
  if (recovery) { recoveryView(); return; }
  const {data,error:e}=await db.from('vehicle_models').select('*').eq('active',true).order('name');
  if(e){shell(`<section class="panel"><h2>Не удалось загрузить модели</h2><p>${e.message}</p><p>Проверьте URL, Publishable key и SQL-импорт в Supabase.</p></section>`);return;}
  models=data||[];
  if(!models.length){shell(`<section class="panel"><h2>Список моделей пуст</h2><p>Проверьте, что SQL-файл импорта выполнен без ошибок.</p></section>`);return;}
  selected=models[0]; await loadNorms(); employeeView();
}
async function loadNorms(){
 const {data}=await db.from('model_norms').select('*').eq('model_id',selected.id).order('norm_label');
 norms=data||[];
}
function formMarkup(){
 const d=selected.discounts||{}, lim=selected.limits||{};
 return `<div class="layout"><section class="panel"><h2>Параметры сделки</h2>
 <label>Модель / комплектация<select id="model">${models.map(m=>`<option value="${m.id}" ${m.id===selected.id?'selected':''}>${m.name}</option>`).join('')}</select></label>
 <div class="fields">
 ${input('РРЦ, ₽ (C6)','rrp',selected.rrp)}
 ${input('Себестоимость, ₽ (C7)','cost',selected.cost)}
 ${input('Поддержка ДМР, ₽ (C5)','support',selected.support)}
 ${input('КВ, ₽ (C12)','kv',selected.kv)}
 ${input('Подарочный опцион, ₽ (C3)','gift',selected.gift_option)}
 ${input('Маржинальность подарка (D3)','giftMargin',selected.gift_margin,'number')}
 ${input('Платный опцион, ₽ (C4)','paid',selected.paid_option)}
 ${input('Маржинальность платного ДО (D4)','paidMargin',selected.paid_margin)}
 </div><h3>Скидки (D13:D16)</h3><div class="fields">
 ${input('За ТИ, ₽','d0',d.trade_in)}
 ${input('За кредит, ₽','d1',d.credit)}
 ${input('За ДО, ₽','d2',d.paid_options)}
 ${input('От СПК, ₽','d3',d.spk)}
 </div>
 <h3>Данные сделки</h3><div class="fields">
 ${input('Сотрудник','employee','','text')}
 ${input('Клиент / комментарий','client','','text')}
 ${input('VIN','vin','','text')}
 </div><div class="actions"><button id="save">Сохранить расчёт</button><button id="csv" class="secondary">Скачать CSV</button><button id="pdf" class="secondary">Печать / PDF</button></div><p id="message" class="message"></p></section>
 <section class="panel result"><h2>Результат расчёта</h2><div class="hero"><small>ЖОК · D12</small><strong id="jok">—</strong></div><div class="stats">
 <div><small>Ж · A12</small><b id="j">—</b></div><div><small>О · B12</small><b id="o">—</b></div><div><small>КВ · C12</small><b id="k">—</b></div><div><small>Скидка всего · D17</small><b id="discount">—</b></div><div><small>Цена с подарком · D18</small><b id="price">—</b></div><div><small>Платный ДОП · D19</small><b id="paidOut">—</b></div></div>
 <h3>Нормативы листа</h3><div class="norms">${norms.length?norms.map(n=>`<div><span>${n.norm_label}</span><b>${money(n.amount)}</b></div>`).join(''):'Отдельные плановые нормативы в исходном листе не заполнены.'}</div>
 <p class="hint">Формулы: Ж=(РРЦ−себестоимость+поддержка)−скидка; О=(подарочный ДО×маржа)+(платный ДО×маржа); ЖОК=Ж+О+КВ.</p></section></div>
 <section class="panel history"><h2>История расчётов</h2><p class="hint">Общая история доступна администратору после входа. У сотрудников список сделок закрыт.</p></section>`;
}
function getVals(){
 return {rrp:num(v('rrp')),cost:num(v('cost')),support:num(v('support')),kv:num(v('kv')),gift:num(v('gift')),giftMargin:num(v('giftMargin')),paid:num(v('paid')),paidMargin:num(v('paidMargin')),discounts:[num(v('d0')),num(v('d1')),num(v('d2')),num(v('d3'))]};
}
function v(id){return document.getElementById(id)?.value ?? ''}
function calculate(){
 const x=getVals(), discount=x.discounts.reduce((a,b)=>a+b,0);
 const J=(x.rrp-x.cost+x.support)-discount, O=x.gift*x.giftMargin+x.paid*x.paidMargin, K=x.kv;
 latest={J,O,K,JOK:J+O+K,discount,price:x.rrp+x.gift-discount,paidOption:x.paid};
 for(const [id,val] of Object.entries({j:J,o:O,k:K,jok:J+O+K,discount,price:latest.price,paidOut:x.paid})) document.getElementById(id).textContent=money(val);
}
function bindForm(){
 document.querySelector('#model').onchange=async e=>{selected=models.find(m=>m.id===e.target.value);await loadNorms();employeeView();};
 document.querySelectorAll('input').forEach(el=>el.addEventListener('input',calculate));
 calculate();
 document.querySelector('#save').onclick=saveDeal;
 document.querySelector('#csv').onclick=csv;
 document.querySelector('#pdf').onclick=()=>window.print();
}
function employeeView(){admin=false;shell(formMarkup());bindForm();}
async function saveDeal(){
 calculate();
 const x=getVals(), payload={employee_name:v('employee').trim()||'Не указано',client_note:v('client'),vin:v('vin'),model_id:selected.id,model_name_snapshot:selected.name,inputs:{...x,model:{...selected},norms:[...norms]},results:{...latest},formula_version:'1.0'};
 const {error:e}=await db.from('deals').insert(payload);
 if(e){error('Не удалось сохранить: '+e.message);return;}
 error('Расчёт сохранён в общей базе.');
}
function csv(){
 calculate();const rows=[['Показатель','Значение'],['Модель',selected.name],['Ж',latest.J],['О',latest.O],['КВ',latest.K],['ЖОК',latest.JOK],['Скидка всего',latest.discount],['Цена с подарком',latest.price],['Платный ДОП',latest.paidOption]];
 const content='\ufeff'+rows.map(r=>r.map(x=>'"'+String(x??'').replaceAll('"','""')+'"').join(';')).join('\r\n');
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([content],{type:'text/csv;charset=utf-8'}));a.download='raschet-sdelki.csv';a.click();URL.revokeObjectURL(a.href);
}

function recoveryView(){
 shell(`<section class="panel narrow"><h2>Новый пароль администратора</h2><p class="hint">Введите новый пароль дважды.</p><label>Новый пароль<input id="newPassword" type="password" minlength="8" autocomplete="new-password"></label><label>Повторите пароль<input id="confirmPassword" type="password" minlength="8" autocomplete="new-password"></label><div class="actions"><button id="updatePassword">Сохранить пароль</button></div><p id="message" class="message"></p></section>`);
 document.querySelector('#updatePassword').onclick=async()=>{
  const password=v('newPassword'), confirm=v('confirmPassword');
  if(password.length<8){error('Пароль должен содержать не менее 8 символов.');return;}
  if(password!==confirm){error('Пароли не совпадают.');return;}
  const {error:e}=await db.auth.updateUser({password});
  if(e){error('Не удалось изменить пароль: '+e.message);return;}
  history.replaceState(null,'',location.pathname);
  error('Пароль успешно изменён. Теперь войдите с новым паролем.');
  setTimeout(()=>loginView(),900);
 };
}

function loginView(){shell(`<section class="panel narrow"><h2>Вход администратора</h2><label>Email<input id="email" type="email" value="nikitakonoshonok@bk.ru"></label><label>Пароль<input id="password" type="password" autocomplete="current-password"></label><div class="actions"><button id="login">Войти</button><button id="cancel" class="secondary">Назад</button></div><p id="message" class="message"></p></section>`);document.querySelector('#cancel').onclick=employeeView;document.querySelector('#login').onclick=async()=>{const {data,error:e}=await db.auth.signInWithPassword({email:v('email'),password:v('password')});if(e){error(e.message);return;}session=data.session;admin=true;adminView();};}
async function adminView(){
 admin=true;
 const {data:deals,error:e}=await db.from('deals').select('*').order('created_at',{ascending:false}).limit(250);
 const rows=(deals||[]).map(d=>`<tr><td>${new Date(d.created_at).toLocaleString('ru-RU')}</td><td>${d.employee_name||''}</td><td>${d.model_name_snapshot||''}</td><td>${d.client_note||''}</td><td>${money(d.results?.JOK)}</td></tr>`).join('');
 shell(`<section class="panel"><div class="between"><h2>История всех сделок</h2><button id="logout" class="secondary">Выйти</button></div>${e?`<p class="message">${e.message}</p>`:`<div class="tablewrap"><table><thead><tr><th>Дата</th><th>Сотрудник</th><th>Модель</th><th>Клиент</th><th>ЖОК</th></tr></thead><tbody>${rows||'<tr><td colspan="5">Сделок пока нет</td></tr>'}</tbody></table></div>`}</section>
 <section class="panel"><h2>Нормативы и цены моделей</h2><p class="hint">Изменения здесь применяются к новым расчётам. Уже сохранённые сделки остаются со снимком старых данных.</p><div class="fields"><label>Модель<select id="editModel">${models.map(m=>`<option value="${m.id}">${m.name}</option>`).join('')}</select></label></div><div id="editFields"></div><button id="saveModel">Сохранить параметры модели</button><p id="message" class="message"></p></section>`);
 document.querySelector('#logout').onclick=async()=>{await db.auth.signOut();session=null;employeeView();};
 const select=document.querySelector('#editModel');select.onchange=()=>renderEdit(select.value);renderEdit(select.value);
 document.querySelector('#saveModel').onclick=saveModel;
}
function renderEdit(id){
 const m=models.find(x=>x.id===id);if(!m)return;
 const d=m.discounts||{},l=m.limits||{};
 document.querySelector('#editFields').innerHTML=`<div class="fields">${input('РРЦ','e_rrp',m.rrp)}${input('Себестоимость','e_cost',m.cost)}${input('Поддержка','e_support',m.support)}${input('КВ','e_kv',m.kv)}${input('Подарочный опцион','e_gift',m.gift_option)}${input('Маржа подарка','e_gm',m.gift_margin)}${input('Платный опцион','e_paid',m.paid_option)}${input('Маржа платного ДО','e_pm',m.paid_margin)}${input('Лимит ТИ','e_ti',l.trade_in)}${input('Лимит маржи подарка','e_gml',l.gift_margin)}${input('Лимит маржи КВ','e_kml',l.kv_margin)}</div>`;
}
async function saveModel(){
 const id=document.querySelector('#editModel').value,m=models.find(x=>x.id===id);
 const patch={rrp:num(v('e_rrp')),cost:num(v('e_cost')),support:num(v('e_support')),kv:num(v('e_kv')),gift_option:num(v('e_gift')),gift_margin:num(v('e_gm')),paid_option:num(v('e_paid')),paid_margin:num(v('e_pm')),limits:{trade_in:num(v('e_ti')),gift_margin:num(v('e_gml')),kv_margin:num(v('e_kml'))}};
 const {error:e}=await db.from('vehicle_models').update(patch).eq('id',id);
 if(e){error(e.message);return;}Object.assign(m,patch);error('Параметры модели обновлены.');}
load();
