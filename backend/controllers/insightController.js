const db = require('../config/db');
const Groq = require('groq-sdk');

const runInsightEngine = async (userId) => {
  const now = new Date();
  const month = now.toISOString().slice(0, 7);

  // Fetch all data
  const [userRows] = await db.query('SELECT * FROM users WHERE id=?', [userId]);
  const u = userRows[0];
  const income = parseFloat(u.monthly_income || 0);

  const [spentRows] = await db.query(
    'SELECT COALESCE(SUM(amount),0) AS total FROM transactions WHERE user_id=? AND type="debit" AND DATE_FORMAT(transaction_date,"%Y-%m")=?',
    [userId, month]
  );
  const expenses = parseFloat(spentRows[0].total);

  const [catRows] = await db.query(
    'SELECT category, SUM(amount) AS total FROM transactions WHERE user_id=? AND type="debit" AND DATE_FORMAT(transaction_date,"%Y-%m")=? GROUP BY category ORDER BY total DESC',
    [userId, month]
  );
  const categorySpending = {};
  catRows.forEach(r => { categorySpending[r.category] = parseFloat(r.total); });

  const [subRows] = await db.query(
    'SELECT COALESCE(SUM(amount),0) AS total FROM subscriptions WHERE user_id=? AND is_active=1',
    [userId]
  );
  const subscriptionCost = parseFloat(subRows[0].total);

  // Spending patterns (gold data)
  const [patternRows] = await db.query(
    'SELECT * FROM spending_patterns WHERE user_id=? AND DATE_FORMAT(pattern_month,"%Y-%m")=?',
    [userId, month]
  );
  const patterns = patternRows[0] || {};

  // Goals
  const [goalRows] = await db.query(
    'SELECT * FROM financial_goals WHERE user_id=? AND status="active"',
    [userId]
  );

  // Last month comparison
  const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1).toISOString().slice(0, 7);
  const [lastMonthRows] = await db.query(
    'SELECT COALESCE(SUM(amount),0) AS total FROM transactions WHERE user_id=? AND type="debit" AND DATE_FORMAT(transaction_date,"%Y-%m")=?',
    [userId, lastMonth]
  );
  const lastMonthExpenses = parseFloat(lastMonthRows[0].total);

  // ── RULE-BASED INSIGHTS ──
  const insights = [];

  // 1. Overspending
  if (income > 0 && expenses > income) {
    insights.push({ type: 'critical', icon: '🚨', title: 'Overspending Alert', message: 'You have spent ₹' + expenses.toLocaleString('en-IN') + ' which exceeds your income of ₹' + income.toLocaleString('en-IN') + '. Immediate action needed.', action: 'Review Transactions' });
  } else if (income > 0 && expenses > income * 0.8) {
    insights.push({ type: 'warning', icon: '⚠️', title: 'High Spending', message: 'You have spent ' + Math.round(expenses/income*100) + '% of your income this month. Try to keep it below 70%.', action: 'View Transactions' });
  }

  // 2. Month-over-month increase
  if (lastMonthExpenses > 0 && expenses > lastMonthExpenses * 1.2) {
    const increase = Math.round(((expenses - lastMonthExpenses) / lastMonthExpenses) * 100);
    insights.push({ type: 'warning', icon: '📈', title: 'Spending Increased', message: 'Your spending is ' + increase + '% higher than last month (₹' + lastMonthExpenses.toLocaleString('en-IN') + ' → ₹' + expenses.toLocaleString('en-IN') + ').', action: 'View Transactions' });
  }

  // 3. Food spending
  const foodSpend = categorySpending['food'] || parseFloat(patterns.food_spending || 0);
  if (income > 0 && foodSpend > income * 0.25) {
    insights.push({ type: 'warning', icon: '🍔', title: 'High Food Spending', message: 'You spent ₹' + foodSpend.toLocaleString('en-IN') + ' on food this month — ' + Math.round(foodSpend/income*100) + '% of income. Try cooking at home more.', action: 'View Transactions' });
  }

  // 4. Subscription waste
  if (income > 0 && subscriptionCost > income * 0.1) {
    insights.push({ type: 'warning', icon: '💸', title: 'Subscription Overload', message: 'Your subscriptions cost ₹' + subscriptionCost.toLocaleString('en-IN') + '/month — ' + Math.round(subscriptionCost/income*100) + '% of income. Review unused ones.', action: 'Manage Subscriptions' });
  }

  // 5. Weekend spending
  const weekendSpend = parseFloat(patterns.weekend_spending || 0);
  if (weekendSpend > 5000) {
    insights.push({ type: 'info', icon: '🎉', title: 'Weekend Spending Pattern', message: 'You spent ₹' + weekendSpend.toLocaleString('en-IN') + ' on weekends this month. Weekend spending is often impulsive — plan ahead.', action: null });
  }

  // 6. Late night spending
  const lateNightSpend = parseFloat(patterns.late_night_spending || 0);
  if (lateNightSpend > 2000) {
    insights.push({ type: 'info', icon: '🌙', title: 'Late Night Spending', message: 'You spent ₹' + lateNightSpend.toLocaleString('en-IN') + ' after 10 PM this month. Late night purchases are often unplanned.', action: null });
  }

  // 7. Goal tracking
  for (const goal of goalRows) {
    const saved = parseFloat(goal.current_saved || 0);
    const target = parseFloat(goal.target_amount || 0);
    const pct = target > 0 ? (saved / target) * 100 : 0;
    if (pct < 30) {
      insights.push({ type: 'warning', icon: '🎯', title: 'Goal Behind: ' + goal.goal_name, message: 'You have saved ₹' + saved.toLocaleString('en-IN') + ' of ₹' + target.toLocaleString('en-IN') + ' (' + Math.round(pct) + '%). Monthly SIP of ₹' + Math.round(goal.monthly_sip_required || 0).toLocaleString('en-IN') + ' needed.', action: null });
    } else if (pct >= 80) {
      insights.push({ type: 'success', icon: '🏆', title: 'Goal Almost Done: ' + goal.goal_name, message: 'You are ' + Math.round(pct) + '% towards your goal of ₹' + target.toLocaleString('en-IN') + '. Keep it up!', action: null });
    }
  }

  // 8. Positive: good savings rate
  const savingsRate = income > 0 ? ((income - expenses) / income) * 100 : 0;
  if (savingsRate >= 30) {
    insights.push({ type: 'success', icon: '✅', title: 'Great Savings Rate', message: 'You are saving ' + Math.round(savingsRate) + '% of your income this month. Excellent financial discipline!', action: null });
  }

  // 9. Shopping spike
  const shoppingSpend = categorySpending['shopping'] || parseFloat(patterns.shopping_spending || 0);
  if (income > 0 && shoppingSpend > income * 0.2) {
    insights.push({ type: 'warning', icon: '🛍️', title: 'High Shopping Spend', message: 'Shopping expenses of ₹' + shoppingSpend.toLocaleString('en-IN') + ' are ' + Math.round(shoppingSpend/income*100) + '% of income. Consider a 24-hour rule before purchases.', action: null });
  }

  // ── AI ENHANCEMENT — small prompt, few tokens ──
  let aiInsights = [];
  try {
    if (process.env.GROQ_API_KEY && income > 0) {
      const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
      const res = await groq.chat.completions.create({
        model: 'llama-3.1-8b-instant',
        messages: [
          { role: 'system', content: 'You are a personal finance advisor for India. Give exactly 2 short, specific financial tips based on the data. Each tip max 1 sentence. Format as JSON array: [{"icon":"emoji","title":"short title","message":"tip"}]' },
          { role: 'user', content: 'Income: Rs.' + income + ', Expenses: Rs.' + expenses + ', Food: Rs.' + (foodSpend||0) + ', Shopping: Rs.' + (shoppingSpend||0) + ', Subscriptions: Rs.' + subscriptionCost + ', Savings rate: ' + Math.round(savingsRate) + '%. Give 2 personalized tips.' }
        ],
        max_tokens: 200, temperature: 0.4
      });
      const match = res.choices[0].message.content.trim().match(/\[[\s\S]*\]/);
      if (match) {
        const parsed = JSON.parse(match[0]);
        aiInsights = parsed.map(t => ({ ...t, type: 'ai' }));
      }
    }
  } catch (e) { /* skip AI if rate limited */ }

  return {
    insights: [...insights, ...aiInsights],
    summary: {
      income, expenses, savings: Math.round(income - expenses),
      savings_rate: Math.round(savingsRate),
      subscription_cost: subscriptionCost,
      top_category: catRows[0]?.category || 'none',
      top_category_amount: catRows[0] ? parseFloat(catRows[0].total) : 0
    }
  };
};

// GET /api/insights
exports.getInsights = async (req, res) => {
  try {
    const result = await runInsightEngine(req.user.id);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};
