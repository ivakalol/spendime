const assignable=r=>!r.parts?.length&&[0,1].includes(r.k)
const label=r=>r.parts?.length?t('Allocated','Разпределени'): [0,1].includes(r.k)?catName(r.cat):kinds()[r.k]
const display=r=>r.n||label(r)
function items(rows,aid=0,selecting=false,showDate=true){
 return rows.map(r=>{
 const a=account(r.a),v=aid?movement(r,aid):r.v,isSelected=selecting&&selected.includes(r.id)
 const sym=isSelected?'check':r.k===2?'transfer':r.v>0?'in':['home','bag','food','train','tag','list'][r.cat]||'out'
 const info=[showDate?date(r.d):'',a.n+(r.to?' → '+account(r.to).n:''),label(r),r.imported?t('Bank','Банка'):'',r.k===0&&due(r)!==-r.v?t('Your share ','За вас ')+money(due(r),a.c):'',r.days?t('Spread','Разпределен'):'' ].filter(Boolean).map(esc).join(' · ')
 return btn(`<span class="icon" style="color:${isSelected?'var(--green)':color(cat(r))}">${icon(sym)}</span><span><span class="name">${esc(display(r))}</span><small>${info}</small></span><strong class="${v>0?'pos':''}">${v>0?'+':''}${money(v,a.c)}</strong>`,selecting?`pick(${r.id})`:`detail(${r.id})`,'item',selecting?pressed(isSelected)+(assignable(r)?'':' disabled'):'')
 }).join('')||empty()
}
function results(){
 const f=filters
 return records().filter(r=>
 (!f.q||[display(r),label(r),account(r.a).n,group(r.project)?.n,group(r.event)?.n,money(r.v,curr(r))].join(' ').toLowerCase().includes(f.q.toLowerCase()))&&
 (!f.kind||(r.parts?.length?(+f.kind===1?income(r)>0:r.parts.some(p=>+f.kind===(p.refund?4:3))):r.k===+f.kind))&&(!f.bank||r.imported)&&(!f.account||movement(r,+f.account))&&
 (!f.cat||cat(r)===+f.cat&&(r.k!==2||r.fee))&&(!f.from||r.d>=f.from)&&(!f.to||r.d<=f.to)&&(!f.c||curr(r)===f.c)&&
 (!f.report||f.report==='recent'||(f.report!=='cost'&&income(r))||(f.report!=='income'&&cost(r)))&&
 (!f.project||root(r).project===+f.project)&&(!f.event||root(r).event===+f.event)
 ).sort((a,b)=>f.sort==='amount'?Math.abs(b.v)-Math.abs(a.v):f.sort==='created'?b.id-a.id:0)
}
function updateFilters(next={}){filters=next;selected=null;render()}
function activity(){
 const f=filters
 const chips={kind:kinds()[f.kind],account:account(+f.account)?.n,cat:f.cat?catName(+f.cat):'',from:f.from?t('From ','От ')+date(f.from,true):'',to:f.to?t('To ','До ')+date(f.to,true):'',c:f.c,bank:t('Imported','От банка'),sort:f.sort==='amount'?t('Largest','По сума'):t('Added','По добавяне'),project:group(+f.project)?.n,event:group(+f.event)?.n,report:({cost:t('Spending','Разходи'),net:t('Income & spending','Доходи и разходи'),income:t('Income','Доходи'),recent:t('Recent','Последни')})[f.report]}
 const applied=Object.keys(chips).filter(k=>f[k]).map(k=>btn(esc(chips[k])+icon('x'),`updateFilters({...filters,${k}:''})`,'chip')).join('')
 return heading(pages().activity,btn(selected?t('Done','Готово'):t('Select','Избери'),'selected=selected?null:[];render()'))+
 tabs(t(['All','Expenses','Income','Transfers'],['Всички','Разходи','Доходи','Преводи']),f.kind?+f.kind+1:0,i=>`updateFilters({...filters,kind:'${i?i-1:''}',report:''})`)+
 `<div class="filterbar"><input type="search" value="${esc(f.q)}" placeholder="${t('Search activity','Търсене')}" ${aria(t('Search','Търсене'))} oninput="filters.q=this.value;selected=null;refreshList()">${btn(icon('filter')+t('Filters','Филтри'),'advanced()','mini')}</div>
 <div class="wrap">${f.cat==='5'?'':btn(icon('tag')+catName(5),"updateFilters({...filters,cat:'5'})",'mini')}${applied}${applied?btn(t('Clear all','Изчисти'),'updateFilters()'):''}</div>
 <div id="results">${activityList()}</div>`
}
function refreshList(){$('#results').innerHTML=activityList()}
function pick(i){selected=selected.includes(i)?selected.filter(x=>x!==i):selected.concat(i);refreshList()}
function activityList(){
 const rows=results(),aid=+filters.account
 let html=''
 if(selected){
 const expenses=selected.length&&selected.every(i=>tx(i).k===0)
 html=`<div class="note"><div class="wrap"><b>${selected.length} ${t('selected','избрани')}</b>${btn(t('Select all eligible','Избери всички подходящи'),'selected=results().filter(assignable).slice(0,400).map(r=>r.id);refreshList()')}${btn(t('Clear','Изчисти'),'selected=[];refreshList()')}</div>
 <div class="wrap">${['category','project','event'].map((k,i)=>btn(t(['Category','Project','Event'],['Категория','Проект','Събитие'])[i],`assign('${k}',selected)`,'chip',(!i?selected.length&&new Set(selected.map(j=>tx(j).k)).size===1:expenses)?'':'disabled')).join('')}</div>
 <small>${t('Select expenses for projects or events. Choose one type for categories.','Изберете разходи за проект или събитие. За категория изберете записи от един вид.')}</small></div>`
 }
 if(!rows.length)return html+note(t('No matches. Try a different search or period.','Няма съвпадения. Променете търсенето или периода.'))+btn(t('Clear search and filters','Изчисти търсенето и филтрите'),'updateFilters()')
 if(filters.sort)return html+items(rows,aid,!!selected)
 const days=new Map()
 for(const r of rows){if(!days.has(r.d))days.set(r.d,[]);days.get(r.d).push(r)}
 for(const [d,rs] of days){
 const sums=[...new Set(rs.map(curr))].map(c=>money(sum(rs.filter(r=>curr(r)===c),r=>aid?movement(r,aid):r.k===2?-(r.fee||0):r.v),c))
 html+=`<div class="group">${pair(date(d,true),sums.join(' · '))}</div>`+items(rs,aid,!!selected,false)
 }
 return html
}
function advanced(){
 const f=filters,all=options=>[['',t('All','Всички')],...options]
 form(t('Filters','Филтри'),select(t('Type','Вид'),'kind',all(choices(kinds())),f.kind)+
 select(t('Account','Сметка'),'account',all(accounts.map(a=>[a.id,a.n+' · '+a.c])),f.account)+
 select(t('Category','Категория'),'cat',all(cats.map((_,i)=>[i,catName(i)])),f.cat)+
 ['project','event'].map((k,i)=>select(i?pages().events:pages().projects,k,all(groups.filter(g=>!!g.limit!==!!i).map(g=>[g.id,g.n])),f[k])).join('')+
 field(t('From','От'),'from',f.from?iso(f.from):'','type="date"')+field(t('Through','До'),'to',f.to?iso(f.to):'','type="date"')+
 select(t('Source','Източник'),'bank',all([['1',t('Bank imports','От банка')]]),f.bank)+
 select(t('Sort by','Подреждане'),'sort',[['',t('Newest first','Най-нови')],['created',t('Recently added','Последно добавени')],['amount',t('Largest amount','Най-голяма сума')]],f.sort),x=>{
 if(x.from&&x.to&&x.from>x.to)return t('Check the dates.','Проверете датите.')
 filters={...f,...x,from:x.from?day(x.from):0,to:x.to?day(x.to):0};selected=null
 },t('Show results','Покажи резултатите'))
}
function assign(key,ids){
 const first=tx(ids[0]),isCat=key==='category',idx=isCat?'cat':key
 const options=isCat?catOptions(first.k===1):[[0,t('None','Без група')],...groups.filter(g=>!!g.limit===(key==='project')&&ids.every(i=>curr(tx(i))===g.c)).map(g=>[g.id,g.n])]
 form(t('Organize','Организиране'),select(isCat?t('Category','Категория'):key==='project'?pages().projects:pages().events,'value',options,first[idx])+note(t('Entries affected · ','Избрани записи · ')+ids.length),f=>{
 ids.forEach(i=>tx(i)[idx]=+f.value);selected=null
 })
}
const eligible=r=>!r.parts?.length&&[0,1].includes(r.k)&&!r.parent&&!related(r).length&&!r.days&&!r.months&&!r.rule&&!account(r.a).archived
function matches(r){
 return records().filter(x=>x.k===1-r.k&&x.a!==r.a&&curr(x)===curr(r)&&eligible(x)&&Math.abs(x.d-r.d)<=7&&x.v+r.v<=0&&Math.abs(x.v+r.v)<=Math.abs(r.v)*.1).sort((a,b)=>Math.abs(a.d-r.d)-Math.abs(b.d-r.d))
}
function detail(i){
 if(tx(i).parts?.length)return receipt(i)
 const r=tx(i),c=curr(r),fmt=v=>money(v,c),links=related(r),available=[0,5].includes(r.k)&&due(r)>0
 let body=`<p class="muted">${date(r.d,true)} · ${esc(account(r.a).n)}${r.imported?' · '+t('Bank import','От банка'):''}</p><p class="money">${fmt(r.v)}</p>`
 if(r.to)body+=pair(esc(account(r.to).n),'+'+fmt(movement(r,r.to)))+pair(t('Transfer fee','Такса за превод'),fmt(r.fee||0))
 if(r.k===0||r.k===5)body+=pair(r.k?t('Lent','Дадени назаем'):t('You paid','Платихте'),fmt(-r.v))+pair(t('Received back','Върнаха ви'),fmt(sum(links)))+pair(r.k?t('Still owed','Остават за връщане'):t('Your spending','Вашият разход'),fmt(due(r)))
 if(r.days)body+=note(`${span(r.d,r.d+r.days-1)} · ${r.days} ${t('days','дни')}`)
 if(r.parent)body+=note(t('Linked to the original payment. This is not income.','Свързано с първоначалното плащане. Не се отчита като доход.'))+items([root(r)])
 if(links.length)body+=head(t('Related payments','Свързани плащания'))+items(links)
 if(available)body+=btn(t('Someone paid me back','Върнаха ми пари'),`repay(${i})`,'primary')
 if(r.k===0&&available)body+=action('reset',t('Record a refund','Възстановяване от търговец'),`repay(${i},true)`)
 if(r.k===1&&eligible(r))body+=action('in',t('Was this a repayment?','Върнаха ли ви пари?'),`findOriginal(${i})`)
 if(eligible(r)&&owner&&r.imported)body+=action('transfer',t('Between your accounts?','Между ваши сметки?'),`matchTransfer(${i})`,t('Find the other payment to exclude this from income and spending.','Открийте другото плащане, за да не отчитате доход или разход.'))
 if(assignable(r))body+=action('tag',esc(label(r)),`assign('category',[${i}])`,t('Change category','Промени категорията'))
 if(!r.to&&!r.imported&&!account(r.a).archived)body+=action('list',t('Edit entry','Редактирай записа'),`entry(${r.k},${i})`)
 if(r.k===0)body+=['project','event'].map((k,j)=>action(j?'calendar':'target',j?pages().events:pages().projects,`assign('${k}',[${i}])`,esc(group(r[k])?.n)||t('Assign','Добави към група'))).join('')
 if(eligible(r)||r.rule||r.months||r.k===5)body+=`<details><summary>${t('More options','Още възможности')}</summary>`+
 (eligible(r)&&r.imported&&owner?action('transfer',t('Correct money in or out','Промени посоката на плащането'),`direction(${i})`):'')+
 (eligible(r)&&!r.k&&!r.imported?action('transfer',t('Make this a transfer','Превърни в превод'),`entry(2,${i})`)+action('wallet',t('I lent this money','Дадох сумата назаем'),`entry(5,${i})`):'')+
 (r.k===5&&!links.length?action('out',t('Change to expense','Промени на разход'),`entry(0,${i})`):'')+
 (r.k===1?action('calendar',t('Spread this income','Разпредели дохода'),`incomePlan(${i})`,r.months?r.months+t(' months',' месеца'):''):'')+
 (r.k===0||r.k===1?action('clock',r.rule?t('Edit reminder','Промени напомнянето'):t('Make regular','Добави напомняне'),`reminder(${i})`):'')+'</details>'
 if(links.length)body+=note(t('Undo linked payments first to reverse this entry.','Първо отменете свързаните плащания.'))
 else body+=btn(t('Reverse entry','Отмени записа'),`reverseEntry(${i})`,'bad')
 sheet(esc(display(r)),body)
}
function reverseEntry(i){
 const r=tx(i),c=curr(r)
 const impacts=[r.a,r.to].filter(Boolean).map(a=>pair(esc(account(a).n),money(balance(account(a)),c)+' → '+money(balance(account(a))-movement(r,a),c))).join('')
 form(t('Reverse this entry?','Да отменим ли записа?'),impacts+
 note(r.to?t('Both sides and the fee will be reversed.','Ще отменим превода и таксата.'):r.parent?t('The original amount still outstanding will increase by ','Остатъкът по първоначалното плащане ще се увеличи с ')+money(r.v,c):t('This entry will be removed from activity and reports.','Записът ще бъде изключен от движенията и отчетите.'))+
 (r.imported?note(t('Only your records change. No money moves at the bank.','Променят се само записите ви. Няма движение в банката.')):''),()=>{r.void=true},t('Confirm reversal','Потвърди отмяната'))
}
function matchTransfer(i,j){
 if(!owner)return
 const r=tx(i),title=t('Between my accounts','Между мои сметки')
 if(!j){
  const suggestions=matches(r)
  const others=records().filter(x=>x.k===1-r.k&&x.a!==r.a&&curr(x)===curr(r)&&eligible(x)&&x.v+r.v<=0&&!suggestions.includes(x))
  const rows=list=>list.map(x=>action('transfer',esc(display(x))+' · '+money(x.v,curr(x)),`matchTransfer(${i},${x.id})`,esc(account(x.a).n)+' · '+date(x.d,true))).join('')
  return sheet(title,note(t('Similar amounts within seven days. Select the matching payment.','Близки суми в рамките на седем дни. Изберете съответното плащане.'))+(rows(suggestions)||empty())+(others.length?`<details><summary>${t('Other payments','Други плащания')}</summary>${rows(others)}</details>`:''))
 }
 const [a,b]=r.k?[tx(j),r]:[r,tx(j)],fee=-a.v-b.v
 form(title,items([a,b])+note(t('Only the fee counts as spending. Balances stay the same.','Само таксата се отчита като разход. Наличностите остават същите.'))+pair(t('Fee','Такса'),money(fee,curr(r))),()=>{
 Object.assign(a,{k:2,to:b.a,toDay:b.d,toHour:b.h,fee,cat:5,project:0,event:0,imported:a.imported||b.imported});b.void=true
 },t('Confirm transfer and fee','Потвърди превода и таксата'))
}
function findOriginal(i){
 const r=tx(i)
 sheet(t('Which payment was this for?','За кое плащане ви върнаха пари?'),records().filter(x=>[0,5].includes(x.k)&&curr(x)===curr(r)&&due(x)>0&&x.d<=r.d&&!r.parts?.some(p=>p.expense===x.id)).map(x=>action('list',esc(display(x)),`linkReceipt(${x.id},${i},false)`,date(x.d,true)+' · '+money(due(x),curr(x)))).join('')||empty())
}
function repay(i,refund=false){
 const r=tx(i),c=curr(r),left=due(r)
 const title=refund?t('Store refund','Сума от търговец'):t('Someone paid me back','Върнаха ми пари')
 const acc=acctOptions(c)
 const link=paymentTabs(i,refund,0)
 if(!acc.length)return sheet(title,link+note(t('Restore an account in this currency to receive money.','Възстановете сметка в тази валута.')))
 form(title,link+`<p>${esc(display(r))} · ${money(-r.v,c)}</p>`+pair(t('Already received','Вече получихте'),money(sum(related(r)),c))+pair(t('Remaining','Остатък'),money(left,c))+
 amount(t('Amount','Сума')+' · '+c)+select(t('Received in','Къде получихте парите?'),'a',acc,r.a)+dateField(t('Date','Дата'),'d',today),f=>{
 const v=cents(f.amount)
 if(!positive(v)||v>due(r))return invalid()
 if(day(f.d)<r.d)return t('Choose a date on or after the original payment.','Изберете дата от плащането нататък.')
 post({k:refund?4:3,d:day(f.d),a:+f.a,parent:i,h:21,v})
 done();detail(i)
 },save(),f=>{
 const v=cents(f.amount)
 return positive(v)&&v<=left?note(pair(r.k===5?t('Still owed','Остават'):t('Your share','Вашият разход'),money(left-v,c))+pair(esc(account(+f.a).n),'+'+money(v,c))):note(t('Maximum ','До ')+money(left,c))
 })
}

function paymentTabs(i,refund,tab){
 return tabs(t(['Record new','Use existing'],['Нов запис','Вече записано']),tab,n=>`${n?'existing':'repay'}(${i},${refund})`)
}
function existing(i,refund){
 const r=tx(i)
 const choices=records().filter(x=>x.k===1&&!x.months&&!x.rule&&!x.mixed&&leftOn(x)>0&&curr(x)===curr(r)&&x.d>=r.d&&!x.parts?.some(p=>p.expense===i))
 sheet(refund?t('Store refund','Възстановена сума'):t('Someone paid me back','Върнаха ми пари'),paymentTabs(i,refund,1)+pair(esc(display(r)),money(-r.v,curr(r)))+
 (choices.map(x=>action('in',esc(display(x))+' · +'+money(x.v,curr(x)),`linkReceipt(${i},${x.id},${refund})`,esc(account(x.a).n)+' · '+date(x.d)+' · '+t('Available ','Свободни ')+money(leftOn(x),curr(x)))).join('')||empty()))
}
function receipt(i){
 const x=tx(i),c=curr(x),fmt=v=>money(v,c)
 sheet(esc(display(x)),`<p>${esc(account(x.a).n)} · ${date(x.d,true)}</p><p class="money">+${fmt(x.v)}</p>`+
 pair(t('Allocated','Разпределени'),fmt(allocatedTotal(x)))+pair(x.mixed?t('Income','Доход'):t('Available','Свободни'),fmt(leftOn(x)))+
 x.parts.map(p=>action('list',esc(display(tx(p.expense)))+' · '+fmt(p.v),`linkReceipt(${p.expense},${i},${p.refund})`,t('Edit or remove','Промени или премахни'))).join('')+
 (leftOn(x)?(x.mixed?'':action('plus',t('Apply to another expense','Към друг разход'),`findOriginal(${i})`))+action('wallet',x.mixed?t('Make income available again','Освободи сумата за разпределяне'):t('Count the rest as income','Отчети остатъка като доход'),`tx(${i}).mixed=!tx(${i}).mixed;render();receipt(${i})`):''))
}
function linkReceipt(i,j,refund){
 const r=tx(i),x=tx(j),c=curr(x),fmt=v=>money(v,c)
 const old=x.parts?.find(p=>p.expense===i),amountBefore=old?.v||0
 const available=leftOn(x)+amountBefore,limit=Math.min(available,due(r)+amountBefore)
 form(t('Confirm repayment','Потвърди връщането'),
 (old?'':paymentTabs(i,refund,1))+
 pair(esc(display(x)),'+'+fmt(x.v))+`<p class="muted">${esc(account(x.a).n)} · ${date(x.d,true)}</p>`+
 pair(t('Already allocated','Вече разпределени'),fmt(allocatedTotal(x)))+
 pair(old?t('Available including this share','Свободни с този дял'):t('Available to allocate','Свободни за разпределяне'),fmt(available))+
 amount(t('How much was for ','Каква сума е за ')+esc(display(r))+'?',old?old.v/100:'')+
 select(t('Remaining amount','Остатък'),'rest',choices(t(['Keep for another expense','Count as income'],['Остави за друг разход','Отчети като доход'])),+!!x.mixed)+
 (old?btn(t('Remove allocation','Премахни разпределението'),`removePart(${i},${j})`,'bad'):''),
 f=>{
 const v=cents(f.amount)
 if(!positive(v)||v>limit||r.void||x.void)return invalid()
 x.parts=[...(x.parts||[]).filter(p=>p.expense!==i),{expense:i,v,refund}]
 x.mixed=+f.rest===1&&leftOn(x)>0
 done();receipt(j)
 },t('Confirm repayment','Потвърди'),f=>{
 const v=cents(f.amount)
 return !positive(v)||v>limit?note(t('Maximum ','До ')+fmt(limit)):note(
 pair(t('Original payment','Платихте'),fmt(-r.v))+pair(t('Paid back','Върнати пари'),fmt(sum(related(r))-amountBefore+v))+
 pair(r.k===5?t('Still owed','Остават'):t('Your spending','Вашият разход'),fmt(due(r)+amountBefore-v))+
 pair(+f.rest?t('Income','Доход'):t('Remaining from payment','Свободен остатък'),fmt(available-v))+
 `<small>${t('Account balance stays the same.','Наличността не се променя.')}</small>`)
 })
}
function removePart(i,j){
 const x=tx(j)
 form(t('Remove allocation?','Премахване на разпределението?'),note(esc(display(tx(i)))+' · '+money(x.parts.find(p=>p.expense===i).v,curr(x))+' '+(x.parts.length===1||x.mixed?t('will return to income.','ще се отчете като доход.'):t('will be available again.','ще се освободи за разпределяне.'))),()=>{
 x.parts=x.parts.filter(p=>p.expense!==i)
 if(!x.parts.length)x.mixed=false
 done();detail(j)
 },t('Remove','Премахни'))
}

function quick(){
 if(!active().length)return accountForm()
 sheet(t('Quick add','Бърз запис'),action('out',t('I paid','Платих'),'entry(0)')+action('in',t('I received','Получих'),'entry(1)')+
 action('transfer',t('Between my accounts','Между мои сметки'),'entry(2)')+
 action('reset',t('Refund or repayment','Върнати пари'),"go('activity',0,{kind:'0'})",t('Choose the original expense','Изберете първоначалния разход'))+
 action('clock',t('Spread a cost','Разпредели разход'),'entry(0,0,true)')+
 [5,6,7].map(k=>action('wallet',kinds()[k],`entry(${k})`)).join(''))
}
function entry(k,i=0,spread=false){
 const r=tx(i),source=r?.a||((page==='account'&&!account(id).archived)?id:active(currency)[0]?.id)
 const options=acctOptions(r?curr(r):null)
 const expense=k===0,inc=k===1,transfer=k===2
 const name=r?.n||''
 form(kinds()[k],amount(t('Amount','Сума'),r?Math.abs(r.v)/100:'')+
 select(t('Account','Сметка'),'a',options,source)+
 (transfer?select(t('To account','Към сметка'),'to',options,options.find(([x])=>x!==source)?.[0])+amount(t('Fee','Такса'),0,'fee'):'')+
 (expense||inc?select(t('Category','Категория'),'cat',catOptions(inc),r?.cat??(inc?7:5)):'')+
 dateField(t('Date','Дата'),'d',r?.d||today)+field(t('Time · Sofia','Час · София'),'time',String(r?.h??22).padStart(2,'0')+':'+String(r?.minute||0).padStart(2,'0'),'type="time" required')+
 field(k===5?t('Who borrowed the money?','На кого дадохте парите?'):t('Description','Описание'),'n',name,k===5?'required maxlength="160"':'maxlength="160"')+
 (k===5?field(t('Due date (optional)','Срок за връщане (по желание)'),'due',r?.due||'','type="date"'):'')+
 (expense?`<details ${spread||r?.days?'open':''}><summary>${t('Spread this cost over time','Разпредели разхода във времето')}</summary>${field(t('Days of use','Дни на ползване'),'days',r?.days||(spread?30:1),'type="number" min="1" max="3650" required')}</details>`:''),f=>{
 const v=cents(f.amount),fee=transfer?cents(f.fee):0,a=+f.a,d=day(f.d)
 if(!positive(v)||!Number.isSafeInteger(fee)||fee<0)return invalid()
 if(transfer&&(a===+f.to||account(a).c!==account(+f.to).c))return t('Choose two different accounts in the same currency.','Изберете две различни сметки в една валута.')
 if(r&&related(r).length&&(sum(related(r))>v||related(r).some(x=>x.d<d)))return t('Check the dates and amounts of linked payments.','Проверете датите и сумите на свързаните плащания.')
 if(r?.parent&&(v>due(root(r))+r.v||d<root(r).d))return invalid()
 const data={k,n:f.n.trim(),d,a,v:inc||r?.parent?v:-v-fee,fee,to:+f.to||0,cat:f.cat!==undefined?+f.cat:5,days:+f.days>1?+f.days:0}
 if(k===5&&f.due&&f.due<f.d)return t('Check the due date.','Проверете срока за връщане.')
 data.due=f.due
 ;[data.h,data.minute]=f.time.split(':').map(Number)
 if(k!==0)Object.assign(data,{event:0,project:0})
 if(r)Object.assign(r,data)
 else post(data)
 },save(),f=>{
 const v=cents(f.amount),a=account(+f.a)
 if(!positive(v))return ''
 if(transfer)return note(t('Only the fee counts as spending.','Само таксата се отчита като разход.'))
 if(+f.days>1)return note(`${money(v,a.c)} ${t('paid once','еднократно')} · ≈ ${money(Math.round(v/+f.days),a.c,true)} ${t('per day','на ден')}`)
 return note(pair(esc(a.n),money(balance(a)-(r?movement(r,a.id):0)+(inc||r?.parent?v:-v),a.c)))
 })
}
function direction(i){
 const r=tx(i),a=account(r.a)
 if(!owner||!eligible(r))return
 form(t('Correct bank entry','Корекция на банков запис'),pair(esc(display(r)),money(r.v,a.c)+' → '+money(-r.v,a.c))+note(pair(esc(a.n),money(balance(a),a.c)+' → '+money(balance(a)-2*r.v,a.c))+t('This resets the category and group assignments.','Категорията и групите ще се изчистят.')),()=>{
 Object.assign(r,{v:-r.v,k:1-r.k,cat:5,project:0,event:0})
 })
}
function reminder(i){
 const r=tx(i)
 form(t('Regular payment','Редовно плащане'),select(t('Remind me','Напомняй ми'),'freq',choices(t(['Off','Every week','Every month','Every year'],['Без напомняне','Всяка седмица','Всеки месец','Всяка година'])),r.rule?.freq||2)+
 field(t('Next date','Следваща дата'),'next',r.rule?.next||iso(today+7),`type="date" min="${iso(today+1)}" required`)+note(t('Appears in Regular payments. No automatic charge.','Ще виждате напомнянето в „Редовни плащания“. Няма автоматично плащане.')),f=>{
 r.rule=+f.freq?f:null
 })
}
function incomePlan(i){
 const r=tx(i)
 form(t('Spread income','Разпредели дохода'),field(t('Months, including this payment','Брой месеци, включително текущия'),'months',r.months||3,'type="number" min="1" max="120" required')+note(t('Cash arrives once. Choose 1 to stop spreading.','Получавате сумата наведнъж. Изберете 1, за да спрете разпределянето.')),f=>{
 r.months=+f.months>1?+f.months:0
 },save(),f=>+f.months>0?note('≈ '+money(Math.round(r.v/+f.months),curr(r),true)+t(' per month',' на месец')):'')
}
function allocated(){
 let spread=false,v=0
 for(const r of records().filter(r=>r.k===1&&curr(r)===currency)){
 const n=r.months||1
 for(let j=0;j<n;j++){
 if(within({d:month(r.d,j,+iso(r.d).slice(-2))},range())){
 if(n>1)spread=true
 v+=Math.round(income(r)*(j+1)/n)-Math.round(income(r)*j/n)
 }
 }
 }
 return spread?note(pair(t('Income after spreading','Доход след разпределяне'),money(v))):''
}
