function changePeriod(n){period=n;custom=null;shift=0;category=-1;render()}
function dates(){
 const [a,b]=range()
 form(t('Choose dates','Изберете период'),dateField(t('From','От'),'from',a)+dateField(t('Through','До'),'to',b),f=>{
 if(f.from>f.to)return t('Start with the earlier date.','Началната дата трябва да е по-ранна.')
 custom=[day(f.from),day(f.to)];category=-1
 },t('Show period','Покажи периода'))
}
function moveTime(n){
 if(custom){const [a,b]=custom,step=b-a+1;custom=[a+n*step,Math.min(today,b+n*step)]}
 else shift+=n
 category=-1;render()
}
function dateBar(){
 const [a,b]=range()
 return tabs(t(['Day','Week','Month','6 mo','Year'],['Ден','Седмица','Месец','6 мес.','Година']),custom?-1:period,i=>`changePeriod(${i})`)+
 `<div class="datebar">${btn(icon('next'),'moveTime(-1)','close',aria(t('Previous period','Предишен период'))+(a<=earliest||custom&&a-(b-a+1)<earliest?' disabled':''))}
 ${btn(icon('calendar')+span(a,b),'dates()','link')}${btn(icon('next'),'moveTime(1)','close',aria(t('Next period','Следващ период'))+(b===today?' disabled':''))}</div>`
}
let points=[],chartMetric,chartCurrency
function chart(ac){
 const [a,b]=range(),hourly=a===b,monthly=b-a>89
 chartMetric=ac?0:metric;chartCurrency=ac?ac.c:currency
 const data=records().filter(r=>curr(r)===chartCurrency)
 points=[]
 for(let d=a;d<=b;){
  const end=monthly?Math.min(b,month(d,1)-1):d
  for(let h=hourly?0:23;h<=23;h++){
   let v
   if(!chartMetric)v=ac?balance(ac,end,h):total(currency,end,h)
   else if(chartMetric===1)v=sum(data,r=>r.d>=d&&r.d<=end&&(!hourly||r.h===h)?cost(r):0)
   else v=Math.round(sum(data,r=>{
    const n=r.days||1,overlap=Math.max(0,Math.min(end,r.d+n-1)-Math.max(d,r.d)+1)
    if(hourly&&h!==(n>1?0:r.h))return 0
    return Math.round(cost(r)*10000/n)*overlap
   })/10000)
   const owed=!chartMetric&&!ac?sum(data.filter(r=>r.k===5&&(r.d<end||r.d===end&&r.h<=h)),r=>-r.v-sum(related(r).filter(x=>x.d<end||x.d===end&&x.h<=h))):0
   points.push({v,owed,label:hourly?`${date(d)} · ${String(h).padStart(2,'0')}:00–${String(h).padStart(2,'0')}:59`:span(d,end)})
  }
  d=end+1
 }
 const vs=points.map(p=>p.v),min=chartMetric?0:Math.min(...vs),max=Math.max(...vs)
 const w=100/points.length
 let grid=[10,50,90].map(y=>`<path d="M0 ${y}H100" stroke="#cfdbd6" stroke-dasharray="3 4" vector-effect="non-scaling-stroke"/>`).join('')
 points.forEach((p,i)=>{
 p.x=chartMetric?w*(i+.5):100*i/(points.length-1)
 p.y=max===min?(chartMetric?90:50):90-80*(p.v-min)/(max-min)
 })
 const line=points.map((p,i)=>`${i?'L':'M'}${p.x} ${p.y}`).join(' ')
 let bars=points.map(p=>`<rect x="${p.x-.38*w}" width="${.76*w}" y="${p.y}" height="${90-p.y}" fill="${chartMetric===1?'#00796d':'#7652a2'}"/>`).join('')
 const explanation=[
 hourly?t('Balance at the end of each hour.','Наличност в края на всеки час.'):monthly?t('Balance at the end of each period.','Наличност в края на всеки период.'):t('Balance at the end of each day.','Наличност в края на всеки ден.'),
 t('Spending after refunds and repayments.','Разходи след приспадане на върнатите суми.'),
 t('Purchases spread over the days you use them.','Разходите са разпределени по дни на ползване.')][chartMetric]
 return `<div class="plot" role="slider" tabindex="0" aria-label="${explanation}" aria-valuemin="1" aria-valuemax="${points.length}">
 <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">${grid}${chartMetric?bars:`<path d="${line} L100 100H0Z" fill="#dff3ea" opacity=".8"/><path d="${line}" fill="none" stroke="#00796d" stroke-linejoin="round" stroke-width="2.6" vector-effect="non-scaling-stroke"/>`}</svg>
 <span class="axis" style="top:0">${money(max,chartCurrency)}</span>${min!==max?`<span class="axis" style="bottom:0">${money(min,chartCurrency)}</span>`:''}<div class="cursor" hidden></div></div>
 <div class="row axis"><span>${hourly?'00:00':date(a)}</span><span>${hourly?'23:59':date(b)}</span></div>
 <div class="caption"><span>${explanation}</span>${btn(t('Explore','Разгледай'),'explore()','link')}</div>`
}
function explore(){
 sheet(t('Values over time','Стойности по периоди'),points.map(p=>pair(p.label,money(p.v,chartCurrency,true))).join(''))
}
function wireChart(){
 const el=$('.plot'),cursor=$('.cursor'),out=$('.caption'),initial=out.innerHTML
 let idx=points.length-1,drag=false
 function read(i,show=true){
 idx=Math.min(points.length-1,Math.max(0,i))
 const p=points[idx],v=money(p.v,chartCurrency,true)
 el.setAttribute('aria-valuenow',idx+1);el.setAttribute('aria-valuetext',p.label+' · '+v)
 cursor.hidden=!show;cursor.style.left=p.x+'%';cursor.style.setProperty('--y',p.y+'%')
 out.innerHTML=show?`<span>${p.label}${p.owed?'<small>'+t('Owed to you','Дължат ви')+' · '+money(p.owed,chartCurrency,true)+'</small>':''}</span><b>${v}</b>`:initial
 }
 const move=e=>{const box=el.getBoundingClientRect();const f=(e.clientX-box.left)/box.width;read(chartMetric?Math.floor(f*points.length):Math.round(f*(points.length-1)))}
 const clear=()=>{drag=false;read(points.length-1,false)}
 el.onpointerdown=e=>{el.setPointerCapture(e.pointerId);drag=true;move(e)}
 el.onpointermove=e=>{if(drag||e.pointerType==='mouse')move(e)}
 el.onpointerleave=()=>{if(!drag)clear()}
 el.onpointerup=el.onpointercancel=el.onblur=clear
 el.onkeydown=e=>{
 const i={ArrowLeft:idx-1,ArrowRight:idx+1,ArrowDown:idx-1,ArrowUp:idx+1,Home:0,End:points.length-1}[e.key]
 if(i!==undefined){e.preventDefault();read(i)}
 if(e.key==='Escape')clear()
 }
 clear()
}
function drill(which){
 const [from,to]=range()
 go('activity',0,{from,to,c:currency,report:which,cat:which==='recent'&&category>=0?String(category):''})
}
function choose(c){
 category=category===c?-1:c
 render()
 $(`.legend button[data-cat="${c}"]`)?.focus({preventScroll:true})
 if(category>=0&&innerWidth<960) $('.right section').scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
}
function pie(rows,c,interactive=true){
 const total=sum(rows,cost)
 if(!total)return note(t('No spending in this period.','Няма разходи за периода.'))
 let offset=0,rings='',legend=''
 cats.forEach((_,i)=>{
 const v=sum(rows.filter(r=>cat(r)===i),cost)
 if(!v)return
 const pct=100*v/total
 rings+=`<circle ${interactive?`onclick="choose(${i})" style="cursor:pointer"`:''} opacity="${!interactive||category<0||category===i?1:.27}" transform="rotate(-90 60 60)" cx="60" cy="60" r="49" pathLength="100" fill="none" stroke="${color(i)}" stroke-width="16" stroke-dasharray="${Math.max(.05,pct-.55)} 100" stroke-dashoffset="${-offset}"/>`
 offset+=pct
 const line=`<i style="background:${color(i)}"></i>${esc(catName(i))}<b>${money(v,c)}</b>`
 legend+=interactive?btn(line,`choose(${i})`,'',pressed(category===i)+` data-cat="${i}"`):`<div class="row">${line}</div>`
 })
 return `<div class="pie"><div class="ring"><svg aria-hidden="true" viewBox="0 0 120 120">${rings}</svg><div><small>${t('Spent','Разходи')}</small><b>${money(total,c)}</b></div></div><div class="legend">${legend}</div></div>`
}

function positionRows(){
 const rows=records().filter(r=>curr(r)===currency)
 const investments=rows.filter(r=>r.k===6),loans=rows.filter(r=>r.k===5&&due(r)),payments=rows.filter(r=>r.k===7)
 const portfolio=currency==='EUR'?325000:0,principal=currency==='EUR'?53500:0
 return [
 [t('Assets','Активи'),portfolio||-sum(investments),investments,'trend'],
 [t('Owed to you','Дължат ви'),sum(loans,due),loans,'in'],
 [t('You owe','Дължите'),Math.max(0,principal+sum(payments)),payments,'out']
 ]
}
function positionDetail(index){
 const [title,v,list]=positionRows()[index]
 let body=`<p class="money">${money(v)}</p>`
 if(index===0&&currency==='EUR')body+=note(pair('Index fund',date(today,true))+t('Latest valuation includes contributions.','Последната оценка включва направените вноски.'))
 if(index===2)body+=pair(t('Bike loan · starting debt','Заем за велосипед · начална сума'),money(53500))
 sheet(title,body+items(list))
}
function card(){
 const rows=positionRows().map(([name,v,list,k],i)=>v?btn(icon(k)+`<span>${name}</span><b>${money(v)}</b>`+icon('next'),`positionDetail(${i})`,'position'):'').join('')
 return `<div class="signature">${btn(`<span>${icon('wallet')}${t('Account balance','Наличност по сметки')} · ${currency}${icon('next')}</span><div class="money">${money(total(currency),currency,true)}</div>`,'overview()','balance')}${rows?`<div class="breakdown">${rows}</div>`:''}</div>`
}

function home(){
 const rows=report(),inc=sum(rows,income),spent=sum(rows,cost)
 return `<div class="left"><section class="hero">${card()}
 <div class="wrap">${currencies().filter(c=>c!==currency).map(c=>btn(`${c} · ${money(total(c),c)} ${icon('next')}`,`currency='${c}';category=-1;render()`)).join('')}</div></section>
 <section>
 <div class="metric">${t(['Balance','Spending','Spread cost'],['Наличност','Разходи','По дни']).map((n,i)=>btn(icon(['trend','out','calendar'][i])+n,`metric=${i};render()`,'',pressed(metric===i))).join('')}</div>
 ${dateBar()}${chart()}${allocated()}
 <div class="summary">${[inc,spent,inc-spent].map((v,i)=>btn(`<small>${t(['Income','Spending','Difference'],['Доходи','Разходи','Разлика'])[i]}</small>${money(v)}`,`drill('${['income','cost','net'][i]}')`,'')).join('')}</div></section></div>
 <div class="right"><section>${head(t('Where your money went','За какво харчите'))}${pie(rows,currency)}</section>
 <section>${head(t('Recent activity','Последни движения'),btn(t('See all','Всички'),"drill('recent')"))}
 ${category<0?'':btn(esc(catName(category))+icon('x'),'choose(-1)','chip')}
 ${items(rows.filter(r=>category<0||cat(r)===category).slice(0,5))}</section></div>`
}
