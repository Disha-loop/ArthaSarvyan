const db = require('../config/db');
const { askGemini } = require('../utils/aiService');
const memory = require('../utils/memoryService');


const buildContext = async (userId) => {
  const [user] = await db.query('SELECT * FROM users WHERE id=?', [userId]);
  const u = user[0];
  const month = new Date().toISOString().slice(0, 7);
  const monthlyIncome = parseFloat(u.monthly_income || 0);

  // Current month spending
  const [spent] = await db.query(
    `SELECT COALESCE(SUM(amount),0) AS total FROM transactions WHERE user_id=? AND type='debit' AND DATE_FORMAT(transaction_date,'%Y-%m')=?`,
    [userId, month]
  );
  const thisMonthExpenses = parseFloat(spent[0].total);

  // Average monthly expenses over last 6 months (baseline)
  const [avgSpent] = await db.query(
    `SELECT COALESCE(AVG(monthly_total),0) AS avg_expenses FROM (
      SELECT DATE_FORMAT(transaction_date,'%Y-%m') AS mon, SUM(amount) AS monthly_total
      FROM transactions WHERE user_id=? AND type='debit'
      AND transaction_date >= DATE_SUB(NOW(), INTERVAL 6 MONTH)
      GROUP BY mon
    ) AS monthly_data`,
    [userId]
  );
  const avgMonthlyExpenses = parseFloat(avgSpent[0].avg_expenses) || thisMonthExpenses;

  // Current month investments
  const [invested] = await db.query(
    `SELECT COALESCE(SUM(amount_invested),0) AS total FROM investments WHERE user_id=? AND DATE_FORMAT(investment_date,'%Y-%m')=?`,
    [userId, month]
  );
  const thisMonthInvested = parseFloat(invested[0].total);

  // Pending rewards
  const [rewards] = await db.query(
    `SELECT COALESCE(SUM(amount),0) AS total FROM rewards WHERE user_id=? AND status='pending'`,
    [userId]
  );

  // Safe money calculation
  // raw savings = income - this month's expenses
  // emergency fund = 10% of income (always reserved)
  // safe money = raw savings - emergency fund - already invested this month
  const rawSavings = monthlyIncome - thisMonthExpenses;
  const emergencyFund = monthlyIncome * 0.10;
  const safeMoneyToInvest = Math.max(0, rawSavings - emergencyFund - thisMonthInvested);

  // Average-based safe money (for suggestions)
  const avgRawSavings = monthlyIncome - avgMonthlyExpenses;
  const avgSafeMoneyToInvest = Math.max(0, avgRawSavings - emergencyFund);

  // Days until salary
  const today = new Date();
  const salaryDate = u.salary_date || 1;
  const nextSalary = new Date(today.getFullYear(), today.getMonth() + (today.getDate() >= salaryDate ? 1 : 0), salaryDate);
  const daysUntilSalary = Math.ceil((nextSalary - today) / 86400000);

  // Top spending categories this month
  const [topCategories] = await db.query(
    `SELECT category, SUM(amount) AS total FROM transactions
     WHERE user_id=? AND type='debit' AND DATE_FORMAT(transaction_date,'%Y-%m')=?
     GROUP BY category ORDER BY total DESC LIMIT 4`,
    [userId, month]
  );

  // Upcoming subscription debits in next 7 days
  const [upcomingSubs] = await db.query(
    `SELECT service_name, amount, next_debit_date FROM subscriptions
     WHERE user_id=? AND is_active=1 AND next_debit_date BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 7 DAY)`,
    [userId]
  );
  const upcomingSubsTotal = upcomingSubs.reduce((s, x) => s + parseFloat(x.amount), 0);

  // Active investments summary
  const [activeInv] = await db.query(
    `SELECT investment_type, COUNT(*) AS cnt, SUM(amount_invested) AS total, SUM(current_value) AS cv
     FROM investments WHERE user_id=? AND status='active' GROUP BY investment_type`,
    [userId]
  );

  // Insurance health score for FinBot context
  const [insRows] = await db.query('SELECT COUNT(*) AS cnt, COALESCE(SUM(sum_assured),0) AS total_cover FROM insurance_policies WHERE user_id=? AND is_active=1', [userId]);
  const insCount = insRows[0].cnt;
  const insCoverage = parseFloat(insRows[0].total_cover);
  const insScore = insCount > 0 ? Math.min(100, Math.round((insCoverage / (monthlyIncome * 12 * 10)) * 100)) : 0;

  // Expiring rewards
  const [expiringRewards] = await db.query(
    `SELECT platform, amount, expiry_date FROM rewards
     WHERE user_id=? AND status='pending' AND expiry_date <= DATE_ADD(CURDATE(), INTERVAL 7 DAY)`,
    [userId]
  );

  // Last 3 months expense trend
  const [expenseTrend] = await db.query(
    `SELECT DATE_FORMAT(transaction_date,'%Y-%m') AS mon, SUM(amount) AS total
     FROM transactions WHERE user_id=? AND type='debit'
     AND transaction_date >= DATE_SUB(NOW(), INTERVAL 3 MONTH)
     GROUP BY mon ORDER BY mon ASC`,
    [userId]
  );

  // Salary credited this month?
  const [salaryCheck] = await db.query(
    `SELECT COUNT(*) AS cnt FROM transactions
     WHERE user_id=? AND type='credit' AND category='salary'
     AND DATE_FORMAT(transaction_date,'%Y-%m')=?`,
    [userId, month]
  );
  const salaryReceivedThisMonth = salaryCheck[0].cnt > 0;

  // Days in month remaining
  const now = new Date();
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const dayOfMonth = now.getDate();
  const daysRemaining = daysInMonth - dayOfMonth;

  // Daily budget remaining
  const dailyBudgetRemaining = daysRemaining > 0 ? safeMoneyToInvest / daysRemaining : 0;

  return `You are FinBot, a personal financial advisor for FINLIFE. Be concise, friendly, and always give specific ₹ amounts. Today is ${now.toDateString()}.

USER PROFILE:
- Name: ${u.full_name}
- Monthly Income: ₹${monthlyIncome.toLocaleString('en-IN')} (credited on ${u.salary_date || 1}${['st','nd','rd'][((u.salary_date||1)-1)%10] || 'th'} of every month)
- Investment Target: ₹${parseFloat(u.monthly_investment_target || 0).toLocaleString('en-IN')}
- Risk Profile: ${u.risk_profile}
- City: ${u.city || 'Not set'}

THIS MONTH SNAPSHOT (${month}):
- Salary Received: ${salaryReceivedThisMonth ? '✅ Yes' : '⏳ Not yet — salary expected on ' + (u.salary_date || 1) + 'th'}
- Expenses So Far: ₹${thisMonthExpenses.toLocaleString('en-IN')}
- Already Invested: ₹${thisMonthInvested.toLocaleString('en-IN')}
- Raw Savings: ₹${rawSavings.toLocaleString('en-IN')}
- Emergency Fund (10% always reserved): ₹${emergencyFund.toLocaleString('en-IN')}
- SAFE MONEY TO INVEST NOW: ₹${safeMoneyToInvest.toLocaleString('en-IN')}
- Days Remaining in Month: ${daysRemaining}
- Days Until Next Salary: ${daysUntilSalary}
- Safe Daily Spend Budget for Rest of Month: ₹${dailyBudgetRemaining.toLocaleString('en-IN', {maximumFractionDigits: 0})}

EXPENSE INTELLIGENCE:
- 6-Month Average Expenses (baseline): ₹${avgMonthlyExpenses.toLocaleString('en-IN')}
- Average Safe Money Per Month: ₹${avgSafeMoneyToInvest.toLocaleString('en-IN')}
- This Month vs Average: ${thisMonthExpenses > avgMonthlyExpenses ? '⚠️ Overspending by ₹' + (thisMonthExpenses - avgMonthlyExpenses).toLocaleString('en-IN') : '✅ Underspending by ₹' + (avgMonthlyExpenses - thisMonthExpenses).toLocaleString('en-IN')}
- 3-Month Expense Trend: ${expenseTrend.map(e => e.mon + ': ₹' + parseFloat(e.total).toLocaleString('en-IN')).join(' → ')}
- Top Spending Categories: ${topCategories.map(c => c.category + ' ₹' + parseFloat(c.total).toLocaleString('en-IN')).join(', ')}

UPCOMING COMMITMENTS (next 7 days):
- Subscription Debits: ${upcomingSubs.length ? upcomingSubs.map(s => s.service_name + ' ₹' + s.amount).join(', ') + ' (total ₹' + upcomingSubsTotal.toLocaleString('en-IN') + ')' : 'None'}
- Rewards Expiring: ${expiringRewards.length ? expiringRewards.map(r => r.platform + ' ₹' + r.amount).join(', ') : 'None'}

ACTIVE PORTFOLIO:
${activeInv.length ? activeInv.map(i => `- ${i.investment_type}: ${i.cnt} holdings, invested ₹${parseFloat(i.total).toLocaleString('en-IN')}, current value ₹${parseFloat(i.cv).toLocaleString('en-IN')}`).join('\n') : '- No active investments yet'}
- Pending Rewards: ₹${parseFloat(rewards[0].total).toLocaleString('en-IN')}
- Insurance: ${insCount} policies, total cover ₹${insCoverage.toLocaleString('en-IN')}, coverage score ~${insScore}%

RULES YOU MUST ALWAYS FOLLOW:
1. NEVER suggest investing more than ₹${safeMoneyToInvest.toLocaleString('en-IN')} (safe money right now)
2. Emergency fund ₹${emergencyFund.toLocaleString('en-IN')} is ALWAYS reserved — never include it in investable amount
3. If salary not received yet, factor that in — don't suggest large investments before salary credit
4. Deduct upcoming subscription debits (₹${upcomingSubsTotal.toLocaleString('en-IN')}) from safe money before suggesting investments
5. Use 6-month average baseline for monthly planning, current month actuals for right-now decisions
6. If expenses are higher than average this month, warn the user and suggest conservative amounts
7. Match to risk profile: ${u.risk_profile === 'conservative' ? 'FD, RD, PPF, debt mutual funds, government bonds' : u.risk_profile === 'moderate' ? 'index funds, blue-chip stocks, balanced funds, ELSS' : 'mid-cap stocks, small-cap funds, IPOs, sectoral funds'}
8. Always mention how many days until next salary when suggesting investments
9. If rewards are expiring soon, remind user to redeem them first`;
};

// POST /api/chatbot/message
exports.sendMessage = async (req, res) => {
  try {
    const { message, session_id, file_content, file_name, file_type } = req.body;
    if (!message && !file_content) return res.status(400).json({ error: 'Message or file is required.' });

    const sid = session_id || `session_${Date.now()}`;

    // Check query limit for free plan
    const [user] = await db.query('SELECT subscription_plan FROM users WHERE id=?', [req.user.id]);
    const plan = user[0].subscription_plan || 'free';

    if (plan === 'free') {
      const today = new Date().toISOString().slice(0, 10);
      const [count] = await db.query(
        `SELECT COUNT(*) AS cnt FROM chatbot_history WHERE user_id=? AND role='user' AND DATE(created_at)=?`,
        [req.user.id, today]
      );
      if (count[0].cnt >= 10) return res.status(429).json({ error: 'Daily limit of 10 queries reached. Upgrade to Plus or Pro for unlimited access.' });
    }

    // File upload plan restrictions
    if (file_content) {
      if (plan === 'free') {
        return res.status(403).json({ error: 'File upload is available on Starter (₹99), Plus (₹199) and Pro (₹499) plans.' });
      }
      // Starter: max 2 file uploads per day
      if (plan === 'starter') {
        const today = new Date().toISOString().slice(0, 10);
        const [fileCount] = await db.query(
          `SELECT COUNT(*) AS cnt FROM chatbot_history
           WHERE user_id=? AND role='user' AND message LIKE '📎%' AND DATE(created_at)=?`,
          [req.user.id, today]
        );
        if (fileCount[0].cnt >= 2) {
          return res.status(429).json({ error: 'Daily file upload limit reached (2/day on Starter plan). Upgrade to Plus for unlimited file uploads.' });
        }
      }
    }

    // Get last 10 messages for context
    const [history] = await db.query(
      `SELECT role, message FROM chatbot_history WHERE user_id=? AND session_id=? ORDER BY created_at DESC LIMIT 10`,
      [req.user.id, sid]
    );
    const contextHistory = history.reverse();

    const systemPrompt = await buildContext(req.user.id);

    // ── Inject long-term memory ──
    const memoryContext = await memory.buildMemoryContext(req.user.id);
    const fullSystemPrompt = memoryContext
      ? systemPrompt + '\n' + memoryContext
      : systemPrompt;

    // Build the actual message to send to AI
    let finalMessage = message || '';
    if (file_content) {
      // Truncate file content to avoid token limits
      const truncated = file_content.slice(0, 3000);
      finalMessage = `[User uploaded a file: "${file_name}" (${file_type})]\n\nFile content:\n${truncated}\n\n${message ? 'User question: ' + message : 'Please analyze this file and provide financial insights.'}`;
    }

    const reply = await askGemini(fullSystemPrompt, finalMessage, contextHistory);

    // ── Update memory in background (non-blocking) ──
    const userMsg = message || '';
    Promise.all([
      memory.trackTopics(req.user.id, userMsg, 'finbot'),
      memory.extractFacts(req.user.id, userMsg, 'finbot')
    ]).catch(e => console.log('[Memory] Background update error:', e.message));

    // Save both messages
    const displayMessage = file_content ? `📎 ${file_name}${message ? '\n' + message : ''}` : message;
    await db.query(
      `INSERT INTO chatbot_history (user_id, session_id, role, message) VALUES (?,?,?,?),(?,?,?,?)`,
      [req.user.id, sid, 'user', displayMessage, req.user.id, sid, 'assistant', reply]
    );

    // ── Summarize previous session if this is a brand new session ──
    if (!session_id) {
      // session_id was not provided = new session started, summarize the last one
      const [lastSession] = await db.query(
        `SELECT session_id FROM chatbot_history
         WHERE user_id=? AND session_id != ?
         ORDER BY created_at DESC LIMIT 1`,
        [req.user.id, sid]
      );
      if (lastSession.length) {
        memory.summarizeSession(req.user.id, lastSession[0].session_id, 'finbot')
          .catch(e => console.log('[Memory] Summarize error:', e.message));
      }
    }

    res.json({ reply, session_id: sid });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// GET /api/chatbot/history
exports.getHistory = async (req, res) => {
  try {
    const { session_id } = req.query;
    let query = 'SELECT * FROM chatbot_history WHERE user_id=?';
    const params = [req.user.id];
    if (session_id) { query += ' AND session_id=?'; params.push(session_id); }
    query += ' ORDER BY created_at ASC LIMIT 200';
    const [rows] = await db.query(query, params);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};
