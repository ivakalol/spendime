// Fictional local calendar days. Values are signed integer cents.
const DAY=86400000, day=s=>Date.parse(s+'T00:00:00Z')/DAY, iso=d=>new Date(d*DAY).toISOString().slice(0,10)
const today=day('2026-12-31'), earliest=day('2025-01-01')
const date=(d,full=false)=>new Date(d*DAY).toLocaleDateString(bg?'bg-BG':'en-GB',{day:'numeric',month:full?'long':'short',year:full?'numeric':undefined,timeZone:'UTC'})
const span=(a,b)=>a===b?date(a,true):date(a,iso(a).slice(0,4)!==iso(b).slice(0,4))+' – '+date(b,true)
function month(d,offset=0,start=1){
 const dt=new Date(d*DAY), y=dt.getUTCFullYear(),m=dt.getUTCMonth()+offset
 return Math.min(Date.UTC(y,m,start),Date.UTC(y,m+1,0))/DAY
}
function budget(d,start,offset=0){
 const n=(d<month(d,0,start)?-1:0)+offset
 return [month(d,n,start),month(d,n+1,start)-1]
}
let bg=false,currency='EUR',base='EUR',payday=1,owner=true,compact=false,person='Alex',seq=0
let period=2,metric=0,shift=0,custom=null,category=-1
const t=(a,b)=>bg?b:a
const sum=(list,fn=x=>x.v)=>list.reduce((v,r)=>v+fn(r),0)
const money=(n,c=currency,exact=false)=>new Intl.NumberFormat(bg?'bg-BG':'en-IE',{style:'currency',currency:c,minimumFractionDigits:exact||n%100?2:0,maximumFractionDigits:2}).format(n/100)
function cents(v){
 const match=/^(-?)(\d{1,10})(?:[.,](\d{1,2}))?$/.exec(String(v).trim())
 return match?(match[1]?-1:1)*(Number(match[2])*100+Number((match[3]||'').padEnd(2,'0'))):NaN
}
const colors=['#008678','#d98b35','#8469be','#4381c0','#ad5467','#727e75','#00796d','#9a5322']
const cats=[['Housing','Жилище'],['Groceries','Храна'],['Dining','Заведения'],['Travel','Пътувания'],['Shopping','Покупки'],['Uncategorized','Без категория'],['Salary','Заплата'],['Other income','Други доходи']]
const catName=i=>t(...cats[i]),color=i=>colors[i%colors.length]
const types=()=>t(['Current account','Cash','Savings','Credit card','Investments','Other'],['Разплащателна сметка','В брой','Спестявания','Кредитна карта','Инвестиции','Друго'])
const kinds=()=>t(['Expense','Income','Transfer','Paid back','Refund','Money lent','Investment','Loan payment'],['Разход','Доход','Превод','Върнати пари','Възстановена сума','Дадени назаем','Инвестиция','Вноска по заем'])
const accounts=[
 {id:1,n:'Everyday',kind:0,c:'EUR',opening:189550,col:'#146960',bank:true},
 {id:2,n:'Wallet',kind:1,c:'EUR',opening:24000,col:'#a05c31'},
 {id:3,n:'Reserve',kind:2,c:'EUR',opening:175000,col:'#7554a4',bank:true},
 {id:4,n:'Travel',kind:0,c:'USD',opening:31500,col:'#376e98'},
 {id:5,n:'Campus',kind:0,c:'EUR',opening:0,col:'#526961',archived:true}]
const groups=[{id:1,n:'Studio renovation',limit:150000,c:'EUR'},{id:2,n:'Sofia weekend',limit:0,c:'EUR'}]
const transactions=[]
function post(data){
 const r={id:++seq,h:12,a:1,k:0,cat:5,...data}
 transactions.push(r)
 return r
}
for(let m=0;m<24;m++){
 const d=Date.UTC(2025,m,1)/DAY-1
 const add=(when,n,v,cat,extra)=>post({d:d+when,n,v,cat,k:v>0?1:0,...extra})
 add(2,'Studio North',165000+m*200,6)
 add(4,'City Living',-72000,0)
 add(7,'Market Hall',-11680-m*35,1)
 add(10,'Metro',-4250,3)
 add(12,'Home Studio',46000,7)
 add(14,'Fresh Market',-10385,1)
 add(16,'Bistro 12',-4200,2,{a:2})
 add(17,'ATM',-5000,5,{k:2,to:2})
 add(20,'Design Lab',-49400-(m%4)*4200,4,{project:m===23?1:0})
 add(23,'Green Kitchen',-3370,2)
 add(26,'Lidl',-8325,1)
}
post({d:today-78,n:'Niko',v:-8000,k:5})
post({d:today-48,n:'Index fund',v:-21000,k:6})
post({d:today-40,n:'Bike loan',v:-8500,k:7})
post({d:today-32,n:'Ski pass',v:-18000,cat:3,days:90})
post({d:today-19,n:'Oak desk & delivery',v:-31800,cat:4,project:1})
post({d:today-16,n:'City bicycle • annual membership',v:-36500,cat:3,days:365})
post({d:today-9,n:'Sofia Central',v:-12800,cat:3,event:2})
post({d:today-5,n:'Blue Bottle',v:-1250,cat:2,a:4})
let cafe=post({d:today-4,n:'Café Roma',v:-5800,cat:2,event:2})
post({d:today-3,n:'Toni',v:1800,k:3,parent:cafe.id})
post({d:today-2,n:'Nordic Design Collective • custom handles for the kitchen cabinets and hallway',v:-6750,cat:5,project:1})
post({d:today-1,h:10,n:'Everyday → Reserve',v:-10200,imported:true})
post({d:today-1,h:11,n:'Reserve',k:1,v:10000,a:3,imported:true})
post({d:today,h:10,n:'Fresh Market',v:-2850,cat:1})
post({d:today,h:18,n:'Dinner with Mira',v:-6000,cat:2})
post({d:today,h:19,n:'Mira',k:1,v:10000,cat:7,imported:true})
const account=id=>accounts.find(a=>a.id===id),tx=id=>transactions.find(r=>r.id===id),group=id=>groups.find(g=>g.id===id)
const curr=r=>account(r.a).c
const active=(c)=>accounts.filter(a=>!a.archived&&(!c||a.c===c))
const currencies=()=>[...new Set([base,...active().map(a=>a.c)])]
const records=()=>transactions.filter(r=>!r.void).sort((a,b)=>b.d-a.d||b.h-a.h||b.id-a.id)
const allocatedTotal=x=>sum(x.parts||[])
const leftOn=x=>x.v-allocatedTotal(x)
const related=r=>records().flatMap(x=>{
 const part=x.parts?.find(p=>p.expense===r.id)
 return part?[{...x,v:part.v,allocation:true}]:x.parent===r.id?[x]:[]
})
const root=r=>r.parent?tx(r.parent):r
const cat=r=>root(r).cat
const due=r=>-r.v-sum(related(r))
const cost=r=>r.k===0?due(r):r.k===2?r.fee||0:0
const income=r=>r.k===1?(!r.parts?.length||r.mixed?leftOn(r):0):0
const movement=(r,id)=>r.a===id?r.v:r.to===id?-r.v-(r.fee||0):0
function balance(a,d=today,h=23){
 return a.opening+sum(transactions,r=>{
  if(r.void)return 0
  const to=r.to===a.id,when=to?r.toDay??r.d:r.d,hour=to?r.toHour??r.h:r.h
  return when<d||when===d&&hour<=h?movement(r,a.id):0
 })
}
const total=(c,d=today,h=23)=>sum(active(c),a=>balance(a,d,h))
function range(){
 if(custom)return custom
 if(period===2){const [a,b]=budget(today,payday,shift);return [a,Math.min(b,today)]}
 if(period>=3){const n=period===3?6:12;return [month(today,1-n+n*shift),month(today,1+n*shift)-1]}
 const n=period===0?1:7
 return [today+shift*n-n+1,today+shift*n]
}
const within=(r,[a,b])=>r.d>=a&&r.d<=b
const report=()=>records().filter(r=>curr(r)===currency&&within(r,range()))
