USE finlife;

INSERT INTO loan_schemes (bank_name, loan_type, scheme_name, interest_rate_min, interest_rate_max, max_amount, min_amount, max_tenure_months, min_tenure_months, processing_fee_percent, processing_fee_flat, prepayment_charges, eligibility_criteria, approval_time, is_pre_approved_available, apply_url, is_active) VALUES

-- HDFC Bank
('HDFC Bank', 'personal', 'HDFC Personal Loan', 10.50, 21.00, 4000000, 50000, 60, 12, 2.50, 0, '2% of outstanding', 'Salaried/Self-employed, min income ₹25,000/month', '4 hours', TRUE, 'https://www.hdfcbank.com/personal/borrow/popular-loans/personal-loan', TRUE),
('HDFC Bank', 'home', 'HDFC Home Loan', 8.70, 9.65, 100000000, 500000, 360, 60, 0.50, 0, 'Nil for floating rate', 'Salaried/Self-employed, min income ₹10,000/month', '5 days', TRUE, 'https://www.hdfcbank.com/personal/borrow/popular-loans/home-loan', TRUE),
('HDFC Bank', 'vehicle', 'HDFC Car Loan', 8.75, 13.50, 2500000, 100000, 84, 12, 0.50, 0, '6% of outstanding', 'Salaried/Self-employed, min income ₹20,000/month', '30 minutes', TRUE, 'https://www.hdfcbank.com/personal/borrow/popular-loans/car-loan', TRUE),
('HDFC Bank', 'education', 'HDFC Education Loan', 9.55, 13.25, 2000000, 50000, 180, 12, 1.00, 0, 'Nil', 'Student with admission letter, co-applicant required', '15 days', FALSE, 'https://www.hdfcbank.com/personal/borrow/popular-loans/educational-loan', TRUE),
('HDFC Bank', 'business', 'HDFC Business Loan', 11.90, 21.35, 5000000, 100000, 48, 12, 2.00, 0, '4% of outstanding', 'Business vintage min 2 years, turnover ₹40L+', '48 hours', TRUE, 'https://www.hdfcbank.com/personal/borrow/popular-loans/business-loan', TRUE),
('HDFC Bank', 'gold', 'HDFC Gold Loan', 9.90, 16.05, 5000000, 25000, 24, 3, 1.00, 0, 'Nil', 'Gold ornaments as collateral, min 18 karat', '30 minutes', FALSE, 'https://www.hdfcbank.com/personal/borrow/popular-loans/gold-loan', TRUE),

-- SBI
('SBI', 'personal', 'SBI Xpress Credit', 11.45, 14.60, 2000000, 25000, 72, 6, 1.50, 0, 'Nil for floating', 'Salaried govt/PSU employees, min income ₹15,000', '2 days', TRUE, 'https://sbi.co.in/web/personal-banking/loans/personal-loans', TRUE),
('SBI', 'home', 'SBI Home Loan', 8.50, 10.05, 100000000, 300000, 360, 60, 0.35, 0, 'Nil', 'Salaried/Self-employed, min income ₹10,000/month', '7 days', TRUE, 'https://sbi.co.in/web/personal-banking/loans/home-loans', TRUE),
('SBI', 'vehicle', 'SBI Car Loan', 8.65, 10.15, 2500000, 100000, 84, 12, 0.51, 1020, 'Nil', 'Salaried/Self-employed, min income ₹20,000/month', '2 days', FALSE, 'https://sbi.co.in/web/personal-banking/loans/auto-loans', TRUE),
('SBI', 'education', 'SBI Student Loan', 8.15, 11.15, 2000000, 10000, 180, 12, 0, 0, 'Nil', 'Indian student, admission to recognized institution', '15 days', FALSE, 'https://sbi.co.in/web/personal-banking/loans/education-loans', TRUE),
('SBI', 'gold', 'SBI Gold Loan', 8.75, 10.00, 5000000, 20000, 36, 3, 0.50, 0, 'Nil', 'Gold ornaments, min 18 karat purity', '1 hour', FALSE, 'https://sbi.co.in/web/personal-banking/loans/gold-loan', TRUE),
('SBI', 'business', 'SBI SME Loan', 10.75, 14.85, 10000000, 200000, 60, 12, 1.00, 0, '2% of outstanding', 'Business vintage 3+ years, GST registered', '7 days', FALSE, 'https://sbi.co.in/web/business/loans', TRUE),

-- ICICI Bank
('ICICI Bank', 'personal', 'ICICI Personal Loan', 10.80, 19.00, 5000000, 50000, 72, 12, 2.25, 0, '3% of outstanding', 'Salaried, min income ₹30,000/month', '3 seconds (pre-approved)', TRUE, 'https://www.icicibank.com/personal-banking/loans/personal-loan', TRUE),
('ICICI Bank', 'home', 'ICICI Home Loan', 8.75, 9.80, 100000000, 500000, 360, 60, 0.50, 0, 'Nil for floating', 'Salaried/Self-employed, min income ₹15,000/month', '3 days', TRUE, 'https://www.icicibank.com/personal-banking/loans/home-loan', TRUE),
('ICICI Bank', 'vehicle', 'ICICI Car Loan', 9.00, 13.75, 2500000, 100000, 84, 12, 1.00, 0, '5% of outstanding', 'Salaried/Self-employed, min income ₹25,000/month', '30 minutes', TRUE, 'https://www.icicibank.com/personal-banking/loans/car-loan', TRUE),
('ICICI Bank', 'gold', 'ICICI Gold Loan', 10.00, 16.50, 1500000, 10000, 12, 3, 1.00, 0, 'Nil', 'Gold ornaments as collateral', '45 minutes', FALSE, 'https://www.icicibank.com/personal-banking/loans/gold-loan', TRUE),
('ICICI Bank', 'business', 'ICICI Business Loan', 12.50, 19.00, 5000000, 100000, 48, 12, 2.00, 0, '4% of outstanding', 'Business vintage 3+ years, ITR filed', '48 hours', TRUE, 'https://www.icicibank.com/business-banking/loans', TRUE),

-- Axis Bank
('Axis Bank', 'personal', 'Axis Personal Loan', 10.49, 22.00, 4000000, 50000, 60, 12, 1.50, 0, '2% of outstanding', 'Salaried, min income ₹15,000/month', '30 seconds (pre-approved)', TRUE, 'https://www.axisbank.com/retail/loans/personal-loan', TRUE),
('Axis Bank', 'home', 'Axis Home Loan', 8.75, 9.10, 100000000, 300000, 360, 60, 1.00, 10000, 'Nil for floating', 'Salaried/Self-employed, min income ₹15,000/month', '5 days', TRUE, 'https://www.axisbank.com/retail/loans/home-loan', TRUE),
('Axis Bank', 'vehicle', 'Axis Car Loan', 8.70, 11.25, 2500000, 100000, 84, 12, 1.00, 0, '5% of outstanding', 'Salaried/Self-employed, min income ₹20,000/month', '2 hours', FALSE, 'https://www.axisbank.com/retail/loans/car-loan', TRUE),
('Axis Bank', 'gold', 'Axis Gold Loan', 9.00, 17.00, 2500000, 25001, 36, 3, 1.00, 0, 'Nil', 'Gold ornaments, min 18 karat', '45 minutes', FALSE, 'https://www.axisbank.com/retail/loans/gold-loan', TRUE),

-- Kotak Mahindra Bank
('Kotak Mahindra Bank', 'personal', 'Kotak Personal Loan', 10.99, 24.00, 4000000, 50000, 60, 12, 2.50, 0, '3% of outstanding', 'Salaried, min income ₹20,000/month', '4 hours', TRUE, 'https://www.kotak.com/en/personal-banking/loans/personal-loan.html', TRUE),
('Kotak Mahindra Bank', 'home', 'Kotak Home Loan', 8.75, 9.60, 100000000, 500000, 360, 60, 0.50, 0, 'Nil for floating', 'Salaried/Self-employed, min income ₹20,000/month', '5 days', FALSE, 'https://www.kotak.com/en/personal-banking/loans/home-loan.html', TRUE),
('Kotak Mahindra Bank', 'vehicle', 'Kotak Car Loan', 8.99, 14.00, 2500000, 100000, 84, 12, 1.50, 0, '5% of outstanding', 'Salaried/Self-employed, min income ₹25,000/month', '30 minutes', FALSE, 'https://www.kotak.com/en/personal-banking/loans/car-loan.html', TRUE),

-- Bank of Baroda
('Bank of Baroda', 'personal', 'Baroda Personal Loan', 11.05, 18.35, 1500000, 50000, 60, 12, 2.00, 0, 'Nil', 'Salaried govt/PSU/private, min income ₹15,000', '3 days', FALSE, 'https://www.bankofbaroda.in/personal-banking/loans/personal-loan', TRUE),
('Bank of Baroda', 'home', 'Baroda Home Loan', 8.40, 10.60, 100000000, 200000, 360, 60, 0.50, 8500, 'Nil for floating', 'Salaried/Self-employed, min income ₹10,000/month', '7 days', FALSE, 'https://www.bankofbaroda.in/personal-banking/loans/home-loan', TRUE),
('Bank of Baroda', 'education', 'Baroda Education Loan', 8.15, 11.15, 4000000, 10000, 180, 12, 1.00, 0, 'Nil', 'Indian student, admission confirmed', '10 days', FALSE, 'https://www.bankofbaroda.in/personal-banking/loans/education-loan', TRUE),
('Bank of Baroda', 'gold', 'Baroda Gold Loan', 8.85, 10.85, 5000000, 10000, 12, 3, 0.50, 0, 'Nil', 'Gold ornaments, min 18 karat', '1 hour', FALSE, 'https://www.bankofbaroda.in/personal-banking/loans/gold-loan', TRUE),

-- Punjab National Bank
('Punjab National Bank', 'personal', 'PNB Personal Loan', 11.40, 16.95, 1500000, 25000, 60, 12, 1.80, 0, 'Nil', 'Salaried govt/PSU employees, min income ₹15,000', '3 days', FALSE, 'https://www.pnbindia.in/personal-loan.html', TRUE),
('Punjab National Bank', 'home', 'PNB Housing Loan', 8.50, 10.25, 100000000, 200000, 360, 60, 0.35, 0, 'Nil for floating', 'Salaried/Self-employed, min income ₹10,000/month', '7 days', FALSE, 'https://www.pnbindia.in/home-loan.html', TRUE),
('Punjab National Bank', 'education', 'PNB Saraswati Loan', 8.55, 11.25, 1000000, 10000, 180, 12, 0, 0, 'Nil', 'Indian student, admission to recognized institution', '10 days', FALSE, 'https://www.pnbindia.in/education-loan.html', TRUE),

-- Bajaj Finserv (NBFC)
('Bajaj Finserv', 'personal', 'Bajaj Personal Loan', 11.00, 35.00, 4000000, 20000, 96, 1, 3.93, 0, '4% of outstanding', 'Salaried/Self-employed, min income ₹22,000/month', '5 minutes', TRUE, 'https://www.bajajfinserv.in/personal-loan', TRUE),
('Bajaj Finserv', 'business', 'Bajaj Business Loan', 14.00, 30.00, 5000000, 100000, 96, 12, 3.54, 0, '4% of outstanding', 'Business vintage 3+ years, turnover ₹20L+', '24 hours', TRUE, 'https://www.bajajfinserv.in/business-loan', TRUE),
('Bajaj Finserv', 'gold', 'Bajaj Gold Loan', 9.50, 28.00, 2000000, 10000, 12, 1, 1.00, 0, 'Nil', 'Gold ornaments, min 18 karat', '30 minutes', FALSE, 'https://www.bajajfinserv.in/gold-loan', TRUE),

-- Tata Capital (NBFC)
('Tata Capital', 'personal', 'Tata Personal Loan', 10.99, 35.00, 3500000, 75000, 72, 12, 2.75, 0, '4.5% of outstanding', 'Salaried, min income ₹20,000/month', '24 hours', FALSE, 'https://www.tatacapital.com/personal-loan.html', TRUE),
('Tata Capital', 'home', 'Tata Home Loan', 8.75, 14.25, 50000000, 200000, 360, 60, 0.50, 0, 'Nil for floating', 'Salaried/Self-employed, min income ₹15,000/month', '5 days', FALSE, 'https://www.tatacapital.com/home-loan.html', TRUE),
('Tata Capital', 'vehicle', 'Tata Car Loan', 10.99, 16.50, 2500000, 100000, 84, 12, 2.00, 0, '5% of outstanding', 'Salaried/Self-employed, min income ₹20,000/month', '2 hours', FALSE, 'https://www.tatacapital.com/car-loan.html', TRUE),

-- Yes Bank
('Yes Bank', 'personal', 'Yes Personal Loan', 10.99, 20.00, 4000000, 100000, 60, 12, 2.00, 0, '2% of outstanding', 'Salaried, min income ₹25,000/month', '1 hour', TRUE, 'https://www.yesbank.in/personal-banking/yes-individual/loans/personal-loan', TRUE),
('Yes Bank', 'home', 'Yes Home Loan', 9.00, 10.25, 100000000, 500000, 360, 60, 1.00, 0, 'Nil for floating', 'Salaried/Self-employed, min income ₹20,000/month', '5 days', FALSE, 'https://www.yesbank.in/personal-banking/yes-individual/loans/home-loan', TRUE),

-- IndusInd Bank
('IndusInd Bank', 'personal', 'IndusInd Personal Loan', 10.49, 26.00, 5000000, 30000, 60, 12, 2.50, 0, '4% of outstanding', 'Salaried, min income ₹25,000/month', '1 hour', TRUE, 'https://www.indusind.com/in/en/personal/loans/personal-loan.html', TRUE),
('IndusInd Bank', 'vehicle', 'IndusInd Car Loan', 8.99, 17.00, 2500000, 100000, 84, 12, 1.50, 0, '5% of outstanding', 'Salaried/Self-employed, min income ₹20,000/month', '30 minutes', FALSE, 'https://www.indusind.com/in/en/personal/loans/car-loan.html', TRUE);

SELECT COUNT(*) AS total_schemes_added FROM loan_schemes;
