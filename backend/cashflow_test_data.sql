-- ═══════════════════════════════════════════════════════════════════════════
-- CASH FLOW PREDICTION SYSTEM - TEST DATA
-- Quick setup script for testing the real-time burn rate analysis
-- ═══════════════════════════════════════════════════════════════════════════

-- STEP 1: Set your user ID
SET @user_id = 1; -- CHANGE THIS TO YOUR USER ID

-- STEP 2: Set monthly income
UPDATE users 
SET monthly_income = 30000, 
    monthly_investment_target = 5000 
WHERE id = @user_id;

-- STEP 3: Clear existing transactions for current month (optional - for clean testing)
-- DELETE FROM transactions WHERE user_id = @user_id AND DATE_FORMAT(transaction_date, '%Y-%m') = DATE_FORMAT(CURDATE(), '%Y-%m');

-- STEP 4: Add realistic transactions for current month

-- Week 1: Normal spending
INSERT INTO transactions (user_id, transaction_date, amount, type, raw_description, decoded_description, category, payment_method, status) VALUES
(@user_id, DATE_SUB(CURDATE(), INTERVAL 20 DAY), 450, 'debit', 'SWGY/ORDER/001', 'Swiggy Food Order', 'food', 'upi', 'success'),
(@user_id, DATE_SUB(CURDATE(), INTERVAL 20 DAY), 200, 'debit', 'UBER/RIDE/001', 'Uber Ride', 'transport', 'upi', 'success'),
(@user_id, DATE_SUB(CURDATE(), INTERVAL 19 DAY), 1200, 'debit', 'AMAZON/ORDER/001', 'Amazon Shopping', 'shopping', 'upi', 'success'),
(@user_id, DATE_SUB(CURDATE(), INTERVAL 18 DAY), 350, 'debit', 'SWGY/ORDER/002', 'Swiggy Dinner', 'food', 'upi', 'success'),
(@user_id, DATE_SUB(CURDATE(), INTERVAL 17 DAY), 5000, 'debit', 'RENT/PAYMENT/APR', 'Monthly Rent', 'rent', 'netbanking', 'success'),

-- Week 2: Moderate spending
(@user_id, DATE_SUB(CURDATE(), INTERVAL 15 DAY), 2500, 'debit', 'GROCERY/STORE/001', 'Grocery Shopping', 'food', 'debit_card', 'success'),
(@user_id, DATE_SUB(CURDATE(), INTERVAL 14 DAY), 800, 'debit', 'PHARMACY/MEDS', 'Medical Supplies', 'health', 'upi', 'success'),
(@user_id, DATE_SUB(CURDATE(), INTERVAL 13 DAY), 150, 'debit', 'UBER/RIDE/002', 'Uber Ride', 'transport', 'upi', 'success'),
(@user_id, DATE_SUB(CURDATE(), INTERVAL 12 DAY), 600, 'debit', 'SWGY/ORDER/003', 'Swiggy Weekend', 'food', 'upi', 'success'),
(@user_id, DATE_SUB(CURDATE(), INTERVAL 11 DAY), 1500, 'debit', 'FLIPKART/ORDER/001', 'Flipkart Electronics', 'shopping', 'credit_card', 'success'),

-- Week 3: Higher spending (trigger alerts)
(@user_id, DATE_SUB(CURDATE(), INTERVAL 10 DAY), 3000, 'debit', 'RESTAURANT/DINNER', 'Restaurant Bill', 'food', 'credit_card', 'success'),
(@user_id, DATE_SUB(CURDATE(), INTERVAL 9 DAY), 2000, 'debit', 'CLOTHING/STORE', 'Clothing Shopping', 'shopping', 'debit_card', 'success'),
(@user_id, DATE_SUB(CURDATE(), INTERVAL 8 DAY), 500, 'debit', 'MOVIE/TICKETS', 'Movie Tickets', 'entertainment', 'upi', 'success'),
(@user_id, DATE_SUB(CURDATE(), INTERVAL 7 DAY), 1200, 'debit', 'GROCERY/STORE/002', 'Grocery Restock', 'food', 'debit_card', 'success'),
(@user_id, DATE_SUB(CURDATE(), INTERVAL 6 DAY), 800, 'debit', 'FUEL/PETROL', 'Petrol Fill', 'transport', 'upi', 'success'),

-- Week 4: Recent spending
(@user_id, DATE_SUB(CURDATE(), INTERVAL 5 DAY), 450, 'debit', 'SWGY/ORDER/004', 'Swiggy Lunch', 'food', 'upi', 'success'),
(@user_id, DATE_SUB(CURDATE(), INTERVAL 4 DAY), 1500, 'debit', 'ELECTRONICS/STORE', 'Electronics Purchase', 'shopping', 'credit_card', 'success'),
(@user_id, DATE_SUB(CURDATE(), INTERVAL 3 DAY), 300, 'debit', 'UBER/RIDE/003', 'Uber Ride', 'transport', 'upi', 'success'),
(@user_id, DATE_SUB(CURDATE(), INTERVAL 2 DAY), 700, 'debit', 'RESTAURANT/LUNCH', 'Restaurant Lunch', 'food', 'upi', 'success'),
(@user_id, DATE_SUB(CURDATE(), INTERVAL 1 DAY), 250, 'debit', 'COFFEE/SHOP', 'Coffee Shop', 'food', 'upi', 'success'),
(@user_id, CURDATE(), 400, 'debit', 'SWGY/ORDER/005', 'Swiggy Dinner', 'food', 'upi', 'success');

-- STEP 5: Add active subscriptions (for fixed commitments)
INSERT INTO subscriptions (user_id, service_name, amount, billing_cycle, next_debit_date, is_active) VALUES
(@user_id, 'Netflix', 649, 'monthly', DATE_ADD(CURDATE(), INTERVAL 5 DAY), 1),
(@user_id, 'Spotify', 119, 'monthly', DATE_ADD(CURDATE(), INTERVAL 10 DAY), 1),
(@user_id, 'Amazon Prime', 1499, 'yearly', DATE_ADD(CURDATE(), INTERVAL 60 DAY), 1)
ON DUPLICATE KEY UPDATE is_active = 1;

-- STEP 6: Add EMI transaction (optional)
INSERT INTO transactions (user_id, transaction_date, amount, type, raw_description, decoded_description, category, payment_method, status) VALUES
(@user_id, DATE_SUB(CURDATE(), INTERVAL 5 DAY), 3000, 'debit', 'LOAN/EMI/APR', 'Personal Loan EMI', 'emi', 'auto_debit', 'success');

-- ═══════════════════════════════════════════════════════════════════════════
-- VERIFICATION QUERIES
-- ═══════════════════════════════════════════════════════════════════════════

-- Check total spending this month
SELECT 
    COUNT(*) AS transaction_count,
    SUM(amount) AS total_spent,
    AVG(amount) AS avg_transaction
FROM transactions 
WHERE user_id = @user_id 
  AND type = 'debit' 
  AND status = 'success'
  AND DATE_FORMAT(transaction_date, '%Y-%m') = DATE_FORMAT(CURDATE(), '%Y-%m');

-- Check spending by category
SELECT 
    category,
    COUNT(*) AS count,
    SUM(amount) AS total,
    ROUND(AVG(amount), 2) AS avg_amount
FROM transactions 
WHERE user_id = @user_id 
  AND type = 'debit' 
  AND status = 'success'
  AND DATE_FORMAT(transaction_date, '%Y-%m') = DATE_FORMAT(CURDATE(), '%Y-%m')
GROUP BY category
ORDER BY total DESC;

-- Check user income settings
SELECT 
    id,
    email,
    monthly_income,
    monthly_investment_target,
    subscription_plan
FROM users 
WHERE id = @user_id;

-- Check active subscriptions
SELECT 
    service_name,
    amount,
    billing_cycle,
    next_debit_date,
    CASE billing_cycle
        WHEN 'yearly' THEN ROUND(amount / 12, 2)
        WHEN 'quarterly' THEN ROUND(amount / 3, 2)
        ELSE amount
    END AS monthly_cost
FROM subscriptions 
WHERE user_id = @user_id 
  AND is_active = 1;

-- ═══════════════════════════════════════════════════════════════════════════
-- EXPECTED RESULTS (with above data)
-- ═══════════════════════════════════════════════════════════════════════════

/*
Monthly Income: ₹30,000
Total Spent: ~₹24,000
Days Passed: ~20 days (depends on current date)
Daily Spend: ~₹1,200/day
Expected Daily Spend: ₹1,000/day (30000/30)
Burn Rate Ratio: 1.2x (HIGH - should trigger warning)
Remaining Balance: ~₹6,000
Days Left: ~5 days (will run out before month end!)
Projected Balance: -₹6,000 (OVERSPENDING - should trigger alert)

ALERTS EXPECTED:
⚠️ Overspending Alert
🔥 High Burn Rate
⏰ Money Running Out
*/

-- ═══════════════════════════════════════════════════════════════════════════
-- SCENARIO TESTING
-- ═══════════════════════════════════════════════════════════════════════════

-- SCENARIO 1: Test "Great Savings" alert
-- Uncomment to test positive balance scenario
/*
DELETE FROM transactions WHERE user_id = @user_id AND DATE_FORMAT(transaction_date, '%Y-%m') = DATE_FORMAT(CURDATE(), '%Y-%m');
INSERT INTO transactions (user_id, transaction_date, amount, type, raw_description, category, payment_method, status) VALUES
(@user_id, DATE_SUB(CURDATE(), INTERVAL 10 DAY), 5000, 'debit', 'RENT', 'rent', 'netbanking', 'success'),
(@user_id, DATE_SUB(CURDATE(), INTERVAL 5 DAY), 2000, 'debit', 'GROCERY', 'food', 'debit_card', 'success'),
(@user_id, CURDATE(), 500, 'debit', 'TRANSPORT', 'transport', 'upi', 'success');
-- Expected: ✅ Great Savings alert (only ₹7,500 spent, ₹22,500 remaining)
*/

-- SCENARIO 2: Test "On Track" alert
-- Uncomment to test balanced spending
/*
DELETE FROM transactions WHERE user_id = @user_id AND DATE_FORMAT(transaction_date, '%Y-%m') = DATE_FORMAT(CURDATE(), '%Y-%m');
INSERT INTO transactions (user_id, transaction_date, amount, type, raw_description, category, payment_method, status) VALUES
(@user_id, DATE_SUB(CURDATE(), INTERVAL 15 DAY), 10000, 'debit', 'EXPENSES', 'other', 'upi', 'success');
-- Expected: 💡 On Track alert (balanced spending)
*/

-- ═══════════════════════════════════════════════════════════════════════════
-- CLEANUP (if needed)
-- ═══════════════════════════════════════════════════════════════════════════

-- Uncomment to remove all test data
/*
DELETE FROM transactions WHERE user_id = @user_id AND DATE_FORMAT(transaction_date, '%Y-%m') = DATE_FORMAT(CURDATE(), '%Y-%m');
DELETE FROM subscriptions WHERE user_id = @user_id;
UPDATE users SET monthly_income = NULL, monthly_investment_target = NULL WHERE id = @user_id;
*/

-- ═══════════════════════════════════════════════════════════════════════════
-- NEXT STEPS
-- ═══════════════════════════════════════════════════════════════════════════

/*
1. Run this script with your user ID
2. Navigate to: http://localhost:5000/pages/cashflow-analysis.html
3. Verify all metrics load correctly
4. Check that alerts appear (should see overspending + high burn rate)
5. View the balance graph (should show declining trend)
6. Test what-if simulator:
   - Category: food
   - Reduction: 20%
   - Should show ~₹1,000/month savings
7. Update income and see metrics recalculate
8. Check dashboard for burn rate alert banner
*/
