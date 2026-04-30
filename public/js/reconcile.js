if (!requireAuth()) throw new Error();
document.getElementById('navbar-placeholder').innerHTML = buildNavbar('Reconciliation');
loadNotifCount();

const RAPI = async (method, path, body) => {
  const r = await fetch('/api/reconcile' + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + getToken() },
    body: body ? JSON.stringify(body) : undefined
  });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error || 'Request failed');
  return d;
};

const fmt = v => '₹' + Number(v||0).toLocaleString('en-IN');
const CATS = ['food','transport','shopping','entertainment','health','investment','subscription','salary','transfer','utilities','rent','insurance','emi','other'];
const CAT_COLORS = {food:'#C9922E',transport:'#0B1F3A',shopping:'#1D9E75',entertainment:'#DC3545',health:'#F59E0B',investment:'#1D9E75',subscription:'#C9922E',salary:'#1D9E75',transfer:'#868E96',utilities:'#DC3545',rent:'#0B1F3A',insurance:'#F59E0B',emi:'#DC3545',other:'#868E96'};

let currentData = null, selectedIds = new Set(), filterMode = 'all', catChart = null;

async function init() {
  const wrap = document.getElementById('main-wrap');
  wrap.innerHTML = getStyles() + getShell();

  // Inject persistent modal outside main-wrap so it survives re-renders
  if (!document.getElementById('tag-modal')) {
    const m = document.createElement('div');
    m.id = 'tag-modal';
    m.className = 'modal-overlay hidden';
    m.innerHTML = `
      <div class="modal-box">
        <div class="modal-header">
          <span class="modal-title">🏷️ Tag Transaction</span>
          <button class="modal-close" onclick="closeModal('tag-modal')">✕</button>
        </div>
        <input type="hidden" id="tag-id"/>
        <div class="f-group"><label class="f-label">Tag (e.g. office lunch, gym)</label><input type="text" id="tag-val" class="f-input" placeholder="#tag"/></div>
        <div class="f-group"><label class="f-label">Notes</label><input type="text" id="tag-notes" class="f-input" placeholder="Optional note"/></div>
        <button class="btn-green" style="width:100%;margin-top:8px" onclick="saveTag()">Save</button>
      </div>`;
    document.body.appendChild(m);
  }
  try {
    const months = await RAPI('GET', '/available-months');
    const sel = document.getElementById('month-sel');
    const cur = new Date().toISOString().slice(0,7);
    (months.length ? months : [cur]).forEach(m => {
      const o = document.createElement('option');
      o.value = m;
      o.textContent = new Date(m+'-01').toLocaleDateString('en-IN',{month:'long',year:'numeric'});
      if (m === cur) o.selected = true;
      sel.appendChild(o);
    });
    loadMonth(sel.value);
  } catch(e) { showToast(e.message,'error'); }
}

async function loadMonth(month) {
  document.getElementById('txn-area').innerHTML = '<div class="spin-wrap"><div class="spinner"></div><span>Loading...</span></div>';
  try {
    currentData = await RAPI('GET', '/month?month='+month);
    selectedIds.clear();
    renderStats(currentData);
    renderInsights(currentData);
    renderTable(currentData);
  } catch(e) { showToast(e.message,'error'); }
}

function renderStats(d) {
  const s = d.stats;
  document.getElementById('s-total').textContent     = s.total;
  document.getElementById('s-reviewed').textContent  = s.reviewed;
  document.getElementById('s-pending').textContent   = s.unreviewed;
  document.getElementById('s-untagged').textContent  = s.untagged;
  document.getElementById('s-debit').textContent     = fmt(s.total_debit);
  document.getElementById('s-credit').textContent    = fmt(s.total_credit);
  document.getElementById('s-pct').textContent       = s.reconcile_pct + '%';
  const bar = document.getElementById('progress-bar');
  bar.style.width = s.reconcile_pct + '%';
  bar.style.background = s.reconcile_pct>=80?'#1D9E75':s.reconcile_pct>=50?'#F59E0B':'#DC3545';
  const vsEl = document.getElementById('vs-last');
  if (s.vs_last_month !== null) {
    vsEl.textContent = (s.vs_last_month>0?'+':'')+s.vs_last_month+'% vs last month';
    vsEl.style.color = s.vs_last_month>0?'#DC3545':'#1D9E75';
  } else { vsEl.textContent='First month'; vsEl.style.color='#868E96'; }
}

function renderInsights(d) {
  const sm = d.summary;
  if (catChart) catChart.destroy();
  const ctx = document.getElementById('cat-chart');
  if (ctx && sm.category_breakdown.length) {
    const top = sm.category_breakdown.slice(0,6);
    catChart = new Chart(ctx.getContext('2d'), {
      type:'doughnut',
      data:{ labels:top.map(c=>c.category), datasets:[{data:top.map(c=>c.amount), backgroundColor:top.map(c=>CAT_COLORS[c.category]||'#868E96'), borderWidth:0}] },
      options:{ responsive:true, plugins:{ legend:{position:'bottom',labels:{color:'#495057',font:{size:10},padding:8}}, tooltip:{callbacks:{label:c=>' '+fmt(c.raw)}} } }
    });
  }
  const pills = [];
  if (sm.biggest_expense) pills.push(`💸 Biggest: <strong>${sm.biggest_expense.desc}</strong> — ${fmt(sm.biggest_expense.amount)}`);
  if (sm.top_merchant)    pills.push(`🔁 Most frequent: <strong>${sm.top_merchant.name}</strong> (${sm.top_merchant.count}x)`);
  if (sm.busiest_day)     pills.push(`📅 Highest spend: <strong>${sm.busiest_day.day}</strong> — ${fmt(sm.busiest_day.amount)}`);
  document.getElementById('insight-pills').innerHTML = pills.map(p=>`<div class="insight-pill">${p}</div>`).join('');
}

function renderTable(d) {
  let txns = [...d.transactions];
  if (filterMode==='unreviewed') txns=txns.filter(t=>t.needs_review);
  else if (filterMode==='untagged') txns=txns.filter(t=>!t.category||t.category==='other');
  else if (filterMode==='large') txns=txns.filter(t=>t.amount>=1000);
  else if (filterMode==='unassigned') txns=txns.filter(t=>!t.bank_account_id);

  if (!txns.length) {
    document.getElementById('txn-area').innerHTML='<div style="text-align:center;padding:40px;color:rgba(255,255,255,.35)">No transactions match this filter</div>';
    return;
  }
  const bankOpts = (d.banks||[]).map(b=>`<option value="${b.id}">${b.bank_name}</option>`).join('');
  const rows = txns.map(t => {
    const date = new Date(t.transaction_date).toLocaleDateString('en-IN',{day:'2-digit',month:'short'});
    const cc = CAT_COLORS[t.category]||'#868E96';
    const badge = t.needs_review ? '<span class="badge-warn">⚠️ Review</span>' : '<span class="badge-ok">✅ Done</span>';
    const bankSel = `<select class="inline-sel" onchange="quickUpdate(${t.id},'bank_account_id',this.value)"><option value="">🏦 Select Bank...</option>${(d.banks||[]).map(b=>`<option value="${b.id}"${b.id==t.bank_account_id?' selected':''}>${b.bank_name}</option>`).join('')}</select>`;
    const catSel  = `<select class="inline-sel" style="border-left:4px solid ${cc}" onchange="quickUpdate(${t.id},'category',this.value)">${CATS.map(c=>`<option value="${c}"${c===t.category?' selected':''}>${c.charAt(0).toUpperCase() + c.slice(1)}</option>`).join('')}</select>`;
    const amountIcon = t.type === 'credit' ? '💰' : '💸';
    return `<tr class="txn-row${t.needs_review?' nr':''}" id="row-${t.id}">
      <td><input type="checkbox" class="row-chk" data-id="${t.id}" onchange="toggleSel(${t.id},this.checked)" style="accent-color:#0B1F3A;width:16px;height:16px"/></td>
      <td style="color:#868E96;font-size:.85rem;white-space:nowrap;font-weight:600">${date}</td>
      <td>
        <div style="font-size:.9rem;font-weight:700;color:#212529;margin-bottom:0.25rem">${t.decoded_description||t.raw_description}</div>
        ${t.decoded_description&&t.decoded_description!==t.raw_description?`<div style="font-size:.75rem;color:#868E96;margin-bottom:0.25rem">${t.raw_description}</div>`:''}
        <div id="tag-badge-${t.id}">${t.user_tag?`<span style="font-size:.75rem;background:#E1F5EE;color:#1D9E75;padding:4px 8px;border-radius:12px;margin-top:4px;display:inline-block;font-weight:600">#${t.user_tag}</span>`:''}${t.notes?`<span style="font-size:.75rem;color:#868E96;margin-left:8px;font-style:italic">${t.notes}</span>`:''}</div>
      </td>
      <td style="font-weight:800;color:${t.type==='credit'?'#1D9E75':'#DC3545'};text-align:right;white-space:nowrap;font-size:.95rem">${amountIcon} ${t.type==='credit'?'+':'-'}${fmt(t.amount)}</td>
      <td>${catSel}</td>
      <td>${bankSel}</td>
      <td>${badge}</td>
      <td style="white-space:nowrap">
        <button class="btn-icon" onclick="markReviewed(${t.id})" title="Mark as reviewed">✅</button>
        <button class="btn-icon" onclick="openTag(${t.id},'${(t.user_tag||'').replace(/'/g,"\\'")}','${(t.notes||'').replace(/'/g,"\\'")}')">🏷️</button>
      </td>
    </tr>`;
  }).join('');

  document.getElementById('txn-area').innerHTML = `<div class="table-container"><table class="rec-table">
    <thead><tr>
      <th><input type="checkbox" id="sel-all" onchange="selAll(this.checked)" style="accent-color:#0B1F3A;width:16px;height:16px"/></th>
      <th>📅 Date</th><th>📝 Description</th><th style="text-align:right">💰 Amount</th>
      <th>🏷️ Category</th><th>🏦 Bank</th><th>✅ Status</th><th>⚙️ Actions</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

async function quickUpdate(id, field, value) {
  try {
    await RAPI('PUT','/'+id,{[field]:value||null});
    const t = currentData.transactions.find(t=>t.id===id);
    if(t) t[field]=value||null;
  } catch(e) { showToast(e.message,'error'); }
}

async function markReviewed(id) {
  try {
    await RAPI('PUT','/'+id,{needs_review:false});
    const t = currentData.transactions.find(t=>t.id===id);
    if(t){ t.needs_review=0; currentData.stats.reviewed++; currentData.stats.unreviewed--; currentData.stats.reconcile_pct=Math.round((currentData.stats.reviewed/currentData.stats.total)*100); }
    const row = document.getElementById('row-'+id);
    if(row){ row.classList.remove('nr'); row.querySelector('td:nth-child(7)').innerHTML='<span class="badge-ok">✅</span>'; }
    renderStats(currentData);
  } catch(e) { showToast(e.message,'error'); }
}

function toggleSel(id,checked){ checked?selectedIds.add(id):selectedIds.delete(id); updateBulkBar(); }
function selAll(checked){ document.querySelectorAll('.row-chk').forEach(cb=>{ cb.checked=checked; const id=parseInt(cb.dataset.id); checked?selectedIds.add(id):selectedIds.delete(id); }); updateBulkBar(); }
function updateBulkBar(){ const bar=document.getElementById('bulk-bar'); const cnt=document.getElementById('bulk-cnt'); if(selectedIds.size>0){bar.style.display='flex';cnt.textContent=selectedIds.size+' selected';}else{bar.style.display='none';} }

async function bulkApply() {
  const cat=document.getElementById('bulk-cat').value;
  const bank=document.getElementById('bulk-bank').value;
  if(!cat&&!bank){showToast('Select category or bank','error');return;}
  try {
    const r=await RAPI('POST','/bulk-categorize',{ids:[...selectedIds],category:cat||undefined,bank_account_id:bank?parseInt(bank):undefined});
    showToast('✅ '+r.count+' transactions updated');
    selectedIds.clear();
    document.getElementById('bulk-bar').style.display='none';
    loadMonth(document.getElementById('month-sel').value);
  } catch(e){showToast(e.message,'error');}
}

async function autoCategorize() {
  const btn=document.getElementById('auto-btn');
  btn.textContent='🤖 Categorizing...'; btn.disabled=true;
  try {
    const r=await RAPI('POST','/auto-categorize',{month:document.getElementById('month-sel').value});
    showToast('✅ '+r.updated+' transactions categorized');
    loadMonth(document.getElementById('month-sel').value);
  } catch(e){showToast(e.message,'error');}
  finally{btn.textContent='🤖 Auto-Categorize All';btn.disabled=false;}
}

function setFilter(mode){
  filterMode=mode;
  document.querySelectorAll('.fbtn').forEach(b=>b.classList.remove('active'));
  document.getElementById('f-'+mode).classList.add('active');
  if(currentData) renderTable(currentData);
}

function exportCSV(){
  const month=document.getElementById('month-sel').value;
  const a=document.createElement('a');
  a.href='/api/reconcile/export?month='+month+'&format=csv';
  a.setAttribute('download','Artha Sarvyan_'+month+'.csv');
  fetch(a.href,{headers:{'Authorization':'Bearer '+getToken()}})
    .then(r=>r.blob()).then(b=>{a.href=URL.createObjectURL(b);a.click();});
}

function openTag(id,tag,notes){
  document.getElementById('tag-id').value=id;
  document.getElementById('tag-val').value=tag;
  document.getElementById('tag-notes').value=notes;
  openModal('tag-modal');
}

async function saveTag(){
  const id    = document.getElementById('tag-id').value;
  const tag   = document.getElementById('tag-val').value.trim();
  const notes = document.getElementById('tag-notes').value.trim();
  try {
    await RAPI('PUT','/'+id,{user_tag:tag||null, notes:notes||null, needs_review:false});
    closeModal('tag-modal');
    showToast('✅ Tag saved');
    // Update local data
    const t = currentData.transactions.find(t=>t.id==id);
    if(t){ t.user_tag=tag||null; t.notes=notes||null; }
    // Update badge in DOM instantly
    const badge = document.getElementById('tag-badge-'+id);
    if(badge){
      badge.innerHTML = (tag?`<span style="font-size:.75rem;background:#E1F5EE;color:#1D9E75;padding:4px 8px;border-radius:12px;margin-top:4px;display:inline-block;font-weight:600">#${tag}</span>`:'')
        +(notes?`<span style="font-size:.75rem;color:#868E96;margin-left:8px;font-style:italic">${notes}</span>`:'');
    }
  } catch(e){showToast(e.message,'error');}
}

function getStyles(){return `<style>
  .wrap{max-width:1400px;margin:0 auto;padding:2rem 1.5rem}
  .page-hero{display:flex;justify-content:space-between;align-items:center;margin-bottom:2.5rem;flex-wrap:wrap;gap:1.5rem;padding:2rem;background:linear-gradient(135deg,var(--card) 0%,var(--gray-50) 100%);border-radius:var(--radius-lg);box-shadow:var(--shadow-sm)}
  .page-hero h1{font-family:var(--font-display);font-size:2.25rem;font-weight:800;color:var(--navy);margin-bottom:0.5rem;display:flex;align-items:center;gap:1rem}
  .page-hero p{color:var(--muted);font-size:1.1rem;font-weight:500}
  .hero-controls{display:flex;gap:1rem;flex-wrap:wrap;align-items:center}
  .gc{background:var(--card);border:1px solid var(--border);border-radius:var(--radius-lg);padding:1.5rem;box-shadow:var(--shadow-sm);margin-bottom:1.5rem}
  .sec{font-size:1.1rem;font-weight:700;color:var(--navy);margin-bottom:1.5rem;display:flex;align-items:center;gap:0.75rem}
  .sec::after{content:"";flex:1;height:2px;background:linear-gradient(90deg,var(--border),transparent)}
  .vs-last{font-size:0.9rem;color:var(--muted);font-weight:600}
  .progress-info{display:flex;justify-content:space-between;align-items:center;margin-bottom:1rem}
  .progress-label{font-size:1rem;font-weight:700;color:var(--navy)}
  .progress-value{font-size:1.25rem;font-weight:800;color:var(--teal);font-family:var(--font-display)}
  .progress-note{font-size:0.85rem;color:var(--muted);margin-top:0.75rem;font-style:italic}
  .table-container{border-radius:var(--radius-lg);overflow:hidden;box-shadow:var(--shadow-sm);border:1px solid var(--border)}
</style>`;}

function getShell(){
  const catOpts = CATS.map(c=>`<option value="${c}">${c}</option>`).join('');
  return `
  <div class="page-hero">
    <div>
      <h1>📋 Monthly Reconciliation</h1>
      <p>Clean up, categorize and understand every transaction with AI-powered insights</p>
    </div>
    <div class="hero-controls">
      <select class="month-sel" id="month-sel" onchange="loadMonth(this.value)">
        <option value="">Select Month...</option>
      </select>
      <button class="btn btn-primary btn-sm" id="auto-btn" onclick="autoCategorize()">
        🤖 Auto-Categorize All
      </button>
      <button class="btn btn-outline btn-sm" onclick="exportCSV()">
        📊 Export CSV
      </button>
    </div>
  </div>

  <div class="stat-row">
    <div class="stat-pill">
      <div class="pill-icon">📊</div>
      <div class="pill-val" id="s-total">—</div>
      <div class="pill-lbl">Total Transactions</div>
    </div>
    <div class="stat-pill">
      <div class="pill-icon">✅</div>
      <div class="pill-val" id="s-reviewed">—</div>
      <div class="pill-lbl">Reviewed</div>
    </div>
    <div class="stat-pill">
      <div class="pill-icon">⚠️</div>
      <div class="pill-val" id="s-pending">—</div>
      <div class="pill-lbl">Needs Review</div>
    </div>
    <div class="stat-pill">
      <div class="pill-icon">🏷️</div>
      <div class="pill-val" id="s-untagged">—</div>
      <div class="pill-lbl">Untagged</div>
    </div>
    <div class="stat-pill">
      <div class="pill-icon">💸</div>
      <div class="pill-val" style="color:var(--danger)" id="s-debit">—</div>
      <div class="pill-lbl">Total Spent</div>
    </div>
    <div class="stat-pill">
      <div class="pill-icon">💰</div>
      <div class="pill-val" style="color:var(--teal)" id="s-credit">—</div>
      <div class="pill-lbl">Total Received</div>
    </div>
  </div>

  <div class="progress-section">
    <div class="progress-info">
      <span class="progress-label">📈 Reconciliation Progress</span>
      <div style="display:flex;gap:1.5rem;align-items:center">
        <span id="vs-last" class="vs-last"></span>
        <span id="s-pct" class="progress-value">0%</span>
      </div>
    </div>
    <div class="progress-track">
      <div id="progress-bar" class="progress-bar" style="width:0%"></div>
    </div>
    <div class="progress-note">💡 Mark transactions as reviewed to increase your reconciliation progress</div>
  </div>

  <div class="charts-row">
    <div class="chart-box">
      <div class="chart-title">🍩 Spending by Category</div>
      <canvas id="cat-chart" style="max-height:220px;width:100%"></canvas>
    </div>
    <div class="chart-box">
      <div class="chart-title">💡 Monthly Insights</div>
      <div id="insight-pills"></div>
    </div>
  </div>

  <div class="transactions-section">
    <div class="section-header">
      <div class="section-title">
        📄 Transaction Management
      </div>
    </div>
    
    <div class="bulk-bar" id="bulk-bar">
      <span style="font-size:1rem;font-weight:700;color:var(--navy)" id="bulk-cnt">0 selected</span>
      <select class="bulk-sel" id="bulk-cat">
        <option value="">Set category...</option>
        ${catOpts}
      </select>
      <select class="bulk-sel" id="bulk-bank">
        <option value="">Set bank...</option>
      </select>
      <button class="btn btn-primary btn-sm" onclick="bulkApply()">
        ⚡ Apply to Selected
      </button>
      <button class="btn btn-outline btn-sm" onclick="selectedIds.clear();document.getElementById('bulk-bar').style.display='none';document.querySelectorAll('.row-chk').forEach(c=>c.checked=false)">
        ❌ Clear Selection
      </button>
    </div>
    
    <div class="filter-buttons">
      <button class="fbtn active" id="f-all" onclick="setFilter('all')">
        📋 All Transactions
      </button>
      <button class="fbtn" id="f-unreviewed" onclick="setFilter('unreviewed')">
        ⚠️ Needs Review
      </button>
      <button class="fbtn" id="f-untagged" onclick="setFilter('untagged')">
        🏷️ Untagged
      </button>
      <button class="fbtn" id="f-large" onclick="setFilter('large')">
        💰 Large (₹1000+)
      </button>
      <button class="fbtn" id="f-unassigned" onclick="setFilter('unassigned')">
        🏦 No Bank Assigned
      </button>
    </div>
    
    <div id="txn-area">
      <div class="spin-wrap">
        <div class="spinner"></div>
        <span>Loading transactions...</span>
      </div>
    </div>
  </div>

  </div>`;
}

// populate bulk bank dropdown after data loads
function populateBulkBank(banks) {
  const sel = document.getElementById('bulk-bank');
  if (!sel) return;
  (banks||[]).forEach(b => {
    const o = document.createElement('option');
    o.value = b.id; o.textContent = b.bank_name;
    sel.appendChild(o);
  });
}

// override loadMonth to also populate bulk bank
const _origLoad = loadMonth;
window.loadMonth = async function(month) {
  await _origLoad(month);
  if (currentData) populateBulkBank(currentData.banks);
};

init();