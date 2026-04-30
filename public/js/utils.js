// Auth helpers
const getToken = () => localStorage.getItem('Artha Sarvyan_token') || localStorage.getItem('token');
const getUser  = () => JSON.parse(localStorage.getItem('Artha Sarvyan_user') || localStorage.getItem('user') || '{}');
const setAuth  = (token, user) => { localStorage.setItem('Artha Sarvyan_token', token); localStorage.setItem('Artha Sarvyan_user', JSON.stringify(user)); localStorage.setItem('token', token); localStorage.setItem('user', JSON.stringify(user)); };
const clearAuth = () => { ['Artha Sarvyan_token','Artha Sarvyan_user','token','user'].forEach(k => localStorage.removeItem(k)); };
const requireAuth = () => { if (!getToken()) { window.location.href = '/index.html'; return false; } return true; };

// ── Auto-inject enhancement CSS + JS once ──
(function() {
  if (!document.getElementById('fl-enhancements-css')) {
    const link = document.createElement('link');
    link.id   = 'fl-enhancements-css';
    link.rel  = 'stylesheet';
    link.href = '/css/enhancements.css';
    document.head.appendChild(link);
  }
  if (!document.getElementById('fl-enhancements-js')) {
    const script = document.createElement('script');
    script.id  = 'fl-enhancements-js';
    script.src = '/js/enhancements.js';
    script.defer = true;
    document.head.appendChild(script);
  }
})();

// API helper
const api = async (method, path, body = null) => {
  const opts = {
    method,
    headers: { 'Content-Type': 'application/json', ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}) }
  };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(`/api${path}`, opts);
  const contentType = res.headers.get('content-type') || '';
  let data = {};
  if (contentType.includes('application/json')) {
    data = await res.json();
  } else {
    const raw = await res.text();
    data = { error: raw && raw.trim().startsWith('<')
      ? `Server returned HTML instead of JSON for /api${path}.`
      : raw || 'Unexpected non-JSON response' };
  }
  // Token expired or invalid — clear auth and redirect to login
  // But do NOT redirect for domain-level 403s like "Admin access required"
  if (res.status === 401 || res.status === 403) {
    const msg = data.error || '';
    if (!msg.includes('Admin') && (msg.includes('expired') || msg.includes('Invalid') || msg.includes('token') || msg.includes('Access denied'))) {
      clearAuth();
      window.location.href = '/pages/login.html';
      return;
    }
  }
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
};

// Toast notifications
const showToast = (message, type = 'success') => {
  let container = document.getElementById('toast-container');
  if (!container) { container = document.createElement('div'); container.id = 'toast-container'; document.body.appendChild(container); }
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 3500);
};

// Format currency
const formatINR = (amount) => `₹${parseFloat(amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;

// Format date
const formatDate = (dateStr) => dateStr ? new Date(dateStr).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

// Modal helpers
const openModal  = (id) => document.getElementById(id)?.classList.remove('hidden');
const closeModal = (id) => document.getElementById(id)?.classList.add('hidden');

// Navbar builder
const buildNavbar = (activePage = '') => {
  const user = getUser();
  const initials = (user.full_name || 'U').split(' ').map(n => n[0]).join('').slice(0,2).toUpperCase();
  const avatarHtml = user.profile_picture
    ? `<img src="${user.profile_picture}" alt="avatar" />`
    : initials;
  const planLabel = user.subscription_plan
    ? user.subscription_plan.charAt(0).toUpperCase() + user.subscription_plan.slice(1) + ' Plan'
    : 'Free Plan';

  return `
  <nav class="navbar">
    <a href="/pages/dashboard.html" class="logo">Artha Sarvyan</a>

    <div class="nav-links">
      <a href="/pages/dashboard.html" class="nav-link ${activePage==='Dashboard'?'active':''}">Dashboard</a>

      <!-- Finance dropdown -->
      <div class="nav-dropdown">
        <button class="nav-dropdown-trigger">
          Finance <span class="chevron">▾</span>
        </button>
        <div class="nav-dropdown-menu">
          <a href="/pages/transactions.html"><span class="menu-icon">💳</span> Transactions</a>
          <a href="/pages/investments.html"><span class="menu-icon">📈</span> Investments</a>
          <a href="/pages/stocks.html"><span class="menu-icon">📊</span> Stocks</a>
          <a href="/pages/mutualfunds.html"><span class="menu-icon">🏦</span> Mutual Funds</a>
          <a href="/pages/payments.html"><span class="menu-icon">💸</span> Payments</a>
          <div class="nav-dropdown-divider"></div>
          <a href="/pages/insurance.html"><span class="menu-icon">🛡️</span> Insurance</a>
          <a href="/pages/rewards.html"><span class="menu-icon">🎁</span> Rewards</a>
          <a href="/pages/cashback.html"><span class="menu-icon">💸</span> Cashback</a>
          <div class="nav-dropdown-divider"></div>
          <a href="/pages/legacy.html"><span class="menu-icon">🔐</span> Legacy Vault</a>
          <a href="/pages/digital-signature.html"><span class="menu-icon">✍️</span> Digital Signature</a>
          <a href="/pages/demat.html"><span class="menu-icon">📈</span> Demat Transfer</a>
          <a href="/pages/gifts.html"><span class="menu-icon">🎀</span> Gifts</a>
          <a href="/pages/remittance.html"><span class="menu-icon">🌐</span> Remittance</a>
          <a href="/pages/forex.html"><span class="menu-icon">🔍</span> FX Transparency</a>
          <a href="/pages/maintenance.html" class="${activePage==='Maintenance'?'active':''}"><span class="menu-icon">🏢</span> Maintenance</a>
          <a href="/pages/wallets.html" class="${activePage==='Wallets'?'active':''}"><span class="menu-icon">💳</span> My Wallets</a>
          <a href="/pages/reconciliation.html" class="${activePage==='Reconciliation'?'active':''}"><span class="menu-icon">📋</span> Reconciliation</a>
        </div>
      </div>

      <!-- Intelligence dropdown -->
      <div class="nav-dropdown">
        <button class="nav-dropdown-trigger">
          Intelligence <span class="chevron">▾</span>
        </button>
        <div class="nav-dropdown-menu">
          <a href="/pages/policy-simplifier.html" class="${activePage==='PolicySimplifier'?'active':''}"><span class="menu-icon">📄</span> Policy Simplifier</a>
          <a href="/pages/policy-compare.html" class="${activePage==='PolicyCompare'?'active':''}"><span class="menu-icon">⚖️</span> Compare Policies</a>
          <a href="/pages/loans.html"><span class="menu-icon">🏛️</span> Loan Intelligence</a>
          <a href="/pages/fraud.html"><span class="menu-icon">🔍</span> Fraud Check</a>
          <a href="/pages/chatbot.html"><span class="menu-icon">🤖</span> FinBot</a>
          <a href="/pages/tax-calculator.html"><span class="menu-icon">🧮</span> Tax Calculator</a>
          <a href="/pages/cashflow.html"><span class="menu-icon">📊</span> Cash Flow Projection</a>
          <a href="/pages/cashflow-analysis.html"><span class="menu-icon">🔥</span> Real-Time Analysis</a>
          <div class="nav-dropdown-divider"></div>
          <a href="/pages/subscriptions.html"><span class="menu-icon">🔄</span> Subscriptions</a>
          <a href="/pages/banks.html"><span class="menu-icon">🏦</span> My Banks</a>
        </div>
      </div>

      <a href="/pages/smart-insights.html" class="nav-link ${activePage==='SmartInsights'?'active':''}">Smart Insights</a>
      <a href="/pages/plus-features.html" class="nav-link ${activePage==='Plus'?'active':''}">Plus Features</a>
      ${(user.subscription_plan === 'pro') ? `<a href="/pages/pro-features.html" class="nav-link ${activePage==='Pro'?'active':''}">Pro Features</a>` : ''}
      <a href="/pages/about.html" class="nav-link ${activePage==='About'?'active':''}">About Us</a>
      <a href="/pages/contact.html" class="nav-link ${activePage==='Contact'?'active':''}">Contact Us</a>
    </div>

    <div class="nav-right">
      <button class="bell-btn" onclick="window.location.href='/pages/dashboard.html'">
        🔔 <span class="bell-badge" id="notif-badge" style="display:none">0</span>
      </button>

      <!-- Avatar dropdown -->
      <div class="nav-avatar-wrap">
        <div class="nav-avatar">${avatarHtml}</div>
        <div class="nav-avatar-menu">
          <div class="avatar-header">
            <div class="avatar-name">${user.full_name || 'User'}</div>
            <div class="avatar-plan">⭐ ${planLabel}</div>
          </div>
          <a href="/pages/profile.html"><span class="menu-icon">👤</span> My Profile</a>
          <a href="/pages/profile.html#banks"><span class="menu-icon">🏦</span> My Banks</a>
          <a href="/pages/subscriptions.html"><span class="menu-icon">🔄</span> My Subscriptions</a>
          <a href="/pages/profile.html#login-history"><span class="menu-icon">🕐</span> Login History</a>
          <div class="nav-dropdown-divider"></div>
          <button class="menu-btn logout-btn" onclick="logout()"><span class="menu-icon">🚪</span> Logout</button>
        </div>
      </div>
    </div>
  </nav>`;
};

const logout = () => { clearAuth(); window.location.href = '/index.html'; };

// Sidebar builder
const buildSidebar = (activePage = '') => {
  const user = getUser();
  const a = (href, page, icon, label) =>
    `<a href="${href}" class="sidebar-link${activePage === page ? ' active' : ''}"><span class="icon">${icon}</span> ${label}</a>`;
  return `
  <aside class="sidebar">
    <div class="sidebar-section">
      <div class="sidebar-label">Overview</div>
      ${a('/pages/dashboard.html',        'Dashboard',       '🏠', 'Dashboard')}
      ${a('/pages/transactions.html',     'Transactions',    '🧾', 'Transactions')}
      ${a('/pages/cashflow.html',         'CashFlow',        '📉', 'Cash Flow')}
      ${a('/pages/cashflow-analysis.html','CashFlowAnalysis','🔥', 'Real-Time Analysis')}
    </div>
    <div class="sidebar-section">
      <div class="sidebar-label">Investments</div>
      ${a('/pages/investments.html',  'Investments', '📈', 'Portfolio')}
      ${a('/pages/stocks.html',       'Stocks',      '📊', 'Stocks')}
      ${a('/pages/mutualfunds.html',  'MutualFunds', '🏛️', 'Mutual Funds')}
      ${a('/pages/demat.html',        'Demat',       '📋', 'Demat Transfer')}
    </div>
    <div class="sidebar-section">
      <div class="sidebar-label">Finance</div>
      ${a('/pages/payments.html',       'Payments',       '💳', 'Payments')}
      ${a('/pages/tax-calculator.html', 'TaxCalculator',  '🧮', 'Tax Calculator')}
      ${a('/pages/loans.html',          'Loans',          '🏦', 'Loans')}
      ${a('/pages/insurance.html',      'Insurance',      '🛡️', 'Insurance')}
      ${a('/pages/subscriptions.html',  'Subscriptions',  '🔄', 'Subscriptions')}
      ${a('/pages/rewards.html',        'Rewards',        '🎁', 'Rewards')}
      ${a('/pages/cashback.html',       'Cashback',       '💸', 'Cashback')}
      ${a('/pages/maintenance.html',    'Maintenance',    '🏢', 'Maintenance')}
      ${a('/pages/wallets.html',        'Wallets',        '💰', 'My Wallets')}
      ${a('/pages/reconciliation.html', 'Reconciliation', '📋', 'Reconciliation')}
    </div>
    <div class="sidebar-section">
      <div class="sidebar-label">Intelligence</div>
      ${a('/pages/chatbot.html',          'Chatbot',         '🤖', 'FinBot AI')}
      ${a('/pages/smart-insights.html',   'SmartInsights',   '💡', 'Smart Insights')}
      ${a('/pages/fraud.html',            'Fraud',           '🔍', 'Fraud Check')}
      ${a('/pages/policy-simplifier.html','PolicySimplifier','📄', 'Policy Simplifier')}
      ${a('/pages/policy-compare.html',   'PolicyCompare',   '⚖️', 'Compare Policies')}
    </div>
    <div class="sidebar-section">
      <div class="sidebar-label">Tools</div>
      ${a('/pages/legacy.html',           'Legacy',          '🔐', 'Legacy Vault')}
      ${a('/pages/remittance.html',       'Remittance',      '🌐', 'Remittance')}
      ${a('/pages/forex.html',            'Forex',           '🔍', 'FX Transparency')}
      ${a('/pages/gifts.html',            'Gifts',           '🎀', 'Gifts')}
      ${a('/pages/digital-signature.html','DigitalSignature','✍️', 'Digital Signature')}
      ${a('/pages/banks.html',            'Banks',           '🏦', 'My Banks')}
    </div>
    <div class="sidebar-section">
      <div class="sidebar-label">Account</div>
      ${a('/pages/profile.html',       'Profile', '👤', 'Profile')}
      ${a('/pages/plus-features.html', 'Plus',    '⭐', 'Plus Features')}
      ${user.subscription_plan === 'pro' ? a('/pages/pro-features.html', 'Pro', '🚀', 'Pro Features') : ''}
    </div>
  </aside>`;
};

const loadNotifCount = async () => {
  try {
    const data = await api('GET', '/notifications');
    const badge = document.getElementById('notif-badge');
    if (badge && data.unread_count > 0) { badge.textContent = data.unread_count; badge.style.display = 'flex'; }
  } catch (e) {}
  // Always refresh plan from DB on every page load
  refreshUserPlan();
};

// Refresh plan from DB and update navbar avatar label
const refreshUserPlan = async () => {
  try {
    const data = await api('GET', '/auth/profile');
    // Update localStorage with latest plan + profile pic
    const user = getUser();
    user.subscription_plan = data.subscription_plan;
    user.profile_picture   = data.profile_picture;
    user.full_name         = data.full_name;
    localStorage.setItem('Artha Sarvyan_user', JSON.stringify(user));

    // Update plan label in navbar
    const planEl = document.querySelector('.avatar-plan');
    if (planEl) {
      const plan = data.subscription_plan || 'free';
      planEl.textContent = '⭐ ' + plan.charAt(0).toUpperCase() + plan.slice(1) + ' Plan';
    }

    // Update avatar if profile picture changed
    const avatarEl = document.querySelector('.nav-avatar');
    if (avatarEl) {
      if (data.profile_picture) {
        avatarEl.innerHTML = `<img src="${data.profile_picture}" alt="avatar" style="width:100%;height:100%;object-fit:cover" />`;
      }
    }
  } catch (e) {}
};