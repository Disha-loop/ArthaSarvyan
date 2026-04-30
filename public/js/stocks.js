if (!requireAuth()) throw new Error();
document.getElementById('navbar-placeholder').innerHTML = buildNavbar('Stocks');
document.getElementById('sidebar-placeholder').innerHTML = buildSidebar('Stocks');
loadNotifCount();

// Load market overview
const loadMarket = async () => {
  try {
    const data = await api('GET', '/stocks/market');
    const renderIndex = (el, d) => {
      el.innerHTML = `<strong>${d.name}</strong><br>
        <span style="font-size:1.4rem;font-weight:700">${d.value?.toLocaleString('en-IN')}</span>
        <span style="color:${d.change >= 0 ? 'var(--success)' : 'var(--danger)'}"> ${d.change >= 0 ? '▲' : '▼'} ${Math.abs(d.change).toFixed(2)} (${d.change_percent?.toFixed(2)}%)</span>`;
    };
    renderIndex(document.getElementById('nifty-card'), data.nifty50);
    renderIndex(document.getElementById('sensex-card'), data.sensex);
  } catch (e) {}
};

// Search stock
const searchStock = async () => {
  const symbol = document.getElementById('stock-symbol').value.trim().toUpperCase();
  if (!symbol) return;
  document.getElementById('stock-result').innerHTML = '<div class="spinner"></div>';
  try {
    const data = await api('GET', `/stocks/quote/${symbol}`);
    renderStockResult(data);
  } catch (e) {
    document.getElementById('stock-result').innerHTML = `<div class="alert alert-danger">${e.message}</div>`;
  }
};

let candleChart = null;
const renderStockResult = (data) => {
  const { signal, reason, confidence, predicted_high, predicted_low } = data.prediction;
  const signalColor = signal === 'BUY' ? 'var(--success)' : signal === 'SELL' ? 'var(--danger)' : 'var(--warning)';

  document.getElementById('stock-result').innerHTML = `
    <div class="grid-4" style="margin-bottom:1.5rem">
      <div class="card"><div class="card-title">${data.company || data.symbol}</div><div class="card-value">₹${data.current_price?.toFixed(2)}</div></div>
      <div class="card"><div class="card-title">Change</div><div class="card-value" style="color:${data.change >= 0 ? 'var(--success)' : 'var(--danger)'}">${data.change >= 0 ? '+' : ''}${data.change?.toFixed(2)} (${data.change_percent?.toFixed(2)}%)</div></div>
      <div class="card"><div class="card-title">RSI</div><div class="card-value" style="color:${data.rsi < 30 ? 'var(--success)' : data.rsi > 70 ? 'var(--danger)' : 'var(--text)'}">${data.rsi || '—'}</div></div>
      <div class="card"><div class="card-title">AI Signal</div><div class="card-value" style="color:${signalColor}">${signal}</div><div style="font-size:0.75rem;color:var(--muted)">${confidence}% confidence</div></div>
    </div>
    <div class="grid-2" style="margin-bottom:1.5rem">
      <div class="card">
        <div class="card-title" style="margin-bottom:0.5rem">Technical Indicators</div>
        <div style="display:flex;gap:1rem;flex-wrap:wrap">
          <div><span style="color:var(--muted);font-size:0.8rem">MA20</span><br><strong>${data.ma20 || '—'}</strong></div>
          <div><span style="color:var(--muted);font-size:0.8rem">MA50</span><br><strong>${data.ma50 || '—'}</strong></div>
          <div><span style="color:var(--muted);font-size:0.8rem">Prev Close</span><br><strong>₹${data.previous_close?.toFixed(2)}</strong></div>
        </div>
      </div>
      <div class="card">
        <div class="card-title" style="margin-bottom:0.5rem">AI Prediction (Next 2 Days)</div>
        <p style="font-size:0.85rem;color:var(--muted);margin-bottom:0.5rem">${reason}</p>
        <div style="display:flex;gap:1rem">
          <div><span style="color:var(--muted);font-size:0.8rem">Predicted High</span><br><strong style="color:var(--success)">₹${predicted_high}</strong></div>
          <div><span style="color:var(--muted);font-size:0.8rem">Predicted Low</span><br><strong style="color:var(--danger)">₹${predicted_low}</strong></div>
        </div>
      </div>
    </div>
    <div class="card" style="margin-bottom:1.5rem">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:1rem">
        <div class="card-title" style="margin:0">Candlestick Chart — ${data.symbol}</div>
        <div style="display:flex;gap:0.5rem">
          <a href="https://zerodha.com/trader/chart/ext/?symbol=${data.symbol}&exchange=NSE" target="_blank" class="btn btn-outline btn-sm">Invest on Zerodha</a>
          <a href="https://groww.in/stocks/${data.symbol?.toLowerCase()}" target="_blank" class="btn btn-outline btn-sm">View on Groww</a>
          <button class="btn btn-primary btn-sm" onclick="addToWatchlist('${data.symbol}','${data.company || data.symbol}',${data.current_price})">+ Watchlist</button>
        </div>
      </div>
      <div id="candle-container" style="height:300px"></div>
    </div>`;

  // Render candlestick using lightweight-charts
  const container = document.getElementById('candle-container');
  if (window.LightweightCharts) {
    const chart = LightweightCharts.createChart(container, {
      width: container.clientWidth, height: 300,
      layout: { background: { color: '#1e293b' }, textColor: '#94a3b8' },
      grid: { vertLines: { color: '#334155' }, horzLines: { color: '#334155' } },
      crosshair: { mode: LightweightCharts.CrosshairMode.Normal },
      rightPriceScale: { borderColor: '#334155' },
      timeScale: { borderColor: '#334155' }
    });
    const series = chart.addCandlestickSeries({ upColor: '#10b981', downColor: '#ef4444', borderVisible: false, wickUpColor: '#10b981', wickDownColor: '#ef4444' });
    const candles = data.candles.filter(c => c.open && c.close).map(c => ({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close }));
    series.setData(candles);
    chart.timeScale().fitContent();
  } else {
    container.innerHTML = '<p style="color:var(--muted);text-align:center;padding:2rem">Chart library not loaded.</p>';
  }
};

const addToWatchlist = async (symbol, company, price) => {
  const target = prompt(`Set target price for ${symbol} (current: ₹${price}):`);
  const stop = prompt(`Set stop loss for ${symbol}:`);
  try {
    await api('POST', '/stocks/watchlist', { symbol, company_name: company, added_price: price, target_price: target, stop_loss: stop });
    showToast(`${symbol} added to watchlist!`);
    loadWatchlist();
  } catch (e) { showToast(e.message, 'error'); }
};

const loadWatchlist = async () => {
  try {
    const rows = await api('GET', '/stocks/watchlist');
    const container = document.getElementById('watchlist-table');
    if (!rows.length) { container.innerHTML = '<p style="color:var(--muted);text-align:center;padding:1rem">No stocks in watchlist.</p>'; return; }
    container.innerHTML = `<div class="table-wrap"><table>
      <thead><tr><th>Symbol</th><th>Company</th><th>Added Price</th><th>Target</th><th>Stop Loss</th><th>Added</th><th></th></tr></thead>
      <tbody>${rows.map(r => `<tr>
        <td><strong>${r.symbol}</strong></td>
        <td>${r.company_name || '—'}</td>
        <td>${r.added_price ? '₹' + r.added_price : '—'}</td>
        <td style="color:var(--success)">${r.target_price ? '₹' + r.target_price : '—'}</td>
        <td style="color:var(--danger)">${r.stop_loss ? '₹' + r.stop_loss : '—'}</td>
        <td style="color:var(--muted)">${formatDate(r.created_at)}</td>
        <td><button class="btn btn-danger btn-sm" onclick="removeWatchlist('${r.symbol}')">Remove</button></td>
      </tr>`).join('')}</tbody>
    </table></div>`;
  } catch (e) {}
};

const removeWatchlist = async (symbol) => {
  try { await api('DELETE', `/stocks/watchlist/${symbol}`); showToast('Removed.'); loadWatchlist(); }
  catch (e) { showToast(e.message, 'error'); }
};

const loadIPOs = async () => {
  try {
    const ipos = await api('GET', '/stocks/ipo');
    const container = document.getElementById('ipo-grid');
    if (!ipos.length) { container.innerHTML = '<p style="color:var(--muted)">No IPO data available.</p>'; return; }
    const recColors = { strong_apply: 'badge-green', apply: 'badge-blue', neutral: 'badge-yellow', avoid: 'badge-red' };
    container.innerHTML = ipos.map(ipo => `
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:0.75rem">
          <div><strong>${ipo.company_name}</strong><br><span style="color:var(--muted);font-size:0.8rem">${ipo.sector || ''}</span></div>
          <span class="badge ${recColors[ipo.ai_recommendation] || 'badge-gray'}">${ipo.ai_recommendation?.replace('_', ' ').toUpperCase()}</span>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.5rem;font-size:0.85rem;margin-bottom:1rem">
          <div><span style="color:var(--muted)">Price Band</span><br>₹${ipo.price_band_low}–₹${ipo.price_band_high}</div>
          <div><span style="color:var(--muted)">Min Investment</span><br>₹${ipo.min_investment?.toLocaleString('en-IN')}</div>
          <div><span style="color:var(--muted)">Subscription</span><br>${ipo.subscription_times}x</div>
          <div><span style="color:var(--muted)">GMP</span><br><span style="color:var(--success)">+₹${ipo.gmp}</span></div>
          <div><span style="color:var(--muted)">Open</span><br>${formatDate(ipo.open_date)}</div>
          <div><span style="color:var(--muted)">Close</span><br>${formatDate(ipo.close_date)}</div>
        </div>
        <div style="display:flex;gap:0.5rem">
          <a href="https://groww.in/ipo" target="_blank" class="btn btn-outline btn-sm" style="flex:1;justify-content:center">Apply on Groww</a>
          <a href="https://zerodha.com/ipo" target="_blank" class="btn btn-outline btn-sm" style="flex:1;justify-content:center">Apply on Zerodha</a>
        </div>
      </div>`).join('');
  } catch (e) {}
};

loadMarket();
loadWatchlist();
loadIPOs();
