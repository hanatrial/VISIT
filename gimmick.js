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
  gmkEl('gmk-nama-box').classList.remove('open'); gmkEl('gmk-store-box').classList.remove('open');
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
  gmkFillNames(); gmkCheck(0);
}
function gmkFillNames(){
  const sel = gmkEl('gmk-nama-sel'), area = gmkEl('gmk-area-sel').value, prev = sel.value;
  const names = GM.mode==='kirim' ? [] :
    [...new Set([...(MDS_BY_AREA[area]||[]), ...((typeof SPG_NAMES_BY_AREA!=='undefined' && SPG_NAMES_BY_AREA[area])||[])])].sort();
  sel.innerHTML = '<option value="">— Pilih Nama —</option>' + names.map(n => `<option>${gmkEsc(n)}</option>`).join('');
  if(prev && names.includes(prev)) sel.value = prev;
}
function gmkAreaChanged(){ gmkFillNames(); gmkCheck(0); }
function gmkName(){ return gmkEl('gmk-nama-input').value.trim() || gmkEl('gmk-nama-sel').value; }
function gmkStoreName(){ return gmkEl('gmk-store-new').value.trim() || gmkEl('gmk-store-sel').value; }
function gmkCheck(step){
  if(step===0) gmkEl('gmk-next-0').disabled = !(gmkEl('gmk-area-sel').value && gmkName() && gmkEl('gmk-date-input').value);
  if(step===1) gmkEl('gmk-next-1').disabled = !gmkStoreName();
}
function gmkGo(n){
  GM.step = n;
  ['gk0','gk1','gk2','gk3'].forEach((id,i) => {
    const el = gmkEl(id);
    el.className = 's-item' + (i<n ? ' done' : i===n ? ' active' : '');
    el.querySelector('.s-dot').textContent = i<n ? '✓' : (i+1);
  });
  document.querySelectorAll('#s-gmk .step-section').forEach((s,i) => s.classList.toggle('active', i===n));
  gmkEl('gmk-wrap').scrollTop = 0;
}
async function gmkNext(step){
  if(step===0){
    GM.area = gmkEl('gmk-area-sel').value; GM.nama = gmkName(); GM.date = gmkEl('gmk-date-input').value;
    await gmkLoadLogs();
    gmkFillStores();
  } else if(step===1){
    GM.store = gmkStoreName();
    gmkRenderItems();
  }
  gmkGo(step+1);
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
  const sel = gmkEl('gmk-store-sel');
  sel.innerHTML = '<option value="">— Pilih Toko —</option>' + list.map(s =>
    `<option value="${gmkEsc(s)}">${gmkEsc(s)}${GM.mode==='stok' && gmkStoreDue(s) ? '  ⚠️ wajib update' : ''}</option>`).join('');
  gmkEl('gmk-store-add').style.display = GM.mode==='kirim' ? '' : 'none';
  gmkEl('gmk-store-empty').style.display = GM.mode==='stok' && !list.length ? '' : 'none';
  gmkCheck(1);
}
function gmkRenderItems(){
  GM.items = {};
  const sum = gmkSummary(GM.store), box = gmkEl('gmk-item-list');
  let html = '';
  if(GM.mode==='kirim'){
    gmkEl('gmk-s2-title').textContent = 'Gimmick Dikirim';
    gmkEl('gmk-s2-sub').textContent = 'Isi qty gimmick yang dikirim ke ' + GM.store;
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
    gmkEl('gmk-s2-sub').textContent = 'Hitung sisa gimmick yang masih ada di ' + GM.store;
    gmkEl('gmk-col-qty').textContent = 'SISA';
    ['Produk','Non-Produk'].forEach(cat => {
      const rows = Object.entries(sum).filter(([,o]) => (o.cat||'Produk')===cat);
      if(!rows.length) return;
      html += `<div class="gmk-cat">${cat}</div>`;
      rows.forEach(([n,o]) => {
        const late = !o.cekDate || gmkDays(o.cekDate) >= 7;
        const info = `Kirim ${o.kirim} · ` + (o.cekDate ? `sisa ${o.sisa} (${o.cekDate})` : 'belum pernah dicek')
          + (late ? ' · <b style="color:#DC2626">wajib update</b>' : '');
        html += gmkRow(n, cat, info, o.kirim);
      });
    });
    if(!html) html = '<div class="s-sub">Belum ada gimmick yang dikirim ke toko ini.</div>';
  }
  box.innerHTML = html;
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
  const entries = Object.entries(GM.items).filter(([,v]) => GM.mode==='stok' || v.qty > 0);
  if(!entries.length) return alert(GM.mode==='kirim' ? 'Isi qty minimal 1 gimmick.' : 'Isi sisa stok minimal 1 gimmick.');
  if(GM.mode==='stok'){
    const sum = gmkSummary(GM.store);
    const bad = entries.find(([n,v]) => sum[n] && v.qty > sum[n].kirim);
    if(bad) return alert(`Sisa ${bad[0]} tidak boleh lebih dari jumlah dikirim (${sum[bad[0]].kirim}).`);
  }
  gmkEl('gmk-rev-jenis').textContent = GM.mode==='kirim' ? 'Kirim Gimmick' : 'Update Stok';
  gmkEl('gmk-rev-area').textContent = GM.area;
  gmkEl('gmk-rev-nama').textContent = GM.nama;
  gmkEl('gmk-rev-store').textContent = GM.store;
  gmkEl('gmk-rev-date').textContent = GM.date;
  gmkEl('gmk-rev-col').textContent = GM.mode==='kirim' ? 'Qty Kirim' : 'Sisa';
  gmkEl('gmk-review-body').innerHTML = entries.map(([n,v]) =>
    `<tr><td style="padding:7px 8px;border-bottom:1px solid var(--border)">${gmkEsc(n)}<div style="font-size:10px;color:var(--t2)">${v.cat}</div></td>
     <td style="padding:7px 8px;border-bottom:1px solid var(--border);text-align:center;font-weight:700">${v.qty}</td></tr>`).join('');
  gmkGo(3);
}
function submitGmk(){
  const items = Object.fromEntries(Object.entries(GM.items).filter(([,v]) => GM.mode==='stok' || v.qty > 0));
  const id = 'GMK-' + String(Math.floor(Math.random()*9000)+1000);
  if(typeof db==='undefined') return alert('DB not initialized');
  withFirestoreRetry(() => db.collection('gimmick_logs').add({
    id, jenis: GM.mode, area: GM.area, nama: GM.nama, store: GM.store, tanggal: GM.date,
    timestamp: firebase.firestore.Timestamp.fromDate(new Date(GM.date+'T12:00:00')),
    submittedAt: firebase.firestore.FieldValue.serverTimestamp(), items
  })).then(() => console.log('gimmick_logs write OK', id))
    .catch(e => { console.error('gimmick_logs FAILED', e); alert('Gagal menyimpan, silakan input ulang. ('+(e.code||'')+' — '+e.message+')'); });
  gmkEl('gmk-success-title').textContent = GM.mode==='kirim' ? 'Pengiriman Tersimpan!' : 'Stok Tersimpan!';
  gmkEl('gmk-success-store').textContent = GM.nama + ' · ' + GM.store + ' · ' + GM.area;
  GM.step = 4;
  ['gk0','gk1','gk2','gk3'].forEach(id => { const el=gmkEl(id); el.className='s-item done'; el.querySelector('.s-dot').textContent='✓'; });
  document.querySelectorAll('#s-gmk .step-section').forEach((s,i) => s.classList.toggle('active', i===4));
}
