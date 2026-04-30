
if (!requireAuth()) throw new Error();
document.getElementById('navbar-placeholder').innerHTML = buildNavbar('Rewards');
loadNotifCount();

const RA = async (method, path, body) => {
  const r = await fetch('/api/rewards' + path, {
    method,
    headers: {'Content-Type':'application/json','Authorization':'Bearer '+getToken()},
    body: body ? JSON.stringify(body) : undefined
  });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error || 'Request failed');
  return d;
};

const fmt = v => '₹' + Number(v||0).toLocaleString('en-IN');
const fmtK = v => { const n=Number(v||0); return n>=1000?'₹'+(n/1000).toFixed(1)+'k':fmt(n); };
const fmtDate = d => d ? new Date(d).toLocaleDateString('en-IN',{day:'2-digit',month:'short',year:'numeric'}) : '—';

const PLATFORM_ICONS = {phonepe:'📱',gpay:'🔵',paytm:'💙',amazon_pay:'🛒',cred:'💳',hdfc:'🏦',icici:'🏦',sbi:'🏦',axis:'🏦',mobikwik:'💜',other:'🎁'};
const PLATFORM_COLORS = {phonepe:'#6366f1',gpay:'#3b82f6',paytm:'#06b6d4',amazon_pay:'#f59e0b',cred:'#8b5cf6',hdfc:'#10b981',icici:'#f97316',sbi:'#3b82f6',axis:'#ec4899',mobikwik:'#a855f7',other:'#6b7280'};
let pieChart = null;

// ── Page shell ────────────────────────────────────────────────────────────────
function buildPage() {
  document.getElementById('rw-root').innerHTML = `
  <div class="wrap">
    <div class="page-hero">
      <div><h1>🎁 Rewards & Cashback</h1><p>Unified rewards across all platforms — track, optimize and claim before expiry</p></div>
      <div style="display:flex;gap:10px;flex-wrap:wrap">
        <button class="btn-outline btn-sm" onclick="openModal('calc-modal')">🧮 Points Calculator</button>
        <button class="btn-primary btn-sm" onclick="openModal('add-modal')">+ Add Reward</button>
      </div>
    </div>

    <div class="stat-row">
      <div class="stat-pill sp1"><div class="pill-icon">💰</div><div class="pill-val" id="rp-total">—</div><div class="pill-lbl">Total Pending</div></div>
      <div class="stat-pill sp2"><div class="pill-icon">⏰</div><div class="pill-val" id="rp-expiring">—</div><div class="pill-lbl">Expiring Soon</div></div>
      <div class="stat-pill sp3"><div class="pill-icon">✅</div><div class="pill-val" id="rp-redeemed">—</div><div class="pill-lbl">Redeemed</div></div>
      <div class="stat-pill sp4"><div class="pill-icon">💤</div><div class="pill-val" id="rp-unused">—</div><div class="pill-lbl">Unused</div></div>
      <div class="stat-pill sp5"><div class="pill-icon">📈</div><div class="pill-val" id="rp-potential">—</div><div class="pill-lbl">Potential Gain</div></div>
    </div>

    <div id="expiry-section" style="display:none" class="gc">
      <div class="sec">🔥 Expiring Soon — <span id="expiry-risk" style="color:#f87171"></span></div>
      <div id="expiry-list"></div>
    </div>

    <div class="charts-row">
      <div class="chart-box">
        <div class="chart-title">🍩 Rewards by Platform</div>
        <canvas id="pie-chart" style="max-height:220px"></canvas>
      </div>
      <div class="chart-box">
        <div class="chart-title">📊 Platform Breakdown</div>
        <div id="platform-bars" style="padding-top:8px"></div>
      </div>
    </div>

    <div class="gc">
      <div class="sec">💡 Smart Suggestions</div>
      <div id="suggestions-list"><div class="spin-wrap"><div class="spinner"></div></div></div>
    </div>

    <div class="gc">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:18px;flex-wrap:wrap;gap:10px">
        <div class="sec" style="margin:0">🎁 All Rewards</div>
        <div style="display:flex;gap:8px">
          <button class="btn-outline btn-sm fbtn" onclick="setFilter('all')" id="f-all">All</button>
          <button class="btn-outline btn-sm fbtn" onclick="setFilter('pending')" id="f-pending">Pending</button>
          <button class="btn-outline btn-sm fbtn" onclick="setFilter('expiring')" id="f-expiring">⏰ Expiring</button>
          <button class="btn-outline btn-sm fbtn" onclick="setFilter('redeemed')" id="f-redeemed">✅ Redeemed</button>
        </div>
      </div>
      <div id="reward-cards" class="reward-grid"><div class="spin-wrap"><div class="spinner"></div></div></div>
    </div>
  </div>

  <div id="add-modal" class="modal-overlay hidden">
    <div class="modal-box">
      <div class="modal-header"><span class="modal-title">+ Add Reward</span><button class="modal-close" onclick="closeModal('add-modal')">✕</button></div>
      <div class="f-group-m"><label class="f-label">Platform</label>
        <select id="a-platform" class="f-input" style="background:#1a1a2e">
          <option value="phonepe">PhonePe</option><option value="gpay">GPay</option><option value="paytm">Paytm</option>
          <option value="amazon_pay">Amazon Pay</option><option value="cred">CRED</option><option value="hdfc">HDFC</option>
          <option value="icici">ICICI</option><option value="sbi">SBI</option><option value="axis">Axis</option><option value="other">Other</option>
        </select>
      </div>
      <div class="f-group-m"><label class="f-label">Type</label>
        <select id="a-type" class="f-input" style="background:#1a1a2e">
          <option value="cashback">Cashback</option><option value="points">Points</option><option value="voucher">Voucher</option><option value="wallet_balance">Wallet Balance</option>
        </select>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
        <div class="f-group-m"><label class="f-label">Amount (₹)</label><input type="number" id="a-amount" class="f-input" placeholder="250"/></div>
        <div class="f-group-m"><label class="f-label">Expiry Date</label><input type="date" id="a-expiry" class="f-input"/></div>
      </div>
      <div class="f-group-m"><label class="f-label">Description</label><input type="text" id="a-desc" class="f-input" placeholder="Cashback on Swiggy order"/></div>
      <button class="btn-primary" style="width:100%;margin-top:8px" onclick="addReward()">Add Reward</button>
    </div>
  </div>

  <div id="calc-modal" class="modal-overlay hidden">
    <div class="modal-box">
      <div class="modal-header"><span class="modal-title">🧮 Points-to-INR Calculator</span><button class="modal-close" onclick="closeModal('calc-modal')">✕</button></div>
      <div class="f-group-m"><label class="f-label">Platform</label>
        <select id="c-platform" class="f-input" style="background:#1a1a2e" onchange="calcPoints()">
          <option value="hdfc">HDFC (1 pt = ₹0.25)</option><option value="icici">ICICI (1 pt = ₹0.25)</option>
          <option value="sbi">SBI (1 pt = ₹0.25)</option><option value="axis">Axis (1 pt = ₹0.20)</option>
          <option value="cred">CRED (1 pt = ₹0.25)</option><option value="amazon_pay">Amazon Pay (1 pt = ₹1.00)</option>
          <option value="phonepe">PhonePe (1 pt = ₹1.00)</option><option value="gpay">GPay (1 pt = ₹1.00)</option>
        </select>
      </div>
      <div class="f-group-m"><label class="f-label">Points / Cashback Amount</label><input type="number" id="c-points" class="f-input" placeholder="1000" oninput="calcPoints()"/></div>
      <div id="calc-result" style="margin-top:12px"></div>
    </div>
  </div>`;
}

const POINT_RATES = {hdfc:0.25,icici:0.25,sbi:0.25,axis:0.20,cred:0.25,amazon_pay:1,phonepe:1,gpay:1};
let allRewards = [], filterMode = 'all';

// ── Render ────────────────────────────────────────────────────────────────────
function renderStats(d) {
  document.getElementById('rp-total').textContent     = fmtK(d.totals.total_rewards_value);
  document.getElementById('rp-expiring').textContent  = fmtK(d.totals.expiring_soon_value);
  document.getElementById('rp-redeemed').textContent  = fmtK(d.totals.redeemed_value);
  document.getElementById('rp-unused').textContent    = fmtK(d.totals.unused_value);
  document.getElementById('rp-potential').textContent = fmtK(d.totals.potential_savings);
}

function renderExpiryBanners(expiring) {
  const el = document.getElementById('expiry-section');
  if (!expiring.length) { el.style.display='none'; return; }
  el.style.display = 'block';
  document.getElementById('expiry-risk').textContent = fmt(expiring.reduce((s,r)=>s+r.real_value,0)) + ' at risk';
  document.getElementById('expiry-list').innerHTML = expiring.map(r => {
    const cls = r.days_until_expiry <= 3 ? 'critical' : 'warning';
    const icon = PLATFORM_ICONS[r.platform] || '🎁';
    return '<div class="expiry-banner ' + cls + '">'
      + '<div style="font-size:1.4rem">' + icon + '</div>'
      + '<div style="flex:1">'
      + '<div style="font-weight:700;color:white;font-size:.88rem">' + r.platform + ' — ' + fmt(r.real_value) + '</div>'
      + '<div style="font-size:.78rem;color:rgba(255,255,255,.55);margin-top:2px">Expires ' + fmtDate(r.expiry_date) + ' — ' + r.days_until_expiry + ' day(s) left</div>'
      + '<div style="font-size:.75rem;color:rgba(255,255,255,.4);margin-top:4px">Open ' + r.platform + ' app → Rewards → Redeem now</div>'
      + '</div>'
      + '<div style="font-size:.75rem;font-weight:700;color:' + (r.days_until_expiry<=3?'#f87171':'#fbbf24') + ';white-space:nowrap">' + r.days_until_expiry + 'd left</div>'
      + '</div>';
  }).join('');
}

function renderPlatformBreakdown(rewards) {
  const map = {};
  rewards.filter(r=>r.status==='pending').forEach(r => { map[r.platform]=(map[r.platform]||0)+r.real_value; });
  const sorted = Object.entries(map).sort((a,b)=>b[1]-a[1]);
  const max = sorted[0] ? sorted[0][1] : 1;
  document.getElementById('platform-bars').innerHTML = sorted.map(function(entry) {
    const pl = entry[0], v = entry[1];
    const color = PLATFORM_COLORS[pl] || '#6b7280';
    return '<div class="pb-row">'
      + '<span class="pb-name">' + (PLATFORM_ICONS[pl]||'🎁') + ' ' + pl + '</span>'
      + '<div class="pb-track"><div class="pb-fill" style="width:' + Math.round((v/max)*100) + '%;background:' + color + '"></div></div>'
      + '<span class="pb-val">' + fmtK(v) + '</span></div>';
  }).join('') || '<div style="color:rgba(255,255,255,.35);font-size:.82rem">No pending rewards</div>';

  if (pieChart) pieChart.destroy();
  const ctx = document.getElementById('pie-chart');
  if (ctx && sorted.length) {
    pieChart = new Chart(ctx.getContext('2d'), {
      type: 'doughnut',
      data: { labels: sorted.map(e=>e[0]), datasets: [{ data: sorted.map(e=>e[1]), backgroundColor: sorted.map(e=>PLATFORM_COLORS[e[0]]||'#6b7280'), borderWidth: 0 }] },
      options: { responsive: true, plugins: { legend: { position:'bottom', labels:{ color:'rgba(255,255,255,.55)', font:{size:10}, padding:8 } }, tooltip: { callbacks: { label: c => ' ' + fmt(c.raw) } } } }
    });
  }
}

function renderSuggestions(suggestions) {
  const el = document.getElementById('suggestions-list');
  if (!suggestions || !suggestions.length) {
    el.innerHTML = '<div style="color:rgba(255,255,255,.35);font-size:.82rem">No suggestions right now. Add rewards with redemption options to get personalized tips.</div>';
    return;
  }
  el.innerHTML = suggestions.map(s =>
    '<div class="sug-card ' + (s.urgency==='high'?'urgent':'medium') + '">'
    + '<div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:6px">'
    + '<div style="font-weight:700;color:white;font-size:.88rem">' + s.headline + '</div>'
    + '<span style="font-size:.68rem;font-weight:700;padding:2px 8px;border-radius:10px;background:' + (s.urgency==='high'?'rgba(239,68,68,.2)':'rgba(99,102,241,.2)') + ';color:' + (s.urgency==='high'?'#f87171':'#a78bfa') + ';white-space:nowrap;margin-left:8px">' + (s.urgency==='high'?'🔥 Urgent':'💡 Tip') + '</span></div>'
    + '<div style="font-size:.8rem;color:rgba(255,255,255,.55);line-height:1.5">' + s.recommendation + '</div>'
    + '<div style="font-size:.75rem;color:#fbbf24;margin-top:6px">Value: ' + fmt(s.real_value) + '</div></div>'
  ).join('');
}

function renderRewardCards(rewards) {
  let filtered = rewards;
  if (filterMode === 'pending')  filtered = rewards.filter(r => r.status === 'pending');
  if (filterMode === 'expiring') filtered = rewards.filter(r => r.status_label === 'expiring' || (r.days_until_expiry !== null && r.days_until_expiry >= 0 && r.days_until_expiry <= 7));
  if (filterMode === 'redeemed') filtered = rewards.filter(r => r.status === 'redeemed');

  document.querySelectorAll('.fbtn').forEach(b => b.classList.remove('active'));
  const fb = document.getElementById('f-' + filterMode);
  if (fb) fb.classList.add('active');

  const el = document.getElementById('reward-cards');
  if (!filtered.length) { el.innerHTML = '<div style="text-align:center;padding:40px;color:rgba(255,255,255,.35)">No rewards in this filter.</div>'; return; }

  el.innerHTML = filtered.map(r => {
    const color = PLATFORM_COLORS[r.platform] || '#6b7280';
    const icon  = PLATFORM_ICONS[r.platform] || '🎁';
    const days  = r.days_until_expiry;
    const expClass = days===null?'gray':days<=3?'red':days<=7?'yellow':'green';
    const expText  = days===null?'No expiry':days<0?'Expired':days+'d left';
    const cardCls  = r.status_label==='expiring'?'expiring':r.status==='redeemed'?'redeemed':'';
    const expiryPct = days!==null&&days>=0 ? Math.max(5,Math.min(100,(days/30)*100)) : 0;
    const expiryColor = days<=3?'#ef4444':days<=7?'#f59e0b':'#10b981';
    const bestHtml = r.best_option
      ? '<div class="best-box"><strong>💡 Best use:</strong> ' + r.best_option.label + ' — <strong>' + fmt(r.best_option.value_inr) + '</strong><span style="font-size:.72rem;color:rgba(255,255,255,.4);margin-left:6px">(' + r.best_option.value_ratio + 'x)</span></div>'
      : '';
    const optLabel = (r.best_option ? r.best_option.label : '').replace(/'/g, "\\'");
    return '<div class="rw-card ' + cardCls + ' fade-in" style="border-top:3px solid ' + color + '">'
      + '<div class="rw-header"><div><div class="rw-platform">' + icon + ' ' + r.platform + '</div><div class="rw-type">' + r.reward_type + '</div></div>'
      + '<div><div class="rw-amount" style="color:' + color + '">' + fmt(r.real_value) + '</div>'
      + '<span class="badge-exp ' + expClass + '">' + expText + '</span></div></div>'
      + (days!==null&&days>=0 ? '<div class="expiry-bar-track"><div class="expiry-bar-fill" style="width:' + expiryPct + '%;background:' + expiryColor + '"></div></div>' : '')
      + '<div class="rw-stats"><div><div class="rw-stat-val">' + fmt(r.amount) + '</div><div class="rw-stat-lbl">Face Value</div></div>'
      + '<div><div class="rw-stat-val">' + (r.expiry_date ? fmtDate(r.expiry_date) : '—') + '</div><div class="rw-stat-lbl">Expires</div></div></div>'
      + bestHtml
      + (r.description ? '<div style="font-size:.75rem;color:rgba(255,255,255,.35);margin-bottom:10px">' + r.description + '</div>' : '')
      + '<div style="display:flex;gap:8px;flex-wrap:wrap">'
      + (r.status==='pending' ? '<button class="btn-success" onclick="redeemReward(' + r.id + ',\'' + optLabel + '\')">✅ Redeem</button>' : '')
      + '<button class="btn-danger" onclick="deleteReward(' + r.id + ')">🗑️ Delete</button></div></div>';
  }).join('');
}

// ── Actions ───────────────────────────────────────────────────────────────────
function setFilter(mode) {
  filterMode = mode;
  renderRewardCards(allRewards);
}

function calcPoints() {
  const platform = document.getElementById('c-platform').value;
  const points   = parseFloat(document.getElementById('c-points').value) || 0;
  const rate     = POINT_RATES[platform] || 1;
  const inr      = points * rate;
  const el       = document.getElementById('calc-result');
  if (!points) { el.innerHTML = ''; return; }
  el.innerHTML = '<div class="calc-result">'
    + '<strong>' + points.toLocaleString('en-IN') + ' points</strong> on ' + platform
    + ' = <strong style="color:#fbbf24">' + fmt(inr) + '</strong><br>'
    + '<span style="font-size:.78rem;color:rgba(255,255,255,.45)">Rate: ₹' + rate + ' per point</span>'
    + '</div>';
}

async function addReward() {
  const amount = parseFloat(document.getElementById('a-amount').value);
  if (!amount || amount <= 0) { showToast('Enter a valid amount', 'error'); return; }
  try {
    await RA('POST', '/', {
      platform:    document.getElementById('a-platform').value,
      reward_type: document.getElementById('a-type').value,
      amount,
      expiry_date: document.getElementById('a-expiry').value || null,
      description: document.getElementById('a-desc').value || null,
    });
    closeModal('add-modal');
    showToast('✅ Reward added');
    loadRewards();
  } catch(e) { showToast(e.message, 'error'); }
}

async function redeemReward(id, optLabel) {
  try {
    try { await RA('POST', '/redeem', { reward_id: id, selected_option: optLabel || null }); }
    catch(_) { await RA('PUT', '/' + id + '/redeem'); }
    showToast('✅ Redeemed');
    loadRewards();
  } catch(e) { showToast(e.message, 'error'); }
}

async function deleteReward(id) {
  if (!confirm('Delete this reward?')) return;
  try { await RA('DELETE', '/' + id); showToast('Deleted'); loadRewards(); }
  catch(e) { showToast(e.message, 'error'); }
}

// ── Load ──────────────────────────────────────────────────────────────────────
async function loadRewards() {
  try {
    const d = await RA('GET', '/dashboard');
    allRewards = d.rewards || [];
    renderStats(d);
    renderExpiryBanners(d.expiring_soon || []);
    renderPlatformBreakdown(allRewards);
    renderRewardCards(allRewards);
    try {
      const sug = await RA('GET', '/suggestions');
      renderSuggestions(sug.enabled ? sug.suggestions : []);
    } catch(_) { renderSuggestions([]); }
  } catch(e) {
    showToast(e.message, 'error');
    document.getElementById('reward-cards').innerHTML = '<div style="text-align:center;padding:40px;color:rgba(255,255,255,.35)">' + e.message + '</div>';
  }
}

// ── Init ──────────────────────────────────────────────────────────────────────
// (called after all functions are defined — see bottom of file)

// ── Styles ────────────────────────────────────────────────────────────────────
const injectStyles = () => {
  const s = document.createElement('style');
  s.textContent = `
    body{background:linear-gradient(135deg,#0a0a1a,#0f0c29,#1a1040);min-height:100vh;font-family:"Segoe UI",system-ui,sans-serif;color:rgba(255,255,255,.88)}
    .wrap{max-width:1280px;margin:0 auto;padding:28px 24px 80px}
    .page-hero{display:flex;justify-content:space-between;align-items:center;margin-bottom:28px;flex-wrap:wrap;gap:14px}
    .page-hero h1{font-size:1.8rem;font-weight:800;background:linear-gradient(135deg,#fbbf24,#fb923c);-webkit-background-clip:text;-webkit-text-fill-color:transparent;background-clip:text}
    .page-hero p{color:rgba(255,255,255,.4);font-size:.85rem;margin-top:3px}
    .gc{background:linear-gradient(160deg,rgba(26,26,46,.97),rgba(15,12,41,.93));border:1px solid rgba(255,255,255,.08);border-radius:20px;padding:24px;box-shadow:0 16px 50px rgba(0,0,0,.45);margin-bottom:24px;position:relative;overflow:hidden}
    .gc::before{content:"";position:absolute;top:-50px;right:-50px;width:160px;height:160px;background:radial-gradient(circle,rgba(251,191,36,.07),transparent 70%);border-radius:50%;pointer-events:none}
    .sec{font-size:.9rem;font-weight:700;color:white;margin-bottom:18px;display:flex;align-items:center;gap:8px}
    .sec::after{content:"";flex:1;height:1px;background:linear-gradient(90deg,rgba(251,191,36,.35),transparent)}
    .stat-row{display:grid;grid-template-columns:repeat(5,1fr);gap:14px;margin-bottom:24px}
    .stat-pill{border-radius:16px;padding:18px;text-align:center;border:1px solid rgba(255,255,255,.07);transition:transform .2s;cursor:default}
    .stat-pill:hover{transform:translateY(-3px)}
    .sp1{background:linear-gradient(135deg,rgba(251,191,36,.25),rgba(245,158,11,.12))}
    .sp2{background:linear-gradient(135deg,rgba(239,68,68,.22),rgba(220,38,38,.1))}
    .sp3{background:linear-gradient(135deg,rgba(16,185,129,.22),rgba(5,150,105,.1))}
    .sp4{background:linear-gradient(135deg,rgba(99,102,241,.22),rgba(139,92,246,.1))}
    .sp5{background:linear-gradient(135deg,rgba(251,146,60,.22),rgba(234,88,12,.1))}
    .pill-icon{font-size:1.3rem;margin-bottom:6px}
    .pill-val{font-size:1.25rem;font-weight:800;color:white;line-height:1.1;margin-bottom:3px}
    .pill-lbl{font-size:.67rem;color:rgba(255,255,255,.42);text-transform:uppercase;letter-spacing:.6px}
    .expiry-banner{border-radius:14px;padding:14px 18px;margin-bottom:10px;display:flex;align-items:flex-start;gap:12px;border:1px solid;transition:transform .2s}
    .expiry-banner:hover{transform:translateX(4px)}
    .expiry-banner.critical{background:linear-gradient(135deg,rgba(239,68,68,.14),rgba(220,38,38,.07));border-color:rgba(239,68,68,.3);border-left:4px solid #ef4444}
    .expiry-banner.warning{background:linear-gradient(135deg,rgba(251,191,36,.12),rgba(245,158,11,.06));border-color:rgba(251,191,36,.3);border-left:4px solid #f59e0b}
    .sug-card{border-radius:14px;padding:16px;margin-bottom:10px;border:1px solid rgba(255,255,255,.07);background:rgba(255,255,255,.03);transition:transform .2s}
    .sug-card:hover{transform:translateX(4px)}
    .sug-card.urgent{border-left:4px solid #ef4444;background:rgba(239,68,68,.05)}
    .sug-card.medium{border-left:4px solid #6366f1;background:rgba(99,102,241,.05)}
    .reward-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:16px}
    .rw-card{border-radius:16px;padding:18px;border:1px solid rgba(255,255,255,.07);background:rgba(255,255,255,.03);transition:transform .2s,box-shadow .2s}
    .rw-card:hover{transform:translateY(-3px);box-shadow:0 12px 32px rgba(0,0,0,.35)}
    .rw-card.expiring{border-color:rgba(239,68,68,.35);background:rgba(239,68,68,.05)}
    .rw-card.redeemed{opacity:.6}
    .rw-header{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:12px}
    .rw-platform{font-size:1rem;font-weight:800;color:white}
    .rw-type{font-size:.72rem;color:rgba(255,255,255,.4);margin-top:2px;text-transform:capitalize}
    .rw-amount{font-size:1.4rem;font-weight:800;text-align:right}
    .rw-stats{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:12px 0;padding:10px;background:rgba(255,255,255,.03);border-radius:10px;border:1px solid rgba(255,255,255,.05)}
    .rw-stat-val{font-size:.85rem;font-weight:700;color:white;margin-bottom:2px}
    .rw-stat-lbl{font-size:.62rem;color:rgba(255,255,255,.35);text-transform:uppercase;letter-spacing:.4px}
    .best-box{background:rgba(251,191,36,.08);border:1px solid rgba(251,191,36,.2);border-radius:10px;padding:10px 12px;margin-bottom:10px;font-size:.8rem;color:rgba(255,255,255,.7);line-height:1.5}
    .best-box strong{color:#fbbf24}
    .redemption-opts{display:flex;flex-direction:column;gap:6px;margin-bottom:10px}
    .opt-row{display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border-radius:8px;border:1px solid rgba(255,255,255,.07);background:rgba(255,255,255,.03);font-size:.78rem}
    .opt-row.best{border-color:rgba(251,191,36,.3);background:rgba(251,191,36,.08)}
    .opt-label{color:rgba(255,255,255,.7)}
    .opt-val{font-weight:700;color:#fbbf24}
    .opt-badge{font-size:.65rem;background:rgba(251,191,36,.2);color:#fbbf24;padding:2px 7px;border-radius:10px;margin-left:6px}
    .expiry-bar-track{height:4px;background:rgba(255,255,255,.07);border-radius:4px;overflow:hidden;margin-top:8px}
    .expiry-bar-fill{height:100%;border-radius:4px;transition:width .6s ease}
    .badge-exp{display:inline-flex;align-items:center;gap:4px;font-size:.68rem;font-weight:700;padding:3px 10px;border-radius:20px}
    .badge-exp.red{background:rgba(239,68,68,.15);color:#f87171;border:1px solid rgba(239,68,68,.25)}
    .badge-exp.yellow{background:rgba(251,191,36,.15);color:#fbbf24;border:1px solid rgba(251,191,36,.25)}
    .badge-exp.green{background:rgba(16,185,129,.15);color:#10b981;border:1px solid rgba(16,185,129,.25)}
    .badge-exp.gray{background:rgba(107,114,128,.15);color:#9ca3af;border:1px solid rgba(107,114,128,.25)}
    .platform-bar{display:flex;flex-direction:column;gap:8px}
    .pb-row{display:flex;align-items:center;gap:10px}
    .pb-name{font-size:.8rem;color:rgba(255,255,255,.6);width:90px;flex-shrink:0}
    .pb-track{flex:1;height:8px;border-radius:8px;background:rgba(255,255,255,.07);overflow:hidden}
    .pb-fill{height:100%;border-radius:8px;transition:width .6s ease}
    .pb-val{font-size:.78rem;font-weight:700;color:white;width:60px;text-align:right;flex-shrink:0}
    .charts-row{display:grid;grid-template-columns:1fr 1fr;gap:20px;margin-bottom:24px}
    .chart-box{background:rgba(255,255,255,.03);border-radius:16px;padding:20px;border:1px solid rgba(255,255,255,.06)}
    .chart-title{font-size:.78rem;font-weight:700;color:rgba(255,255,255,.45);text-transform:uppercase;letter-spacing:.7px;margin-bottom:14px;text-align:center}
    .calc-row{display:flex;gap:12px;align-items:flex-end;flex-wrap:wrap;margin-bottom:12px}
    .f-group{display:flex;flex-direction:column;gap:5px;flex:1;min-width:120px}
    .f-label{font-size:.7rem;font-weight:700;color:rgba(255,255,255,.4);text-transform:uppercase;letter-spacing:.6px}
    .f-input,.f-select{background:rgba(255,255,255,.06);border:1.5px solid rgba(255,255,255,.1);border-radius:10px;padding:10px 12px;color:white;font-size:.85rem;outline:none;transition:all .25s;width:100%}
    .f-input:focus,.f-select:focus{border-color:#fbbf24;background:rgba(251,191,36,.08)}
    .f-select option{background:#1a1a2e}
    .calc-result{background:rgba(251,191,36,.08);border:1px solid rgba(251,191,36,.2);border-radius:12px;padding:14px 16px;font-size:.85rem;color:rgba(255,255,255,.8);line-height:1.6;margin-top:8px}
    .calc-result strong{color:#fbbf24}
    .btn-primary{padding:10px 20px;background:linear-gradient(135deg,#d97706,#fbbf24);color:#1a1a2e;border:none;border-radius:12px;font-size:.85rem;font-weight:700;cursor:pointer;transition:all .25s}
    .btn-primary:hover{transform:translateY(-2px);box-shadow:0 8px 24px rgba(251,191,36,.4)}
    .btn-outline{padding:10px 18px;background:rgba(255,255,255,.06);color:rgba(255,255,255,.65);border:1px solid rgba(255,255,255,.12);border-radius:12px;font-size:.85rem;font-weight:600;cursor:pointer;transition:all .2s}
    .btn-outline:hover{background:rgba(255,255,255,.12);color:white}
    .btn-sm{padding:7px 14px;font-size:.78rem;border-radius:9px}
    .btn-danger{background:rgba(239,68,68,.15);color:#f87171;border:1px solid rgba(239,68,68,.25);border-radius:9px;padding:6px 12px;font-size:.75rem;cursor:pointer;transition:all .2s}
    .btn-danger:hover{background:rgba(239,68,68,.3)}
    .btn-success{background:rgba(16,185,129,.15);color:#10b981;border:1px solid rgba(16,185,129,.25);border-radius:9px;padding:6px 12px;font-size:.75rem;cursor:pointer;transition:all .2s}
    .btn-success:hover{background:rgba(16,185,129,.3)}
    .modal-overlay{position:fixed;inset:0;background:rgba(0,0,0,.75);z-index:9999;display:flex;align-items:center;justify-content:center;backdrop-filter:blur(4px)}
    .modal-overlay.hidden{display:none}
    .modal-box{background:linear-gradient(160deg,#1a1a2e,#16213e);border:1px solid rgba(255,255,255,.1);border-radius:20px;padding:28px;width:100%;max-width:460px;max-height:90vh;overflow-y:auto}
    .modal-header{display:flex;justify-content:space-between;align-items:center;margin-bottom:20px}
    .modal-title{font-size:1.05rem;font-weight:700;color:white}
    .modal-close{background:rgba(255,255,255,.08);border:none;color:rgba(255,255,255,.55);width:30px;height:30px;border-radius:8px;cursor:pointer;font-size:1rem}
    .modal-close:hover{background:rgba(255,255,255,.15);color:white}
    .f-group-m{display:flex;flex-direction:column;gap:5px;margin-bottom:14px}
    .fbtn{padding:7px 14px;background:rgba(255,255,255,.06);color:rgba(255,255,255,.55);border:1px solid rgba(255,255,255,.1);border-radius:9px;font-size:.78rem;font-weight:600;cursor:pointer;transition:all .2s}
    .fbtn.active,.fbtn:hover{background:rgba(251,191,36,.15);color:#fbbf24;border-color:rgba(251,191,36,.3)}
    .expiry-banner{border-radius:14px;padding:14px 18px;margin-bottom:10px;display:flex;align-items:flex-start;gap:12px;border:1px solid;transition:transform .2s}
    .expiry-banner:hover{transform:translateX(4px)}
    .expiry-banner.critical{background:linear-gradient(135deg,rgba(239,68,68,.14),rgba(220,38,38,.07));border-color:rgba(239,68,68,.3);border-left:4px solid #ef4444}
    .expiry-banner.warning{background:linear-gradient(135deg,rgba(251,191,36,.12),rgba(245,158,11,.06));border-color:rgba(251,191,36,.3);border-left:4px solid #f59e0b}
    .sug-card{border-radius:14px;padding:16px;margin-bottom:10px;border:1px solid rgba(255,255,255,.07);background:rgba(255,255,255,.03);transition:transform .2s}
    .sug-card:hover{transform:translateX(4px)}
    .sug-card.urgent{border-left:4px solid #ef4444;background:rgba(239,68,68,.05)}
    .sug-card.medium{border-left:4px solid #6366f1;background:rgba(99,102,241,.05)}
    .reward-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:16px}
    .rw-card{border-radius:16px;padding:18px;border:1px solid rgba(255,255,255,.07);background:rgba(255,255,255,.03);transition:transform .2s,box-shadow .2s}
    .rw-card:hover{transform:translateY(-3px);box-shadow:0 12px 32px rgba(0,0,0,.35)}
    .rw-card.expiring{border-color:rgba(239,68,68,.35);background:rgba(239,68,68,.05)}
    .rw-card.redeemed{opacity:.6}
    .rw-header{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:12px}
    .rw-platform{font-size:1rem;font-weight:800;color:white}
    .rw-type{font-size:.72rem;color:rgba(255,255,255,.4);margin-top:2px;text-transform:capitalize}
    .rw-amount{font-size:1.4rem;font-weight:800;text-align:right}
    .rw-stats{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:12px 0;padding:10px;background:rgba(255,255,255,.03);border-radius:10px;border:1px solid rgba(255,255,255,.05)}
    .rw-stat-val{font-size:.85rem;font-weight:700;color:white;margin-bottom:2px}
    .rw-stat-lbl{font-size:.62rem;color:rgba(255,255,255,.35);text-transform:uppercase;letter-spacing:.4px}
    .best-box{background:rgba(251,191,36,.08);border:1px solid rgba(251,191,36,.2);border-radius:10px;padding:10px 12px;margin-bottom:10px;font-size:.8rem;color:rgba(255,255,255,.7);line-height:1.5}
    .best-box strong{color:#fbbf24}
    .expiry-bar-track{height:4px;background:rgba(255,255,255,.07);border-radius:4px;overflow:hidden;margin-top:8px}
    .expiry-bar-fill{height:100%;border-radius:4px;transition:width .6s ease}
    .badge-exp{display:inline-flex;align-items:center;gap:4px;font-size:.68rem;font-weight:700;padding:3px 10px;border-radius:20px}
    .badge-exp.red{background:rgba(239,68,68,.15);color:#f87171;border:1px solid rgba(239,68,68,.25)}
    .badge-exp.yellow{background:rgba(251,191,36,.15);color:#fbbf24;border:1px solid rgba(251,191,36,.25)}
    .badge-exp.green{background:rgba(16,185,129,.15);color:#10b981;border:1px solid rgba(16,185,129,.25)}
    .badge-exp.gray{background:rgba(107,114,128,.15);color:#9ca3af;border:1px solid rgba(107,114,128,.25)}
    .pb-row{display:flex;align-items:center;gap:10px;margin-bottom:8px}
    .pb-name{font-size:.8rem;color:rgba(255,255,255,.6);width:90px;flex-shrink:0;text-transform:capitalize}
    .pb-track{flex:1;height:8px;border-radius:8px;background:rgba(255,255,255,.07);overflow:hidden}
    .pb-fill{height:100%;border-radius:8px;transition:width .6s ease}
    .pb-val{font-size:.78rem;font-weight:700;color:white;width:60px;text-align:right;flex-shrink:0}
    .calc-result{background:rgba(251,191,36,.08);border:1px solid rgba(251,191,36,.2);border-radius:12px;padding:14px 16px;font-size:.85rem;color:rgba(255,255,255,.8);line-height:1.6}
    .calc-result strong{color:#fbbf24}
    .btn-success{background:rgba(16,185,129,.15);color:#10b981;border:1px solid rgba(16,185,129,.25);border-radius:9px;padding:6px 12px;font-size:.75rem;cursor:pointer;transition:all .2s}
    .btn-success:hover{background:rgba(16,185,129,.3)}
    .btn-danger{background:rgba(239,68,68,.15);color:#f87171;border:1px solid rgba(239,68,68,.25);border-radius:9px;padding:6px 12px;font-size:.75rem;cursor:pointer;transition:all .2s}
    .btn-danger:hover{background:rgba(239,68,68,.3)}
    .spinner{width:22px;height:22px;border:3px solid rgba(251,191,36,.2);border-top-color:#fbbf24;border-radius:50%;animation:spin .8s linear infinite}
    @keyframes spin{to{transform:rotate(360deg)}}
    @keyframes fadeUp{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:translateY(0)}}
    .fade-in{animation:fadeUp .4s ease}
    @media(max-width:900px){.stat-row{grid-template-columns:repeat(3,1fr)}.charts-row{grid-template-columns:1fr}}
    @media(max-width:600px){.stat-row{grid-template-columns:1fr 1fr}}
  `;
  document.head.appendChild(s);
};

// ── Run ───────────────────────────────────────────────────────────────────────
injectStyles();
buildPage();
loadRewards();
