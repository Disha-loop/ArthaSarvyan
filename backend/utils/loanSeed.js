const db = require('../config/db');

// Comprehensive loan scheme data — all major Indian banks, all loan types
// Rates as of April 2026 — updated via RBI MCLR fetcher
const LOAN_SCHEMES = [
  // ── SBI ──
  { bank:'SBI', type:'personal', name:'SBI Xpress Credit', min:11.45, max:14.60, max_amt:2000000, min_amt:25000, tenure:72, proc_pct:1.50, eligibility:'Salaried govt/PSU/private, min income ₹15,000', url:'https://sbi.co.in/web/personal-banking/loans/personal-loans' },
  { bank:'SBI', type:'home', name:'SBI Home Loan', min:8.50, max:10.05, max_amt:100000000, min_amt:300000, tenure:360, proc_pct:0.35, eligibility:'Salaried/Self-employed, min income ₹10,000', url:'https://sbi.co.in/web/personal-banking/loans/home-loans' },
  { bank:'SBI', type:'vehicle', name:'SBI Car Loan', min:8.65, max:10.15, max_amt:2500000, min_amt:100000, tenure:84, proc_pct:0.51, eligibility:'Salaried/Self-employed, min income ₹20,000', url:'https://sbi.co.in/web/personal-banking/loans/auto-loans' },
  { bank:'SBI', type:'education', name:'SBI Student Loan', min:8.15, max:11.15, max_amt:2000000, min_amt:10000, tenure:180, proc_pct:0, eligibility:'Indian student, admission confirmed', url:'https://sbi.co.in/web/personal-banking/loans/education-loans' },
  { bank:'SBI', type:'gold', name:'SBI Gold Loan', min:8.75, max:10.00, max_amt:5000000, min_amt:20000, tenure:36, proc_pct:0.50, eligibility:'Gold ornaments, min 18 karat', url:'https://sbi.co.in/web/personal-banking/loans/gold-loan' },
  { bank:'SBI', type:'business', name:'SBI SME Loan', min:10.75, max:14.85, max_amt:10000000, min_amt:200000, tenure:60, proc_pct:1.00, eligibility:'Business vintage 3+ years, GST registered', url:'https://sbi.co.in/web/business/loans' },
  // ── HDFC Bank ──
  { bank:'HDFC Bank', type:'personal', name:'HDFC Personal Loan', min:10.50, max:21.00, max_amt:4000000, min_amt:50000, tenure:60, proc_pct:2.50, eligibility:'Salaried/Self-employed, min income ₹25,000', url:'https://www.hdfcbank.com/personal/borrow/popular-loans/personal-loan' },
  { bank:'HDFC Bank', type:'home', name:'HDFC Home Loan', min:8.70, max:9.65, max_amt:100000000, min_amt:500000, tenure:360, proc_pct:0.50, eligibility:'Salaried/Self-employed, min income ₹10,000', url:'https://www.hdfcbank.com/personal/borrow/popular-loans/home-loan' },
  { bank:'HDFC Bank', type:'vehicle', name:'HDFC Car Loan', min:8.75, max:13.50, max_amt:2500000, min_amt:100000, tenure:84, proc_pct:0.50, eligibility:'Salaried/Self-employed, min income ₹20,000', url:'https://www.hdfcbank.com/personal/borrow/popular-loans/car-loan' },
  { bank:'HDFC Bank', type:'education', name:'HDFC Education Loan', min:9.55, max:13.25, max_amt:2000000, min_amt:50000, tenure:180, proc_pct:1.00, eligibility:'Student with admission letter', url:'https://www.hdfcbank.com/personal/borrow/popular-loans/educational-loan' },
  { bank:'HDFC Bank', type:'gold', name:'HDFC Gold Loan', min:9.90, max:16.05, max_amt:5000000, min_amt:25000, tenure:24, proc_pct:1.00, eligibility:'Gold ornaments, min 18 karat', url:'https://www.hdfcbank.com/personal/borrow/popular-loans/gold-loan' },
  { bank:'HDFC Bank', type:'business', name:'HDFC Business Loan', min:11.90, max:21.35, max_amt:5000000, min_amt:100000, tenure:48, proc_pct:2.00, eligibility:'Business vintage 2+ years, turnover ₹40L+', url:'https://www.hdfcbank.com/personal/borrow/popular-loans/business-loan' },
  // ── ICICI Bank ──
  { bank:'ICICI Bank', type:'personal', name:'ICICI Personal Loan', min:10.80, max:19.00, max_amt:5000000, min_amt:50000, tenure:72, proc_pct:2.25, eligibility:'Salaried, min income ₹30,000', url:'https://www.icicibank.com/personal-banking/loans/personal-loan' },
  { bank:'ICICI Bank', type:'home', name:'ICICI Home Loan', min:8.75, max:9.80, max_amt:100000000, min_amt:500000, tenure:360, proc_pct:0.50, eligibility:'Salaried/Self-employed, min income ₹15,000', url:'https://www.icicibank.com/personal-banking/loans/home-loan' },
  { bank:'ICICI Bank', type:'vehicle', name:'ICICI Car Loan', min:9.00, max:13.75, max_amt:2500000, min_amt:100000, tenure:84, proc_pct:1.00, eligibility:'Salaried/Self-employed, min income ₹25,000', url:'https://www.icicibank.com/personal-banking/loans/car-loan' },
  { bank:'ICICI Bank', type:'gold', name:'ICICI Gold Loan', min:10.00, max:16.50, max_amt:1500000, min_amt:10000, tenure:12, proc_pct:1.00, eligibility:'Gold ornaments as collateral', url:'https://www.icicibank.com/personal-banking/loans/gold-loan' },
  { bank:'ICICI Bank', type:'business', name:'ICICI Business Loan', min:12.50, max:19.00, max_amt:5000000, min_amt:100000, tenure:48, proc_pct:2.00, eligibility:'Business vintage 3+ years, ITR filed', url:'https://www.icicibank.com/business-banking/loans' },
  { bank:'ICICI Bank', type:'education', name:'ICICI Education Loan', min:10.25, max:14.50, max_amt:2000000, min_amt:50000, tenure:180, proc_pct:1.00, eligibility:'Student with admission, co-applicant required', url:'https://www.icicibank.com/personal-banking/loans/education-loan' },
  // ── Axis Bank ──
  { bank:'Axis Bank', type:'personal', name:'Axis Personal Loan', min:10.49, max:22.00, max_amt:4000000, min_amt:50000, tenure:60, proc_pct:1.50, eligibility:'Salaried, min income ₹15,000', url:'https://www.axisbank.com/retail/loans/personal-loan' },
  { bank:'Axis Bank', type:'home', name:'Axis Home Loan', min:8.75, max:9.10, max_amt:100000000, min_amt:300000, tenure:360, proc_pct:1.00, eligibility:'Salaried/Self-employed, min income ₹15,000', url:'https://www.axisbank.com/retail/loans/home-loan' },
  { bank:'Axis Bank', type:'vehicle', name:'Axis Car Loan', min:8.70, max:11.25, max_amt:2500000, min_amt:100000, tenure:84, proc_pct:1.00, eligibility:'Salaried/Self-employed, min income ₹20,000', url:'https://www.axisbank.com/retail/loans/car-loan' },
  { bank:'Axis Bank', type:'gold', name:'Axis Gold Loan', min:9.00, max:17.00, max_amt:2500000, min_amt:25001, tenure:36, proc_pct:1.00, eligibility:'Gold ornaments, min 18 karat', url:'https://www.axisbank.com/retail/loans/gold-loan' },
  { bank:'Axis Bank', type:'business', name:'Axis Business Loan', min:14.25, max:18.50, max_amt:5000000, min_amt:100000, tenure:48, proc_pct:2.00, eligibility:'Business vintage 2+ years', url:'https://www.axisbank.com/business-banking/loans' },
  // ── Kotak Mahindra Bank ──
  { bank:'Kotak Mahindra Bank', type:'personal', name:'Kotak Personal Loan', min:10.99, max:24.00, max_amt:4000000, min_amt:50000, tenure:60, proc_pct:2.50, eligibility:'Salaried, min income ₹20,000', url:'https://www.kotak.com/en/personal-banking/loans/personal-loan.html' },
  { bank:'Kotak Mahindra Bank', type:'home', name:'Kotak Home Loan', min:8.75, max:9.60, max_amt:100000000, min_amt:500000, tenure:360, proc_pct:0.50, eligibility:'Salaried/Self-employed, min income ₹20,000', url:'https://www.kotak.com/en/personal-banking/loans/home-loan.html' },
  { bank:'Kotak Mahindra Bank', type:'vehicle', name:'Kotak Car Loan', min:8.99, max:14.00, max_amt:2500000, min_amt:100000, tenure:84, proc_pct:1.50, eligibility:'Salaried/Self-employed, min income ₹25,000', url:'https://www.kotak.com/en/personal-banking/loans/car-loan.html' },
  { bank:'Kotak Mahindra Bank', type:'gold', name:'Kotak Gold Loan', min:9.50, max:17.00, max_amt:1500000, min_amt:20000, tenure:24, proc_pct:1.00, eligibility:'Gold ornaments, min 18 karat', url:'https://www.kotak.com/en/personal-banking/loans/gold-loan.html' },
  // ── Bank of Baroda ──
  { bank:'Bank of Baroda', type:'personal', name:'Baroda Personal Loan', min:11.05, max:18.35, max_amt:1500000, min_amt:50000, tenure:60, proc_pct:2.00, eligibility:'Salaried govt/PSU/private, min income ₹15,000', url:'https://www.bankofbaroda.in/personal-banking/loans/personal-loan' },
  { bank:'Bank of Baroda', type:'home', name:'Baroda Home Loan', min:8.40, max:10.60, max_amt:100000000, min_amt:200000, tenure:360, proc_pct:0.50, eligibility:'Salaried/Self-employed, min income ₹10,000', url:'https://www.bankofbaroda.in/personal-banking/loans/home-loan' },
  { bank:'Bank of Baroda', type:'education', name:'Baroda Education Loan', min:8.15, max:11.15, max_amt:4000000, min_amt:10000, tenure:180, proc_pct:1.00, eligibility:'Indian student, admission confirmed', url:'https://www.bankofbaroda.in/personal-banking/loans/education-loan' },
  { bank:'Bank of Baroda', type:'gold', name:'Baroda Gold Loan', min:8.85, max:10.85, max_amt:5000000, min_amt:10000, tenure:12, proc_pct:0.50, eligibility:'Gold ornaments, min 18 karat', url:'https://www.bankofbaroda.in/personal-banking/loans/gold-loan' },
  { bank:'Bank of Baroda', type:'vehicle', name:'Baroda Car Loan', min:8.80, max:11.50, max_amt:2000000, min_amt:100000, tenure:84, proc_pct:0.50, eligibility:'Salaried/Self-employed, min income ₹15,000', url:'https://www.bankofbaroda.in/personal-banking/loans/auto-loan' },
  // ── Punjab National Bank ──
  { bank:'Punjab National Bank', type:'personal', name:'PNB Personal Loan', min:11.40, max:16.95, max_amt:1500000, min_amt:25000, tenure:60, proc_pct:1.80, eligibility:'Salaried govt/PSU employees, min income ₹15,000', url:'https://www.pnbindia.in/personal-loan.html' },
  { bank:'Punjab National Bank', type:'home', name:'PNB Housing Loan', min:8.50, max:10.25, max_amt:100000000, min_amt:200000, tenure:360, proc_pct:0.35, eligibility:'Salaried/Self-employed, min income ₹10,000', url:'https://www.pnbindia.in/home-loan.html' },
  { bank:'Punjab National Bank', type:'education', name:'PNB Saraswati Loan', min:8.55, max:11.25, max_amt:1000000, min_amt:10000, tenure:180, proc_pct:0, eligibility:'Indian student, admission confirmed', url:'https://www.pnbindia.in/education-loan.html' },
  { bank:'Punjab National Bank', type:'gold', name:'PNB Gold Loan', min:8.75, max:10.50, max_amt:2500000, min_amt:10000, tenure:12, proc_pct:0.50, eligibility:'Gold ornaments, min 18 karat', url:'https://www.pnbindia.in/gold-loan.html' },
  // ── IndusInd Bank ──
  { bank:'IndusInd Bank', type:'personal', name:'IndusInd Personal Loan', min:10.49, max:26.00, max_amt:5000000, min_amt:30000, tenure:60, proc_pct:2.50, eligibility:'Salaried, min income ₹25,000', url:'https://www.indusind.com/in/en/personal/loans/personal-loan.html' },
  { bank:'IndusInd Bank', type:'vehicle', name:'IndusInd Car Loan', min:8.99, max:17.00, max_amt:2500000, min_amt:100000, tenure:84, proc_pct:1.50, eligibility:'Salaried/Self-employed, min income ₹20,000', url:'https://www.indusind.com/in/en/personal/loans/car-loan.html' },
  { bank:'IndusInd Bank', type:'home', name:'IndusInd Home Loan', min:8.99, max:10.50, max_amt:50000000, min_amt:500000, tenure:360, proc_pct:1.00, eligibility:'Salaried/Self-employed, min income ₹20,000', url:'https://www.indusind.com/in/en/personal/loans/home-loan.html' },
  // ── Yes Bank ──
  { bank:'Yes Bank', type:'personal', name:'Yes Personal Loan', min:10.99, max:20.00, max_amt:4000000, min_amt:100000, tenure:60, proc_pct:2.00, eligibility:'Salaried, min income ₹25,000', url:'https://www.yesbank.in/personal-banking/yes-individual/loans/personal-loan' },
  { bank:'Yes Bank', type:'home', name:'Yes Home Loan', min:9.00, max:10.25, max_amt:100000000, min_amt:500000, tenure:360, proc_pct:1.00, eligibility:'Salaried/Self-employed, min income ₹20,000', url:'https://www.yesbank.in/personal-banking/yes-individual/loans/home-loan' },
  // ── Canara Bank ──
  { bank:'Canara Bank', type:'personal', name:'Canara Personal Loan', min:11.25, max:15.50, max_amt:1000000, min_amt:25000, tenure:60, proc_pct:1.00, eligibility:'Salaried govt/PSU, min income ₹15,000', url:'https://canarabank.com/personal-banking/loans/personal-loan' },
  { bank:'Canara Bank', type:'home', name:'Canara Home Loan', min:8.40, max:11.25, max_amt:100000000, min_amt:200000, tenure:360, proc_pct:0.50, eligibility:'Salaried/Self-employed, min income ₹10,000', url:'https://canarabank.com/personal-banking/loans/home-loan' },
  { bank:'Canara Bank', type:'education', name:'Canara Vidya Turant', min:8.50, max:11.50, max_amt:4000000, min_amt:10000, tenure:180, proc_pct:0, eligibility:'Indian student, admission confirmed', url:'https://canarabank.com/personal-banking/loans/education-loan' },
  // ── Union Bank ──
  { bank:'Union Bank of India', type:'personal', name:'Union Personal Loan', min:11.35, max:15.75, max_amt:1500000, min_amt:25000, tenure:60, proc_pct:1.00, eligibility:'Salaried govt/PSU/private, min income ₹15,000', url:'https://www.unionbankofindia.co.in/english/personal-loan.aspx' },
  { bank:'Union Bank of India', type:'home', name:'Union Home Loan', min:8.35, max:10.75, max_amt:100000000, min_amt:200000, tenure:360, proc_pct:0.50, eligibility:'Salaried/Self-employed, min income ₹10,000', url:'https://www.unionbankofindia.co.in/english/home-loan.aspx' },
  // ── IDFC First Bank ──
  { bank:'IDFC First Bank', type:'personal', name:'IDFC Personal Loan', min:10.75, max:23.99, max_amt:4000000, min_amt:20000, tenure:60, proc_pct:2.00, eligibility:'Salaried, min income ₹20,000', url:'https://www.idfcfirstbank.com/personal-banking/loans/personal-loan' },
  { bank:'IDFC First Bank', type:'home', name:'IDFC Home Loan', min:8.85, max:10.50, max_amt:50000000, min_amt:500000, tenure:360, proc_pct:1.00, eligibility:'Salaried/Self-employed, min income ₹20,000', url:'https://www.idfcfirstbank.com/personal-banking/loans/home-loan' },
  // ── Bajaj Finserv ──
  { bank:'Bajaj Finserv', type:'personal', name:'Bajaj Personal Loan', min:11.00, max:35.00, max_amt:4000000, min_amt:20000, tenure:96, proc_pct:3.93, eligibility:'Salaried/Self-employed, min income ₹22,000', url:'https://www.bajajfinserv.in/personal-loan' },
  { bank:'Bajaj Finserv', type:'business', name:'Bajaj Business Loan', min:14.00, max:30.00, max_amt:5000000, min_amt:100000, tenure:96, proc_pct:3.54, eligibility:'Business vintage 3+ years, turnover ₹20L+', url:'https://www.bajajfinserv.in/business-loan' },
  { bank:'Bajaj Finserv', type:'gold', name:'Bajaj Gold Loan', min:9.50, max:28.00, max_amt:2000000, min_amt:10000, tenure:12, proc_pct:1.00, eligibility:'Gold ornaments, min 18 karat', url:'https://www.bajajfinserv.in/gold-loan' },
  // ── Tata Capital ──
  { bank:'Tata Capital', type:'personal', name:'Tata Personal Loan', min:10.99, max:35.00, max_amt:3500000, min_amt:75000, tenure:72, proc_pct:2.75, eligibility:'Salaried, min income ₹20,000', url:'https://www.tatacapital.com/personal-loan.html' },
  { bank:'Tata Capital', type:'home', name:'Tata Home Loan', min:8.75, max:14.25, max_amt:50000000, min_amt:200000, tenure:360, proc_pct:0.50, eligibility:'Salaried/Self-employed, min income ₹15,000', url:'https://www.tatacapital.com/home-loan.html' },
  { bank:'Tata Capital', type:'vehicle', name:'Tata Car Loan', min:10.99, max:16.50, max_amt:2500000, min_amt:100000, tenure:84, proc_pct:2.00, eligibility:'Salaried/Self-employed, min income ₹20,000', url:'https://www.tatacapital.com/car-loan.html' },
  // ── RBL Bank ──
  { bank:'RBL Bank', type:'personal', name:'RBL Personal Loan', min:14.00, max:23.00, max_amt:2000000, min_amt:100000, tenure:60, proc_pct:3.00, eligibility:'Salaried, min income ₹25,000', url:'https://www.rblbank.com/personal-banking/loans/personal-loan' },
  // ── Federal Bank ──
  { bank:'Federal Bank', type:'personal', name:'Federal Personal Loan', min:11.49, max:14.99, max_amt:2500000, min_amt:50000, tenure:60, proc_pct:1.00, eligibility:'Salaried/Self-employed, min income ₹20,000', url:'https://www.federalbank.co.in/personal-loan' },
  { bank:'Federal Bank', type:'home', name:'Federal Home Loan', min:8.80, max:10.20, max_amt:50000000, min_amt:300000, tenure:360, proc_pct:0.50, eligibility:'Salaried/Self-employed, min income ₹15,000', url:'https://www.federalbank.co.in/home-loan' },
  // ── Bandhan Bank ──
  { bank:'Bandhan Bank', type:'personal', name:'Bandhan Personal Loan', min:12.00, max:18.00, max_amt:1000000, min_amt:50000, tenure:48, proc_pct:2.00, eligibility:'Salaried, min income ₹15,000', url:'https://www.bandhanbank.com/personal/loans/personal-loan' },
  { bank:'Bandhan Bank', type:'home', name:'Bandhan Home Loan', min:9.15, max:13.33, max_amt:10000000, min_amt:200000, tenure:360, proc_pct:1.00, eligibility:'Salaried/Self-employed, min income ₹10,000', url:'https://www.bandhanbank.com/personal/loans/home-loan' },
];

exports.seedLoanSchemes = async () => {
  console.log('[LoanSeed] Seeding comprehensive loan schemes...');
  let inserted = 0, updated = 0;

  for (const s of LOAN_SCHEMES) {
    const [existing] = await db.query(
      'SELECT id FROM loan_schemes WHERE bank_name=? AND loan_type=? AND source="manual"',
      [s.bank, s.type]
    );
    if (existing.length) {
      await db.query(
        `UPDATE loan_schemes SET scheme_name=?, interest_rate_min=?, interest_rate_max=?,
         max_amount=?, min_amount=?, max_tenure_months=?, processing_fee_percent=?,
         eligibility_criteria=?, apply_url=?, is_active=1, updated_at=NOW()
         WHERE id=?`,
        [s.name, s.min, s.max, s.max_amt, s.min_amt, s.tenure, s.proc_pct, s.eligibility, s.url, existing[0].id]
      );
      updated++;
    } else {
      await db.query(
        `INSERT INTO loan_schemes (bank_name, loan_type, scheme_name, interest_rate_min, interest_rate_max,
         max_amount, min_amount, max_tenure_months, processing_fee_percent, eligibility_criteria,
         apply_url, is_active, source)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,1,'manual')`,
        [s.bank, s.type, s.name, s.min, s.max, s.max_amt, s.min_amt, s.tenure, s.proc_pct, s.eligibility, s.url]
      );
      inserted++;
    }
  }
  console.log(`[LoanSeed] Done. Inserted: ${inserted}, Updated: ${updated}`);
  return { inserted, updated };
};

exports.LOAN_SCHEMES = LOAN_SCHEMES;
