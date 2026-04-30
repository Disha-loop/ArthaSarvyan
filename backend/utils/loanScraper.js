const axios = require('axios');
const cheerio = require('cheerio');
const db = require('../config/db');
const Groq = require('groq-sdk');

// Bank scrape configs — URL + selectors
const BANK_CONFIGS = [
  {
    bank: 'SBI',
    loan_type: 'personal',
    url: 'https://sbi.co.in/web/personal-banking/loans/personal-loans',
    apply_url: 'https://sbi.co.in/web/personal-banking/loans/personal-loans'
  },
  {
    bank: 'SBI',
    loan_type: 'home',
    url: 'https://sbi.co.in/web/personal-banking/loans/home-loans',
    apply_url: 'https://sbi.co.in/web/personal-banking/loans/home-loans'
  },
  {
    bank: 'HDFC Bank',
    loan_type: 'personal',
    url: 'https://www.hdfcbank.com/personal/borrow/popular-loans/personal-loan',
    apply_url: 'https://www.hdfcbank.com/personal/borrow/popular-loans/personal-loan'
  },
  {
    bank: 'HDFC Bank',
    loan_type: 'home',
    url: 'https://www.hdfcbank.com/personal/borrow/popular-loans/home-loan',
    apply_url: 'https://www.hdfcbank.com/personal/borrow/popular-loans/home-loan'
  },
  {
    bank: 'ICICI Bank',
    loan_type: 'personal',
    url: 'https://www.icicibank.com/personal-banking/loans/personal-loan',
    apply_url: 'https://www.icicibank.com/personal-banking/loans/personal-loan'
  },
  {
    bank: 'ICICI Bank',
    loan_type: 'home',
    url: 'https://www.icicibank.com/personal-banking/loans/home-loan',
    apply_url: 'https://www.icicibank.com/personal-banking/loans/home-loan'
  },
  {
    bank: 'Axis Bank',
    loan_type: 'personal',
    url: 'https://www.axisbank.com/retail/loans/personal-loan',
    apply_url: 'https://www.axisbank.com/retail/loans/personal-loan'
  },
  {
    bank: 'Kotak Mahindra Bank',
    loan_type: 'personal',
    url: 'https://www.kotak.com/en/personal-banking/loans/personal-loan.html',
    apply_url: 'https://www.kotak.com/en/personal-banking/loans/personal-loan.html'
  },
  {
    bank: 'Bank of Baroda',
    loan_type: 'personal',
    url: 'https://www.bankofbaroda.in/personal-banking/loans/personal-loan',
    apply_url: 'https://www.bankofbaroda.in/personal-banking/loans/personal-loan'
  },
  {
    bank: 'Punjab National Bank',
    loan_type: 'personal',
    url: 'https://www.pnbindia.in/personal-loan.html',
    apply_url: 'https://www.pnbindia.in/personal-loan.html'
  }
];

// Fetch page text
const fetchPage = async (url) => {
  const { data } = await axios.get(url, {
    timeout: 15000,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml',
      'Accept-Language': 'en-IN,en;q=0.9'
    }
  });
  const $ = cheerio.load(data);
  // Remove scripts, styles, nav, footer for cleaner text
  $('script,style,nav,footer,header,.nav,.footer,.header,.menu').remove();
  return $('body').text().replace(/\s+/g, ' ').trim().slice(0, 4000);
};

// Extract loan data using Groq AI
const extractWithAI = async (pageText, bankName, loanType) => {
  if (!process.env.GROQ_API_KEY) return null;
  try {
    const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
    const res = await groq.chat.completions.create({
      model: 'llama-3.1-8b-instant',
      messages: [
        {
          role: 'system',
          content: `Extract loan scheme information from bank website text. Respond ONLY with valid JSON:
{
  "scheme_name": "string or null",
  "interest_rate_min": number,
  "interest_rate_max": number,
  "max_amount": number or null,
  "min_amount": number or null,
  "max_tenure_months": number or null,
  "processing_fee_percent": number or null,
  "processing_fee_flat": number or null,
  "eligibility_criteria": "string or null",
  "prepayment_charges": "string or null"
}
If you cannot find specific values, use null. Interest rates should be annual percentage numbers like 10.5 not "10.5%".`
        },
        {
          role: 'user',
          content: `Extract ${loanType} loan details for ${bankName} from this page text:\n\n${pageText}`
        }
      ],
      max_tokens: 500,
      temperature: 0.1
    });
    const match = res.choices[0].message.content.trim().match(/\{[\s\S]*\}/);
    return match ? JSON.parse(match[0]) : null;
  } catch (e) {
    console.error(`AI extraction failed for ${bankName}:`, e.message);
    return null;
  }
};

// Upsert scheme into DB
const upsertScheme = async (bankName, loanType, data, applyUrl) => {
  if (!data || !data.interest_rate_min || !data.interest_rate_max) return false;

  // Validate rates are reasonable
  if (data.interest_rate_min < 5 || data.interest_rate_max > 50) return false;

  const [existing] = await db.query(
    `SELECT id FROM loan_schemes WHERE bank_name=? AND loan_type=? AND source='scraped'`,
    [bankName, loanType]
  );

  const fields = {
    bank_name: bankName,
    loan_type: loanType,
    scheme_name: data.scheme_name || `${bankName} ${loanType} Loan`,
    interest_rate_min: data.interest_rate_min,
    interest_rate_max: data.interest_rate_max,
    max_amount: data.max_amount || null,
    min_amount: data.min_amount || null,
    max_tenure_months: data.max_tenure_months || null,
    processing_fee_percent: data.processing_fee_percent || 0,
    processing_fee_flat: data.processing_fee_flat || 0,
    eligibility_criteria: data.eligibility_criteria || null,
    prepayment_charges: data.prepayment_charges || null,
    apply_url: applyUrl,
    is_active: 1,
    source: 'scraped',
    last_scraped_at: new Date()
  };

  if (existing.length) {
    await db.query(
      `UPDATE loan_schemes SET scheme_name=?, interest_rate_min=?, interest_rate_max=?,
       max_amount=?, min_amount=?, max_tenure_months=?, processing_fee_percent=?,
       processing_fee_flat=?, eligibility_criteria=?, prepayment_charges=?,
       apply_url=?, is_active=1, last_scraped_at=NOW(), updated_at=NOW()
       WHERE id=?`,
      [fields.scheme_name, fields.interest_rate_min, fields.interest_rate_max,
       fields.max_amount, fields.min_amount, fields.max_tenure_months,
       fields.processing_fee_percent, fields.processing_fee_flat,
       fields.eligibility_criteria, fields.prepayment_charges,
       fields.apply_url, existing[0].id]
    );
    return 'updated';
  } else {
    await db.query(
      `INSERT INTO loan_schemes (bank_name, loan_type, scheme_name, interest_rate_min, interest_rate_max,
       max_amount, min_amount, max_tenure_months, processing_fee_percent, processing_fee_flat,
       eligibility_criteria, prepayment_charges, apply_url, is_active, source, last_scraped_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,1,'scraped',NOW())`,
      [fields.bank_name, fields.loan_type, fields.scheme_name, fields.interest_rate_min,
       fields.interest_rate_max, fields.max_amount, fields.min_amount, fields.max_tenure_months,
       fields.processing_fee_percent, fields.processing_fee_flat, fields.eligibility_criteria,
       fields.prepayment_charges, fields.apply_url]
    );
    return 'inserted';
  }
};

// Main scrape function
exports.scrapeAll = async () => {
  console.log('[LoanScraper] Starting scrape job at', new Date().toISOString());
  const results = { success: 0, failed: 0, errors: [] };

  for (const config of BANK_CONFIGS) {
    try {
      console.log(`[LoanScraper] Scraping ${config.bank} - ${config.loan_type}...`);
      const pageText = await fetchPage(config.url);
      const extracted = await extractWithAI(pageText, config.bank, config.loan_type);

      if (extracted) {
        const status = await upsertScheme(config.bank, config.loan_type, extracted, config.apply_url);
        if (status) {
          console.log(`[LoanScraper] ${config.bank} ${config.loan_type}: ${status}`);
          results.success++;
        } else {
          console.log(`[LoanScraper] ${config.bank} ${config.loan_type}: skipped (invalid data)`);
          results.failed++;
        }
      } else {
        results.failed++;
        results.errors.push(`${config.bank} ${config.loan_type}: AI extraction returned null`);
      }

      // Delay between requests to avoid rate limiting
      await new Promise(r => setTimeout(r, 2000));
    } catch (err) {
      console.error(`[LoanScraper] Failed ${config.bank} ${config.loan_type}:`, err.message);
      results.failed++;
      results.errors.push(`${config.bank} ${config.loan_type}: ${err.message}`);
    }
  }

  // Mark schemes not scraped in 48 hours as inactive
  await db.query(
    `UPDATE loan_schemes SET is_active=0
     WHERE source='scraped' AND last_scraped_at < DATE_SUB(NOW(), INTERVAL 48 HOUR)`
  );

  console.log(`[LoanScraper] Done. Success: ${results.success}, Failed: ${results.failed}`);
  return results;
};
