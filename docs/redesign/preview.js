const $=s=>document.querySelector(s), modal=$('dialog')
const paths={
 home:'M3 10 12 3 21 10V21H15V14H9V21H3Z',list:'M5 3V21L8 19 12 21 16 19 19 21V3L16 5 12 3 8 5Z M9 10H15 M9 14H13',
 plus:'M4 12H20 M12 4V20',wallet:'M21 7H3Q2 4 5 4H18V7 M3 7V20H21V7 M21 12H15V16H21',
 more:'M4 6H20 M4 12H20 M4 18H20',next:'M9 6L15 12 9 18',x:'M6 6L18 18 M18 6L6 18',
 food:'M4 3V10Q8 14 12 10V3 M8 3V21 M20 21V3Q15 6 16 14H20',
 bag:'M4 8H20L21 21H3Z M8 10V7Q8 0 16 5V10',train:'M5 17V4H19V17Z M5 11H19 M8 17L5 21 M16 17L19 21 M8 14H9 M15 14H16',
 in:'M19 5L5 19 M5 8V19H16',reset:'M4 5V11H10 M4 11A8 8 0 1 1 6 18'}
const icon=k=>'<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+paths[k]+'"/></svg>'

Object.assign(paths,{
 calendar:'M3 5H21V21H3Z M3 10H21 M8 3V7 M16 3V7',back:'M20 12H4 M11 5L4 12 11 19',
 tag:'M3 3H12L22 13 13 22 3 12Z M8 8H8.5',bank:'M2 9L12 3 22 9Z M6 12V18 M12 12V18 M18 12V18 M3 21H21',
 transfer:'M3 7H21L16 2 M21 17H3L8 22',filter:'M3 7H10 M14 7H21 M10 5V9 M3 17H14 M18 17H21 M15 15V19',
 target:'M21 12A9 9 0 1 1 3 12A9 9 0 1 1 21 12 M16 12A4 4 0 1 1 8 12A4 4 0 1 1 16 12',
 check:'M4 13L9 18 20 6',trend:'M3 19L10 11 14 15 21 5 M15 5H21V11',clock:'M21 12A9 9 0 1 1 3 12A9 9 0 1 1 21 12 M12 6V12L16 14',
 settings:'M10 2H14L15 5 17 6 20 5 22 9 19.5 11V13L22 15 20 19 17 18 15 19 14 22H10L9 19 7 18 4 19 2 15 4.5 13V11L2 9 4 5 7 6 9 5Z M15.5 12A3.5 3.5 0 1 1 8.5 12A3.5 3.5 0 1 1 15.5 12',out:'M5 19L19 5 M8 5H19V16'
})
const esc=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
const btn=(text,fn,cls='link',attrs='')=>`<button type="button" class="${cls}" onclick="${fn}" ${attrs}>${text}</button>`
const aria=name=>`aria-label="${esc(name)}"`
const pressed=yes=>`aria-pressed="${!!yes}"`
const pair=(a,b)=>`<div class="row"><span>${a}</span><b>${b}</b></div>`
const head=(name,action='')=>`<div class="row"><h2>${name}</h2>${action}</div>`
const heading=(name,action='')=>`<div class="row"><h1>${name}</h1>${action}</div>`
const note=s=>`<div class="note">${s}</div>`
const empty=()=>note(t('No entries here yet.','Все още няма записи.'))
const action=(k,name,fn,help='')=>btn(`${icon(k)}<span>${name}${help?`<small>${help}</small>`:''}</span>${icon('next')}`,fn,'sheetAction')
const field=(label,key,value='',attrs='required')=>`<label>${label}<input name="${key}" value="${esc(value)}" ${attrs}></label>`
const amount=(label,v='',key='amount')=>field(label,key,v,'inputmode="decimal" required maxlength="14"')
const dateField=(label,key,d)=>field(label,key,d?iso(d):'',`type="date" min="${iso(earliest)}" max="${iso(today)}" required`)
function select(label,key,options,value){
 return `<label>${label}<select name="${key}">${options.map(([id,n])=>`<option value="${esc(id)}" ${String(id)===String(value)?'selected':''}>${esc(n)}</option>`).join('')}</select></label>`
}
const choices=list=>list.map((n,i)=>[i,n])
const tabs=(list,value,run)=>`<div class="tabs">${list.map((name,i)=>btn(name,run(i),'',pressed(i===value))).join('')}</div>`
const acctOptions=c=>active(c).map(a=>[a.id,a.n+' · '+a.c])
const catOptions=(inc=false)=>cats.flatMap((x,i)=>(i===5||[6,7].includes(i)===inc)?[[i,catName(i)]]:[])
const save=()=>t('Save','Запази')
function sheet(name,body){
 modal.innerHTML=`<div class="row"><h2 id="sheetTitle" tabindex="-1">${name}</h2>${btn(icon('x'),'modal.close()','close',aria(t('Close','Затвори')))}</div>${body}`
 if(!modal.open)modal.showModal()
 modal.scrollTop=0;$('#sheetTitle').focus({preventScroll:true})
}
modal.onclick=e=>{if(e.target===modal&&e.clientY<modal.getBoundingClientRect().top)modal.close()}
function form(name,body,commit,label=save(),preview){
 sheet(name,`<form>${body}<div id="output" aria-live="polite"></div><p role="alert" class="bad"></p><button class="primary">${label}</button></form>`)
 const el=$('dialog form'),read=()=>Object.fromEntries(new FormData(el))
 el.oninput=()=>{el.querySelector('[role=alert]').textContent='';if(preview)$('#output').innerHTML=preview(read())}
 el.oninput()
 el.onsubmit=e=>{
  e.preventDefault()
  const err=commit(read())
  if(typeof err==='string'){el.querySelector('[role=alert]').textContent=err;return}
  if(el.isConnected)done()
 }
}
const invalid=()=>t('Check the amount and try again.','Проверете сумата и опитайте отново.')
const positive=v=>Number.isSafeInteger(v)&&v>0
let timer
function done(message= t('Saved','Запазено')){
 modal.close();render();clearTimeout(timer);$('#status').textContent=message
 timer=setTimeout(()=>$('#status').textContent='',1900)
}
let page='home',id=0,filters={},selected=null
const positions={}
const key=()=>page+'-'+id
function snapshot(){return {page,id,filters,period,shift,custom,metric,category,currency,y:scrollY}}
function go(next,item=0,f){
 modal.close()
 positions[key()]=scrollY
 history.replaceState(snapshot(),'')
 page=next;id=item;selected=null
 if(f)filters=f
 history.pushState(snapshot(),'',`#${page}${id?'-'+id:''}`)
 render();$('main').focus({preventScroll:true});scrollTo(0,f?0:positions[key()]||0)
}
function startPreview(){
 history.scrollRestoration='manual'
 history.replaceState(snapshot(),'','#home')
 window.onpopstate=e=>{
  if(!e.state)return
  modal.close();selected=null
  ;({page,id,filters,period,shift,custom,metric,category,currency}=e.state)
  if(!owner&&['banks','review'].includes(page))page='settings'
  render();scrollTo(0,e.state.y)
 }
 render()
}
const pages=()=>({
 home:t('Home','Начало'),activity:t('Activity','Движения'),accounts:t('Accounts','Сметки'),more:t('More','Още'),settings:t('Settings','Настройки'),
 categories:t('Categories','Категории'),projects:t('Project budgets','Бюджети за проекти'),events:t('Events','Събития'),regular:t('Regular payments','Редовни плащания'),assets:t('Assets','Активи'),loans:t('Debts and loans','Дългове и заеми'),banks:t('Bank connections','Свързани банки'),review:t('Review bank transactions','Преглед на банковите операции')
})
function render(){
 document.documentElement.lang=bg?'bg':'en'
 document.documentElement.dataset.density=compact?'compact':'normal'
 const names=pages(),nav=['home','activity','add','accounts','more']
 const current=page==='account'?'accounts':nav.includes(page)?page:'more'
 $('header').innerHTML=`<b>${btn('<img src="mark-1.svg" alt="">Spendime',"go('home')",'')}</b>
 <nav>${nav.map((k,i)=>btn(icon(['home','list','plus','wallet','more'][i])+(names[k]||''),i===2?'quick()':i===4?'more()':`go('${k}')`,i===2?'primary':'',i===2?aria(t('Add','Добави')):current===k?'aria-current="page"':'')).join('')}</nav>`+btn(bg?'EN':'БГ','bg=!bg;render()','',aria(bg?'English':'Български'))
 $('main').className=page==='home'?'home':''
 $('main').setAttribute('aria-label',names[page]||names.accounts)
 document.title=(names[page]||names.accounts)+' · Spendime'
 $('main').innerHTML=page==='home'?home():page==='activity'?activity():manage()
 $('footer').innerHTML=`<span>${t('Fictional data','Примерни данни')} · ${date(today,true)}</span>`+btn(icon('reset')+t('Reset demo','Отначало'),'location.reload()','link')
 if($('.plot'))wireChart()
}
function more(){
 const names=pages()
 const block=(title,keys)=>`<h3>${title}</h3><div class="menu">${keys.map(([k,i])=>btn(icon(i)+names[k],`go('${k}')`,'')).join('')}</div>`
 sheet(names.more,action('settings',names.settings,"go('settings')")+
 block(t('Organize spending','Организиране на разходите'),[['categories','tag'],['projects','target'],['events','calendar'],['regular','clock']])+
 block(t('Assets and debts','Имущество и дългове'),[['assets','trend'],['loans','transfer']])+
 (owner?block(t('Banking','Банкиране'),[['banks','bank'],['review','list']]):''))
}
