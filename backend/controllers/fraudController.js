const axios = require('axios');
const db = require('../config/db');
const Groq = require('groq-sdk');

const analyzeWithAI = async (text) => {
  try {
    if (!process.env.GROQ_API_KEY) return null;
    const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
    const res = await groq.chat.completions.create({
      model: 'llama-3.1-8b-instant',
      messages: [
        { role: 'system', content: 'Fraud detection expert. Respond ONLY with JSON: {"is_scam":true/false,"confidence":0-100,"scam_type":"phishing|investment_scam|lottery_scam|kyc_fraud|impersonation|fake_job|loan_fraud|crypto_scam|mlm_scheme|upi_fraud|not_scam","reason":"one sentence","red_flags":["flag1"]}' },
        { role: 'user', content: 'Analyze for fraud: ' + text }
      ],
      max_tokens: 300, temperature: 0.1
    });
    const match = res.choices[0].message.content.trim().match(/\{[\s\S]*\}/);
    return match ? JSON.parse(match[0]) : null;
  } catch (e) { return null; }
};

const analyzeUPI = (upiId) => {
  let score = 0; const flags = [];
  if (!upiId) return { score, flags };
  const lower = upiId.toLowerCase();
  if (/(pm-|pmrelief|pmcares)/.test(lower))              { score += 50; flags.push('Impersonates PM CARES / government relief'); }
  if (/(rbi\.|rbi-|reservebank)/.test(lower))            { score += 50; flags.push('Impersonates RBI'); }
  if (/(helpline|support-|customercare)/.test(lower))    { score += 35; flags.push('Fake helpline UPI ID'); }
  if (/(lottery|prize|winner|reward)/.test(lower))       { score += 40; flags.push('Lottery / prize scam UPI'); }
  if (/(refund|cashback-|claim-)/.test(lower))           { score += 30; flags.push('Fake refund UPI'); }
  if (/(income.?tax|incometax|it-dept)/.test(lower))     { score += 45; flags.push('Impersonates Income Tax'); }
  if (/(covid|relief|disaster)/.test(lower))             { score += 35; flags.push('Fake charity UPI'); }
  const legit = ['@okaxis','@okhdfcbank','@okicici','@oksbi','@ybl','@ibl','@axl','@paytm','@apl'];
  if (legit.some(h => lower.endsWith(h)) && score === 0) flags.push('Registered with known bank handle');
  return { score, flags };
};

const analyzeTranscript = (text) => {
  let score = 0; const flags = [];
  if (!text) return { score, flags };
  const lower = text.toLowerCase();
  if (/(calling from rbi|rbi officer)/.test(lower))                  { score += 55; flags.push('Claims to be from RBI'); }
  if (/(calling from.*bank|bank officer)/.test(lower))               { score += 35; flags.push('Claims to be bank officer'); }
  if (/(arrest warrant|you will be arrested)/.test(lower))           { score += 60; flags.push('Threatening arrest'); }
  if (/(press 1|press 2|press.*officer)/.test(lower))                { score += 30; flags.push('Automated IVR scam'); }
  if (/(transfer.*safe account|send money.*safe)/.test(lower))       { score += 65; flags.push('Transfer to safe account scam'); }
  if (/(anydesk|teamviewer|remote.*access|share.*screen)/.test(lower)) { score += 55; flags.push('Asking for remote access'); }
  if (/(do not tell anyone|keep this confidential)/.test(lower))     { score += 40; flags.push('Asking to keep secret'); }
  if (/(aadhaar.*blocked|pan.*suspended|sim.*blocked)/.test(lower))  { score += 45; flags.push('Fake document blocking threat'); }
  if (/(customs.*package|parcel.*drugs|courier.*illegal)/.test(lower)) { score += 60; flags.push('Fake customs/courier scam'); }
  return { score, flags };
};

const analyzeURL = (url) => {
  let score = 0; const flags = [];
  if (!url) return { score, flags };
  const lower = url.toLowerCase();
  if (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/.test(url))                { score += 40; flags.push('Uses IP address'); }
  if (/\.(xyz|tk|ml|ga|cf|gq|top|click|buzz)($|\/)/.test(lower))      { score += 25; flags.push('Suspicious TLD'); }
  if (/(sbi-|hdfc-|icici-|netbanking|paytm-|phonepe-)/.test(lower))   { score += 35; flags.push('Mimics bank/payment app'); }
  if (/(login|verify|kyc|otp|validate)/.test(lower))                  { score += 10; flags.push('Suspicious keywords'); }
  if (url.split('.').length > 5)                                       { score += 20; flags.push('Excessive subdomains'); }
  if (url.startsWith('http://'))                                       { score += 15; flags.push('Not HTTPS'); }
  if (/(bit\.ly|tinyurl|t\.co|goo\.gl)/.test(lower))                  { score += 20; flags.push('Shortened URL'); }
  return { score, flags };
};

const analyzeMessage = (message) => {
  let score = 0; const flags = [];
  if (!message) return { score, flags };
  const lower = message.toLowerCase();
  if (/(urgent|immediately|expire|blocked|suspended)/.test(lower))           { score += 15; flags.push('Urgency language'); }
  if (/(otp|pin|password|cvv|card number|aadhaar)/.test(lower))              { score += 35; flags.push('Requests sensitive info'); }
  if (/(won|winner|prize|lottery|congratulations)/.test(lower))              { score += 25; flags.push('Fake prize pattern'); }
  if (/(guaranteed return|double your money|risk.?free)/.test(lower))        { score += 40; flags.push('Investment scam'); }
  if (/(downline|upline|mlm|multi.?level)/.test(lower))                      { score += 40; flags.push('MLM/Ponzi pattern'); }
  if (/(kyc.*expire|kyc.*update|complete kyc)/.test(lower))                  { score += 40; flags.push('Fake KYC expiry'); }
  if (/(rbi|reserve bank|income tax|government of india)/.test(lower))       { score += 35; flags.push('Impersonating govt'); }
  if (/(bitcoin.*profit|crypto.*guaranteed)/.test(lower))                    { score += 40; flags.push('Crypto scam'); }
  if (/(instant loan.*no document|loan.*advance fee)/.test(lower))           { score += 35; flags.push('Fake loan fraud'); }
  if (/https?:\/\//.test(lower)) { score += 15; flags.push('Contains link'); }
  return { score, flags };
};

const detectScheme = (text) => {
  if (!text) return null;
  const lower = text.toLowerCase();
  const schemes = [
    { pattern: /(ponzi|pyramid scheme)/, name: 'Ponzi/Pyramid Scheme', warning: 'Illegal in India. Returns from new investors, not profits.' },
    { pattern: /(mlm|multi.?level marketing)/, name: 'MLM Scheme', warning: 'Most MLM schemes are disguised pyramids. Check MCA registration.' },
    { pattern: /(forex.*guaranteed|forex.*assured)/, name: 'Fake Forex Trading', warning: 'Guaranteed forex returns are illegal in India.' },
    { pattern: /(real estate.*guaranteed|plot.*assured)/, name: 'Fake Real Estate', warning: 'Verify RERA registration. Guaranteed returns are red flag.' },
    { pattern: /(gold scheme.*guaranteed)/, name: 'Fake Gold Investment', warning: 'Only invest through SEBI-registered platforms.' },
    { pattern: /(stock tips.*guaranteed|sure shot.*stock)/, name: 'Fake Stock Tips', warning: 'SEBI prohibits guaranteed tips.' },
  ];
  for (const s of schemes) { if (s.pattern.test(lower)) return { scheme_name: s.name, warning: s.warning }; }
  return null;
};

const getRiskLevel = (score) => score >= 80 ? 'critical' : score >= 60 ? 'high' : score >= 40 ? 'medium' : 'low';

exports.analyze = async (req, res) => {
  try {
    const { url, message, upi_id, transcript } = req.body;
    let totalScore = 0, allFlags = [], detectionType = 'other';

    if (url)        { const r = analyzeURL(url);               totalScore += r.score; allFlags.push(...r.flags); detectionType = 'phishing_link'; }
    if (message)    { const r = analyzeMessage(message);       totalScore += r.score; allFlags.push(...r.flags); }
    if (upi_id)     { const r = analyzeUPI(upi_id);            totalScore += r.score; allFlags.push(...r.flags); detectionType = 'fake_upi'; }
    if (transcript) { const r = analyzeTranscript(transcript); totalScore += r.score; allFlags.push(...r.flags); detectionType = 'social_engineering'; }
    totalScore = Math.min(totalScore, 100);

    const schemeResult = detectScheme(message || url || transcript);
    if (schemeResult) { totalScore = Math.min(totalScore + 45, 100); allFlags.push('Matches scam scheme: ' + schemeResult.scheme_name); detectionType = 'investment_scam'; }

    const aiResult = await analyzeWithAI(message || url || upi_id || transcript || '');
    if (aiResult && aiResult.is_scam) {
      totalScore = Math.min(totalScore + Math.round(aiResult.confidence * 0.4), 100);
      allFlags.push('AI: ' + aiResult.scam_type.replace(/_/g, ' ') + ' (' + aiResult.confidence + '% confidence)');
      if (aiResult.red_flags) aiResult.red_flags.forEach(f => allFlags.push('AI flag: ' + f));
    }

    if (url && process.env.GOOGLE_SAFE_BROWSING_API_KEY) {
      try {
        const sbRes = await axios.post('https://safebrowsing.googleapis.com/v4/threatMatches:find?key=' + process.env.GOOGLE_SAFE_BROWSING_API_KEY,
          { client: { clientId: 'finlife', clientVersion: '1.0' }, threatInfo: { threatTypes: ['MALWARE', 'SOCIAL_ENGINEERING'], platformTypes: ['ANY_PLATFORM'], threatEntryTypes: ['URL'], threatEntries: [{ url }] } });
        if (sbRes.data.matches && sbRes.data.matches.length) { totalScore = Math.min(totalScore + 50, 100); allFlags.push('Flagged by Google Safe Browsing'); }
      } catch (e) {}
    }

    const searchTerm = (url || message || upi_id || '').slice(0, 50);
    if (searchTerm) {
      const [community] = await db.query('SELECT COUNT(*) AS cnt FROM fraud_reports WHERE reported_url LIKE ? OR reported_message LIKE ?', ['%' + searchTerm + '%', '%' + searchTerm + '%']);
      if (community[0].cnt > 0) { totalScore = Math.min(totalScore + community[0].cnt * 20, 100); allFlags.push('Reported by ' + community[0].cnt + ' other user(s)'); }
    }

    const risk_level = getRiskLevel(totalScore);
    const recommendations = {
      low: 'Stay cautious. Verify through official channels.',
      medium: 'Do not share personal info. Verify through official website.',
      high: 'Very likely fraudulent. Do not click, share OTP, or transfer money.',
      critical: 'Almost certainly a scam. Block immediately. Report at cybercrime.gov.in or call 1930.'
    };

    await db.query('INSERT INTO fraud_reports (user_id, reported_url, reported_message, fraud_type, risk_score, risk_level, flags_detected) VALUES (?,?,?,?,?,?,?)',
      [req.user.id, url || upi_id || null, message || transcript || null, detectionType, totalScore, risk_level, JSON.stringify(allFlags)]);

    res.json({ risk_score: totalScore, risk_level, flags: allFlags, recommendation: recommendations[risk_level], scheme_detected: schemeResult || null, ai_analysis: aiResult || null });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.getHistory = async (req, res) => {
  try {
    const [rows] = await db.query('SELECT * FROM fraud_reports WHERE user_id=? ORDER BY created_at DESC LIMIT 30', [req.user.id]);
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.getTrends = async (req, res) => {
  try {
    const [byType] = await db.query('SELECT fraud_type, COUNT(*) AS count FROM fraud_reports WHERE created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY) GROUP BY fraud_type ORDER BY count DESC');
    const [totals] = await db.query('SELECT COUNT(*) AS total, SUM(risk_level="critical") AS critical_count FROM fraud_reports WHERE created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)');
    res.json({ by_type: byType, total_this_month: totals[0].total, critical_this_month: totals[0].critical_count });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.confirmFraud = async (req, res) => {
  try {
    const { report_id } = req.body;
    await db.query('UPDATE fraud_reports SET is_confirmed_fraud=1, community_report_count=community_report_count+1 WHERE id=?', [report_id]);
    res.json({ message: 'Reported as confirmed fraud. This helps protect other FINLIFE users.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};
