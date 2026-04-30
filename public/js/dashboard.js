if (!requireAuth()) throw new Error('Not authenticated');

document.getElementById('navbar-placeholder').innerHTML = buildNavbar('Dashboard');
loadNotifCount();

// ── Profile avatar ────────────────────────────────────────────────────────────
const _user = getUser();
const _avatarRing = document.getElementById('avatar-ring');
if (_avatarRing) {
  if (_user.profile_picture) {
    _avatarRing.innerHTML = '<img src="' + _user.profile_picture + '" alt="avatar"/>';
  } else {
    _avatarRing.textContent = (_user.full_name || 'U').charAt(0).toUpperCase();
  }
}
// Show Pro link if user is on pro plan
if (_user.subscription_plan === 'pro') {
  const proLink = document.getElementById('pro-link');
  if (proLink) proLink.style.display = 'flex';
}

// Month selector
const monthSelect = document.getElementById('month-select');
for (let i = 0; i < 6; i++) {
  const d = new Date(); d.setMonth(d.getMonth() - i);
  const val = d.toISOString().slice(0, 7);
  const opt = document.createElement('option');
  opt.value = val;
  opt.textContent = d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  if (i === 0) opt.selected = true;
  monthSelect.appendChild(opt);
}

let spendChart, investChart;

// ── Legacy Vault Widget ───────────────────────────────────────────────────────
const loadLegacyWidget = async () => {
  const el = document.getElementById('legacy-widget');
  if (!el) return;
  try {
    const d = await api('GET', '/legacy/health');
    const score = d.health_score || 0;
    const color = score >= 80 ? 'var(--success)' : score >= 50 ? 'var(--warning)' : 'var(--danger)';
    const items = d.categories || [];
    el.innerHTML = `
      <div style="text-align:center;margin-bottom:1rem">
        <div style="font-family:'Playfair Display',serif;font-size:2.2rem;font-weight:700;color:${color}">${score}</div>
        <div style="font-size:0.72rem;color:var(--muted);margin-top:0.2rem">Nominee Health Score / 100</div>
        <div style="height:5px;background:rgba(255,255,255,0.07);border-radius:100px;overflow:hidden;margin-top:0.6rem">
          <div style="height:100%;width:${score}%;background:${color};border-radius:100px;transition:width 1s ease"></div>
        </div>
      </div>
      ${items.slice(0,4).map(item => `
        <div style="display:flex;align-items:center;gap:0.6rem;margin-bottom:0.6rem">
          <span style="font-size:0.8rem;color:var(--muted);flex:1">${item.name}</span>
          <div style="width:80px;height:4px;background:rgba(255,255,255,0.07);border-radius:100px;overflow:hidden">
            <div style="height:100%;width:${item.pct}%;background:${item.pct>=80?'var(--success)':'var(--warning)'};border-radius:100px"></div>
          </div>
          <span style="font-size:0.72rem;font-weight:600;color:${item.pct>=80?'var(--success)':'var(--warning)'};width:30px;text-align:right">${item.pct}%</span>
        </div>`).join('')}
      <a href="/pages/legacy.html" class="btn btn-outline btn-sm" style="width:100%;justify-content:center;margin-top:0.75rem;display:flex">Improve Score →</a>`;
  } catch(e) {
    el.innerHTML = '<p style="color:var(--muted);font-size:0.82rem;text-align:center;padding:0.5rem">Legacy vault not set up yet. <a href="/pages/legacy.html" style="color:var(--primary)">Set up →</a></p>';
  }
};
const loadCashFlowWidget = async () => {
  const el = document.getElementById('cashflow-widget');
  if (!el) return;
  try {
    const d = await api('GET', '/cashflow/projection');
    const months = d.projection.slice(0, 3);
    const s = d.summary;
    const trendColor = s.expense_trend === 'increasing' ? 'var(--danger)' : s.expense_trend === 'decreasing' ? 'var(--success)' : 'var(--muted)';
    const trendIcon  = s.expense_trend === 'increasing' ? '↑' : s.expense_trend === 'decreasing' ? '↓' : '→';
    el.innerHTML = `
      <div style="display:flex;gap:0.5rem;margin-bottom:0.85rem">
        <div style="flex:1;text-align:center;background:rgba(16,185,129,0.08);border-radius:10px;padding:0.6rem">
          <div style="font-size:0.7rem;color:var(--muted)">Avg Net/mo</div>
          <div style="font-weight:700;font-size:0.95rem;color:${s.avg_net_cash_flow>=0?'var(--success)':'var(--danger)'}">${formatINR(s.avg_net_cash_flow)}</div>
        </div>
        <div style="flex:1;text-align:center;background:rgba(99,102,241,0.08);border-radius:10px;padding:0.6rem">
          <div style="font-size:0.7rem;color:var(--muted)">6M Savings</div>
          <div style="font-weight:700;font-size:0.95rem;color:var(--primary)">${formatINR(s.total_projected_savings_6m)}</div>
        </div>
        <div style="flex:1;text-align:center;background:${s.deficit_months>0?'rgba(239,68,68,0.08)':'rgba(16,185,129,0.08)'};border-radius:10px;padding:0.6rem">
          <div style="font-size:0.7rem;color:var(--muted)">Deficit Months</div>
          <div style="font-weight:700;font-size:0.95rem;color:${s.deficit_months>0?'var(--danger)':'var(--success)'}">${s.deficit_months}/6</div>
        </div>
      </div>
      <div style="display:flex;flex-direction:column;gap:0.35rem">
        ${months.map(m => `<div style="display:flex;justify-content:space-between;align-items:center;padding:0.45rem 0.6rem;background:rgba(255,255,255,0.02);border-radius:8px;font-size:0.82rem">
          <span style="color:var(--muted)">${m.month_label.split(' ')[0]}</span>
          <span style="color:${m.net_cash_flow>=0?'var(--success)':'var(--danger)'};font-weight:600">${m.net_cash_flow>=0?'+':''}${formatINR(m.net_cash_flow)}</span>
          <span style="font-size:0.7rem;padding:0.15rem 0.45rem;border-radius:100px;background:${m.status==='surplus'?'rgba(16,185,129,0.12)':'rgba(239,68,68,0.12)'};color:${m.status==='surplus'?'var(--success)':'var(--danger)'}">${m.status}</span>
        </div>`).join('')}
      </div>
      <div style="margin-top:0.75rem;font-size:0.75rem;color:${trendColor}">${trendIcon} Expenses ${s.expense_trend} by ${formatINR(s.expense_trend_amount)}/month</div>`;
  } catch(e) {
    el.innerHTML = '<p style="color:var(--muted);font-size:0.82rem;text-align:center;padding:0.5rem">Could not load projection.</p>';
  }
};

// ── Burn Rate Alert (Real-Time) ──
const loadBurnRateAlert = async () => {
  try {
    const d = await api('GET', '/cashflow/analysis');
    const banner = document.getElementById('alert-banner');
    
    // Only show critical alerts on dashboard
    const criticalAlert = d.alerts.find(a => a.type === 'danger');
    if (criticalAlert) {
      const existingBanner = banner.innerHTML;
      banner.innerHTML = `<div class="fraud-banner" style="margin-bottom:1rem">
        <span style="font-size:1.2rem">${criticalAlert.icon}</span>
        <div style="flex:1">
          <div style="font-weight:600;margin-bottom:0.2rem">${criticalAlert.title}</div>
          <div style="font-size:0.85rem">${criticalAlert.message}</div>
        </div>
        <a href="/pages/cashflow-analysis.html" class="btn btn-primary btn-sm" style="flex-shrink:0">View Analysis →</a>
      </div>` + existingBanner;
    }
  } catch(e) {
    // Silently fail - not critical for dashboard
  }
};

// Category icon map
const catIcons = { food:'🍔', transport:'🚗', shopping:'🛍️', entertainment:'🎬', health:'💊', investment:'📈', subscription:'📱', salary:'💰', transfer:'🔄', utilities:'⚡', rent:'🏠', insurance:'🛡️', emi:'🏦', other:'💳' };
const catColors = { food:'rgba(245,158,11,0.15)', transport:'rgba(99,102,241,0.15)', shopping:'rgba(236,72,153,0.15)', entertainment:'rgba(139,92,246,0.15)', health:'rgba(16,185,129,0.15)', investment:'rgba(6,182,212,0.15)', subscription:'rgba(249,115,22,0.15)', salary:'rgba(16,185,129,0.15)', transfer:'rgba(148,163,184,0.15)', utilities:'rgba(234,179,8,0.15)', rent:'rgba(99,102,241,0.15)', insurance:'rgba(16,185,129,0.15)', emi:'rgba(239,68,68,0.15)', other:'rgba(148,163,184,0.15)' };

// ── AI Insight Card ──
const loadAIInsight = async () => {
  const el = document.getElementById('ai-insight-card');
  try {
    const data = await api('GET', '/insights');
    const insights = data.insights || [];
    const aiInsight = insights.find(i => i.type === 'ai') || insights[0];
    if (!aiInsight) { el.innerHTML = ''; return; }
    el.innerHTML = `<div class="ai-card" style="margin-bottom:1.5rem">
      <div class="ai-avatar">🧠</div>
      <div class="ai-content">
        <div class="ai-title">FinAI Insight</div>
        <div class="ai-text">${aiInsight.message}</div>
        <a href="/pages/smart-insights.html" class="ai-cta">See all insights →</a>
      </div>
    </div>`;
  } catch(e) { el.innerHTML = ''; }
};

// ── Starter Alerts ──
const loadStarterAlerts = async () => {
  const el = document.getElementById('starter-alerts-section');
  try {
    const plan = await api('GET', '/plan/current');
    if (plan.plan === 'free') {
      el.innerHTML = `<div style="background:linear-gradient(135deg,rgba(245,158,11,0.08),rgba(245,158,11,0.04));border:1px solid rgba(245,158,11,0.2);border-radius:14px;padding:1rem;margin-bottom:1.5rem;display:flex;align-items:center;gap:0.75rem">
        <span style="font-size:1.5rem">⭐</span>
        <div>
          <div style="font-weight:600;font-size:0.88rem">Upgrade to Starter — ₹99/month</div>
          <div style="font-size:0.78rem;color:var(--muted);margin-top:0.2rem">Unlock AI anomaly detection, split bills, renewal reminders & more</div>
        </div>
        <a href="/pages/subscriptions.html" class="btn btn-primary btn-sm" style="flex-shrink:0;font-size:0.78rem">Upgrade</a>
      </div>`;
      return;
    }

    const [anomalies, renewals, rewards, suspicious] = await Promise.all([
      api('GET', '/starter/anomalies').catch(() => null),
      api('GET', '/starter/renewal-reminders').catch(() => null),
      api('GET', '/starter/reward-expiry').catch(() => null),
      api('GET', '/starter/suspicious-transactions').catch(() => null)
    ]);

    const chips = [];
    if (anomalies?.anomalies?.length) chips.push({ icon:'📊', title:'Spending Anomalies', desc:`${anomalies.anomalies.length} unusual pattern(s)`, link:'/pages/transactions.html', color:'rgba(245,158,11,0.15)', border:'rgba(245,158,11,0.3)' });
    if (renewals?.count) chips.push({ icon:'🔄', title:'Renewals Due', desc:`${renewals.count} subscription(s) soon`, link:'/pages/subscriptions.html', color:'rgba(99,102,241,0.1)', border:'rgba(99,102,241,0.25)' });
    if (rewards?.count) chips.push({ icon:'⏰', title:'Rewards Expiring', desc:`₹${rewards.total_at_risk} at risk`, link:'/pages/rewards.html', color:'rgba(239,68,68,0.1)', border:'rgba(239,68,68,0.25)' });
    if (suspicious?.count) chips.push({ icon:'⚠️', title:'Suspicious Txns', desc:`${suspicious.count} flagged`, link:'/pages/transactions.html', color:'rgba(239,68,68,0.1)', border:'rgba(239,68,68,0.25)' });

    if (!chips.length) { el.innerHTML = ''; return; }

    el.innerHTML = `<div style="margin-bottom:1.5rem">
      <div class="section-header"><div class="section-title">⭐ ${plan.label} Alerts</div></div>
      <div class="starter-alerts">
        ${chips.map(c => `<a href="${c.link}" class="alert-chip" style="background:${c.color};border-color:${c.border}">
          <div class="alert-chip-icon">${c.icon}</div>
          <div class="alert-chip-title">${c.title}</div>
          <div class="alert-chip-desc">${c.desc}</div>
        </a>`).join('')}
      </div>
    </div>`;
  } catch(e) { el.innerHTML = ''; }
};

// ── Main Dashboard ──
const loadDashboard = async () => {
  const month = monthSelect.value;
  document.getElementById('month-label').textContent = new Date(month + '-01').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

  const user = getUser();
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  document.getElementById('greeting').textContent = `${greet}, ${(user.full_name || 'there').split(' ')[0]}! 👋`;

  loadAIInsight();
  loadStarterAlerts();
  loadCashFlowWidget();
  loadBurnRateAlert();
  loadLegacyWidget();

  try {
    // Use unified snapshot endpoint for current month, fallback to individual calls for other months
    const isCurrentMonth = month === new Date().toISOString().slice(0, 7);

    let income, spent, invested, safe, subMonthly, subCount, pendingRewards, emiTotal, needsReview, upcomingSubs, investPL, investPLPct;

    if (isCurrentMonth) {
      const snap = await api('GET', '/dashboard/snapshot');
      income        = snap.transactions.monthly_income;
      spent         = snap.transactions.total_spent;
      safe          = snap.transactions.safe_balance;
      subMonthly    = snap.subscriptions.monthly_total;
      subCount      = snap.subscriptions.active_count;
      pendingRewards= snap.rewards.pending_total;
      emiTotal      = snap.loans.monthly_emi;
      needsReview   = snap.transactions.needs_review_count;
      upcomingSubs  = snap.subscriptions.upcoming_7_days;
      investPL      = snap.investments.profit_loss;
      investPLPct   = snap.investments.profit_loss_percent;
      invested      = snap.investments.total_invested;

      // Health indicator banner
      const health = snap.health_indicators;
      const banner = document.getElementById('alert-banner');
      if (health.overall === 'poor') {
        banner.innerHTML = `<div class="fraud-banner" style="margin-bottom:1.5rem"><span style="font-size:1.2rem">⚠️</span><div style="font-size:0.88rem">Your safe balance is negative this month. Review your spending on the <a href="/pages/transactions.html" style="color:var(--primary)">Transactions</a> page.</div></div>`;
      } else if (needsReview > 0) {
        banner.innerHTML = `<div class="fraud-banner" style="border-color:rgba(245,158,11,0.3);background:rgba(245,158,11,0.08);margin-bottom:1.5rem"><span style="font-size:1.2rem">🔍</span><div style="font-size:0.88rem">${needsReview} transaction(s) need categorization. <a href="/pages/transactions.html" style="color:var(--primary)" onclick="localStorage.setItem('txn_view','review')">Review now →</a></div></div>`;
      } else { banner.innerHTML = ''; }

      // Upcoming subs strip
      if (upcomingSubs?.length) {
        const strip = upcomingSubs.slice(0, 3).map(s =>
          `<span style="font-size:0.78rem;background:rgba(99,102,241,0.1);border:1px solid rgba(99,102,241,0.2);border-radius:100px;padding:0.2rem 0.6rem">${s.service_name} ${formatINR(s.amount)}</span>`
        ).join('');
        document.getElementById('d-subs-drain').innerHTML = `${formatINR(subMonthly)}/mo &nbsp;${strip}`;
      } else {
        document.getElementById('d-subs-drain').textContent = formatINR(subMonthly) + '/mo';
      }

      // Spending chart from snapshot
      const cats = snap.transactions.by_category || [];
      if (spendChart) spendChart.destroy();
      spendChart = new Chart(document.getElementById('spending-chart'), {
        type: 'doughnut',
        data: {
          labels: cats.map(c => c.category),
          datasets: [{ data: cats.map(c => c.total), backgroundColor: ['#6366f1','#10b981','#f59e0b','#ef4444','#8b5cf6','#06b6d4','#f97316','#84cc16','#ec4899','#14b8a6'], borderWidth: 0, hoverOffset: 6 }]
        },
        options: { plugins: { legend: { position: 'right', labels: { color: '#94a3b8', font: { size: 11 }, boxWidth: 12, padding: 10 } } }, cutout: '68%' }
      });

    } else {
      // Historical month — use individual endpoints
      const [txnSummary, investSummary, rewardSummary, subSummary] = await Promise.all([
        api('GET', `/transactions/summary?month=${month}`),
        api('GET', `/investments/summary?month=${month}`),
        api('GET', '/rewards/summary'),
        api('GET', '/subscriptions/summary')
      ]);
      income        = parseFloat(txnSummary.monthly_income ?? txnSummary.total_income ?? 0);
      spent         = parseFloat(txnSummary.total_spent ?? 0);
      safe          = parseFloat(txnSummary.safe_balance ?? 0);
      subMonthly    = parseFloat(subSummary.total_monthly ?? 0);
      subCount      = subSummary.total_active;
      pendingRewards= parseFloat(rewardSummary.total_pending ?? 0);
      invested      = parseFloat(investSummary.total_invested ?? 0);
      investPL      = 0; investPLPct = 0;

      const cats = txnSummary.by_category || [];
      if (spendChart) spendChart.destroy();
      spendChart = new Chart(document.getElementById('spending-chart'), {
        type: 'doughnut',
        data: {
          labels: cats.map(c => c.category),
          datasets: [{ data: cats.map(c => c.total), backgroundColor: ['#6366f1','#10b981','#f59e0b','#ef4444','#8b5cf6','#06b6d4','#f97316','#84cc16','#ec4899','#14b8a6'], borderWidth: 0, hoverOffset: 6 }]
        },
        options: { plugins: { legend: { position: 'right', labels: { color: '#94a3b8', font: { size: 11 }, boxWidth: 12, padding: 10 } } }, cutout: '68%' }
      });

      // Investment projection for historical
      const proj = investSummary.projection;
      const banner = document.getElementById('alert-banner');
      if (proj?.status === 'over_invested') {
        banner.innerHTML = `<div class="fraud-banner" style="margin-bottom:1.5rem"><span style="font-size:1.2rem">⚠️</span><div style="font-size:0.88rem">${proj.ai_remark || 'You may be over-invested this month.'}</div></div>`;
      } else if (proj?.status === 'under_invested') {
        banner.innerHTML = `<div class="fraud-banner" style="border-color:rgba(245,158,11,0.3);background:rgba(245,158,11,0.08);margin-bottom:1.5rem"><span style="font-size:1.2rem">📉</span><div style="font-size:0.88rem">${proj.ai_remark || 'You are behind on your investment target.'}</div></div>`;
      } else { banner.innerHTML = ''; }
      if (proj) document.getElementById('invest-remark').textContent = proj.ai_remark || '';
      document.getElementById('d-subs-drain').textContent = formatINR(subMonthly) + '/mo';
    }

    document.getElementById('d-income').textContent   = formatINR(income);
    document.getElementById('d-spent').textContent    = formatINR(spent);
    document.getElementById('d-invested').textContent = formatINR(invested);
    document.getElementById('d-safe').textContent     = formatINR(safe);
    document.getElementById('d-rewards').textContent  = formatINR(pendingRewards);
    document.getElementById('d-subs').textContent     = subCount;
    // Sync duplicate elements
    const safe2 = document.getElementById('d-safe2');
    if (safe2) safe2.textContent = formatINR(safe);
    const rewards2 = document.getElementById('d-rewards2');
    if (rewards2) rewards2.textContent = formatINR(pendingRewards);

    // Balance progress bar
    if (income > 0) {
      const spentPct  = Math.min(100, Math.round((spent / income) * 100));
      const investPct = Math.min(100, Math.round((invested / income) * 100));
      document.getElementById('balance-bar').style.width = Math.min(100, spentPct + investPct) + '%';
      document.getElementById('bar-spent-pct').textContent  = spentPct + '%';
      document.getElementById('bar-invest-pct').textContent = investPct + '%';
    }

    // Investment chart
    if (investChart) investChart.destroy();
    investChart = new Chart(document.getElementById('invest-chart'), {
      type: 'bar',
      data: {
        labels: ['Invested', 'P&L'],
        datasets: [{ data: [invested, investPL ?? 0], backgroundColor: ['rgba(99,102,241,0.8)', (investPL ?? 0) >= 0 ? 'rgba(16,185,129,0.7)' : 'rgba(239,68,68,0.7)'], borderRadius: 8, borderSkipped: false }]
      },
      options: { plugins: { legend: { display: false } }, scales: { y: { ticks: { color: '#94a3b8', callback: v => '₹' + (v/1000).toFixed(0) + 'k' }, grid: { color: 'rgba(255,255,255,0.04)' } }, x: { ticks: { color: '#94a3b8' }, grid: { display: false } } } }
    });
    document.getElementById('invest-remark').textContent = investPLPct != null ? `Portfolio P&L: ${investPLPct >= 0 ? '+' : ''}${investPLPct}%` : '';

  } catch(e) { showToast(e.message, 'error'); }

  // Recent transactions (4 items)
  try {
    const txns = await api('GET', `/transactions?limit=4&month=${month}`);
    const container = document.getElementById('recent-txns');
    if (!txns.length) { container.innerHTML = '<p style="color:var(--muted);text-align:center;padding:1rem;font-size:0.85rem">No transactions this month.</p>'; return; }
    container.innerHTML = txns.map(t => {
      const icon  = catIcons[t.category] || '💳';
      const color = catColors[t.category] || 'rgba(148,163,184,0.15)';
      return `<div class="txn-item">
        <div class="txn-icon" style="background:${color}">${icon}</div>
        <div class="txn-info">
          <div class="txn-name">${t.decoded_description || t.raw_description || '—'}${t.user_tag ? ` <span style="font-size:0.72rem;color:var(--muted);background:rgba(255,255,255,0.06);padding:0.1rem 0.4rem;border-radius:4px">${t.user_tag}</span>` : ''}</div>
          <div class="txn-date">${formatDate(t.transaction_date)} · ${t.category}${t.needs_review ? ' · <span style="color:var(--warning)">⚠ needs review</span>' : ''}</div>
        </div>
        <div class="txn-amount" style="color:${t.type==='credit'?'var(--success)':'var(--danger)'}">${t.type==='credit'?'+':'-'}${formatINR(t.amount)}</div>
      </div>`;
    }).join('');
  } catch(e) {}
};

loadDashboard();
