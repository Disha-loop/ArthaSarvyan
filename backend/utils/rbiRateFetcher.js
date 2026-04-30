const axios = require('axios');
const cheerio = require('cheerio');
const db = require('../config/db');

// RBI publishes MCLR rates at this URL — plain HTML table, very stable
const RBI_MCLR_URL = 'https://www.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx';

// Bank name mapping from RBI format to our format
const BANK_MAP = {
  'state bank of india': 'SBI',
  'hdfc bank': 'HDFC Bank',
  'icici bank': 'ICICI Bank',
  'axis bank': 'Axis Bank',
  'kotak mahindra bank': 'Kotak Mahindra Bank',
  'bank of baroda': 'Bank of Baroda',
  'punjab national bank': 'Punjab National Bank',
  'canara bank': 'Canara Bank',
  'union bank of india': 'Union Bank of India',
  'bank of india': 'Bank of India',
  'indusind bank': 'IndusInd Bank',
  'yes bank': 'Yes Bank',
  'idfc first bank': 'IDFC First Bank',
  'federal bank': 'Federal Bank',
  'bandhan bank': 'Bandhan Bank',
};

// Fetch RBI repo rate (affects all loan rates)
const fetchRepoRate = async () => {
  try {
    const { data } = await axios.get('https://www.rbi.org.in/Scripts/BS_ViewMasCirculardetails.aspx', {
      timeout: 10000,
      headers: { 'User-Agent': 'Mozilla/5.0' }
    });
    const $ = cheerio.load(data);
    const text = $('body').text();
    // Look for repo rate pattern like "6.50 per cent" or "6.50%"
    const match = text.match(/repo rate.*?(\d+\.\d+)\s*(?:per cent|%)/i);
    return match ? parseFloat(match[1]) : null;
  } catch (e) {
    return null;
  }
};

// Apply rate adjustment to all schemes based on repo rate change
const adjustRatesForRepoChange = async (newRepoRate, oldRepoRate) => {
  if (!newRepoRate || !oldRepoRate) return;
  const diff = newRepoRate - oldRepoRate;
  if (Math.abs(diff) < 0.01) return; // No meaningful change

  console.log(`[RBIFetcher] Repo rate changed by ${diff > 0 ? '+' : ''}${diff}%. Adjusting loan rates...`);

  // Adjust all scraped/manual rates proportionally
  await db.query(
    `UPDATE loan_schemes
     SET interest_rate_min = ROUND(interest_rate_min + ?, 2),
         interest_rate_max = ROUND(interest_rate_max + ?, 2),
         updated_at = NOW()
     WHERE is_active = 1`,
    [diff, diff]
  );

  console.log(`[RBIFetcher] Rates adjusted by ${diff}% across all schemes.`);
};

// Store last known repo rate
const getStoredRepoRate = async () => {
  try {
    const [rows] = await db.query(
      "SELECT meta_value FROM loan_meta WHERE meta_key='repo_rate' LIMIT 1"
    );
    return rows.length ? parseFloat(rows[0].meta_value) : null;
  } catch (e) { return null; }
};

const storeRepoRate = async (rate) => {
  try {
    await db.query(
      "INSERT INTO loan_meta (meta_key, meta_value) VALUES ('repo_rate', ?) ON DUPLICATE KEY UPDATE meta_value=?, updated_at=NOW()",
      [rate.toString(), rate.toString()]
    );
  } catch (e) {}
};

exports.checkAndUpdateRates = async () => {
  console.log('[RBIFetcher] Checking RBI repo rate...');
  try {
    const newRate = await fetchRepoRate();
    if (!newRate) { console.log('[RBIFetcher] Could not fetch repo rate.'); return; }

    const oldRate = await getStoredRepoRate();
    console.log(`[RBIFetcher] Current repo rate: ${newRate}%, Stored: ${oldRate || 'none'}%`);

    if (oldRate && Math.abs(newRate - oldRate) >= 0.25) {
      await adjustRatesForRepoChange(newRate, oldRate);
    }

    await storeRepoRate(newRate);
    return { repo_rate: newRate, changed: oldRate ? Math.abs(newRate - oldRate) >= 0.25 : false };
  } catch (e) {
    console.error('[RBIFetcher] Error:', e.message);
    return null;
  }
};
