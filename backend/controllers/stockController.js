const axios = require('axios');
const db = require('../config/db');

const yahooBase = 'https://query1.finance.yahoo.com/v8/finance/chart';

const fetchYahoo = async (symbol, interval = '1d', range = '1mo') => {
  const url = `${yahooBase}/${symbol}.NS?interval=${interval}&range=${range}`;
  const { data } = await axios.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  return data.chart.result[0];
};

const calcRSI = (closes, period = 14) => {
  if (closes.length < period + 1) return null;
  let gains = 0, losses = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) gains += diff; else losses += Math.abs(diff);
  }
  const rs = gains / (losses || 1);
  return parseFloat((100 - 100 / (1 + rs)).toFixed(2));
};

const calcMA = (closes, period) => {
  if (closes.length < period) return null;
  const slice = closes.slice(-period);
  return parseFloat((slice.reduce((a, b) => a + b, 0) / period).toFixed(2));
};

// GET /api/stocks/quote/:symbol
exports.getQuote = async (req, res) => {
  try {
    const result = await fetchYahoo(req.params.symbol);
    const meta = result.meta;
    const closes = result.indicators.quote[0].close.filter(Boolean);
    const timestamps = result.timestamp;
    const quote = result.indicators.quote[0];

    const rsi = calcRSI(closes);
    const ma20 = calcMA(closes, 20);
    const ma50 = calcMA(closes, 50);

    // Build candles
    const candles = timestamps.map((t, i) => ({
      time: t,
      open: quote.open[i],
      high: quote.high[i],
      low: quote.low[i],
      close: quote.close[i],
      volume: quote.volume[i]
    })).filter(c => c.open && c.close);

    // AI prediction logic
    let signal = 'HOLD', reason = '', confidence = 50;
    if (rsi && rsi < 30) { signal = 'BUY'; reason = 'RSI is oversold (below 30), indicating a potential bounce.'; confidence = 70; }
    else if (rsi && rsi > 70) { signal = 'SELL'; reason = 'RSI is overbought (above 70), indicating a potential correction.'; confidence = 70; }
    if (ma20 && ma50) {
      if (ma20 > ma50) { signal = 'BUY'; reason += ' MA20 crossed above MA50 (bullish crossover).'; confidence = Math.min(confidence + 15, 90); }
      else { signal = 'SELL'; reason += ' MA20 is below MA50 (bearish crossover).'; confidence = Math.min(confidence + 10, 85); }
    }

    const currentPrice = meta.regularMarketPrice;
    const predictedHigh = parseFloat((currentPrice * 1.02).toFixed(2));
    const predictedLow = parseFloat((currentPrice * 0.98).toFixed(2));

    res.json({
      symbol: req.params.symbol,
      company: meta.longName || meta.shortName,
      current_price: currentPrice,
      previous_close: meta.previousClose,
      change: parseFloat((currentPrice - meta.previousClose).toFixed(2)),
      change_percent: parseFloat(((currentPrice - meta.previousClose) / meta.previousClose * 100).toFixed(2)),
      volume: meta.regularMarketVolume,
      rsi, ma20, ma50,
      candles,
      prediction: { signal, reason: reason.trim(), confidence, predicted_high: predictedHigh, predicted_low: predictedLow }
    });
  } catch (err) {
    res.status(500).json({ error: 'Could not fetch stock data. Check symbol.' });
  }
};

// GET /api/stocks/market
exports.getMarketOverview = async (req, res) => {
  try {
    const [nifty, sensex] = await Promise.all([
      axios.get(`${yahooBase}/%5ENSEI?interval=1d&range=5d`, { headers: { 'User-Agent': 'Mozilla/5.0' } }),
      axios.get(`${yahooBase}/%5EBSESN?interval=1d&range=5d`, { headers: { 'User-Agent': 'Mozilla/5.0' } })
    ]);
    const parse = (d) => {
      const m = d.data.chart.result[0].meta;
      return { name: m.shortName, value: m.regularMarketPrice, change: parseFloat((m.regularMarketPrice - m.previousClose).toFixed(2)), change_percent: parseFloat(((m.regularMarketPrice - m.previousClose) / m.previousClose * 100).toFixed(2)) };
    };
    res.json({ nifty50: parse(nifty), sensex: parse(sensex) });
  } catch (err) {
    res.status(500).json({ error: 'Could not fetch market data.' });
  }
};

// GET /api/stocks/ipo
exports.getIPOs = async (req, res) => {
  try {
    const [rows] = await db.query('SELECT * FROM ipo_tracker ORDER BY open_date DESC');
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// GET /api/stocks/watchlist
exports.getWatchlist = async (req, res) => {
  try {
    const [rows] = await db.query('SELECT * FROM stock_watchlist WHERE user_id=?', [req.user.id]);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// POST /api/stocks/watchlist
exports.addToWatchlist = async (req, res) => {
  try {
    const { symbol, company_name, added_price, target_price, stop_loss, notes } = req.body;
    await db.query(
      `INSERT INTO stock_watchlist (user_id, symbol, company_name, added_price, target_price, stop_loss, notes) VALUES (?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE target_price=?, stop_loss=?, notes=?`,
      [req.user.id, symbol.toUpperCase(), company_name, added_price, target_price, stop_loss, notes, target_price, stop_loss, notes]
    );
    res.status(201).json({ message: 'Added to watchlist.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// DELETE /api/stocks/watchlist/:symbol
exports.removeFromWatchlist = async (req, res) => {
  try {
    await db.query('DELETE FROM stock_watchlist WHERE user_id=? AND symbol=?', [req.user.id, req.params.symbol.toUpperCase()]);
    res.json({ message: 'Removed from watchlist.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};
