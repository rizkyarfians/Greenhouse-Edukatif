import {loadLand} from './land-storage.js';
import {accountStorageApi, storageError} from './account-storage-api.js';
import './land-scanner.css';
import './workspace-theme.css';
import './recommendation.css';
import './workflow-theme.css';
import {headerAccount, screeningChat as chat} from './app-header.js';
import {measure} from './land-geometry.js';
import {landType,sameLandType} from './land-type.js';
const $=id=>document.getElementById(id),key='automotion.recommendation.v1';
const demoMode=new URLSearchParams(location.search).get('demo')==='1';
const demoLand={
 version:1,
 name:'Greenhouse demo',
 landType:'greenhouse',
 points:[
   {lat:-7.95,lon:112.63},
   {lat:-7.95,lon:112.6302},
   {lat:-7.9502,lon:112.6302},
   {lat:-7.9502,lon:112.63},
 ],
};
const labels={candidate:'Kandidat awal',conditional:'Perlu perlakuan / verifikasi',incomplete:'Data belum lengkap',blocked:'Faktor pembatas terdeteksi'};
const fmt=(v,d=1)=>Number.isFinite(v)?v.toLocaleString('id-ID',{maximumFractionDigits:d}):'—';
let land=null, input=null, assessment=null, results=[], selected=null, running=false, formVersion=0;
function read(key){try{return JSON.parse(localStorage.getItem(key)||'null');}catch{return null;}}
$('land-info').textContent='Memuat profil lahan…';
$('run').disabled=true;
$('restore').disabled=true;

Promise.all([demoMode ? demoLand : loadLand(), headerAccount]).then(function init([saved, account]) {
const m = saved && measure(saved.points);
if (m?.valid) {
 land = {type:landType(saved.landType), name:saved.name, points:saved.points, areaM2:m.area,
   center:m.center, fingerprint:JSON.stringify(saved.points.map(q=>[q.lat,q.lon]))};
}
$('land-info').textContent=land?land.name+' · '+fmt(land.areaM2)+' m² · '+(land.type==='greenhouse'?'Greenhouse':'Lahan terbuka'):'Belum ada profil valid. Simpan lahan melalui Scan Lahan.';
const greenhouse=land?.type==='greenhouse';
$('indoor-fields').hidden=!greenhouse;
$('indoor-temp').disabled=!greenhouse;
$('climate-info').textContent=greenhouse?'Masukkan suhu rencana di dalam greenhouse. Iklim luar hanya konteks.':'Izinkan historis cuaca untuk memasukkan suhu luar ke penilaian.';
if(greenhouse)$('drain').querySelector('option[value=paddy]').disabled=true;
$('try-demo').hidden=Boolean(land);
$('run').disabled=!land;
$('restore').disabled=!land || demoMode;
$('restore').hidden=demoMode;
$('open-farm').hidden=demoMode;
$('exit-demo').hidden=!demoMode;
if(demoMode){
 $('climate-info').textContent='Input contoh sudah diisi. Klik Analisis tanaman untuk menguji skor, validator, dan chat dengan lahan demo.';
 $('indoor-temp').value='27';
 $('water').value='reliable';
 $('soil').value='loam';
 $('drain').value='good';
 $('ph').value='6.5';
}
const accountRequest = !demoMode && account && account.mode !== 'guest' ? accountStorageApi(account) : null;
function node(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;}
function list(title,items){const d=node('div');d.append(node('strong',title));const u=node('ul');for(const i of items)u.append(node('li',i));d.append(u);return d;}
function scoreBar(score, label) {
 const bar=node('meter',undefined,'rc-score-bar');
 bar.min=0;
 bar.max=100;
 bar.value=score;
 bar.setAttribute('aria-label',label);
 return bar;
}

function factorChecklist(result) {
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
     content.append(node('p','Batas screening '+bounds.join('–')+(temperature?' °C':''),'ls-note'));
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

function scoreDetails(result) {
 const {crop,checks,coverage,score}=result;
 const details=node('details',undefined,'rc-score-details');
 details.append(node('summary','Rincian skor '+crop.name),factorChecklist(result));
 const calculation=node('details',undefined,'rc-calculation');
 calculation.append(node('summary','Lihat perhitungan bobot'));
 const scored=checks.filter(check=>check.score!==null);
 const points=scored.reduce((sum,check)=>sum+check.score*check.weight,0);
 for(const {label,score:factorScore,weight} of scored){
   calculation.append(node('p',label+' · '+fmt(factorScore,4)+' × '+weight+' = '+fmt(factorScore*weight,4),'ls-note'));
 }
 calculation.append(node('p',coverage?'Skor = '+fmt(points,4)+' ÷ '+coverage+' × 100 ≈ '+score+' setelah pembulatan.':'Belum ada faktor dengan skor.','ls-note'));
 details.append(calculation,node('p','Kebutuhan air per siklus (indikatif): '+(crop.waterMm?crop.waterMm.join('–')+' mm, bukan volume irigasi':'belum tersedia untuk profil ini'),'ls-note'));
 return details;
}

function render(){
 $('results').hidden=false;$('crop-list').replaceChildren();
 for(const r of results){const c=r.crop,card=node('article',undefined,'rc-card'),head=node('div',undefined,'rc-head'),name=node('div');name.append(node('h3',c.name),node('small',c.species));head.append(name,node('span',labels[r.verdict],'rc-tag '+r.verdict));card.append(head);
 const stats=node('div',undefined,'rc-stats');
 for(const [title,value] of [['Skor data tersedia',r.score===null?'—':r.score+'/100'],['Cakupan data',r.coverage+'%'],['Umur ilustratif',c.days.join('–')+' hari']]){
   const stat=node('div');
   stat.append(node('small',title),node('strong',value));
   if(title==='Skor data tersedia'&&r.score!==null)stat.append(scoreBar(r.score,'Skor keseluruhan '+c.name));
   stats.append(stat);
 }
 card.append(stats);
 if(r.blocks.length)card.append(list('Faktor pembatas',r.blocks));if(r.missing.length)card.append(list('Data diperlukan',r.missing));if(r.risks.length)card.append(list('Catatan risiko',r.risks));
 card.append(scoreDetails(r));
 const ask=node('button','Tanya soal '+c.name,'secondary');
 ask.type='button';
 ask.addEventListener('click',()=>chat.askAbout(c.id));
 card.append(ask);
 card.append(node('p','Kapasitas geometris: '+fmt(r.population,0)+' '+c.unit+' · jarak asumsi '+fmt(c.spacing[0]*100)+' × '+fmt(c.spacing[1]*100)+' cm','ls-note'));
 const button=node('button',r.verdict==='candidate'?'Pilih kandidat':'Pilih untuk simulasi saja');button.type='button';button.disabled=r.verdict==='blocked';button.addEventListener('click',()=>choose(r));if(!demoMode)card.append(button);$('crop-list').append(card);
 }
}
function choose(r){if(r.verdict==='blocked')return;selected=r;$('plan').hidden=false;$('selection').textContent=r.crop.name+' · '+labels[r.verdict];$('capacity').textContent='Area efektif '+fmt(r.effectiveArea)+' m² · estimasi '+fmt(r.population,0)+' '+r.crop.unit+'. Tidak memperhitungkan polygon aktual, varietas, bedengan atau akses. '+(r.verdict==='candidate'?'Tetap perlu validasi lapangan.':'Hanya untuk simulasi, bukan rekomendasi tanam.');$('plan-status').textContent='';$('plan').scrollIntoView({block:'nearest'});}
function values(){return {indoorTemperature:greenhouse&&$('indoor-temp').value!==''?$('indoor-temp').valueAsNumber:null,water:$('water').value,soil:$('soil').value,drain:$('drain').value,ph:$('ph').value===''?null:$('ph').valueAsNumber,usable:$('usable').valueAsNumber,areaM2:land.areaM2};}
function showAudit(report) {
 const {verification, input, cropClimate} = report;
 const {weather, coverage} = verification;
 const notes = [
   'Hitungan lulus pemeriksaan. Validasi lapangan belum dilakukan.',
   'Metode '+verification.version+' · profil tanaman '+report.modelVersion+' · '+new Date(report.createdAt).toLocaleString('id-ID'),
   'Suhu untuk skor: '+(cropClimate.temperature===null?'belum tersedia':fmt(cropClimate.temperature)+' °C')+' · '+cropClimate.source,
   'Input pengguna: air '+$('water').selectedOptions[0].textContent+', tanah '+$('soil').selectedOptions[0].textContent+
     ', drainase '+$('drain').selectedOptions[0].textContent+', pH '+(input.ph ?? 'belum diketahui')+'.',
   'Area dari patok: '+fmt(verification.areaM2)+' m² · area efektif: luas × '+input.usable+'%.',
 ];
 if (weather.status === 'not-requested') notes.push('Historis cloud tidak diminta.');
 else {
   notes.push(weather.provider+' '+weather.model+' · grid '+weather.resolution+' · '+weather.start+' hingga '+weather.end+'.');
   if (coverage) {
     notes.push('Hari valid: suhu '+coverage.temperature.days+'/'+coverage.temperature.expected+
       ', hujan '+coverage.rain.days+'/'+coverage.rain.expected+'. Suhu historis dipakai mulai cakupan 80%.');
     if (weather.grid.lat !== null && weather.grid.lon !== null) notes.push('Koordinat grid: '+weather.grid.lat+', '+weather.grid.lon+'.');
   } else notes.push('Historis tidak tersedia atau gagal validasi. Lihat faktor yang belum diketahui.');
 }
 const ecocrop = node('a','FAO ECOCROP');
 ecocrop.href = verification.methodology;
 const refs = node('p','Profil ambang dan bobot saat ini bersifat asumsi prototipe. Rujukan metodologi ');
 refs.append(ecocrop);
 if (weather.docs) {
   const source = node('a','Dokumentasi Open‑Meteo');
   source.href = weather.docs;
   refs.append(document.createTextNode(' · '), source);
 }
 $('audit-report').replaceChildren(...notes.map(note=>node('p',note,'ls-note')),refs);
 $('audit-replay').hidden = !report.id;
 $('audit-status').textContent = report.id ? 'Arsip akun: '+report.id : demoMode ? 'Hasil lahan demo.' : 'Hasil sesi tamu.';
}

function displayReport(report) {
 assessment=report;
 results=report.results;
 input=report.input;
 showAudit(report);
 chat.setReport(report, land.name);
 render();
}

function clearResults() {
 assessment=null; selected=null; results=[];
 $('plan').hidden=true;
 $('results').hidden=true;
}

async function analyze() {
 if (running) return false;
 const version=formVersion;
 clearResults();
 input=values();
 running=true;
 $('run').disabled=$('restore').disabled=true;
 $('status').textContent='Memeriksa data dan menghitung di server…';
 try {
   const payload={input, weather:$('screening-weather').checked};
   let report;
   if (accountRequest) {
     report=await accountRequest('screenings',{method:'POST',body:{...payload,expectedFingerprint:land.fingerprint,expectedLandType:land.type}});
   } else {
     const response=await fetch('/api/screening/guest',{method:'POST',headers:{'Content-Type':'application/json'},
       body:JSON.stringify({...payload,profile:saved}),signal:AbortSignal.timeout(12_000)});
     if (!response.ok) throw Object.assign(new Error('Screening failed'),{status:response.status});
     report=await response.json();
   }
   if (version!==formVersion) return false;
   if (report.verification?.fingerprint!==land.fingerprint) throw Object.assign(new Error('Land changed'),{status:409});
   displayReport(report);
   $('status').textContent=results.length+' komoditas dianalisis sebagai screening awal.';
   return true;
 } catch (error) {
   if (version===formVersion) $('status').textContent=error.status===409?'Profil lahan berubah. Muat ulang halaman lalu coba lagi.':
     error.status===429?'Terlalu banyak percobaan. Tunggu satu menit lalu coba lagi.':
     error.status===422?'Hasil ditahan karena pemeriksaan perhitungan gagal.':storageError(error,'menghitung rekomendasi');
   return false;
 } finally {
   running=false;
   $('run').disabled=false;
   $('restore').disabled=demoMode;
 }
}
$('assessment').addEventListener('submit',event=>{event.preventDefault();if(land)analyze();});
$('assessment').addEventListener('input',()=>{
 formVersion++;
 clearResults();
 $('status').textContent='';
});
$('audit-replay').addEventListener('click',async()=>{
 const current=assessment;
 const button=$('audit-replay');
 button.disabled=true;
 try {
   const result=await accountRequest('screenings/'+current.id+'/replay');
   if (current===assessment) $('audit-status').textContent={
     matched:'Hitung ulang dari arsip cocok dengan hasil awal.',
     mismatch:'Hitung ulang berbeda dari hasil awal.',
     'version-unavailable':'Versi metode arsip tidak tersedia untuk hitung ulang.',
   }[result.status];
 } catch(error) {
   if (current===assessment) $('audit-status').textContent=storageError(error,'menghitung ulang');
 } finally {
   button.disabled=false;
 }
});
function plan(){return selected&&assessment?{version:1,landType:land.type,modelVersion:assessment.modelVersion,landFingerprint:land.fingerprint,land:{name:land.name,points:land.points,areaM2:land.areaM2,center:land.center},climateFetchedAt:assessment.verification.weather.fetchedAt||null,climate:assessment.cropClimate,outdoorClimate:assessment.climate,input,selected:selected.crop,assessment:{id:assessment.id,verification:assessment.verification,verdict:selected.verdict,score:selected.score,coverage:selected.coverage,checks:selected.checks,blocks:selected.blocks,risks:selected.risks,missing:selected.missing},effectiveAreaM2:selected.effectiveArea,population:selected.population,createdAt:new Date().toISOString()}:null;}
$('save-plan').addEventListener('click',()=>{const p=plan();if(!p)return;try{localStorage.setItem(key,JSON.stringify(p));$('plan-status').textContent='Rencana disimpan di perangkat ini.';}catch{$('plan-status').textContent='Penyimpanan gagal. Gunakan ekspor JSON.';}});
$('export-plan').addEventListener('click',()=>{const p=plan();if(!p)return;const url=URL.createObjectURL(new Blob([JSON.stringify(p,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='automotion-farm-plan.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});
$('restore').addEventListener('click',async()=>{
 const p=read(key);
 if(!p||p.version!==1||p.landFingerprint!==land.fingerprint||!sameLandType(p.landType,land.type)||!p.input){
   $('status').textContent='Tidak ada rencana yang cocok dengan lahan ini.';
   return;
 }
 for(const k of ['water','soil','drain']){
   const select=$(k);
   if([...select.options].some(o=>o.value===p.input[k]))select.value=p.input[k];
 }
 $('indoor-temp').value=Number.isFinite(p.input.indoorTemperature)?p.input.indoorTemperature:'';
 $('ph').value=Number.isFinite(p.input.ph)&&p.input.ph>=0&&p.input.ph<=14?p.input.ph:'';
 $('usable').value=Number.isFinite(p.input.usable)&&p.input.usable>=1&&p.input.usable<=100?p.input.usable:80;
 if(!$('assessment').reportValidity())return;
 if (accountRequest && p.assessment?.id) {
   clearResults();
   const version=++formVersion;
   running=true;
   $('run').disabled=$('restore').disabled=true;
   try {
     const report=await accountRequest('screenings/'+encodeURIComponent(p.assessment.id));
     if (version!==formVersion) return;
     if (report.verification.fingerprint!==land.fingerprint || report.verification.landType!==land.type) throw new Error('Land changed');
     displayReport(report);
     $('status').textContent='Hasil penilaian asli dibuka dari arsip akun.';
   } catch (error) {
     if (version===formVersion) $('status').textContent=error.status===404?
       'Arsip tidak ditemukan di akun ini. Klik Analisis tanaman untuk penilaian baru.':storageError(error,'membuka arsip');
     return;
   } finally {
     running=false;
     $('run').disabled=false;
   $('restore').disabled=demoMode;
   }
 } else {
   if(!await analyze())return;
   $('status').textContent='Input tersimpan dibuka dan dinilai ulang.';
 }
 const result=results.find(item=>item.crop.id===p.selected?.id);
 if(result&&result.verdict!=='blocked')choose(result);
});
}).catch(error=>{$('land-info').textContent=storageError(error,'memuat profil lahan');});
