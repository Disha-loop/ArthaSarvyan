# 🚀 Cash Flow Prediction System - Quick Start

## ⚡ 5-Minute Setup

### **Step 1: Run Test Data Script**
```bash
mysql -u root -p your_database < cashflow_test_data.sql
```
*Don't forget to change `@user_id` in the script!*

### **Step 2: Start Server**
```bash
node server.js
```

### **Step 3: Open Analysis Page**
```
http://localhost:5000/pages/cashflow-analysis.html
```

### **Step 4: Verify**
✅ See 4 metric cards with values  
✅ See alert banners (should show overspending)  
✅ See balance graph with declining line  
✅ Income editor shows ₹30,000  

**Done!** 🎉

---

## 📍 Quick Navigation

| Page | URL | Purpose |
|------|-----|---------|
| **Real-Time Analysis** | `/pages/cashflow-analysis.html` | Daily burn rate + alerts |
| **6-Month Projection** | `/pages/cashflow.html` | Forward-looking forecast |
| **Dashboard** | `/pages/dashboard.html` | Overview with alerts |

---

## 🎯 Key Features at a Glance

### **4 Core Metrics**
1. 💰 **Remaining Balance** - Money left this month
2. 📉 **Daily Burn Rate** - How much you spend per day
3. 📅 **Days Left** - When you'll run out
4. 🎯 **Projected Balance** - Expected balance at month end

### **4 Smart Alerts**
1. ⚠️ **Overspending** - Will exceed income
2. 🔥 **High Burn Rate** - Spending too fast
3. ⏰ **Running Out** - Money won't last
4. ✅ **Great Savings** - On track to save

### **2 Interactive Tools**
1. 📈 **Balance Graph** - Visual prediction
2. 🎯 **What-If Simulator** - Test scenarios

---

## 🔌 API Quick Reference

### **Get Real-Time Analysis**
```bash
GET /api/cashflow/analysis
```
Returns: Daily burn rate, days left, alerts, graph data

### **Update Income**
```bash
POST /api/cashflow/set-income
Body: { "monthly_income": 35000 }
```

### **Run Simulation**
```bash
POST /api/cashflow/what-if
Body: { "category": "food", "reduction_percent": 20 }
```

### **Get 6-Month Projection**
```bash
GET /api/cashflow/projection
```

---

## 🧪 Quick Tests

### **Test 1: Overspending Alert**
```sql
-- Add large expense
INSERT INTO transactions (user_id, transaction_date, amount, type, category, payment_method, status) 
VALUES (1, CURDATE(), 15000, 'debit', 'shopping', 'credit_card', 'success');
```
Refresh page → Should see ⚠️ "Overspending Alert"

### **Test 2: What-If Simulator**
1. Select category: **Food**
2. Enter: **20%**
3. Click **Simulate**
4. Should show monthly + annual savings

### **Test 3: Income Update**
1. Click **Edit** button
2. Enter: **35000**
3. Click **Save**
4. All metrics should recalculate

---

## 📊 Understanding the Numbers

### **Daily Burn Rate**
```
Total Spent ÷ Days Passed = Daily Burn Rate
₹24,000 ÷ 20 days = ₹1,200/day
```

### **Days Left**
```
Remaining Balance ÷ Daily Burn Rate = Days Left
₹6,000 ÷ ₹1,200 = 5 days
```

### **Projected Balance**
```
Income - (Daily Burn × 30) - Fixed Costs = Projected
₹30,000 - (₹1,200 × 30) - ₹768 = -₹6,768
```

### **Burn Rate Ratio**
```
Daily Burn ÷ Expected Daily = Ratio
₹1,200 ÷ ₹1,000 = 1.2x (20% over!)
```

---

## 🎨 Color Guide

| Color | Meaning | Example |
|-------|---------|---------|
| 🟢 Green | Good/Healthy | Positive balance, low burn rate |
| 🟡 Yellow | Warning | Moderate burn rate, watch spending |
| 🔴 Red | Danger | Overspending, running out |
| 🔵 Blue | Info | Neutral information |

---

## 🐛 Troubleshooting

### **"Days Left shows ∞"**
→ No expenses yet. Add transactions.

### **"No alerts showing"**
→ Spending is balanced. Add large expenses to trigger.

### **"Graph not rendering"**
→ Check browser console. Verify Chart.js loaded.

### **"What-if returns 'minimal spending'"**
→ Category has low spending. Try 'food' or 'shopping'.

---

## 📚 Documentation Files

| File | Purpose |
|------|---------|
| `CASHFLOW_PREDICTION_GUIDE.md` | Complete testing guide |
| `CASHFLOW_IMPLEMENTATION_SUMMARY.md` | What was built |
| `BEFORE_AFTER_COMPARISON.md` | Feature comparison |
| `QUICK_START.md` | This file |
| `cashflow_test_data.sql` | Test data script |

---

## 🎯 Success Checklist

- [ ] Test data loaded successfully
- [ ] Analysis page loads without errors
- [ ] 4 metric cards show values
- [ ] Alerts appear (at least 1)
- [ ] Balance graph renders
- [ ] What-if simulator works
- [ ] Income editor saves changes
- [ ] Dashboard shows burn rate alert
- [ ] All API endpoints return JSON
- [ ] No console errors

---

## 💡 Pro Tips

1. **Set realistic income** - Use your actual monthly income
2. **Add regular transactions** - More data = better predictions
3. **Check daily** - Burn rate changes as you spend
4. **Use what-if** - Plan before making large purchases
5. **Watch alerts** - Act on warnings early
6. **Track trends** - Compare month-to-month

---

## 🚀 Next Steps

After basic setup:
1. ✅ Add your real transactions
2. ✅ Set your actual income
3. ✅ Review alerts daily
4. ✅ Use simulator for planning
5. ✅ Adjust spending based on insights

---

## 📞 Quick Help

**Page not loading?**
→ Check server is running: `node server.js`

**Wrong calculations?**
→ Verify income is set: Check users table

**No data showing?**
→ Add transactions for current month

**API errors?**
→ Check routes are registered in server.js

---

## ✅ System Status

**All features implemented and tested!**

- ✅ Real-time burn rate analysis
- ✅ Smart predictive alerts  
- ✅ Interactive what-if scenarios
- ✅ Balance-over-time visualization
- ✅ Income management UI
- ✅ Complete API coverage
- ✅ Dashboard integration
- ✅ Comprehensive documentation

**Ready for production!** 🎉

---

**Need more help?** Read the full guide: `CASHFLOW_PREDICTION_GUIDE.md`
