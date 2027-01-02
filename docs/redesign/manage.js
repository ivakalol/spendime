const accountIcons=['bank','wallet','target','wallet','trend','list']
function accountRows(list){
 return list.map(a=>btn(`<span class="icon" style="color:${a.col};background:${a.col}15">${icon(a.symbol||accountIcons[a.kind])}</span><span><span class="name">${esc(a.n)}</span><small>${types()[a.kind]} · ${a.c}${owner&&a.bank?' · '+t('Connected','Свързана'):''}</small></span><strong>${money(balance(a),a.c)}</strong>${icon('next')}`,`go('account',${a.id})`,a.n.length>22||money(balance(a),a.c).length>13?'item longAccount':'item')).join('')||empty()
}
function overview(){
 sheet(t('Current balance','Наличност сега'),currencies().map(c=>active(c).length?head(c,money(total(c),c))+accountRows(active(c)):'').join('')+btn(pages().accounts,"go('accounts')",'primary'))
}
function accountPage(){
 const archived=accounts.filter(a=>a.archived)
 return heading(pages().accounts,btn(icon('plus')+t('Add account','Нова сметка'),'accountForm()'))+
 currencies().filter(c=>active(c).length).map(c=>`<section>${head(c,money(total(c),c))}${accountRows(active(c))}</section>`).join('')+
 (archived.length?`<details><summary>${t('Archived','Архивирани')} · ${archived.length}</summary>${accountRows(archived)}</details>`:'')
}
function accountInfo(a){
 const entries=records().filter(r=>movement(r,a.id))
 return btn(icon('back')+pages().accounts,"go('accounts')")+heading(esc(a.n),a.archived?'':btn(t('Edit','Промени'),`accountForm(${a.id})`))+
 `<p class="muted">${types()[a.kind]} · ${a.c} ${esc(a.institution)}</p><p class="money">${money(balance(a),a.c)}</p>`+
 (a.archived?btn(t('Restore account','Възстанови сметката'),`archiveAccount(${a.id})`):btn(t('Correct balance','Коригирай наличността'),`correct(${a.id})`))+
 `<section>${head(t('Balance history','Наличност във времето'))}${dateBar()}${chart(a)}</section>`+
 `<section>${head(t('Recent activity','Последни движения'),btn(t('See all','Всички'),`go('activity',0,{account:'${a.id}'})`))}${items(entries.slice(0,5),a.id)}</section>`+
 (owner&&a.bank?action('bank',pages().banks,"go('banks')"):'')+
 (!a.archived?btn(t('Archive account','Архивирай сметката'),`archiveAccount(${a.id})`,'bad'):entries.length?note(t('Transaction history is preserved.','Историята се запазва.')):btn(t('Delete permanently','Изтрий завинаги'),`removeAccount(${a.id})`,'bad'))
}
function removeAccount(i){
 form(t('Delete permanently?','Изтриване завинаги?'),note(esc(account(i).n)+' · '+t('This cannot be undone.','Това действие е необратимо.')),()=>{
 accounts.splice(accounts.indexOf(account(i)),1);go('accounts')
 },t('Delete','Изтрий'))
}
function archiveAccount(i){
 const a=account(i),n=a.archived?t('Restore account','Възстанови сметката'):t('Archive account','Архивирай сметката')
 form(n,note(t('History stays available. Active balance will change to ','Историята се запазва. Новата обща наличност ще е ')+money(total(a.c)+(a.archived?1:-1)*balance(a),a.c)),()=>{
 a.archived=!a.archived
 if(!active(currency).length)currency=active()[0]?.c||base
 },n)
}
const currencyOptions=()=>['EUR','USD','GBP','BGN'].map(c=>[c,c])
function accountForm(i=0){
 const a=account(i)
 form(a?pages().accounts:t('Add account','Нова сметка'),field(t('Account name','Име на сметката'),'n',a?.n)+select(t('Type','Вид'),'kind',choices(types()),a?.kind)+
 (a?note(a.c+' · '+t('Opening balance','Начална наличност')+' '+money(a.opening,a.c)):select(t('Currency','Валута'),'c',currencyOptions(),currency)+amount(t('Opening balance','Начална наличност'),0))+
 field(t('Institution (optional)','Институция (по желание)'),'bank',a?.institution,'maxlength="70"')+
 select(t('Icon','Икона'),'symbol',[['',t('Automatic','Автоматично')],['bank',t('Bank','Банка')],['wallet',t('Wallet','Портфейл')],['target',t('Goal','Цел')],['trend',t('Growth','Растеж')],['home',t('Home','Дом')]],a?.symbol)+
 field(t('Color','Цвят'),'col',a?.col||'#00796d','type="color"'),f=>{
 if(!f.n.trim()||(!a&&!Number.isSafeInteger(cents(f.amount))))return t('Check the name and balance.','Проверете името и наличността.')
 const data={n:f.n.trim(),kind:+f.kind,col:f.col,institution:f.bank,symbol:f.symbol}
 if(a)Object.assign(a,data)
 else accounts.push({...data,id:++seq,c:f.c,opening:cents(f.amount)})
 })
}
function correct(i){
 const a=account(i),before=balance(a)
 form(t('How much is actually here?','Колко пари има в сметката?'),pair(esc(a.n),money(before,a.c))+amount(t('Actual balance','Действителна наличност')+' · '+a.c,before/100),f=>{
 const diff=cents(f.amount)-before
 if(!Number.isSafeInteger(diff)||!diff)return invalid()
 post({a:i,d:today,h:23,k:diff>0?1:0,v:diff,n:diff>0?t('Unrecorded income','Неотчетен доход'):t('Unrecorded expense','Неотчетен разход')})
 },t('Confirm correction','Потвърди корекцията'),f=>{
 const diff=cents(f.amount)-before
 return !Number.isSafeInteger(diff)||!diff?'':note(t('Spendime will record ','Ще запишем ')+money(Math.abs(diff),a.c)+(diff>0?t(' as unrecorded income.',' като неотчетен доход.'):t(' as unrecorded spending.',' като неотчетен разход.')))
 })
}
function newGroup(){
 sheet(t('What would you like to do?','Какво искате да направите?'),action('target',t('Plan a budget','Планирам бюджет'),'groupForm(true)',t('Set a limit for a renovation or wedding.','Задайте лимит за ремонт или сватба.'))+
 action('calendar',t('Track the cost of something','Искам да знам колко ми струва'),'groupForm(false)',t('Group purchases from a holiday or celebration.','Съберете разходите за почивка или празник.')))
}
function groupForm(project,i=0){
 const g=group(i)
 form(project?pages().projects:pages().events,field(t('Name','Име'),'n',g?.n)+(g?note(g.c):select(t('Currency','Валута'),'c',currencyOptions(),currency))+(project?amount(t('Planned budget','Планиран бюджет'),g?g.limit/100:''):''),f=>{
 if(!f.n.trim()||project&&!positive(cents(f.amount)))return t('Check the name and budget.','Проверете името и бюджета.')
 const data={n:f.n.trim(),limit:project?cents(f.amount):0}
 if(g)Object.assign(g,data)
 else {const id=++seq;groups.push({...data,id,c:f.c});go(project?'projects':'events',id)}
 })
}
const groupRows=g=>records().filter(r=>r.k===0&&r[g.limit?'project':'event']===g.id)
function groupPage(project){
 const name=pages()[page],g=group(id),key=project?'project':'event'
 if(!g)return heading(name,btn(icon('plus')+t('New','Добави'),'newGroup()'))+
 note(project?t('Plan a spending limit and track what’s left.','Задайте бюджет и следете колко остава.'):t('Group purchases to see your cost after money comes back.','Съберете разходите и вижте колко сте платили след приспадане на върнатите пари.'))+
 groups.filter(x=>!!x.limit===project).map(x=>{
 const spent=sum(groupRows(x),cost)
 return action(project?'target':'calendar',esc(x.n),`go('${page}',${x.id})`,money(spent,x.c)+(project?' / '+money(x.limit,x.c):''))
 }).join('')+btn(project?t('No budget? Track an event','Без бюджет? Добавете събитие'):t('Need a limit? Set a project budget','Искате лимит? Задайте бюджет за проект'),`go('${project?'events':'projects'}')`)
 const rows=groupRows(g),paid=-sum(rows),spent=sum(rows,cost),fmt=v=>money(v,g.c)
 return btn(icon('back')+name,`go('${page}')`)+heading(esc(g.n),btn(t('Edit','Промени'),`groupForm(${project},${id})`))+
 `<section>${project?pair(t('Planned budget','Бюджет'),fmt(g.limit))+`<progress aria-label="${name}" value="${Math.min(spent,g.limit)}" max="${g.limit}"></progress>`:pair(t('Paid','Платено'),fmt(paid))+pair(t('Received back','Върнати пари'),fmt(paid-spent))}
 ${pair(project?t('Spent','Похарчени'):t('Personal cost','Личен разход'),fmt(spent))}
 ${project?`<p class="${spent>g.limit?'bad':'pos'}">${pair(spent>g.limit?t('Over budget','Над бюджета'):t('Remaining','Остават'),fmt(Math.abs(g.limit-spent)))}</p>`:pie(rows,g.c,false)}</section>`+
 head(pages().activity,btn(icon('plus')+t('Add purchases','Добави покупки'),`groupPicker(${id})`))+items(rows)
}
function groupPicker(i){
 const g=group(i),key=g.limit?'project':'event'
 const list=records().filter(r=>r.k===0&&curr(r)===g.c&&!r[key])
 sheet(esc(g.n),note(t('Choose an unassigned expense to add it.','Изберете разход, който още не е добавен.'))+(list.map(r=>action('plus',esc(display(r)),`tx(${r.id}).${key}=${i};done()`,date(r.d,true)+' · '+money(-r.v,g.c))).join('')||empty()))
}

function settings(){
 const names=pages()
 return heading(names.settings)+
 `<section>${head(t('Across your account','За целия профил'))}
 ${action('settings',t('My profile','Моят профил'),'profile()',esc(person))}
 ${action('wallet',t('Money and currency','Пари и валута'),'reportCurrency()',base)}
 ${action('calendar',t('Dates and budget periods','Дати и бюджетни периоди'),'periodSettings()',span(...budget(today,payday)))}
 ${action('bank',t('Privacy and security','Поверителност и сигурност'),'privacy()')}</section>
 <section>${head(t('On this device','На това устройство'))}
 ${action('list',t('Appearance','Изглед'),'density()',compact?t('Compact','Компактен'):t('Comfortable','Стандартен'))}
 ${action('transfer',t('Language','Език'),'bg=!bg;render()',bg?'Български':'English')}</section>
 <section>${head(t('Help and information','Помощ и информация'))}
 ${action('list',t('How Spendime works','Как работи Spendime'),'help()')}
 ${action('settings',t('Preview as','Преглед като'),'owner=!owner;render()',owner?t('Demo owner · banking visible','Собственик · с банкиране'):t('Demo member · banking hidden','Потребител · без банкиране'))}
 <p class="muted">${t('Preview only. Changes reset on reload.','Пробна версия. Промените се губят при презареждане.')}</p>
 <a class="link" href="logos.html" target="_blank">${t('Logo concepts','Варианти за лого')}</a></section>`
}
function profile(){form(t('My profile','Моят профил'),field(t('Display name','Име'),'name',person),f=>{if(!f.name.trim())return t('Enter a name.','Въведете име.');person=f.name.trim()})}
function density(){form(t('Appearance','Изглед'),select(t('Activity rows','Редове в движенията'),'size',choices(t(['Comfortable','Compact'],['Стандартни','Компактни'])),+compact),f=>{compact=!!+f.size})}
function reportCurrency(){
 form(t('Money and currency','Пари и валута'),select(t('Default currency','Основна валута'),'c',currencyOptions(),base)+note(t('Sets the first currency shown on Home. No amounts are converted.','Избира коя валута виждате първо. Сумите не се превалутират.')),f=>{base=currency=f.c;category=-1})
}
function periodSettings(){
 form(t('When does your financial month begin?','Кога започва финансовият ви месец?'),note(t('Paid on the 25th? Track from payday to the day before your next one.','Получавате заплата на 25-и? Следете разходите от заплата до заплата.'))+
 field(t('First day','Начален ден'),'start',payday,'type="number" min="1" max="31" required')+
 `<small>${t('Shorter months use their last day. Dates use the Sofia time zone.','При по-кратки месеци използваме последния ден. Датите са по софийско време.')}</small>`,f=>{
 payday=+f.start;period=2;custom=null;shift=0;category=-1
 },save(),f=>+f.start>=1&&+f.start<=31?note(span(...budget(today,+f.start))):'')
}
function privacy(){sheet(t('Privacy and security','Поверителност и сигурност'),note(t('These examples live in this tab. The preview has no access to real accounts, passwords or bank services.','Примерните данни са само в този раздел. Прототипът няма достъп до реални сметки, пароли или банки.'))+btn(t('Reset demo','Отначало'),'location.reload()'))}
function help(){sheet(t('How Spendime works','Как работи Spendime'),note(t('Balance tracks cash movements. Spending uses the purchase date after money comes back. Spread cost shares a purchase across the days you use it.','Наличността следва движенията по сметките. Върнатите пари намаляват разхода към датата на покупката. Разпределените разходи отчитат дните на ползване.'))+action('target',t('Plan or track spending','Планиране и проследяване'),'newGroup()')+action('list',pages().activity,"go('activity')"))}
function manage(){
 const names=pages()
 if(page==='settings')return settings()
 if(page==='accounts'||page==='account'&&!account(id))return accountPage()
 if(page==='account')return accountInfo(account(id))
 if(['projects','events'].includes(page))return groupPage(page==='projects')
 let body=''
 if(page==='categories')body=btn(icon('plus')+t('Add category','Нова категория'),'addCat()')+cats.map((_,i)=>action('tag',esc(catName(i)),`go('activity',0,{cat:'${i}'})`,i===5?'':kinds()[[6,7].includes(i)?1:0])).join('')
 if(page==='regular')body=note(t('Planned payments do not change balances until recorded.','Планираните плащания променят наличността само след записване.'))+action('calendar','City Living · €720',"go('activity',0,{q:'City Living'})",t('Monthly · next on 4 January 2027 · View history','Всеки месец · следващо на 4 януари 2027 г. · История'))
 if(page==='regular')body+=records().filter(r=>r.rule).map(r=>action('clock',esc(display(r)),`reminder(${r.id})`,date(day(r.rule.next),true)+' · '+money(r.v,curr(r)))).join('')
 if(page==='assets')body=head(t('Contributions','Вноски'))+items(records().filter(r=>r.k===6))
 if(page==='loans')body=head(t('Owed to me','Дължат ми'))+items(records().filter(r=>r.k===5))+head(t('Loan payments','Вноски по заеми'))+items(records().filter(r=>r.k===7))
 if(owner&&page==='banks')body=note(t('Fictional connections only. Disconnecting keeps your history.','Примерни връзки. След прекъсване историята се запазва.'))+accounts.filter(a=>[1,3].includes(a.id)).map(a=>action('bank',esc(a.n),`connection(${a.id})`,a.bank?t('Connected','Свързана'):t('Disconnected','Прекъсната'))).join('')+action('list',names.review,"go('review')")
 if(owner&&page==='review')body=note(t('Open an imported entry to review it or identify a transfer.','Отворете внесен запис, за да го проверите или разпознаете превод.'))+items(records().filter(r=>r.imported))
 return heading(names[page])+body
}
function addCat(){form(t('New expense category','Нова категория за разходи'),field(t('Name','Име'),'n'),f=>{if(!f.n.trim())return t('Enter a name','Въведете име');cats.push([f.n.trim(),f.n.trim()])})}
function connection(i){
 if(!owner)return
 const a=account(i),n=a.bank?t('Disconnect','Прекъсни връзката'):t('Connect demo bank','Свържи примерна банка')
 form(esc(a.n),note(t('This only changes the demo connection. Your recorded entries stay intact.','Променя се само примерната връзка. Записите ви се запазват.')),()=>{a.bank=!a.bank},n)
}
