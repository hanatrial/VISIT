/* Hitung data halaman insight-mds.html dari Google Sheet Call.
   Dipanggil scripts/pull-call.js tiap tarikan Call (hasil ke Firestore insight_*), atau dijalankan langsung untuk berkas lokal.
   Bagian statis (batas kecamatan, penduduk, sekolah, titik keramaian OSM per kecamatan) ada di
   scripts/insight-static.json; script ini hanya menghitung ulang bagian yang berasal dari sheet.
   Pakai: node scripts/build-insight.js [--file path.xlsx]  (--file = pakai berkas lokal, tanpa unduh) */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.InsightBuild=factory();
})(typeof self!=='undefined'?self:this,function(){
const SHEET_ID='18659aHA0dQiBW-dRd616uOuujYoABeo7l1d2AeUXvsU';
/* Area = satu tab di insight-mds.html, dihitung dari call satu PIC.
   Beberapa area boleh berbagi provinsi (batas kecamatan & potensi dipakai bersama), tetapi data, titik,
   perbandingan bulan, dan database tiap PIC dihitung terpisah. Kunci area = teks tab. */
const AREAS=[
  {key:'Sulawesi Selatan',pic:'Muhammad Imadur',prov:'Sulawesi Selatan',extra:[{pic:'Hibatullah Suryawafi',mds:['Andi Reski']}]},   // extra = MDS dari PIC lain yang ikut tampil di tab ini (Andi Reski, area Bone, sehingga Sinjai terjangkau); uncovered = kabupaten yang selalu abu-abu (mis. ['Sinjai'])
  {key:'Gorontalo',pic:'Muhammad Imadur',prov:'Gorontalo'},
  {key:'Bone, Soppeng, Wajo',pic:'Hibatullah Suryawafi',prov:'Sulawesi Selatan'}
];
const PIC=AREAS[0].pic;
const inScope=r=>r.PIC===PIC||AREAS.some(A=>A.pic===PIC&&(A.extra||[]).some(X=>X.pic===r.PIC&&X.mds.includes(r['Nama MDS'])));   // MDS yang dicakup absensi dan tukar sachet                        // PIC utama: pemilik arsip database format lama (v1)
const PICS=[...new Set(AREAS.map(a=>a.pic))];
const BB={'Sulawesi Selatan':[-8,-1.5,117,122.5],'Gorontalo':[0,1.6,121,124.5]};
const GR=[['NutriSari',['Jeruk Peras','NS Tea','ASO','Mango','Nipis','Anggur','NS Lainnya']],['HI LO',['Matcha','Coklat','Swiss','Thai Tea','White','School','Hilo Lainnya']]];
const PATS=[/JERUK PERAS/,/^NS .*(LEMON|LYCHEE|BLACKCURRANT|PEACH|ORANGE|APPLE) TEA/,/\bASO\b/,/SWEET MANGO/,s=>/JERUK NIPIS/.test(s)&&!/JAHE/.test(s),/ANGGUR/,null,/CREAMY MATCHA/,/^HI ?LO CHOCOLATE PLS/,/SWISS CHOCOLATE/,/THAI TEA/,/WHITE CHOCOLATE/,/HI ?LO SCHOOL/,null];
const OTHER={NUTRISARI:6,'HI LO':13};
const FOKUS=GR.flatMap(g=>g[1]);
FOKUS.push('Peras + ASO'); // indeks 14: visit yang menjual Jeruk Peras atau ASO (dipakai Gorontalo)
FOKUS.push('Milky Mango'); // indeks 15: ditambah di belakang supaya indeks lama tidak bergeser

const iso=v=>new Date(Date.UTC(1899,11,30)+v*864e5).toISOString().slice(0,10);
const parse=s=>{const m=/^(-?\d+\.\d+), ?(-?\d+\.\d+)$/.exec(s||'');return m?[+m[1],+m[2]]:null;};
const kabKey=s=>{s=String(s||'').toLowerCase().replace(/^kab\.\s*/,'').replace(/\bkabupaten\b/,'').trim();
  const kota=/^kota\s+/.test(s);s=s.replace(/^kota\s+/,'').replace(/\bdan\b/g,'').replace(/[^a-z]/g,'');
  return(kota&&s==='gorontalo')?'kotagorontalo':s;};
const inRing=(x,y,r)=>{let c=false;for(let i=0,j=r.length-1;i<r.length;j=i++){const[xi,yi]=r[i],[xj,yj]=r[j];if((yi>y)!==(yj>y)&&x<(xj-xi)*(y-yi)/(yj-yi)+xi)c=!c;}return c;};
const inPoly=(x,y,p)=>inRing(x,y,p[0])&&!p.slice(1).some(h=>inRing(x,y,h));
const pct=arr=>arr.map(v=>{const below=arr.filter(w=>w<v).length,eq=arr.filter(w=>w===v).length;return 100*(below+(eq-1)/2)/Math.max(arr.length-1,1);});

/* ---- Database bulan lalu (arsip per PIC) ----
   Isi: baris PIC yang sudah diringkas per tabel (Call, Order, Merchandise), dikelompokkan per bulan, per PIC.
   Bulan berjalan ikut dicadangkan tiap tarikan: bulan berjalan tidak dipakai untuk "bulan lalu", baru dipakai
   setelah bulan berganti. Tutup bulan = buang bulan tertua sampai tersisa MAKS_BULAN per PIC.
   PIC yang belum punya arsip (mis. Hibatullah) otomatis tidak punya pembanding bulan lalu: halaman hanya
   menampilkan bulan berjalan sampai arsipnya terisi dari tarikan berikutnya. */
const MAKS_BULAN=4; // 3 bulan database + bulan berjalan; dibuang hanya saat pergantian bulan disetujui
const COLS={
  call:['ID Call','Tanggal','Provinsi','Kabupaten'],
  ord:['ID Order','ID Call','Tanggal','Provinsi','Nama MDS','Brand','Nama Item','Value','Koordinat Call','Kode Customer','Nama Customer'],
  mer:['ID Merch','ID Call','Tanggal','Check In','Provinsi','Nama MDS','Kode Customer','Nama Customer','Kabupaten','Tipe Customer','Koordinat Call','Total SKU']
};
const monthOf=v=>iso(v).slice(0,7);
function emptyDb(){return{pics:{}};}
function picRec(db,pic){return db.pics[pic]||(db.pics[pic]={months:{}});}
function pickRows(XLSX,wb,pic){
  const p=pic||PIC;
  const rows=n=>wb.Sheets[n]?XLSX.utils.sheet_to_json(wb.Sheets[n],{defval:null}).filter(r=>r.PIC===p):[];
  return{call:rows('Call'),ord:rows('Order'),mer:rows('Merchandise')};
}
function pickRowsAll(XLSX,wb){
  const keep=new Set(PICS);
  const rows=n=>wb.Sheets[n]?XLSX.utils.sheet_to_json(wb.Sheets[n],{defval:null}).filter(r=>keep.has(r.PIC)):[];
  return{call:rows('Call'),ord:rows('Order'),mer:rows('Merchandise')};
}
/* gabungkan baris sheet ke database per PIC; onlyBefore ('YYYY-MM') = hanya bulan sebelum bulan itu; duplikat (ID sama) diganti yang terbaru */
function mergeIntoDb(db,picked,onlyBefore){
  const added={},keep=new Set(PICS);
  for(const t of ['call','ord','mer']){
    const idc=COLS[t].indexOf(t==='call'?'ID Call':t==='ord'?'ID Order':'ID Merch'),tc=COLS[t].indexOf('Tanggal');
    const idx={};
    for(const src of picked[t]){
      const pic=src.PIC;
      if(!keep.has(pic)||!Number.isFinite(src.Tanggal))continue;
      const row=COLS[t].map(c=>src[c]===undefined?null:src[c]);
      const m=monthOf(row[tc]);if(onlyBefore&&m>=onlyBefore)continue;
      const MD=picRec(db,pic),M=MD.months[m]||(MD.months[m]={call:[],ord:[],mer:[]});
      const ik=pic+'|'+m,map=idx[ik]||(idx[ik]=new Map(M[t].map((r,i)=>[r[idc],i])));
      const k=row[idc];
      if(k!=null&&map.has(k))M[t][map.get(k)]=row;else{M[t].push(row);if(k!=null)map.set(k,M[t].length-1);added[m]=(added[m]||0)+1;}
    }
  }
  return added;
}
function trimDb(db,max){
  const dropped=[];
  for(const rec of Object.values(db.pics)){
    const keys=Object.keys(rec.months).sort(),drop=keys.slice(0,Math.max(0,keys.length-(max||MAKS_BULAN)));
    drop.forEach(k=>{delete rec.months[k];if(!dropped.includes(k))dropped.push(k);});
  }
  return dropped.sort();
}
/* tutup bulan: pindahkan semua bulan yang sudah lewat (sebelum bulan terbaru di sheet) ke database, buang yang tertua */
function closeMonths(db,picked){
  const ds=picked.call.map(r=>r.Tanggal).filter(Number.isFinite);
  if(!ds.length)throw new Error('Sheet tidak punya data call.');
  const current=monthOf(Math.max(...ds));
  const added=mergeIntoDb(db,picked,current);
  const dropped=trimDb(db);
  return{current,added,dropped};
}
function packDb(db){return JSON.stringify({v:2,pics:db.pics});}
function unpackDb(str){
  const o=JSON.parse(str);
  if(o&&o.pics)return{pics:o.pics};
  // format lama (v1): satu PIC, belum dipisah per PIC
  return{pics:{[PIC]:{months:(o&&o.months)||{}}}};
}
function dbExtra(db,pic){
  const ex={call:[],ord:[],mer:[]},rec=db.pics[pic];
  if(!rec)return ex;
  for(const m of Object.keys(rec.months).sort())for(const t of ['call','ord','mer'])
    for(const row of rec.months[m][t]){const o={PIC:pic};COLS[t].forEach((c,i)=>o[c]=row[i]);ex[t].push(o);}
  return ex;
}
const DB_CHUNK=500000;
async function loadDb(fsGet){
  const m=await fsGet('insight_db_meta');
  if(!m||!m.fields||!m.fields.chunkCount)return emptyDb();
  const n=Number(m.fields.chunkCount.integerValue);let str='';
  for(let i=0;i<n;i++){const d=await fsGet('insight_db_chunk_'+i);str+=d&&d.fields?d.fields.data.stringValue:'';}
  return str?unpackDb(str):emptyDb();
}
async function saveDb(db,fsPatch,fsDelete,oldCount){
  const str=packDb(db),ch=[];for(let i=0;i<str.length;i+=DB_CHUNK)ch.push(str.slice(i,i+DB_CHUNK));
  for(let i=0;i<ch.length;i++)await fsPatch('insight_db_chunk_'+i,{data:{stringValue:ch[i]}});
  const months={};for(const[pic,rec]of Object.entries(db.pics))months[pic]=Object.keys(rec.months).sort().join(',');
  await fsPatch('insight_db_meta',{chunkCount:{integerValue:String(ch.length)},updatedAt:{stringValue:new Date().toISOString()},
    months:{stringValue:Object.keys(db.pics).sort().map(p=>p+'='+(months[p]||'')).join(';')}});
  for(let i=ch.length;i<(oldCount||0);i++)await fsDelete('insight_db_chunk_'+i);
  return{chunks:ch.length,bytes:str.length};
}

/* ---- Persetujuan pergantian bulan ----
   Penarikan otomatis berjalan sampai closing bulan berjalan. Begitu sheet berisi bulan yang lebih baru dari bulan yang disetujui,
   data insight berhenti di bulan itu (final) dan menunggu persetujuan pemilik. Setelah disetujui, tarikan berikutnya menutup bulan
   (bulan lama masuk database, bulan tertua dibuang) dan data serta gambar insight diganti dengan bulan baru. */
function liveMonth(picked){const ds=picked.call.map(r=>r.Tanggal).filter(Number.isFinite);return ds.length?monthOf(Math.max(...ds)):null;}
function decideState(state,cm){
  if(!state||!state.month||!cm||cm<=state.month)return{mode:'normal'};
  if(state.approveMonth&&state.approveMonth>=cm)return{mode:'advance'};
  return{mode:'pause',upTo:state.month,pending:cm};
}
async function loadState(fsGet){
  const d=await fsGet('insight_state');if(!d||!d.fields)return null;
  const g=k=>d.fields[k]&&d.fields[k].stringValue||'';
  return{month:g('month'),approveMonth:g('approveMonth'),pendingMonth:g('pendingMonth')};
}
async function saveState(fsPatch,st){
  await fsPatch('insight_state',{month:{stringValue:st.month||''},approveMonth:{stringValue:st.approveMonth||''},pendingMonth:{stringValue:st.pendingMonth||''},updatedAt:{stringValue:new Date().toISOString()}});
}
/* satu pintu untuk pull-call.js dan tarik.js: tentukan mode (normal/pause/advance), tutup bulan bila disetujui, hitung insight */
async function runInsight(env){
  const{XLSX,wb,stat,fsGet,fsPatch,fsDelete}=env;
  const picked=pickRowsAll(XLSX,wb),cm=liveMonth(picked);
  let state=await loadState(fsGet);
  const d=decideState(state,cm);
  const db=await loadDb(fsGet);
  const info={mode:d.mode,cm,approved:state&&state.month||null};
  // Sheet hanya menyimpan sekitar satu bulan: setiap tarikan, baris yang baru dicadangkan ke database (ID yang sama diganti).
  // Tidak ada yang dihapus kecuali pergantian bulan disetujui.
  const added=mergeIntoDb(db,picked,null);
  info.added=Object.values(added).reduce((x,y)=>x+y,0);
  let month;
  if(d.mode==='advance'){
    info.dropped=trimDb(db,MAKS_BULAN);
    state={month:cm,approveMonth:'',pendingMonth:''};await saveState(fsPatch,state);
    month=cm;
  }else if(d.mode==='pause'){
    state=Object.assign({},state,{pendingMonth:cm});await saveState(fsPatch,state);
    month=state.month;
  }else{
    if(!state||!state.month){state={month:cm,approveMonth:'',pendingMonth:''};await saveState(fsPatch,state);}
    month=state.month||cm;
  }
  if(info.added>0||d.mode==='advance'){
    const old=await fsGet('insight_db_meta');const oldCount=old&&old.fields&&old.fields.chunkCount?Number(old.fields.chunkCount.integerValue):0;
    await saveDb(db,fsPatch,fsDelete,oldCount);
  }
  // registry kedai Tukar Sachet (Y): dimuat, ditambah kedai Y baru dari sheet, dan disimpan lagi bila bertambah (tidak pernah dikurangi)
  const tr=await fsGet('insight_tukar');
  let tukarReg={};try{if(tr&&tr.fields&&tr.fields.data&&tr.fields.data.stringValue)tukarReg=JSON.parse(tr.fields.data.stringValue).k||{};}catch(e){tukarReg={};}
  {const allLive0={call:[]};for(const p of PICS)allLive0.call=allLive0.call.concat(pickRows(XLSX,wb,p).call);
   info.tukarBaru=tukarMerge(tukarReg,allLive0);
   if(info.tukarBaru>0||!tr)await fsPatch('insight_tukar',{data:{stringValue:JSON.stringify({v:1,k:tukarReg})}});}
  // Menunggu persetujuan bulan baru: data insight TIDAK diperbarui sama sekali (hanya cadangan database dan penanda di insight_state)
  if(d.mode==='pause')return{out:null,info};
  const out=buildInsight(XLSX,wb,stat,db,{month,tukarReg});
  return{out,info};
}

const prevMonth=m=>{const p=m.split('-').map(Number);return new Date(Date.UTC(p[0],p[1]-2,1)).toISOString().slice(0,7);};
function buildInsight(XLSX,wb,stat,db,opts){
  opts=opts||{};
  const cache={},rowsOf=pic=>cache[pic]||(cache[pic]=pickRows(XLSX,wb,pic));
  const liveOf={};for(const p of PICS)liveOf[p]=rowsOf(p);
  const allLive={call:[],ord:[],mer:[]};
  for(const p of PICS)for(const t of ['call','ord','mer'])allLive[t]=allLive[t].concat(liveOf[p][t]);
  const cmpCm=opts.month||liveMonth(allLive);
  if(!cmpCm)throw new Error('Sheet tidak punya data call.');
  const cmpPm=prevMonth(cmpCm);
  const dbset=new Set();
  for(const p of PICS){const rec=db&&db.pics[p];if(rec)Object.keys(rec.months).forEach(m=>dbset.add(m));}
  const dates=allLive.call.map(r=>r.Tanggal).filter(Number.isFinite);
  const out={generatedAt:new Date().toISOString(),periode:[iso(Math.min(...dates)),iso(Math.max(...dates))],dbMonths:[...dbset].sort(),
    month:cmpCm,pending:opts.pending||null,fokus:FOKUS,groups:GR.map(g=>({b:g[0],n:g[1].length})),prov:{},areas:[],ro3:{}};
  for(const A of AREAS){
    const r=buildArea(A,liveOf[A.pic],stat,db,{cmpCm,cmpPm,liveOf});
    if(!r){console.warn('Area dilewati (data call kurang):',A.key,'/',A.pic);continue;}
    out.prov[A.key]=r.P;out.ro3[A.key]=r.ro3;
    out.areas.push({key:A.key,pic:A.pic,prov:A.prov,month:cmpCm,prevMonth:cmpPm,dbMonths:r.dbMonths,
      before:r.P.cmp.prev.length>0,titik:r.P.titik.length,kec:r.P.kec.filter(k=>k.cov).length,mds:Object.keys(r.P.mds)});
  }
  out.pasar=buildPasar(stat.pasar,allLive,db,cmpCm,cmpPm,stat.pasarBulan,stat.keramaian,stat.titikKerja);
  out.jarang=buildJarang(stat,allLive,db,stat.areaSaya);
  out.absen=buildAbsensi(allLive,cmpCm);
  out.tukar=buildTukarSachet(allLive,cmpCm,opts.tukarReg,stat);
  return out;
}
/* Absensi bulan berjalan per MDS PIC Imadur (tanpa Gorontalo, hari Sabtu tidak dihitung), dari sheet Call (kolom Check In):
   absen = hari dengan minimal 1 call; jam absen = rata-rata check-in call paling pagi tiap hari;
   tel = hari yang call pertamanya lewat 09:00; awal = hari yang call terakhirnya sebelum 16:30; avgL = rata-rata jam check-in call terakhir tiap hari. */
function buildAbsensi(allLive,cm){
  const BAT={};const picName={'Muhammad Imadur':'Imadur','Hibatullah Suryawafi':'Hibatullah'};
  for(const r of allLive.call){
    if(!Number.isFinite(r.Tanggal)||monthOf(r.Tanggal)!==cm||r.Provinsi==='Gorontalo'||!r['Nama MDS']||!inScope(r))continue;
    const dn=Math.floor(r.Tanggal);if(new Date(Date.UTC(1899,11,30)+dn*864e5).getUTCDay()===6)continue;
    const ci=Number(r['Check In']);if(!Number.isFinite(ci))continue;
    const h=(ci%1)*24,m=r['Nama MDS'],o=BAT[m]||(BAT[m]={pic:picName[r.PIC]||r.PIC||'',d:{}});
    const x=o.d[dn]||(o.d[dn]=[h,h]);if(h<x[0])x[0]=h;if(h>x[1])x[1]=h;
  }
  const all=[],allL=[];const rows=Object.entries(BAT).map(([m,o])=>{
    const ds=Object.values(o.d);ds.forEach(x=>{all.push(x[0]);allL.push(x[1]);});
    return{m,pic:o.pic,hari:ds.length,avg:ds.length?+(ds.reduce((a,x)=>a+x[0],0)/ds.length).toFixed(4):null,avgL:ds.length?+(ds.reduce((a,x)=>a+x[1],0)/ds.length).toFixed(4):null,
      tel:ds.filter(x=>x[0]>9).length,awal:ds.filter(x=>x[1]<16.5).length};
  }).sort((a,b)=>b.hari-a.hari||a.m.localeCompare(b.m));
  const dn=Object.values(BAT).flatMap(o=>Object.keys(o.d).map(Number));
  return{month:cm,from:dn.length?iso(Math.min(...dn)):null,to:dn.length?iso(Math.max(...dn)):null,rows,avgAll:all.length?+(all.reduce((a,b)=>a+b,0)/all.length).toFixed(4):null,avgAllL:allL.length?+(allL.reduce((a,b)=>a+b,0)/allL.length).toFixed(4):null};
}
/* Tukar Sachet = kedai yang pernah diinput Y pada kolom "Peserta Loyalty Sachet" (sheet Call), MDS PIC Imadur, tanpa Gorontalo.
   Daftar kedai Y disimpan permanen (registry di Firestore insight_tukar, dicadangkan juga di insight-data.json): tidak dihapus walau
   bulan berganti dan satu kedai hanya dihitung sekali seumur hidup, jadi Y berikutnya di kedai yang sama tidak menambah.
   Kedai dikreditkan ke MDS dan bulan saat pertama kali diinput Y. */
const tukarRows=allLive=>allLive.call.filter(r=>Number.isFinite(r.Tanggal)&&r.Provinsi!=='Gorontalo'&&inScope(r)&&r['Nama MDS']&&r['Kode Customer']);
const isYes=v=>v===true||/^(y|true|ya|yes)$/i.test(String(v||'').trim());
/* tambahkan kedai Y baru ke registry reg ({kode:[nama,mds,tanggalISO,bulan]}); yang sudah ada tidak diubah. Mengembalikan jumlah yang ditambah. */
function tukarMerge(reg,allLive){
  let n=0;
  const rows=tukarRows(allLive).filter(r=>isYes(r['Peserta Loyalty Sachet'])).sort((a,b)=>(a.Tanggal+(Number(a['Check In'])||0))-(b.Tanggal+(Number(b['Check In'])||0)));
  for(const r of rows){const k=String(r['Kode Customer']);if(reg[k])continue;reg[k]=[r['Nama Customer']||k,r['Nama MDS'],iso(Math.floor(r.Tanggal)),monthOf(r.Tanggal)];n++;}
  return n;
}
function buildTukarSachet(allLive,cm,regIn,stat){
  const reg=regIn||{};if(!regIn)tukarMerge(reg,allLive);
  // target = daftar operator penukar per MDS (insight-static.json, tukarTarget); kedai Y yang tidak ada di daftar = kedai baru
  const nm=x=>String(x||'').toLowerCase().replace(/[^a-z0-9]/g,''),al=m=>m==='Musdalifah'?'Nurul Ramadhani':m;
  const tgt=(stat&&stat.tukarTarget)||[],tset=new Set(tgt.map(t=>nm(t[2])));
  const per={};
  const get=m=>per[m]||(per[m]={m,tgt:0,y:0,ok:0,baru:0,add:0});
  for(const r of tukarRows(allLive))if(monthOf(r.Tanggal)===cm)get(r['Nama MDS']);
  for(const t of tgt)get(al(t[0])).tgt++;
  const list=[];
  for(const [k,v] of Object.entries(reg)){const m=v[1],p=get(m),inT=tset.has(nm(v[0]));p.y++;if(inT)p.ok++;else p.baru++;if(v[3]===cm)p.add++;list.push([k,v[0],v[1],v[2],inT?0:1]);}
  const yset=new Set(Object.values(reg).map(v=>nm(v[0])));
  const belum=tgt.filter(t=>!yset.has(nm(t[2]))).map(t=>[al(t[0]),t[2],t[1]]);   // target yang belum Y: [mds, nama, kab/kota]
  const rows=Object.values(per).filter(p=>p.tgt||p.y).sort((a,b)=>b.y-a.y||a.m.localeCompare(b.m));
  const ds=list.map(x=>x[3]).sort();
  return{month:cm,from:ds[0]||null,to:ds.length?ds[ds.length-1]:null,rows,list,belum};
}
/* Pasar: kedai ber-order dalam radius 800 m dari titik pusat pasar (semua MDS digabung), dua bulan terakhir (bulan berjalan + bulan lalu).
   Satu pasar dicatat ke satu MDS, yaitu yang kedai ordernya terbanyak di radius itu. Daftar pasar = stat.pasar (insight-static.json). */
const varian=n=>String(n||'').toUpperCase().replace(/^HI ?LO /,'HILO ').replace(/\s+\d+[A-Z]*X\d+[A-Z]*(X\d+G)?$/,'').replace(/\s+PLS\b.*$/,'').replace(/\s+14GX18PX40S$/,'').replace(/^NS /,'').trim();
function buildPasar(list,allLive,db,cmpCm,cmpPm,namaBulan,keramaian,titikKerja){
  if(!list||!list.length)return null;
  const R=800,rows={ord:allLive.ord.slice(),mer:allLive.mer.slice()},seen={ord:new Set(rows.ord.map(r=>r['ID Order'])),mer:new Set(rows.mer.map(r=>r['ID Merch']))};
  for(const p of PICS){if(!db||!db.pics[p])continue;const ex=dbExtra(db,p);
    for(const r of ex.ord)if(!seen.ord.has(r['ID Order'])){seen.ord.add(r['ID Order']);rows.ord.push(r);}
    for(const r of ex.mer)if(!seen.mer.has(r['ID Merch'])){seen.mer.add(r['ID Merch']);rows.mer.push(r);}}
  const ms=new Set([cmpPm,cmpCm]);   // data yang bergerak (order, Matcha, varian) = dua bulan terakhir
  // order bulan berjalan (sesuai tarikan Call): dasar angka kedai order, kedai Matcha, dan varian
  const ord=rows.ord.filter(r=>Number.isFinite(r.Tanggal)&&ms.has(monthOf(r.Tanggal))&&r.Value>0).map(r=>({m:r['Nama MDS'],k:r['Nama Customer']||r['Kode Customer'],p:parse(r['Koordinat Call']),mt:/MATCHA/.test(String(r['Nama Item']||'').toUpperCase()),v:r.Value,i:varian(r['Nama Item'])})).filter(r=>r.p&&r.k);
  // daftar kedai: semua kedai yang order di sekitar pasar dalam dua bulan terakhir (bulan lalu + bulan berjalan), jadi nama kedai tidak hilang walau bulan ini belum order; angka order/Matcha/varian hanya bulan berjalan
  const daftarBulan=new Set(namaBulan&&namaBulan.length?namaBulan:[cmpPm,cmpCm]);   // bulan yang menentukan daftar nama kedai: dikunci (insight-static.json, pasarBulan), tidak ikut bergeser tiap bulan
  const jejak=[];
  for(const r of rows.ord)if(r.Value>0&&Number.isFinite(r.Tanggal)&&daftarBulan.has(monthOf(r.Tanggal)))jejak.push({m:r['Nama MDS'],k:r['Nama Customer']||r['Kode Customer'],p:parse(r['Koordinat Call'])});
  const out=[];
  for(const L of list){
    const cy=Math.cos(L.lat*Math.PI/180),dist=pt=>Math.hypot((pt[0]-L.lat)*111320,(pt[1]-L.lon)*111320*cy);
    const per={},all=new Set(),mat=new Set(),kd={};let omz=0;
    for(const r of jejak){
      if(!r.p||!r.k||dist(r.p)>R)continue;
      const q=kd[r.k]||(kd[r.k]={n:r.k,v:0,mt:0,m:r.m,vs:new Set(),p:r.p});
    }
    for(const r of ord){
      if(dist(r.p)>R)continue;
      const a=per[r.m]||(per[r.m]={k:new Set(),v:0});a.k.add(r.k);a.v+=r.v;all.add(r.k);omz+=r.v;if(r.mt)mat.add(r.k);
      const q=kd[r.k]||(kd[r.k]={n:r.k,v:0,mt:0,m:r.m,vs:new Set(),p:r.p});q.v+=r.v;if(r.mt)q.mt+=r.v;if(r.i)q.vs.add(r.i);
    }
    const top=Object.entries(per).sort((x,y)=>y[1].k.size-x[1].k.size||y[1].v-x[1].v)[0];
    out.push({n:L.n,mds:top?top[0]:null,order:all.size,matcha:mat.size,omz:Math.round(omz),lat:L.lat,lon:L.lon,total:Object.keys(kd).length,
      kedai:Object.values(kd).sort((x,y)=>(y.mt>0)-(x.mt>0)||y.vs.size-x.vs.size||y.v-x.v||x.n.localeCompare(y.n)).map(x=>[x.n,Math.round(x.v),x.mt>0?1:0,x.m,[...x.vs].sort(),+x.p[0].toFixed(5),+x.p[1].toFixed(5)])});
  }
  /* titik keramaian (>=10 operator dalam radius 100 m): daftar operator tetap dari database (insight-static.json, keramaian); order/Matcha/varian dari order bulan berjalan */
  for(const Kx of (keramaian||[])){
    const RK=100,cy=Math.cos(Kx.lat*Math.PI/180),dist=pt=>Math.hypot((pt[0]-Kx.lat)*111320,(pt[1]-Kx.lon)*111320*cy);
    const kd={},per={},all=new Set(),mat=new Set();let omz=0;
    for(const o of Kx.ops)kd[o[0]]={n:o[0],v:0,mt:0,m:o[1],vs:new Set(),p:[o[2],o[3]]};
    for(const r of ord){
      if(!r.p||dist(r.p)>RK)continue;
      const a=per[r.m]||(per[r.m]={k:new Set(),v:0});a.k.add(r.k);a.v+=r.v;all.add(r.k);omz+=r.v;if(r.mt)mat.add(r.k);
      const q=kd[r.k]||(kd[r.k]={n:r.k,v:0,mt:0,m:r.m,vs:new Set(),p:r.p});q.v+=r.v;if(r.mt)q.mt+=r.v;if(r.i)q.vs.add(r.i);
    }
    const top=Object.entries(per).sort((x,y)=>y[1].k.size-x[1].k.size||y[1].v-x[1].v)[0];
    const dom={};for(const o of Kx.ops)if(o[1])dom[o[1]]=(dom[o[1]]||0)+1;
    const mds=top?top[0]:(Object.entries(dom).sort((x,y)=>y[1]-x[1])[0]||[null])[0];
    out.push({n:Kx.n,k:1,rad:RK,mds,order:all.size,matcha:mat.size,omz:Math.round(omz),lat:Kx.lat,lon:Kx.lon,total:Object.keys(kd).length,
      kedai:Object.values(kd).sort((x,y)=>(y.mt>0)-(x.mt>0)||y.vs.size-x.vs.size||y.v-x.v||x.n.localeCompare(y.n)).map(x=>[x.n,Math.round(x.v),x.mt>0?1:0,x.m,[...x.vs].sort(),+x.p[0].toFixed(5),+x.p[1].toFixed(5)])});
  }
  /* titik perbatasan/pinggiran Syafri-Fikrah (radius 400 m): lokasi dan daftar operator tetap (insight-static.json, titikKerja); status sudah order dari bulan berjalan */
  const sudahAda=new Set();for(const r of out)for(const k of r.kedai)sudahAda.add(k[0]);   // kedai yang sudah ada di daftar pasar atau titik keramaian tidak diulang di sini
  const kerja=[];
  for(const Kx of (titikKerja||[])){
    const RK=Kx.rad||400,cy=Math.cos(Kx.lat*Math.PI/180),dist=pt=>Math.hypot((pt[0]-Kx.lat)*111320,(pt[1]-Kx.lon)*111320*cy);
    const kd={},per={},all=new Set(),mat=new Set();let omz=0;
    for(const o of Kx.ops)if(!sudahAda.has(o[0]))kd[o[0]]={n:o[0],v:0,mt:0,m:o[1],vs:new Set(),p:[o[2],o[3]]};
    for(const r of ord){
      if(!r.p||dist(r.p)>RK||sudahAda.has(r.k))continue;
      all.add(r.k);omz+=r.v;if(r.mt)mat.add(r.k);
      const q=kd[r.k]||(kd[r.k]={n:r.k,v:0,mt:0,m:r.m,vs:new Set(),p:r.p});q.v+=r.v;if(r.mt)q.mt+=r.v;if(r.i)q.vs.add(r.i);
    }
    const dom={};for(const o of Kx.ops)if(o[1])dom[o[1]]=(dom[o[1]]||0)+1;
    for(const k of Object.keys(kd))sudahAda.add(k);   // antar titik juga tidak boleh dobel
    kerja.push({n:Kx.n,g:Kx.g,rad:RK,mds:(Object.entries(dom).sort((x,y)=>y[1]-x[1])[0]||[null])[0],order:all.size,matcha:mat.size,omz:Math.round(omz),lat:Kx.lat,lon:Kx.lon,total:Object.keys(kd).length,
      kedai:Object.values(kd).sort((x,y)=>(x.v>0)-(y.v>0)||x.n.localeCompare(y.n)).map(x=>[x.n,Math.round(x.v),x.mt>0?1:0,x.m,[...x.vs].sort(),+x.p[0].toFixed(5),+x.p[1].toFixed(5)])});
  }
  return{months:[cmpPm,cmpCm],listMonths:[...daftarBulan].sort(),radius:R,rows:out,kerja};
}

/* kecamatan yang jarang dikunjungi semua MDS: potensi (50% penduduk + 50% keramaian, peringkat se-provinsi) vs jumlah hari kunjungan (MDS + tanggal unik) di seluruh data (sheet + arsip) */
function buildJarang(stat,allLive,db,areaSaya){
  const only=areaSaya&&areaSaya.length?new Set(areaSaya.map(x=>String(x).toLowerCase())):null;   // hanya kabupaten/kota wilayah yang dipegang (insight-static.json, areaSaya)
  const rows=allLive.ord.concat(allLive.mer),seen=new Set();
  for(const p of PICS){if(!db||!db.pics[p])continue;const ex=dbExtra(db,p);rows.push(...ex.ord,...ex.mer);}
  const out=[];
  for(const prov of Object.keys(BB)){
    const kec=(stat[prov]||[]).filter(k=>!only||only.has(String(k.kab).toLowerCase()));if(!kec.length)continue;
    const b=BB[prov],K=kec.map(k=>{const r=k.g.reduce((a,c)=>c[0].length>a[0].length?c:a)[0];
      return{n:k.n,kab:k.kab,g:k.g,pend:k.pend||0,ker:(k.pasar||0)*5+(k.term||0)*3+(k.spbu||0)+(k.toko||0),
        bb:[Math.min(...r.map(c=>c[0])),Math.min(...r.map(c=>c[1])),Math.max(...r.map(c=>c[0])),Math.max(...r.map(c=>c[1]))],
        cx:r.reduce((a,c)=>a+c[0],0)/r.length,cy:r.reduce((a,c)=>a+c[1],0)/r.length,v:{}};});
    const done=new Set();
    for(const r of rows){
      if(!Number.isFinite(r.Tanggal)||!r['Nama MDS'])continue;
      const p=parse(r['Koordinat Call']);if(!p||p[0]<b[0]||p[0]>b[1]||p[1]<b[2]||p[1]>b[3])continue;
      const key=r['Nama MDS']+'|'+Math.floor(r.Tanggal)+'|'+r['Kode Customer'];if(done.has(key))continue;done.add(key);
      let idx=-1;for(let i=0;i<K.length&&idx<0;i++){const k=K[i];if(p[1]<k.bb[0]||p[1]>k.bb[2]||p[0]<k.bb[1]||p[0]>k.bb[3])continue;if(k.g.some(g=>inPoly(p[1],p[0],g)))idx=i;}
      if(idx<0)continue;
      const m=r['Nama MDS'],d=iso(Math.floor(r.Tanggal)),vv=K[idx].v[m]||(K[idx].v[m]=new Set());vv.add(d);
    }
    // potensi dihitung hanya di antara kecamatan pada kabupaten/kota yang pernah dikunjungi MDS mana pun (sama seperti kecamatan peluang per area)
    const kabV=new Set(K.filter(k=>Object.keys(k.v).length).map(k=>k.kab)),U=K.filter(k=>kabV.has(k.kab));
    const pp=pct(U.map(k=>k.pend)),pk=pct(U.map(k=>k.ker));U.forEach((k,i)=>{k.pot=Math.round(.5*pp[i]+.5*pk[i]);});
    for(const k of U){
      const mds=Object.entries(k.v).map(([m,s])=>[m,s.size,[...s].sort()]).sort((x,y)=>y[1]-x[1]||x[0].localeCompare(y[0]));
      const tot=mds.reduce((a,x)=>a+x[1],0);
      out.push({n:k.n,kab:k.kab,prov,pot:k.pot,tot,mds,lat:+k.cy.toFixed(5),lon:+k.cx.toFixed(5)});
    }
  }
  return{rows:out.filter(r=>r.tot>=1&&r.tot<=2).sort((x,y)=>y.pot-x.pot),belum:out.filter(r=>r.tot===0&&r.pot>=40).sort((x,y)=>y.pot-x.pot).slice(0,25),batas:2};
}
/* satu area = satu PIC; prov menentukan batas kecamatan, potensi, dan bbox koordinat */
function buildArea(A,live,stat,db,o){
  const prov=A.prov,statProv=stat[prov];
  if(!statProv)throw new Error('Batas kecamatan '+prov+' belum ada di insight-static.json');
  if(!live||live.call.length<20)return null;
  const dbMonths=db&&db.pics[A.pic]?Object.keys(db.pics[A.pic].months).sort():[];
  // sheet + database digabung (ID yang sama: sheet menang), lalu disaring per bulan
  const all={call:live.call.slice(),ord:live.ord.slice(),mer:live.mer.slice()};
  if(dbMonths.length){
    const ex=dbExtra(db,A.pic),idk={call:'ID Call',ord:'ID Order',mer:'ID Merch'};
    for(const t of ['call','ord','mer']){const have=new Set(live[t].map(r=>r[idk[t]]));all[t]=all[t].concat(ex[t].filter(r=>!have.has(r[idk[t]])));}
  }
  // MDS tambahan dari PIC lain (mis. Andi Reski): baris sheet dan arsipnya ikut digabung; baris Call dipilih lewat ID Call milik MDS itu
  for(const X of (A.extra||[])){
    const names=new Set(X.mds),lv=(o.liveOf||{})[X.pic];
    const pick=src=>{
      const ids=new Set(src.mer.concat(src.ord).filter(r=>names.has(r['Nama MDS'])).map(r=>r['ID Call']));
      return{call:src.call.filter(r=>names.has(r['Nama MDS'])||ids.has(r['ID Call'])),ord:src.ord.filter(r=>names.has(r['Nama MDS'])),mer:src.mer.filter(r=>names.has(r['Nama MDS']))};
    };
    const idk={call:'ID Call',ord:'ID Order',mer:'ID Merch'};
    const srcs=[];if(lv)srcs.push(pick(lv));
    if(db&&db.pics[X.pic])srcs.push(pick(dbExtra(db,X.pic)));
    for(const src of srcs)for(const t of ['call','ord','mer']){const have=new Set(all[t].map(r=>r[idk[t]]));all[t]=all[t].concat(src[t].filter(r=>!have.has(r[idk[t]])));}
  }
  const inM=(rows,m)=>rows.filter(r=>Number.isFinite(r.Tanggal)&&monthOf(r.Tanggal)===m);
  const {cmpCm,cmpPm}=o;
  // analisis utama = bulan berjalan saja; bulan lalu hanya untuk perbandingan (kalau arsipnya ada)
  const call=inM(all.call,cmpCm),ord=inM(all.ord,cmpCm),mer=inM(all.mer,cmpCm);
  if(!call.length)return null;
  const cmpMer=inM(all.mer,cmpPm).concat(mer);

  // heatmap dari penjualan: visit transaksi (nominal > 0, bukan bonus)
  const heat={};
  for(const r of ord){
    if(!(r.Value>0)||r.Brand==='BONUS')continue;
    const nm=String(r['Nama Item']||'').toUpperCase();
    const h=heat[r['ID Call']]||(heat[r['ID Call']]={mds:r['Nama MDS'],prov:r.Provinsi,g:new Set(),xy:null});
    if(!h.xy)h.xy=r['Koordinat Call'];
    let hit=false;
    PATS.forEach((p,gi)=>{if(p&&(typeof p==='function'?p(nm):p.test(nm))){h.g.add(gi);hit=true;}});
    if(/MILKY MANGO/.test(nm)){h.g.add(15);hit=true;} // punya kolom sendiri, tidak masuk NS Lainnya
    if(!hit&&OTHER[r.Brand]!==undefined)h.g.add(OTHER[r.Brand]);
    if(h.g.has(0)||h.g.has(2))h.g.add(14);
  }
  // RO 3 varian: kedai (Kode Customer) dengan transaksi >= 3 varian NutriSari atau HI LO dalam satu bulan, tanpa Jeruk Peras dan ASO.
  // Database RO = kedai yang mencapainya di salah satu dari (maks) 3 bulan sebelum bulan berjalan; penambahan = tercapai di bulan berjalan tapi belum ada di database.
  const normItem=n=>String(n||'').toUpperCase().replace(/^HI LO /,'HILO ').replace(/\s+\d+[A-Z]*X\d+[A-Z]*(X\d+G)?$/,'').replace(/\s+PLS\b.*$/,'').replace(/\s+14GX18PX40S$/,'').trim();
  const kb={};
  for(const r of all.ord){
    if(!(r.Value>0)||(r.Brand!=='NUTRISARI'&&r.Brand!=='HI LO')||!Number.isFinite(r.Tanggal)||!r['Kode Customer'])continue;
    const nm=String(r['Nama Item']||'').toUpperCase();
    if(PATS[0].test(nm)||PATS[2].test(nm))continue; // Jeruk Peras dan ASO tidak dihitung
    const m=monthOf(r.Tanggal),key=m+'|'+r['Kode Customer'];
    const o2=kb[key]||(kb[key]={m,kode:r['Kode Customer'],v:new Set(),mds:{},last:null});
    o2.v.add(normItem(r['Nama Item']));o2.mds[r['Nama MDS']]=(o2.mds[r['Nama MDS']]||0)+1;
    if(!o2.last||r.Tanggal>=o2.last.t)o2.last={t:r.Tanggal,prov:r.Provinsi,mds:r['Nama MDS'],xy:r['Koordinat Call'],nama:r['Nama Customer']};
  }
  const roMonths=[...new Set(Object.values(kb).map(o2=>o2.m))].sort(),roBase=roMonths.filter(m=>m<cmpCm).slice(-3);
  const roBaseSet={}; // kode -> info terbaru dari bulan database
  const roAdd={};     // kode -> info bulan berjalan
  for(const o2 of Object.values(kb)){
    if(o2.v.size<3)continue;
    if(roBase.includes(o2.m)){const x=roBaseSet[o2.kode];if(!x||o2.last.t>x.last.t)roBaseSet[o2.kode]=o2;}
    else if(o2.m===cmpCm)roAdd[o2.kode]=o2;
  }
  for(const k of Object.keys(roAdd))if(roBaseSet[k])delete roAdd[k];
  const ro3={min:3,month:cmpCm,baseMonths:roBase,exclude:['Jeruk Peras','ASO'],base:Object.keys(roBaseSet).length,add:Object.keys(roAdd).length};
  // Kabupaten "pernah dikunjungi" = dari SEMUA bulan yang ada (sheet + database), bukan hanya bulan berjalan. Kalau hanya bulan berjalan,
  // di awal bulan hampir semua kabupaten tampil abu-abu di KEDUA peta karena belum sempat dikunjungi.
  const covered={};all.call.forEach(r=>{(covered[r.Provinsi]=covered[r.Provinsi]||{})[kabKey(r.Kabupaten)]=1;});
  (A.uncovered||[]).forEach(n=>{if(covered[prov])delete covered[prov][kabKey(n)];});   // mis. Sinjai: bukan wilayah MDS tab ini

  const P={mds:{},titik:[],kec:statProv.map(k=>({...k})),label:A.key,pic:A.pic,prov,cm:cmpCm,pm:cmpPm,dbMonths};
  for(const c of Object.values(heat)){
    if(c.prov!==prov)continue;
    const m=P.mds[c.mds]||(P.mds[c.mds]={n:0,ada:FOKUS.map(()=>0)});
    m.n++;c.g.forEach(gi=>m.ada[gi]++);
  }
  for(const k of Object.keys(P.mds))if(P.mds[k].n<10)delete P.mds[k];
  // SEMUA MDS yang punya visit transaksi di bulan lalu tetap tampil walau bulan berjalan belum ada / masih sedikit (awal bulan).
  // Bulan berjalan-nya n=0: tabel heatmap menampilkan '-', titik dan peta bulan lalu tetap muncul.
  if(cmpPm){
    const pv={};
    for(const r of inM(all.ord,cmpPm)){
      if(!(r.Value>0)||r.Brand==='BONUS'||r.Provinsi!==prov||!r['ID Call'])continue;
      (pv[r['Nama MDS']]=pv[r['Nama MDS']]||new Set()).add(r['ID Call']);
    }
    for(const [nm,set] of Object.entries(pv))if(set.size>=1&&!P.mds[nm])P.mds[nm]={n:0,ada:FOKUS.map(()=>0)};
  }

  // titik = toko unik yang AV-nya pernah diinput (sheet Merchandise), koordinat check-in terbaru
  const tx={};
  for(const r of mer){
    if(r.Provinsi!==prov||!P.mds[r['Nama MDS']])continue;
    const p=parse(r['Koordinat Call']),b=BB[prov];
    if(!p||p[0]<b[0]||p[0]>b[1]||p[1]<b[2]||p[1]>b[3])continue;
    const k=r['Kode Customer'],t=(r.Tanggal||0)+(r['Check In']||0);
    if(!tx[k]||t>tx[k].t)tx[k]={t,p,mds:r['Nama MDS'],nama:r['Nama Customer'],kab:r.Kabupaten,tipe:r['Tipe Customer'],tgl:iso(r.Tanggal),sku:Number(r['Total SKU'])||0};
  }
  P.titik=Object.values(tx).map(x=>[+x.p[0].toFixed(6),+x.p[1].toFixed(6),x.mds,x.nama,x.kab,x.tipe,x.tgl,1]);

  // kecamatan: bbox + centroid, indeks kecamatan tiap titik
  P.kec.forEach(k=>{
    const r=k.g.reduce((a,b)=>b[0].length>a[0].length?b:a)[0];
    k.bb=[Math.min(...r.map(c=>c[0])),Math.min(...r.map(c=>c[1])),Math.max(...r.map(c=>c[0])),Math.max(...r.map(c=>c[1]))];
    k.cx=r.reduce((a,c)=>a+c[0],0)/r.length;k.cy=r.reduce((a,c)=>a+c[1],0)/r.length;k.tx=0;
    k.cov=(covered[prov]||{})[kabKey(k.kab)]||(kabKey(k.kab)==='pangkajenedankepulauan'&&(covered[prov]||{}).pangkajenekepulauan)?1:0;
  });
  const skus=Object.values(tx).map(x=>x.sku);
  // heatmap per kecamatan untuk tiap MDS (dipakai saat filter satu MDS): [jumlah visit transaksi, ...jumlah per kelompok item]
  P.hk={};
  for(const c of Object.values(heat)){
    if(c.prov!==prov||!P.mds[c.mds])continue;
    const p=parse(c.xy);let idx=-1;
    if(p)for(let i=0;i<P.kec.length&&idx<0;i++){const k=P.kec[i];if(p[1]<k.bb[0]||p[1]>k.bb[2]||p[0]<k.bb[1]||p[0]>k.bb[3])continue;if(k.g.some(g=>inPoly(p[1],p[0],g)))idx=i;}
    const o2=P.hk[c.mds]||(P.hk[c.mds]={});const a=o2[idx]||(o2[idx]=[0].concat(FOKUS.map(()=>0)));
    a[0]++;c.g.forEach(gi=>a[gi+1]++);
  }
  P.titik.forEach((t,ti)=>{
    let idx=-1;
    for(let i=0;i<P.kec.length&&idx<0;i++){const k=P.kec[i];if(t[1]<k.bb[0]||t[1]>k.bb[2]||t[0]<k.bb[1]||t[0]>k.bb[3])continue;if(k.g.some(p=>inPoly(t[1],t[0],p)))idx=i;}
    t.push(idx);t.push(skus[ti]);if(idx>=0)P.kec[idx].tx++;
  });

  // perbandingan titik operator ber-AV: bulan lalu vs bulan berjalan, per kecamatan. Baris: [lat,lon,MDS,idx kecamatan,total SKU]
  P.cmp={pm:cmpPm,cm:cmpCm,prev:[],cur:[]};
  for(const [lab,month] of [['prev',cmpPm],['cur',cmpCm]]){
    const last={};
    for(const r of cmpMer){
      if(r.Provinsi!==prov||!P.mds[r['Nama MDS']]||!Number.isFinite(r.Tanggal)||monthOf(r.Tanggal)!==month)continue;
      const p=parse(r['Koordinat Call']),bb=BB[prov];
      if(!p||p[0]<bb[0]||p[0]>bb[1]||p[1]<bb[2]||p[1]>bb[3])continue;
      const k=r['Kode Customer'],t=(r.Tanggal||0)+(r['Check In']||0);
      if(!last[k]||t>last[k].t)last[k]={t,p,mds:r['Nama MDS'],sku:Number(r['Total SKU'])||0};
    }
    P.cmp[lab]=Object.values(last).map(x=>{
      let idx=-1;
      for(let i=0;i<P.kec.length&&idx<0;i++){const k=P.kec[i];if(x.p[1]<k.bb[0]||x.p[1]>k.bb[2]||x.p[0]<k.bb[1]||x.p[0]>k.bb[3])continue;if(k.g.some(g=>inPoly(x.p[1],x.p[0],g)))idx=i;}
      return[+x.p[0].toFixed(5),+x.p[1].toFixed(5),x.mds,idx,x.sku];
    });
  }

  // RO 3 varian per MDS dan per kecamatan: [database, penambahan]
  P.ro3={m:{},k:{},list:[]};
  const kecOf=xy=>{const p=parse(xy);if(!p)return -1;for(let i=0;i<P.kec.length;i++){const k=P.kec[i];if(p[1]<k.bb[0]||p[1]>k.bb[2]||p[0]<k.bb[1]||p[0]>k.bb[3])continue;if(k.g.some(g=>inPoly(p[1],p[0],g)))return i;}return -1;};
  const topMds=o2=>Object.entries(o2.mds).sort((a,b)=>b[1]-a[1])[0][0];
  const put=(mds,idx,j)=>{const m=P.ro3.m[mds]||(P.ro3.m[mds]=[0,0]);m[j]++;const kk=P.ro3.k[mds]||(P.ro3.k[mds]={});const a=kk[idx]||(kk[idx]=[0,0]);a[j]++;};
  for(const [src,j] of [[roBaseSet,0],[roAdd,1]]){
    for(const o2 of Object.values(src)){
      if(o2.last.prov!==prov)continue;
      const mds=j===1?topMds(o2):o2.last.mds;
      if(!P.mds[mds])continue;
      const idx=kecOf(o2.last.xy);
      put(mds,idx,j);
      if(j===1)P.ro3.list.push([mds,idx,o2.last.nama,o2.v.size,[...o2.v].slice(0,4).map(x=>x.replace(/^NS /,'')).join(', ')]);
    }
  }

  // potensi (50% penduduk + 50% keramaian) vs jumlah toko ber-AV, hanya kabupaten yang dikunjungi
  const U=P.kec.filter(k=>k.cov);
  const ker=U.map(k=>k.pasar*5+k.term*3+k.spbu+k.toko);
  const pp=pct(U.map(k=>k.pend||0)),pk=pct(ker),pt=pct(U.map(k=>k.tx));
  U.forEach((k,i)=>{k.ker=ker[i];k.pot=Math.round(.5*pp[i]+.5*pk[i]);k.txs=Math.round(pt[i]);k.celah=k.pot-k.txs;});
  const dom=P.kec.map(()=>({}));P.titik.forEach(t=>{if(t[8]>=0)dom[t[8]][t[2]]=(dom[t[8]][t[2]]||0)+1;});
  const withTx=P.kec.map((k,i)=>({k,i})).filter(x=>x.k.tx);
  P.kec.forEach((k,i)=>{
    if(!k.cov)return;let j=i;
    if(!k.tx){let bd=1e18;withTx.forEach(x=>{const d=(x.k.cx-k.cx)**2+(x.k.cy-k.cy)**2;if(d<bd){bd=d;j=x.i;}});}
    const e=Object.entries(dom[j]).sort((a,b)=>b[1]-a[1])[0];k.mds=e?e[0]:null;
  });
  P.kec.forEach(k=>{delete k.bb;delete k.cx;delete k.cy;});
  console.log(A.key,'('+A.pic+')','MDS',Object.keys(P.mds).length,'titik',P.titik.length,'kecamatan dicakup',U.length,
    '| bulan lalu',P.cmp.prev.length,'| database',dbMonths.join(',')||'-');
  return{P,ro3,dbMonths};
}
return{buildInsight,runInsight,loadState,saveState,decideState,liveMonth,pickRows,pickRowsAll,mergeIntoDb,trimDb,closeMonths,emptyDb,packDb,unpackDb,loadDb,saveDb,AREAS,PICS,READ_SHEETS:['Call','Merchandise','Order'],MAKS_BULAN};
});

if(typeof module==='object'&&require.main===module)(async()=>{
  const XLSX=require('xlsx'),fs=require('fs'),path=require('path');
  const SHEET_ID='18659aHA0dQiBW-dRd616uOuujYoABeo7l1d2AeUXvsU';
  const {buildInsight,READ_SHEETS}=module.exports;
  const stat=JSON.parse(fs.readFileSync(path.join(__dirname,'insight-static.json'),'utf8'));
  const fi=process.argv.indexOf('--file');
  let buf;
  if(fi>0)buf=fs.readFileSync(process.argv[fi+1]);
  else{
    const res=await fetch(`https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=xlsx`,{redirect:'follow'});
    if(!res.ok)throw new Error('Unduh Google Sheet gagal: HTTP '+res.status);
    buf=Buffer.from(await res.arrayBuffer());
  }
  let db=null;try{const k=/FS_KEY='([^']+)'/.exec(fs.readFileSync(path.join(__dirname,'pull-call.js'),'utf8'))[1];db=await module.exports.loadDb(async p=>{const r=await fetch('https://firestore.googleapis.com/v1/projects/mds-sulawesi/databases/(default)/documents/pjmds_data/'+p+'?key='+k);return r.ok?r.json():null;});}catch(e){console.warn('Database tidak terbaca:',e.message);}
  const out=buildInsight(XLSX,XLSX.read(buf,{type:'buffer',sheets:READ_SHEETS}),stat,db);
  fs.writeFileSync(path.join(__dirname,'..','insight-data.json'),JSON.stringify(out));
  console.log('insight-data.json ditulis,',(JSON.stringify(out).length/1e6).toFixed(2),'MB');
})().catch(e=>{console.error('GAGAL:',e.message);process.exit(1);});
