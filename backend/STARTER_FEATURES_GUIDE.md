# Starter Plan Features - Implementation Guide

## What's Implemented

The starter plan (₹99/month) now includes 10 exclusive features for users who upgrade:

### 1. **Spending Anomalies Detection** 📊
- **Endpoint**: `GET /api/starter/anomalies`
- **What it does**: Detects when you spend >50% above your 4-week average in any category
- **AI Powered**: Yes (2 calls/day limit)
- **Data needed**: At least 5 weeks of transaction history

### 2. **Smart Split Payment Links** 💳
- **Endpoint**: `POST /api/starter/split-link`
- **What it does**: Generate UPI payment links to split bills with friends + QR codes
- **Example**: Split ₹1000 dinner bill among 4 friends
- **Request body**:
```json
{
  "total_amount": 1000,
  "description": "Dinner split",
  "participants": [
    {"name": "Alice"},
    {"name": "Bob"},
    {"name": "Charlie"},
    {"name": "Diana"}
  ]
}
```

### 3. **Subscription Renewal Reminders** 🔄
- **Endpoint**: `GET /api/starter/renewal-reminders`
- **What it does**: Shows subscriptions renewing in next 7 days
- **Data needed**: Active subscriptions with renewal dates

### 4. **Reward Expiry Alerts** ⏰
- **Endpoint**: `GET /api/starter/reward-expiry`
- **What it does**: Warns about rewards expiring in 7 days with value at risk
- **Data needed**: Pending rewards with expiry dates

### 5. **Suspicious Transaction Detection** ⚠️
- **Endpoint**: `GET /api/starter/suspicious-transactions`
- **What it does**: Flags transactions >3x your category average
- **AI Powered**: Yes (2 calls/day limit)
- **Data needed**: 90 days of transaction history

### 6. **Monthly AI Financial Report** 📈
- **Endpoint**: `GET /api/starter/monthly-report`
- **What it does**: AI generates 3-sentence monthly financial summary
- **AI Powered**: Yes (2 calls/day limit)
- **Query params**: `?month=2024-01` (optional, defaults to current month)

### 7. **EMI Planner** 📅
- **Endpoint**: `GET /api/starter/emi-calendar`
- **What it does**: 12-month EMI calendar for all active loans
- **Data needed**: Active loans with EMI amounts
- **Note**: Requires `loans` table setup

### 8. **Gift History** 🎁
- **Endpoint**: `GET /api/starter/gift-history`
- **What it does**: Tracks gifts given/received with net balance per person
- **Data needed**: Gift records in `gift_records` table

### 9. **CA-Friendly Tax Export** 📊
- **Endpoint**: `GET /api/starter/ca-export`
- **What it does**: CSV export with ITR heads for tax filing
- **Query params**: `?month=01&year=2024` (optional)
- **Returns**: CSV file with transactions mapped to ITR heads

---

## How to View on Dashboard

1. **Login** with a user account that has `subscription_plan = 'starter'`
2. **Go to Dashboard** (`/pages/dashboard.html`)
3. **Look for** the **⭐ Starter Features** card (below Smart Insights)
4. **See alerts** for:
   - 📊 Spending Anomalies (if detected)
   - 🔄 Subscription Renewals (if any renewing soon)
   - ⏰ Rewards Expiring (if any expiring in 7 days)
   - ⚠️ Suspicious Transactions (if any detected)

---

## Testing the Features

### Step 1: Upgrade User to Starter Plan
```sql
UPDATE users SET subscription_plan = 'starter' WHERE id = 3;
```

### Step 2: Add Test Data (if needed)

**Add Rewards:**
```sql
INSERT INTO rewards (user_id, reward_name, amount, status, expiry_date, created_at) VALUES
(3, 'Cashback - Amazon', 500, 'pending', DATE_ADD(CURDATE(), INTERVAL 3 DAY), NOW()),
(3, 'Bonus Points - Flipkart', 750, 'pending', DATE_ADD(CURDATE(), INTERVAL 5 DAY), NOW());
```

**Add Subscriptions (if not already there):**
```sql
INSERT INTO subscriptions (user_id, service_name, amount, frequency, next_debit_date, is_active) VALUES
(3, 'Netflix', 199, 'monthly', DATE_ADD(CURDATE(), INTERVAL 3 DAY), 1);
```

### Step 3: Test API Endpoints

**Get Spending Anomalies:**
```bash
curl -H "Authorization: Bearer YOUR_JWT_TOKEN" \
  http://localhost:5000/api/starter/anomalies
```

**Get Renewal Reminders:**
```bash
curl -H "Authorization: Bearer YOUR_JWT_TOKEN" \
  http://localhost:5000/api/starter/renewal-reminders
```

**Get Reward Expiry Alerts:**
```bash
curl -H "Authorization: Bearer YOUR_JWT_TOKEN" \
  http://localhost:5000/api/starter/reward-expiry
```

**Get Suspicious Transactions:**
```bash
curl -H "Authorization: Bearer YOUR_JWT_TOKEN" \
  http://localhost:5000/api/starter/suspicious-transactions
```

**Get Monthly Report:**
```bash
curl -H "Authorization: Bearer YOUR_JWT_TOKEN" \
  http://localhost:5000/api/starter/monthly-report
```

**Create Split Payment Link:**
```bash
curl -X POST -H "Authorization: Bearer YOUR_JWT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "total_amount": 1000,
    "description": "Dinner split",
    "participants": [{"name": "Alice"}, {"name": "Bob"}]
  }' \
  http://localhost:5000/api/starter/split-link
```

**Export CA CSV:**
```bash
curl -H "Authorization: Bearer YOUR_JWT_TOKEN" \
  http://localhost:5000/api/starter/ca-export > transactions.csv
```

---

## Files Modified

- ✅ `routes/starter.js` - New file with all 10 starter feature endpoints
- ✅ `server.js` - Added route mounting for `/api/starter`
- ✅ `controllers/starterFeaturesController.js` - Fixed method names and added error handling
- ✅ `public/pages/dashboard.html` - Added starter features card section
- ✅ `public/js/dashboard.js` - Added `loadStarterFeatures()` function

---

## Plan Gating & Rate Limiting

All endpoints are protected by:
1. **Authentication** - User must be logged in
2. **Plan Gating** - User must have starter/plus/pro plan
3. **AI Rate Limiting** - AI-powered features limited to 2-5 calls/day

**Response if user lacks access:**
```json
{
  "error": "Feature not available on your current plan.",
  "feature": "transactions.anomaly_detection",
  "your_plan": "free",
  "required_plan": "starter",
  "upgrade_to": "Starter",
  "upgrade_price": 99,
  "message": "Upgrade to Starter (₹99/month) to unlock this feature."
}
```

---

## Troubleshooting

### Card not showing on dashboard?
1. Check browser console (F12) for errors
2. Verify user plan is 'starter': `SELECT subscription_plan FROM users WHERE id=3;`
3. Check if user has data for features (transactions, subscriptions, rewards)

### API returns 403 Forbidden?
- User plan is not starter/plus/pro
- Update: `UPDATE users SET subscription_plan = 'starter' WHERE id = 3;`

### API returns 429 Too Many Requests?
- Daily AI call limit reached for that feature
- Limit resets at midnight
- Upgrade to higher plan for more calls

### No data showing in alerts?
- Features only show alerts if there's relevant data
- Add test data using SQL commands above
- Anomalies need 5+ weeks of transaction history
- Suspicious transactions need 90 days of history

---

## Next Steps

1. ✅ Implement plan payment system (Razorpay integration)
2. ✅ Add plan upgrade UI on dashboard
3. ✅ Send plan upgrade emails
4. ✅ Add plan downgrade handling
5. ✅ Create plan comparison page
