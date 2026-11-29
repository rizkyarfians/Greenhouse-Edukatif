import './screening-score.css';

export const labels={candidate:'Kandidat awal',conditional:'Perlu perlakuan / verifikasi',incomplete:'Data belum lengkap',blocked:'Faktor pembatas terdeteksi'};
const fmt=(value,digits=1)=>value.toLocaleString('id-ID',{maximumFractionDigits:digits});

function node(tag,text,cls) {
 const element=document.createElement(tag);
 if(text!==undefined) element.textContent=text;
 if(cls) element.className=cls;
 return element;
}

export function scoreBar(score, label) {
 const bar=node('meter',undefined,'rc-score-bar');
 bar.min=0;
 bar.max=100;
 bar.value=score;
 bar.setAttribute('aria-label',label);
 return bar;
}

export function factorChecklist(result) {
 const states={
   match:['✓','Sesuai'],
   partial:['◐','Sebagian sesuai'],
   fail:['×','Tidak sesuai'],
   missing:['–','Belum ada data'],
 };
 const checklist=node('ul',undefined,'rc-checklist');
 checklist.setAttribute('aria-label','Faktor penilaian');
 for(const check of result.checks){
   const state=check.score===null?'missing':check.score===1?'match':check.score===0?'fail':'partial';
   const [symbol,status]=states[state];
   const row=node('li',undefined,'rc-check '+state);
   const icon=node('span',symbol,'rc-check-icon');
   icon.setAttribute('aria-hidden','true');
   const content=node('div',undefined,'rc-check-content');
   const heading=node('div',undefined,'rc-check-heading');
   heading.append(node('strong',check.label),node('span',status,'rc-check-state'));
   content.append(heading,node('p',check.reason,'ls-note'));

   if(check.key==='temperature'||check.key==='ph'){
     const temperature=check.key==='temperature';
     const bounds=temperature?result.crop.tempLimit:result.crop.phLimit;
     if(bounds)content.append(node('p','Batas screening '+bounds.join('–')+(temperature?' °C':''),'ls-note'));
     if(check.score!==null){
       const numericScore=check.score*100;
       const line=node('div',undefined,'rc-check-score');
       line.append(scoreBar(numericScore,'Skor '+check.label),node('strong',fmt(numericScore)+'/100'));
       content.append(line);
     }
   } else if(check.score!==null && state==='partial') {
     content.append(node('p','Skor faktor '+fmt(check.score*100)+'/100','ls-note'));
   }
   row.append(icon,content);
   checklist.append(row);
 }
 return checklist;
}

export function scoreCalculation({checks, coverage, score}) {
 const calculation=node('details',undefined,'rc-calculation');
 calculation.append(node('summary','Lihat perhitungan bobot'));
 const scored=checks.filter(check=>check.score!==null);
 const points=scored.reduce((sum,check)=>sum+check.score*check.weight,0);
 for(const {label,score:factorScore,weight} of scored){
   calculation.append(node('p',label+' · '+fmt(factorScore,4)+' × '+weight+' = '+fmt(factorScore*weight,4),'ls-note'));
 }
 calculation.append(node('p',coverage?'Skor = '+fmt(points,4)+' ÷ '+coverage+' × 100 ≈ '+score+' setelah pembulatan.':'Belum ada faktor dengan skor.','ls-note'));
 return calculation;
}
