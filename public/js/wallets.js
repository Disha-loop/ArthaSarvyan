if (!requireAuth()) throw new Error();
document.getElementById('navbar-placeholder').innerHTML = buildNavbar('Wallets');
document.getElementById('sidebar-placeholder').innerHTML = buildSidebar('Wallets');
loadNotifCount();

const API = async (method, path, body) => {
  const r = await fetch('/api/wallets' + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + getToken() },
    body: body ? JSON.stringify(body) : undefined
  });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error || 'Request failed');
  return d;
};

const fmt  = v => '₹' + Number(v||0).toLocaleString('en-IN');
const fmtK = v => { const n = Number(v||0); return n >= 100000 ? '₹'+(n/100000).toFixed(1)+'L' : n >= 1000 ? '₹'+(n/1000).toFixed(1)+'k' : fmt(n); };

const WALLET_COLORS = ['#a78bfa','#fb923c','#2dd4bf','#60a5fa','#fbbf24','#f87171','#34d399','#e879f9'];
let barChart = null, donutChart = null, lineChart = null;
let walletsData = [];

// ── Render full page ──────────────────────────────────────────────────────────
async function loadWallets() {
  try {
    const data = await API('GET', '/summary');
    walletsData = data.wallets || [];
    renderPage(data);
  } catch(e) {
    showToast(e.message, 'error');
    document.getElementById('page-content').innerHTML =
      `<div style="text-align:center;padding:60px;color:var(--gray-400)">${e.message}<br><br>
       <a href="/pages/banks.html" style="color:var(--navy)">Link a bank account first →</a></div>`;
  }
}

function renderPage(data) {
  const wrap = document.getElementById('page-content');
  wrap.innerHTML = getPageHTML(data);
  renderCharts(data);
  renderHeatmap(data.heatmap || []);
  setScoreRing(data.health_score || 0);
}

// ── Score ring ────────────────────────────────────────────────────────────────
function setScoreRing(score) {
  const arc = document.getElementById('score-arc');
  const txt = document.getElementById('score-val');
  if (!arc || !txt) return;
  const circumference = 251.2;
  arc.style.strokeDashoffset = circumference - (score / 100) * circumference;
  arc.style.stroke = score >= 70 ? '#1D9E75' : score >= 40 ? '#F59E0B' : '#DC3545';
  txt.textContent = score + '%';
}

// ── Charts ────────────────────────────────────────────────────────────────────
function renderCharts(data) {
  const wallets = data.wallets || [];
  if (!wallets.length) return;

  // Donut — balance distribution
  const donutCtx = document.getElementById('chartDonut');
  if (donutCtx) {
    if (donutChart) donutChart.destroy();
    donutChart = new Chart(donutCtx.getContext('2d'), {
      type: 'doughnut',
      data: {
        labels: wallets.map(w => w.display_name),
        datasets: [{ data: wallets.map(w => w.current_balance), backgroundColor: WALLET_COLORS, borderWidth: 0 }]
      },
      options: {
        responsive: true,
        plugins: {
          legend: { position: 'bottom', labels: { color: '#495057', font: { size: 11 }, padding: 10 } },
          tooltip: { callbacks: { label: c => ' ' + fmt(c.raw) } }
        }
      }
    });
  }

  // Bar — monthly spend per wallet
  const barCtx = document.getElementById('chartBar');
  if (barCtx) {
    if (barChart) barChart.destroy();
    barChart = new Chart(barCtx.getContext('2d'), {
      type: 'bar',
      data: {
        labels: wallets.map(w => w.display_name),
        datasets: [
          { label: 'Balance', data: wallets.map(w => w.current_balance), backgroundColor: WALLET_COLORS.map(c => c+'99'), borderColor: WALLET_COLORS, borderWidth: 2, borderRadius: 8 },
          { label: 'Monthly Spend', data: wallets.map(w => w.monthly_spend), backgroundColor: 'rgba(220,53,69,0.4)', borderColor: '#DC3545', borderWidth: 2, borderRadius: 8 }
        ]
      },
      options: {
        responsive: true,
        plugins: { legend: { labels: { color: '#495057', font: { size: 11 } } }, tooltip: { callbacks: { label: c => ' ' + fmt(c.raw) } } },
        scales: {
          x: { ticks: { color: '#868E96', font: { size: 10 } }, grid: { color: 'rgba(0,0,0,0.05)' } },
          y: { ticks: { color: '#868E96', font: { size: 10 }, callback: v => fmtK(v) }, grid: { color: 'rgba(0,0,0,0.06)' } }
        }
      }
    });
  }

  // Line — 6-month trend for first wallet with trend data
  const lineCtx = document.getElementById('chartLine');
  if (lineCtx) {
    const walletsWithTrend = wallets.filter(w => w.trend && w.trend.length > 0);
    if (walletsWithTrend.length) {
      if (lineChart) lineChart.destroy();
      const datasets = walletsWithTrend.slice(0, 4).map((w, i) => {
        let running = parseFloat(w.starting_balance || 0);
        const points = w.trend.map(t => {
          running += parseFloat(t.credits || 0) - parseFloat(t.debits || 0);
          return { x: t.month, y: Math.max(0, running) };
        });
        return {
          label: w.display_name,
          data: points.map(p => p.y),
          borderColor: WALLET_COLORS[i],
          backgroundColor: WALLET_COLORS[i] + '22',
          tension: 0.4, fill: true, pointRadius: 4,
        };
      });
      const labels = walletsWithTrend[0].trend.map(t => t.month);
      lineChart = new Chart(lineCtx.getContext('2d'), {
        type: 'line',
        data: { labels, datasets },
        options: {
          responsive: true,
          plugins: { legend: { labels: { color: '#495057', font: { size: 11 } } }, tooltip: { callbacks: { label: c => ' ' + fmt(c.raw) } } },
          scales: {
            x: { ticks: { color: '#868E96', font: { size: 10 } }, grid: { color: 'rgba(0,0,0,0.05)' } },
            y: { ticks: { color: '#868E96', font: { size: 10 }, callback: v => fmtK(v) }, grid: { color: 'rgba(0,0,0,0.06)' } }
          }
        }
      });
    }
  }
}

// ── Heatmap ───────────────────────────────────────────────────────────────────
function renderHeatmap(heatmap) {
  const el = document.getElementById('heatmap-grid');
  if (!el) return;
  const map = {};
  heatmap.forEach(h => { map[h.day] = h.total; });
  const maxVal = Math.max(...Object.values(map), 1);
  const cells = [];
  for (let i = 27; i >= 0; i--) {
    const d = new Date(); d.setDate(d.getDate() - i);
    const key = d.toISOString().slice(0, 10);
    const val = map[key] || 0;
    const intensity = val > 0 ? Math.max(0.2, val / maxVal) : 0;
    let cellClass = 'heat-cell';
    if (val > 0) {
      if (intensity > 0.7) cellClass += ' high';
      else if (intensity > 0.4) cellClass += ' medium';
      else cellClass += ' low';
    }
    const day = d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
    cells.push(`<div class="${cellClass}" title="${day}: ${fmt(val)}"></div>`);
  }
  el.innerHTML = cells.join('');
}

// ── Wallet card actions ───────────────────────────────────────────────────────
function openSetBalance(id, name, current) {
  document.getElementById('sb-id').value    = id;
  document.getElementById('sb-name').textContent = name;
  document.getElementById('sb-balance').value = current > 0 ? current : '';
  openModal('balance-modal');
}

async function saveBalance() {
  const id  = document.getElementById('sb-id').value;
  const bal = document.getElementById('sb-balance').value;
  if (!bal) { showToast('Enter a balance', 'error'); return; }
  try {
    await API('PUT', `/${id}/balance`, { balance: parseFloat(bal) });
    closeModal('balance-modal');
    showToast('✅ Balance updated');
    loadWallets();
  } catch(e) { showToast(e.message, 'error'); }
}

function openSettings(id, name, nickname, isPinned, color) {
  document.getElementById('ws-id').value       = id;
  document.getElementById('ws-name').textContent = name;
  document.getElementById('ws-nickname').value = nickname || '';
  document.getElementById('ws-pinned').checked = isPinned;
  document.getElementById('ws-color').value    = color || WALLET_COLORS[0];
  openModal('settings-modal');
}

async function saveSettings() {
  const id = document.getElementById('ws-id').value;
  try {
    await API('PUT', `/${id}/settings`, {
      nickname:     document.getElementById('ws-nickname').value || null,
      is_pinned:    document.getElementById('ws-pinned').checked,
      wallet_color: document.getElementById('ws-color').value,
    });
    closeModal('settings-modal');
    showToast('✅ Settings saved');
    loadWallets();
  } catch(e) { showToast(e.message, 'error'); }
}

// ── Page HTML ─────────────────────────────────────────────────────────────────
function getPageHTML(data) {
  const wallets = data.wallets || [];
  const suggestions = data.suggestions || [];

  const statCards = `
  <div class="stats-grid">
    <div class="stat-card navy"><div class="stat-label">Total Recorded</div><div class="stat-value">${fmtK(data.total_balance)}</div></div>
    <div class="stat-card teal"><div class="stat-label">Active Wallets</div><div class="stat-value">${data.active_count}</div></div>
    <div class="stat-card warning"><div class="stat-label">Idle Wallets</div><div class="stat-value">${data.idle_count}</div></div>
    <div class="stat-card gold"><div class="stat-label">Pending Rewards</div><div class="stat-value">${fmtK(data.pending_rewards)}</div></div>
    <div class="stat-card danger"><div class="stat-label">Avg Monthly Spend</div><div class="stat-value">${fmtK(data.monthly_avg_spend)}</div></div>
  </div>`;

  const disclaimer = `<div class="alert alert-info">
    <span>ℹ️</span>
    <div>
      <strong>Estimated balances</strong> — based on transactions recorded in Artha Sarvyan + your manually set starting balance. 
      Not a live bank connection. <a href="/pages/banks.html" style="color:var(--navy);font-weight:600">Manage linked banks →</a>
    </div>
  </div>`;

  const scoreAndDonut = `
  <div class="charts-row-3">
    <div class="chart-box" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:0.5rem">
      <div class="chart-title">🏥 Wallet Health Score</div>
      <div class="score-ring">
        <svg width="110" height="110" viewBox="0 0 110 110">
          <circle cx="55" cy="55" r="40" fill="none" stroke="var(--gray-200)" stroke-width="12"/>
          <circle id="score-arc" cx="55" cy="55" r="40" fill="none" stroke="var(--teal)" stroke-width="12"
            stroke-dasharray="251.2" stroke-dashoffset="251.2" stroke-linecap="round"
            style="transition:stroke-dashoffset 1.2s ease;transform:rotate(-90deg);transform-origin:55px 55px"/>
        </svg>
        <div class="score-text" id="score-val">0%</div>
      </div>
      <div style="font-size:0.75rem;color:var(--gray-400);text-align:center;max-width:140px;line-height:1.5">
        Based on idle money, concentration risk and activity
      </div>
    </div>
    <div class="chart-box" style="grid-column:span 2">
      <div class="chart-title">🍩 Balance Distribution</div>
      <canvas id="chartDonut" style="max-height:220px"></canvas>
    </div>
  </div>`;

  const barAndLine = `
  <div class="charts-row">
    <div class="chart-box">
      <div class="chart-title">📊 Balance vs Monthly Spend</div>
      <canvas id="chartBar" style="max-height:220px"></canvas>
    </div>
    <div class="chart-box">
      <div class="chart-title">📈 6-Month Balance Trend</div>
      <canvas id="chartLine" style="max-height:220px"></canvas>
    </div>
  </div>`;

  const heatmapSection = `
  <div class="card">
    <div class="card-title">🔥 28-Day Spending Heatmap</div>
    <div style="font-size:0.75rem;color:var(--gray-400);margin-bottom:0.75rem">Each cell = one day. Darker colors = more spending.</div>
    <div id="heatmap-grid" class="heatmap-grid"></div>
  </div>`;

  const suggestionsHTML = suggestions.length ? `
  <div class="card">
    <div class="card-title">💡 Smart Suggestions</div>
    ${suggestions.map(s => `
      <div class="suggestion-card ${s.priority}">
        <div class="sug-icon">${s.icon}</div>
        <div>
          <div class="sug-title">${s.title}</div>
          <div class="sug-msg">${s.message}</div>
        </div>
      </div>`).join('')}
  </div>` : '';

  const walletCards = wallets.length ? `
  <div class="card">
    <div class="card-header">
      <div class="card-title">💳 Your Wallets</div>
      <a href="/pages/banks.html" class="btn-ghost btn-sm" onclick="openAddBankModal();return false;">+ Add Bank</a>
    </div>
    <div class="wallet-grid">
      ${wallets.map((w, i) => {
        const color = w.wallet_color || WALLET_COLORS[i % WALLET_COLORS.length];
        const idleBadge = w.is_idle
          ? `<span class="badge idle">💤 Idle ${w.days_since_last}d</span>`
          : `<span class="badge active">✅ Active</span>`;
        const burnBar = w.burn_days !== null ? `
          <div class="burn-row">
            <span class="burn-label">Burn rate</span>
            <div class="burn-track"><div class="burn-fill" style="width:${Math.min(100, Math.max(5, 100 - (w.burn_days / 90) * 100))}%;background:${w.burn_days < 10 ? 'var(--danger)' : w.burn_days < 30 ? 'var(--warning)' : 'var(--teal)'}"></div></div>
            <span class="burn-days" style="color:${w.burn_days < 10 ? 'var(--danger)' : w.burn_days < 30 ? 'var(--warning)' : 'var(--teal)'}">${w.burn_days}d</span>
          </div>` : '';
        const oppCost = w.opportunity_cost > 0
          ? `<div class="opp-cost">💸 ₹${w.opportunity_cost.toLocaleString('en-IN')} potential FD earnings lost</div>` : '';
        const pinIcon = w.is_pinned ? '📌 ' : '';
        return `
        <div class="wallet-card" style="border-top:3px solid ${color}">
          <div class="wc-header">
            <div>
              <div class="wc-name">${pinIcon}${w.display_name}</div>
              <div class="wc-type">${w.account_type} ${w.upi_id ? '· ' + w.upi_id : ''}</div>
            </div>
            <div style="text-align:right">
              <div class="wc-balance" style="color:${color}">${fmt(w.current_balance)}</div>
              <div class="wc-sub">recorded balance</div>
            </div>
          </div>
          <div style="display:flex;gap:0.5rem;margin:0.75rem 0;flex-wrap:wrap">
            ${idleBadge}
            ${w.is_primary ? '<span class="badge primary">⭐ Primary</span>' : ''}
          </div>
          ${burnBar}
          ${oppCost}
          <div class="wc-stats">
            <div><div class="wc-stat-val" style="color:var(--teal)">${fmt(w.credits)}</div><div class="wc-stat-lbl">Total In</div></div>
            <div><div class="wc-stat-val" style="color:var(--danger)">${fmt(w.debits)}</div><div class="wc-stat-lbl">Total Out</div></div>
            <div><div class="wc-stat-val">${w.txn_count}</div><div class="wc-stat-lbl">Transactions</div></div>
            <div><div class="wc-stat-val">${w.last_transaction ? new Date(w.last_transaction).toLocaleDateString('en-IN',{day:'2-digit',month:'short'}) : '—'}</div><div class="wc-stat-lbl">Last Used</div></div>
          </div>
          <div class="wc-actions">
            <button class="btn-ghost btn-sm" onclick="openSetBalance(${w.id},'${w.display_name}',${w.current_balance})">✏️ Set Balance</button>
            <button class="btn-ghost btn-sm" onclick="openSettings(${w.id},'${w.bank_name}','${w.nickname||''}',${w.is_pinned},'${color}')">⚙️ Settings</button>
          </div>
        </div>`;
      }).join('')}
    </div>
  </div>` : `
  <div class="card">
    <div class="card-title">🏦 Your Bank Accounts</div>
    <div class="alert alert-info">
      <span>ℹ️</span>
      <div>No bank accounts linked yet. Add your accounts below, then set the current balance for each one from your bank app.</div>
    </div>
    <button class="btn-primary btn-sm" onclick="openAddBankModal()">+ Add Bank Account</button>
  </div>`;

  return statCards + disclaimer + scoreAndDonut + barAndLine + heatmapSection + suggestionsHTML + walletCards;
}

// ── Init ──────────────────────────────────────────────────────────────────────
loadWallets();

// ── Add Bank inline ───────────────────────────────────────────────────────────
const BANKS = [
  'SBI','HDFC Bank','ICICI Bank','Axis Bank','Kotak Mahindra Bank',
  'Bank of Baroda','Punjab National Bank','Canara Bank','Union Bank of India',
  'Bank of India','IndusInd Bank','Yes Bank','IDFC First Bank','Federal Bank',
  'South Indian Bank','RBL Bank','Bandhan Bank','AU Small Finance Bank',
  'Paytm Payments Bank','Airtel Payments Bank','Jio Payments Bank',
];

function openAddBankModal() {
  // Inject modal if not present
  if (!document.getElementById('add-bank-modal')) {
    const m = document.createElement('div');
    m.id = 'add-bank-modal';
    m.className = 'modal-overlay hidden';
    m.innerHTML = `
      <div class="modal-box">
        <div class="modal-header">
          <span class="modal-title">🏦 Add Bank Account</span>
          <button class="modal-close" onclick="closeModal('add-bank-modal')">✕</button>
        </div>
        <div class="f-group">
          <label class="f-label">Bank Name</label>
          <select id="ab-bank" class="f-input">
            <option value="">Select your bank</option>
            ${BANKS.map(b => `<option value="${b}">${b}</option>`).join('')}
          </select>
        </div>
        <div class="f-group">
          <label class="f-label">Account Type</label>
          <select id="ab-type" class="f-input">
            <option value="savings">Savings Account</option>
            <option value="salary">Salary Account</option>
            <option value="current">Current Account</option>
          </select>
        </div>
        <div class="f-group">
          <label class="f-label">UPI ID (optional)</label>
          <input type="text" id="ab-upi" class="f-input" placeholder="yourname@sbi"/>
        </div>
        <div class="f-group">
          <label class="f-label">Current Balance (₹) — check your bank app</label>
          <input type="number" id="ab-balance" class="f-input" placeholder="e.g. 45000" min="0"/>
        </div>
        <div style="font-size:0.75rem;color:var(--gray-400);margin-bottom:1rem;line-height:1.5">
          Balance is stored locally for tracking. Artha Sarvyan does not connect to your bank.
        </div>
        <div class="f-group" style="flex-direction:row;align-items:center;gap:0.75rem">
          <input type="checkbox" id="ab-primary" style="width:18px;height:18px;cursor:pointer;accent-color:var(--navy)"/>
          <label for="ab-primary" class="f-label" style="margin:0;cursor:pointer">Set as primary account</label>
        </div>
        <button class="btn-primary" style="width:100%;margin-top:1rem" onclick="submitAddBank()">Add Account</button>
      </div>`;
    document.body.appendChild(m);
  }
  openModal('add-bank-modal');
}

async function submitAddBank() {
  const bank    = document.getElementById('ab-bank').value;
  const type    = document.getElementById('ab-type').value;
  const upi     = document.getElementById('ab-upi').value;
  const balance = document.getElementById('ab-balance').value;
  const primary = document.getElementById('ab-primary').checked;

  if (!bank) { showToast('Please select a bank', 'error'); return; }

  try {
    // Add bank account via existing banks API
    const r = await fetch('/api/banks/accounts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + getToken() },
      body: JSON.stringify({ bank_name: bank, account_type: type, upi_id: upi || null, is_primary: primary })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);

    // Set starting balance if provided
    if (balance && parseFloat(balance) > 0) {
      await API('PUT', `/${d.id}/balance`, { balance: parseFloat(balance) });
    }

    closeModal('add-bank-modal');
    showToast(`✅ ${bank} added successfully`);

    // Reset form
    ['ab-bank','ab-upi','ab-balance'].forEach(id => document.getElementById(id).value = '');
    document.getElementById('ab-primary').checked = false;

    loadWallets();
  } catch(e) {
    showToast(e.message, 'error');
  }
}