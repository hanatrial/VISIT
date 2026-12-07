/* ══════════════════ GIMMICK OUTLET ══════════════════
   Dua alur dalam satu layar (stepper sama seperti Report Harian SPG):
   - KIRIM  : PIC/Admin mencatat gimmick yang dikirim ke outlet (butuh PIN admin)
   - STOK   : SPG/MDS update sisa stok gimmick di outlet (wajib tiap minggu)
   Semua data ke Firestore collection `gimmick_logs`. */

const GMK_ADMIN_PIN = '1234'; // ganti PIN PIC/Admin di sini
const GMK_MASTER = {
  'Produk': [
    'TS COOKIES KLEPON 1/12/20g', 'TS SOY LATTE 1/12/15g', 'NS JERUK PERAS GUSSET (5SACHET) 1/72/5X14G',
    'TS ROYAL MATCHA SPREAD 1/12/300G', 'TS SALTY SOY SAUCE 1/24/200ml', 'L-MEN PROTEIN 2GO RTD CAPPUCCINO 1/24/190ML',
    'L-MEN RTD HIGH PRO 2GO CHOC 1/24/200ml', 'TS HOKKAIDO CHEESE COOKIES 1/12/20g'
  ],
  'Non-Produk': ['TS Bowl tanpa Branding', 'Mug Hilo Gym', 'MUG TS Sudia', 'Mug Hilo School']
};
const GM = { step:0, mode:'stok', area:'', nama:'', store:'', date:'', items:{}, logs:[] };
const gmkEl = id => document.getElementById(id);
const gmkEsc = s => String(s==null?'':s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const gmkDays = d => Math.floor((new Date(new Date().toISOString().slice(0,10)) - new Date(d)) / 864e5);

function openGmk(){ GM.mode='stok'; showScreen('s-gmk'); initGmk(); } // selalu mulai sebagai SPG/MDS; mode Admin perlu PIN lagi
function initGmk(){
  Object.assign(GM, { step:0, area:'', nama:'', store:'', date:'', items:{}, logs:[] });
  gmkSetMode(GM.mode, true);
  const as = gmkEl('gmk-area-sel');
  as.innerHTML = '<option value="">— Pilih Area —</option>' + AREAS.map(a => `<option>${gmkEsc(a)}</option>`).join('');
  gmkFillNames();
  const t = new Date().toISOString().slice(0,10);
  gmkEl('gmk-date-input').value = t; gmkEl('gmk-date-input').max = t;
  gmkEl('gmk-nama-input').value = ''; gmkEl('gmk-store-new').value = '';
  gmkEl('gmk-nama-box').classList.remove('open'); gmkEl('gmk-store-box').classList.remove('open'); gmkEl('gmk-store-empty').style.display='none';
  gmkEl('gmk-store-sel').innerHTML='<option value="">— Pilih Toko —</option>';
  gmkCheck(0); gmkGo(0);
}
function gmkSetMode(m, silent){
  if(m==='kirim' && !silent && GM.mode!=='kirim'){
    const pin = prompt('Input pengiriman khusus PIC/Admin.\nMasukkan PIN Admin:');
    if(pin===null) return;
    if(pin!==GMK_ADMIN_PIN){ alert('PIN salah'); return; }
  }
  GM.mode = m;
  gmkEl('gmk-mode-kirim').classList.toggle('on', m==='kirim');
  gmkEl('gmk-mode-stok').classList.toggle('on', m==='stok');
  gmkEl('gmk-nama-lbl').textContent = m==='kirim' ? 'Nama PIC / Admin' : 'Nama SPG / MDS';
  gmkEl('gmk-date-lbl').textContent = m==='kirim' ? 'Tanggal Kirim' : 'Tanggal Cek Stok';
  gmkEl('gmk-mode-hint').textContent = m==='kirim'
    ? 'Catat gimmick yang dikirim ke outlet.'
    : 'Update sisa stok gimmick di outlet. Wajib tiap minggu.';
  gmkEl('gmk-lbl-2').textContent = m==='kirim' ? 'Kirim' : 'Stok';
  gmkFillNames(); if(gmkEl('gmk-area-sel').value) gmkFillStores(); gmkCheck(0);
}
function gmkFillNames(){
  const sel = gmkEl('gmk-nama-sel'), area = gmkEl('gmk-area-sel').value, prev = sel.value;
  const names = GM.mode==='kirim' ? [] :
    [...new Set([...(MDS_BY_AREA[area]||[]), ...((typeof SPG_NAMES_BY_AREA!=='undefined' && SPG_NAMES_BY_AREA[area])||[])])].sort();
  sel.innerHTML = '<option value="">— Pilih Nama —</option>' + names.map(n => `<option>${gmkEsc(n)}</option>`).join('');
  if(prev && names.includes(prev)) sel.value = prev;
}
async function gmkAreaChanged(){
  gmkFillNames(); GM.area = gmkEl('gmk-area-sel').value;
  gmkEl('gmk-store-sel').innerHTML = '<option value="">Memuat toko…</option>';
  await gmkLoadLogs(); gmkFillStores(); gmkCheck(0);
}
function gmkName(){ return gmkEl('gmk-nama-input').value.trim() || gmkEl('gmk-nama-sel').value; }
function gmkStoreName(){ return gmkEl('gmk-store-new').value.trim() || gmkEl('gmk-store-sel').value; }
function gmkCheck(step){
  gmkEl('gmk-next-0').disabled = !(gmkEl('gmk-area-sel').value && gmkName() && gmkStoreName() && gmkEl('gmk-date-input').value);
}
function gmkGo(n){
  GM.step = n;
  ['gk0','gk1','gk2'].forEach((id,i) => {
    const el = gmkEl(id);
    el.className = 's-item' + (i<n ? ' done' : i===n ? ' active' : '');
    el.querySelector('.s-dot').textContent = i<n ? '✓' : (i+1);
  });
  document.querySelectorAll('#s-gmk .step-section').forEach((s,i) => s.classList.toggle('active', i===n));
  gmkEl('gmk-wrap').scrollTop = 0;
}
function gmkNext(){
  GM.area = gmkEl('gmk-area-sel').value; GM.nama = gmkName();
  GM.store = gmkStoreName(); GM.date = gmkEl('gmk-date-input').value;
  gmkRenderItems();
  gmkGo(1);
}
function gmkPrev(step){ gmkGo(step-1); }

async function gmkLoadLogs(){
  GM.logs = [];
  if(typeof db==='undefined') return;
  try{
    const snap = await withFirestoreRetry(() => db.collection('gimmick_logs').where('area','==',GM.area).get());
    GM.logs = snap.docs.map(d => d.data());
  }catch(e){ console.warn('gimmick_logs load failed', e); }
}
/* Ringkasan per toko → per item: total dikirim + cek stok terakhir */
function gmkSummary(store){
  const out = {};
  GM.logs.filter(l => l.store===store).sort((a,b) => (a.tanggal||'') < (b.tanggal||'') ? -1 : 1).forEach(l => {
    Object.entries(l.items||{}).forEach(([name,v]) => {
      const o = out[name] = out[name] || { cat:v.cat, kirim:0, sisa:null, cekDate:null, cekBy:'' };
      if(l.jenis==='kirim') o.kirim += v.qty;
      else { o.sisa = v.qty; o.cekDate = l.tanggal; o.cekBy = l.nama; }
    });
  });
  return out;
}
function gmkStoreDue(store){
  return Object.values(gmkSummary(store)).some(o => !o.cekDate || gmkDays(o.cekDate) >= 7);
}
function gmkFillStores(){
  const withGmk = [...new Set(GM.logs.filter(l => l.jenis==='kirim').map(l => l.store))];
  const list = GM.mode==='kirim'
    ? [...new Set([...withGmk, ...((typeof SPG_STORES_BY_AREA!=='undefined' && SPG_STORES_BY_AREA[GM.area])||[])])].sort()
    : withGmk.sort();
  const sel = gmkEl('gmk-store-sel'), prev = sel.value;
  sel.innerHTML = '<option value="">— Pilih Toko —</option>' + list.map(s =>
    `<option value="${gmkEsc(s)}">${gmkEsc(s)}${GM.mode==='stok' && gmkStoreDue(s) ? '  ⚠️ wajib update' : ''}</option>`).join('');
  if(prev && list.includes(prev)) sel.value = prev;
  gmkEl('gmk-store-empty').style.display = GM.mode==='stok' && !list.length ? '' : 'none';
  gmkCheck(0);
}
function gmkRenderItems(){
  GM.items = {};
  const sum = gmkSummary(GM.store), box = gmkEl('gmk-item-list');
  let html = '';
  if(GM.mode==='kirim'){
    gmkEl('gmk-s2-title').textContent = 'Gimmick Dikirim';
    gmkEl('gmk-s2-sub').textContent = 'Isi qty gimmick yang dikirim ke ' + GM.store;
    gmkEl('gmk-col-head').style.display = '';
    gmkEl('gmk-col-qty').textContent = 'QTY KIRIM';
    Object.entries(GMK_MASTER).forEach(([cat, items]) => {
      html += `<div class="gmk-cat">${cat}</div>`;
      items.forEach(n => html += gmkRow(n, cat, sum[n] ? `Sudah dikirim ${sum[n].kirim}` : ''));
    });
    html += `<div class="add-trigger" onclick="toggleBox('gmk-item-box')"><span>+</span> Tambah gimmick lain</div>
      <div class="add-box" id="gmk-item-box"><div class="field" style="margin-bottom:8px">
      <select class="f-input sel" id="gmk-new-cat"><option>Produk</option><option>Non-Produk</option></select>
      <input type="text" class="f-input" id="gmk-new-name" placeholder="Nama gimmick…" style="margin-top:8px"></div>
      <button class="save-store-btn" onclick="gmkAddItem()">✓ Tambah</button></div>`;
  } else {
    gmkEl('gmk-s2-title').textContent = 'Update Stok Gimmick';
    gmkEl('gmk-s2-sub').textContent = 'Tulis nama gimmick, foto, lalu isi sisa di ' + GM.store;
    gmkEl('gmk-col-head').style.display = 'none';
    // satu kartu per gimmick: nama (bisa ditulis), foto, sisa
    GM.rows = Object.entries(sum).map(([n,o]) => ({ name:n, cat:o.cat||'Produk', kirim:o.kirim,
      info:`Kirim ${o.kirim} · ` + (o.cekDate ? `sisa ${o.sisa} (${o.cekDate})` : 'belum pernah dicek')
        + ((!o.cekDate || gmkDays(o.cekDate) >= 7) ? ' · <b style="color:#DC2626">wajib update</b>' : '') }));
    if(!GM.rows.length) GM.rows.push({ name:'', cat:'', info:'' });
    gmkRenderStokRows();
    return;
  }
  box.innerHTML = html;
}
const GMK_ALL_NAMES = () => [...GMK_MASTER['Produk'], ...GMK_MASTER['Non-Produk']];
function gmkCatOf(name){
  if(GMK_MASTER['Non-Produk'].some(n => n.toLowerCase()===name.toLowerCase())) return 'Non-Produk';
  if(GMK_MASTER['Produk'].some(n => n.toLowerCase()===name.toLowerCase())) return 'Produk';
  return 'Non-Produk';
}
function gmkRenderStokRows(){
  const dl = `<datalist id="gmk-name-dl">${GMK_ALL_NAMES().map(n => `<option value="${gmkEsc(n)}">`).join('')}</datalist>`;
  gmkEl('gmk-item-list').innerHTML = dl + GM.rows.map((r,i) => `
    <div class="gmk-card">
      <div class="gmk-card-top">
        <span class="gmk-no">${i+1}</span>
        ${GM.rows.length>1 && !r.kirim ? `<button class="gmk-del" onclick="gmkDelRow(${i})">✕</button>` : ''}
      </div>
      <label class="f-label">Nama Gimmick</label>
      <input type="text" class="f-input" list="gmk-name-dl" placeholder="Tulis nama gimmick…" value="${gmkEsc(r.name)}"
        oninput="GM.rows[${i}].name=this.value.trim()">
      ${r.info ? `<div class="gmk-info" style="margin:4px 0 0">${r.info}</div>` : ''}
      <div class="gmk-card-bot">
        <label class="gmk-photo ${r.src?'shot':''}" id="gmk-pz${i}">
          <input type="file" accept="image/*" capture="environment" style="display:none" onchange="gmkPhoto(${i},this)">
          ${r.src ? `<img src="${r.src}">` : '<span>📷<br>Foto</span>'}
        </label>
        <div style="flex:1">
          <label class="f-label">Sisa</label>
          <input type="number" inputmode="numeric" min="0" class="f-input" placeholder="0" value="${r.sisa??''}"
            oninput="GM.rows[${i}].sisa=this.value===''?null:Math.max(0,parseInt(this.value,10)||0)">
          <div class="gmk-info" id="gmk-ps${i}">${r.status||''}</div>
        </div>
      </div>
    </div>`).join('') +
    `<div class="add-trigger" onclick="gmkAddRow()"><span>+</span> Tambah gimmick</div>`;
}
function gmkAddRow(){ GM.rows.push({ name:'', cat:'', info:'' }); gmkRenderStokRows(); }
function gmkDelRow(i){ GM.rows.splice(i,1); gmkRenderStokRows(); }
function gmkPhoto(i, inp){
  const file = inp.files[0]; if(!file) return;
  const reader = new FileReader();
  reader.onload = e => {
    const r = GM.rows[i]; r.src = e.target.result; r.status = '⬆ Kompres...';
    r.upload = compressAndUpload(r.src)
      .then(b64 => { r.status='✅ Foto siap'; const s=gmkEl('gmk-ps'+i); if(s) s.textContent=r.status; return b64; })
      .catch(err => { r.status='⚠️ Foto gagal'; const s=gmkEl('gmk-ps'+i); if(s) s.textContent=r.status; throw err; });
    gmkRenderStokRows();
  };
  reader.readAsDataURL(file);
}
function gmkRow(name, cat, info, max){
  const id = 'gmk-q-' + btoa(unescape(encodeURIComponent(name))).replace(/[^a-z0-9]/gi,'');
  return `<div class="gmk-row"><div><div class="gmk-name">${gmkEsc(name)}</div>${info ? `<div class="gmk-info">${info}</div>` : ''}</div>
    <input type="number" inputmode="numeric" min="0" ${max!=null ? `max="${max}"` : ''} class="f-input gmk-qty" id="${id}"
      data-name="${gmkEsc(name)}" data-cat="${cat}" placeholder="0" oninput="gmkQty(this)"></div>`;
}
function gmkQty(inp){
  const n = inp.dataset.name, v = inp.value;
  if(v==='') delete GM.items[n];
  else GM.items[n] = { cat: inp.dataset.cat, qty: Math.max(0, parseInt(v,10)||0) };
}
function gmkAddItem(){
  const n = gmkEl('gmk-new-name').value.trim(), cat = gmkEl('gmk-new-cat').value;
  if(!n) return;
  if(!GMK_MASTER[cat].includes(n)) GMK_MASTER[cat].push(n);
  const keep = { ...GM.items };
  gmkRenderItems();
  Object.entries(keep).forEach(([k,v]) => { GM.items[k]=v; const i=[...document.querySelectorAll('.gmk-qty')].find(x=>x.dataset.name===k); if(i) i.value=v.qty; });
}
function gmkGoReview(){
  if(GM.mode==='stok'){
    const rows = GM.rows.filter(r => r.name || r.sisa!=null || r.src);
    if(!rows.length) return alert('Isi minimal 1 gimmick.');
    const sum = gmkSummary(GM.store);
    for(const [k,r] of rows.entries()){
      const no = 'Gimmick #' + (GM.rows.indexOf(r)+1);
      if(!r.name) return alert(no + ': tulis nama gimmick.');
      if(!r.src) return alert(no + ' (' + r.name + '): tambahkan foto.');
      if(r.sisa==null) return alert(no + ' (' + r.name + '): isi sisa.');
      if(sum[r.name] && r.sisa > sum[r.name].kirim) return alert(`Sisa ${r.name} tidak boleh lebih dari jumlah dikirim (${sum[r.name].kirim}).`);
    }
    if(new Set(rows.map(r => r.name.toLowerCase())).size !== rows.length) return alert('Ada nama gimmick yang dobel.');
    GM.items = {};
    rows.forEach(r => GM.items[r.name] = { cat: sum[r.name]?.cat || gmkCatOf(r.name), qty: r.sisa });
  }
  const entries = Object.entries(GM.items).filter(([,v]) => GM.mode==='stok' || v.qty > 0);
  if(!entries.length) return alert('Isi qty minimal 1 gimmick.');
  gmkEl('gmk-rev-jenis').textContent = GM.mode==='kirim' ? 'Kirim Gimmick' : 'Update Stok';
  gmkEl('gmk-rev-area').textContent = GM.area;
  gmkEl('gmk-rev-nama').textContent = GM.nama;
  gmkEl('gmk-rev-store').textContent = GM.store;
  gmkEl('gmk-rev-date').textContent = GM.date;
  gmkEl('gmk-rev-col').textContent = GM.mode==='kirim' ? 'Qty Kirim' : 'Sisa';
  const srcOf = n => GM.mode==='stok' ? (GM.rows.find(r => r.name===n)||{}).src : null;
  gmkEl('gmk-review-body').innerHTML = entries.map(([n,v]) =>
    `<tr><td style="padding:7px 8px;border-bottom:1px solid var(--border)">${srcOf(n) ? `<img src="${srcOf(n)}" style="width:36px;height:36px;object-fit:cover;border-radius:6px;float:left;margin-right:8px">` : ''}${gmkEsc(n)}<div style="font-size:10px;color:var(--t2)">${v.cat}</div></td>
     <td style="padding:7px 8px;border-bottom:1px solid var(--border);text-align:center;font-weight:700">${v.qty}</td></tr>`).join('');
  gmkGo(2);
}
async function submitGmk(){
  const items = Object.fromEntries(Object.entries(GM.items).filter(([,v]) => GM.mode==='stok' || v.qty > 0));
  const id = 'GMK-' + String(Math.floor(Math.random()*9000)+1000);
  if(typeof db==='undefined') return alert('DB not initialized');
  // foto sudah dikompres saat diambil; tunggu yang belum selesai
  const photoData = {};
  if(GM.mode==='stok'){
    for(const r of GM.rows){
      if(!items[r.name] || !r.upload) continue;
      try{ photoData[r.name] = await r.upload; }catch(e){ console.warn('gimmick photo failed', r.name, e); }
    }
  }
  withFirestoreRetry(() => db.collection('gimmick_logs').add({
    id, jenis: GM.mode, area: GM.area, nama: GM.nama, store: GM.store, tanggal: GM.date,
    timestamp: firebase.firestore.Timestamp.fromDate(new Date(GM.date+'T12:00:00')),
    submittedAt: firebase.firestore.FieldValue.serverTimestamp(), items,
    ...(Object.keys(photoData).length ? { photoData } : {})
  })).then(() => console.log('gimmick_logs write OK', id))
    .catch(e => { console.error('gimmick_logs FAILED', e); alert('Gagal menyimpan, silakan input ulang. ('+(e.code||'')+' — '+e.message+')'); });
  gmkEl('gmk-success-title').textContent = GM.mode==='kirim' ? 'Pengiriman Tersimpan!' : 'Stok Tersimpan!';
  gmkEl('gmk-success-store').textContent = GM.nama + ' · ' + GM.store + ' · ' + GM.area;
  GM.step = 4;
  ['gk0','gk1','gk2'].forEach(id => { const el=gmkEl(id); el.className='s-item done'; el.querySelector('.s-dot').textContent='✓'; });
  document.querySelectorAll('#s-gmk .step-section').forEach((s,i) => s.classList.toggle('active', i===3));
}
