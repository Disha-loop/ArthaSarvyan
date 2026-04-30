const nodemailer = require('nodemailer');
const db = require('../config/db');

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS }
});

async function getUserEmail(user_id) {
  const [rows] = await db.query('SELECT email, full_name FROM users WHERE id=?', [user_id]);
  return rows[0] || null;
}

exports.sendInvestmentAlert = async (user_id, remark) => {
  try {
    const user = await getUserEmail(user_id);
    if (!user) return;
    await transporter.sendMail({
      from: process.env.EMAIL_USER,
      to: user.email,
      subject: 'Artha Sarvyan — Investment Target Alert',
      html: `<p>Hi ${user.full_name},</p><p>${remark}</p><p>— Artha Sarvyan Team</p>`
    });
  } catch (err) {
    console.error('Email error:', err.message);
  }
};

exports.sendRewardExpiryAlert = async (user_id, rewards) => {
  try {
    const user = await getUserEmail(user_id);
    if (!user) return;
    const list = rewards.map(r => `<li>${r.platform} — ₹${r.amount} expires on ${r.expiry_date}</li>`).join('');
    await transporter.sendMail({
      from: process.env.EMAIL_USER,
      to: user.email,
      subject: 'Artha Sarvyan — Rewards Expiring Soon',
      html: `<p>Hi ${user.full_name},</p><p>The following rewards are expiring soon:</p><ul>${list}</ul><p>— Artha Sarvyan Team</p>`
    });
  } catch (err) {
    console.error('Email error:', err.message);
  }
};

exports.sendSubscriptionReminder = async (user_id, subscriptions) => {
  try {
    const user = await getUserEmail(user_id);
    if (!user) return;
    const list = subscriptions.map(s => `<li>${s.service_name} — ₹${s.amount} debits on ${s.next_debit_date}</li>`).join('');
    await transporter.sendMail({
      from: process.env.EMAIL_USER,
      to: user.email,
      subject: 'Artha Sarvyan — Upcoming Subscription Debits',
      html: `<p>Hi ${user.full_name},</p><p>These subscriptions will be debited in the next 3 days:</p><ul>${list}</ul><p>— Artha Sarvyan Team</p>`
    });
  } catch (err) {
    console.error('Email error:', err.message);
  }
};

exports.sendWeeklySummary = async (user_id, summary) => {
  try {
    const user = await getUserEmail(user_id);
    if (!user) return;
    await transporter.sendMail({
      from: process.env.EMAIL_USER,
      to: user.email,
      subject: 'Artha Sarvyan — Your Weekly Financial Summary',
      html: `<p>Hi ${user.full_name},</p>
             <p>Here's your week in numbers:</p>
             <ul>
               <li>Total Spent: ₹${summary.total_spent}</li>
               <li>Total Invested: ₹${summary.total_invested}</li>
               <li>Safe Balance: ₹${summary.safe_balance}</li>
             </ul>
             <p>— Artha Sarvyan Team</p>`
    });
  } catch (err) {
    console.error('Email error:', err.message);
  }
};

// ── Plan upgrade welcome email (plus + pro only) ──────────────────────────────
exports.sendPlanUpgradeEmail = async (email, fullName, plan, planInfo) => {
  const featuresByPlan = {
    plus: [
      'AI behavior pattern detection',
      'Payment timing optimizer',
      'Subscription usage vs cost analysis',
      'Real-time fraud scoring',
      'Predictive balance insights',
      'Tax saving suggestions',
      'Weekly AI digest emails',
    ],
    pro: [
      'Everything in Plus, and:',
      'Spending personality profiling',
      'Auto budget correction',
      'Mood-based payment lock',
      'Auto-payment decision engine',
      'Subscription auto-cancel engine',
      'Reward stacking optimizer',
      'Behavioral Finance Engine (USP)',
      'Full AI financial assistant',
      'Daily AI briefing emails',
    ],
  };

  const features = featuresByPlan[plan] || [];
  const featureList = features.map(f => `<li style="margin:6px 0">✅ ${f}</li>`).join('');

  try {
    await transporter.sendMail({
      from: process.env.EMAIL_USER,
      to: email,
      subject: `Welcome to Artha Sarvyan ${planInfo.label} — Your upgrade is active!`,
      html: `
        <div style="font-family:sans-serif;max-width:600px;margin:auto">
          <h2 style="color:#6366f1">🎉 You're now on Artha Sarvyan ${planInfo.label}!</h2>
          <p>Hi ${fullName},</p>
          <p>Your upgrade to <strong>${planInfo.label} (₹${planInfo.price}/month)</strong> is now active.</p>
          <h3 style="color:#334155">What's unlocked for you:</h3>
          <ul style="padding-left:20px">${featureList}</ul>
          <p style="color:#64748b;font-size:0.9rem">You get <strong>${planInfo.aiCallsPerDay} AI calls/day</strong> across all premium features.</p>
          <p>Log in to Artha Sarvyan to start exploring your new features.</p>
          <p style="color:#94a3b8;font-size:0.8rem">— Artha Sarvyan Team</p>
        </div>
      `
    });
  } catch (err) {
    console.error('[sendPlanUpgradeEmail]', err.message);
  }
};

// ── Plus Plan Welcome Email (₹199/month) ──────────────────────────────────────
exports.sendPlusPlanWelcomeEmail = async (email, fullName) => {
  const features = [
    'AI behavior pattern detection — Understand your spending habits',
    'Payment timing optimizer — Pay at the right time',
    'Subscription usage vs cost analysis — Know what you\'re really using',
    'Real-time fraud scoring — Instant fraud detection',
    'Predictive balance insights — Forecast your finances',
    'Tax saving suggestions — Maximize your returns',
    'Weekly AI digest emails — Smart financial summaries',
    'All Starter Plan features — Anomalies, split links, reminders & more',
  ];

  const featureList = features.map(f => `<li style="margin:8px 0;line-height:1.6">✅ ${f}</li>`).join('');

  try {
    await transporter.sendMail({
      from: process.env.EMAIL_USER,
      to: email,
      subject: '🎉 Welcome to Artha Sarvyan Plus — ₹199/month',
      html: `
        <div style="font-family:sans-serif;max-width:650px;margin:auto;background:#f8fafc;padding:20px;border-radius:12px">
          <div style="text-align:center;margin-bottom:30px">
            <h1 style="color:#6366f1;margin:0">Welcome to Artha Sarvyan Plus</h1>
            <p style="color:#64748b;font-size:0.95rem;margin:8px 0">You are eligible to access all the features of ₹199 plan</p>
          </div>

          <p style="font-size:1rem;color:#1e293b">Hi ${fullName},</p>
          
          <p style="color:#475569;line-height:1.6">
            Thank you for upgrading to Artha Sarvyan Plus! You now have access to advanced AI-powered financial insights and tools to help you make smarter money decisions.
          </p>

          <div style="background:white;border:2px solid #6366f1;border-radius:8px;padding:20px;margin:20px 0">
            <h3 style="color:#6366f1;margin-top:0">🚀 Your New Features:</h3>
            <ul style="padding-left:20px;margin:0;color:#334155">${featureList}</ul>
          </div>

          <div style="background:#f0f4ff;border-left:4px solid #6366f1;padding:16px;margin:20px 0;border-radius:4px">
            <p style="margin:0;color:#4f46e5;font-weight:600">💡 Pro Tip:</p>
            <p style="margin:8px 0 0 0;color:#475569">You get <strong>20 AI calls per day</strong> across all premium features. Use them wisely to unlock maximum insights!</p>
          </div>

          <div style="text-align:center;margin:30px 0">
            <a href="http://localhost:5000/pages/dashboard.html" style="background:#6366f1;color:white;padding:12px 32px;text-decoration:none;border-radius:6px;font-weight:600;display:inline-block">
              Start Exploring →
            </a>
          </div>

          <p style="color:#64748b;font-size:0.9rem;line-height:1.6">
            Have questions? Check out our help center or reply to this email. We're here to help!
          </p>

          <hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0">
          <p style="color:#94a3b8;font-size:0.85rem;text-align:center;margin:0">
            © 2024 Artha Sarvyan. All rights reserved.<br>
            <a href="#" style="color:#6366f1;text-decoration:none">Privacy Policy</a> | 
            <a href="#" style="color:#6366f1;text-decoration:none">Terms of Service</a>
          </p>
        </div>
      `
    });
  } catch (err) {
    console.error('[sendPlusPlanWelcomeEmail]', err.message);
  }
};

// ── Fraud Alert Email ─────────────────────────────────────────────
exports.sendFraudAlert = async (userId, txnData) => {
  try {
    const user = await getUserEmail(userId);
    if (!user) return;

    const travelWarning = txnData.impossible_travel
      ? `<div style="background:#fef2f2;border:2px solid #ef4444;border-radius:8px;padding:16px;margin:16px 0">
           <strong style="color:#ef4444">🚨 IMPOSSIBLE TRAVEL DETECTED</strong><br>
           Two transactions occurred at locations more than 5km apart within 4 minutes — this is physically impossible and strongly indicates card cloning or account compromise.
         </div>`
      : '';

    await transporter.sendMail({
      from: process.env.EMAIL_USER,
      to: user.email,
      subject: `🚨 Artha Sarvyan Fraud Alert — High Risk Transaction Detected`,
      html: `
        <div style="font-family:sans-serif;max-width:600px;margin:auto;background:#1e293b;padding:30px;border-radius:12px;color:#e2e8f0">
          <h2 style="color:#ef4444">🚨 High Risk Transaction Detected</h2>
          <p>Hi ${user.full_name},</p>
          <p>Artha Sarvyan's fraud detection system has flagged a recent transaction as <strong style="color:#ef4444">HIGH RISK</strong>.</p>
          ${travelWarning}
          <div style="background:#0f172a;border-radius:8px;padding:16px;margin:16px 0">
            <div style="color:#94a3b8;font-size:0.85rem">Transaction Details</div>
            <div style="margin-top:8px"><strong>Amount:</strong> ₹${parseFloat(txnData.amount).toLocaleString('en-IN')}</div>
            <div><strong>Category:</strong> ${txnData.category}</div>
            <div><strong>Description:</strong> ${txnData.decoded}</div>
            <div><strong>Fraud Score:</strong> <span style="color:#ef4444">${txnData.score}/100</span></div>
            ${txnData.order_id ? `<div><strong>Order ID:</strong> <span style="font-family:monospace;font-size:0.85rem">${txnData.order_id}</span></div>` : ''}
          </div>
          <div style="background:#0f172a;border-radius:8px;padding:16px;margin:16px 0">
            <div style="color:#94a3b8;font-size:0.85rem">Flags Detected</div>
            <ul style="margin-top:8px;padding-left:20px">
              ${txnData.flags.map(f => `<li style="margin:4px 0;color:#fca5a5">${f}</li>`).join('')}
            </ul>
          </div>
          <p><strong>If this was you:</strong> No action needed.</p>
          <p><strong>If this was NOT you:</strong> Contact your bank immediately and report at <a href="https://cybercrime.gov.in" style="color:#6366f1">cybercrime.gov.in</a> or call <strong>1930</strong>.</p>
          <p style="color:#64748b;font-size:0.8rem;margin-top:20px">— Artha Sarvyan Fraud Protection Team</p>
        </div>
      `
    });
  } catch (err) {
    console.error('[sendFraudAlert]', err.message);
  }
};

// ── Overusage caution email (plus + pro only) ─────────────────────
exports.sendOverusageCautionEmail = async (email, fullName, plan, totalSpent, monthlyIncome, pct) => {
  const isProPlan = plan === 'pro';
  const aiSuggestion = isProPlan
    ? '<p><strong>Your AI assistant has identified the following cuts:</strong><br>Check your Artha Sarvyan dashboard for personalized recommendations.</p>'
    : '<p>Upgrade to Pro to get AI-powered spending cut suggestions.</p>';

  try {
    await transporter.sendMail({
      from: process.env.EMAIL_USER,
      to: email,
      subject: `⚠️ Artha Sarvyan Alert — You've used ${pct}% of your monthly budget`,
      html: `
        <div style="font-family:sans-serif;max-width:600px;margin:auto">
          <h2 style="color:#ef4444">⚠️ Budget Overusage Warning</h2>
          <p>Hi ${fullName},</p>
          <p>You've spent <strong>₹${totalSpent.toLocaleString('en-IN')}</strong> this month — 
             that's <strong>${pct}%</strong> of your ₹${monthlyIncome.toLocaleString('en-IN')} monthly income.</p>
          <div style="background:#fef2f2;border:1px solid #fca5a5;border-radius:8px;padding:16px;margin:16px 0">
            <strong>Remaining budget: ₹${(monthlyIncome - totalSpent).toLocaleString('en-IN')}</strong>
          </div>
          ${aiSuggestion}
          <p>Visit your <a href="${process.env.APP_URL || 'http://localhost:5000'}/pages/transactions.html">Transactions page</a> to review your spending.</p>
          <p style="color:#94a3b8;font-size:0.8rem">— Artha Sarvyan Team</p>
        </div>
      `
    });
  } catch (err) {
    console.error('[sendOverusageCautionEmail]', err.message);
  }
};
// ── Legacy System Emails ─────────────────────────────────────────────────────
exports.sendHeirAccessRequestNotification = async (ownerEmail, ownerName, requesterName, relationship) => {
  try {
    await transporter.sendMail({
      from: process.env.EMAIL_USER,
      to: ownerEmail,
      subject: 'Artha Sarvyan — Someone requested access to your Legacy Vault',
      html: `<div style="font-family:sans-serif;max-width:600px;margin:auto;padding:24px">
        <h2 style="color:#6366f1">Legacy Vault Access Request</h2>
        <p>Hi ${ownerName},</p>
        <p><strong>${requesterName}</strong> (${relationship}) has submitted a request to access your Financial Legacy Vault.</p>
        <p>They have uploaded supporting documents. An admin will verify before any data is released.</p>
        <p style="color:#94a3b8;font-size:0.8rem">— Artha Sarvyan Legacy Protection Team</p>
      </div>`
    });
  } catch (err) { console.error('[sendHeirAccessRequestNotification]', err.message); }
};
exports.sendHeirRequestApprovedNotification = async (nomineeEmail, nomineeName, requestId) => {
  const appUrl    = process.env.APP_URL || 'http://localhost:5000';
  const accessUrl = `${appUrl}/pages/heir-access.html?request_id=${requestId}`;
  try {
    await transporter.sendMail({
      from: process.env.EMAIL_USER,
      to: nomineeEmail,
      subject: 'Artha Sarvyan — Your Legacy Access Request Has Been Approved ✅',
      html: `
        <div style="font-family:sans-serif;max-width:600px;margin:auto;background:#f8fafc;padding:0;border-radius:12px;overflow:hidden">
          <!-- Header -->
          <div style="background:linear-gradient(135deg,#10b981,#059669);padding:28px 24px;text-align:center">
            <div style="font-size:2.5rem;margin-bottom:8px">✅</div>
            <h1 style="color:white;margin:0;font-size:1.4rem;font-weight:800">Access Request Approved</h1>
            <p style="color:rgba(255,255,255,0.85);margin:8px 0 0;font-size:0.9rem">Artha Sarvyan Digital Financial Legacy System</p>
          </div>

          <!-- Body -->
          <div style="padding:28px 24px">
            <p style="color:#1e293b;font-size:1rem">Hi <strong>${nomineeName}</strong>,</p>

            <p style="color:#475569;line-height:1.6">
              Your legacy access request has been <strong style="color:#10b981">approved</strong> after document verification by our admin team.
              You can now access the asset summary of the account holder.
            </p>

            <!-- Request ID box -->
            <div style="background:#f0fdf4;border:1px solid #86efac;border-radius:10px;padding:16px;margin:20px 0;text-align:center">
              <p style="margin:0 0 6px;color:#166534;font-size:0.85rem;font-weight:600">YOUR REQUEST ID</p>
              <div style="font-size:2rem;font-weight:800;color:#6366f1;letter-spacing:0.1rem">${requestId}</div>
              <p style="margin:6px 0 0;color:#64748b;font-size:0.8rem">Keep this ID safe — you'll need it to access the portal</p>
            </div>

            <!-- Steps -->
            <h3 style="color:#1e293b;font-size:1rem;margin:20px 0 12px">Next steps:</h3>
            <ol style="color:#475569;line-height:2;padding-left:20px;margin:0 0 24px">
              <li>Click the button below to open the <strong>Heir Access Portal</strong></li>
              <li>Enter your Request ID: <strong style="color:#6366f1">${requestId}</strong></li>
              <li>Enter the <strong>OTP</strong> sent to this email address</li>
              <li>View the masked asset summary of the account holder</li>
            </ol>

            <!-- CTA Button -->
            <div style="text-align:center;margin:28px 0">
              <a href="${accessUrl}"
                 style="background:linear-gradient(135deg,#6366f1,#4f46e5);color:white;
                        padding:16px 40px;text-decoration:none;border-radius:8px;
                        font-weight:700;font-size:1rem;display:inline-block;
                        box-shadow:0 4px 14px rgba(99,102,241,0.4)">
                🔓 Access Heir Portal →
              </a>
            </div>

            <p style="color:#64748b;font-size:0.82rem;text-align:center;margin-bottom:0">
              Or copy this link:<br>
              <a href="${accessUrl}" style="color:#6366f1;word-break:break-all">${accessUrl}</a>
            </p>
          </div>

          <!-- Security Note -->
          <div style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:16px 24px">
            <p style="margin:0;color:#64748b;font-size:0.82rem;line-height:1.6">
              🔒 <strong>Security Note:</strong> An OTP will be required to verify your identity before any data is shown.
              All sensitive financial data is masked for your protection.
            </p>
          </div>

          <div style="background:#f1f5f9;padding:14px 24px;text-align:center;border-top:1px solid #e2e8f0">
            <p style="margin:0;color:#94a3b8;font-size:0.8rem">— Artha Sarvyan Legacy Protection Team</p>
          </div>
        </div>`
    });
  } catch (err) { console.error('[sendHeirRequestApprovedNotification]', err.message); }
};
exports.sendOtpToNominee = async (nomineeEmail, nomineeName, otp) => {
  try {
    await transporter.sendMail({
      from: process.env.EMAIL_USER,
      to: nomineeEmail,
      subject: 'Artha Sarvyan — Your One-Time Verification Code',
      html: `<div style="font-family:sans-serif;max-width:600px;margin:auto;padding:24px">
        <h2 style="color:#6366f1">Identity Verification</h2>
        <p>Hi ${nomineeName},</p>
        <p>Use the code below to verify your identity before accessing the Legacy Vault data.</p>
        <div style="text-align:center;margin:24px 0">
          <div style="font-size:2.5rem;font-weight:800;letter-spacing:0.5rem;color:#6366f1;border:2px solid #6366f1;border-radius:8px;padding:16px;display:inline-block">${otp}</div>
        </div>
        <p style="text-align:center;color:#64748b">This code expires in <strong>15 minutes</strong>. Do not share it.</p>
        <p style="color:#94a3b8;font-size:0.8rem">— Artha Sarvyan Legacy Protection Team</p>
      </div>`
    });
  } catch (err) { console.error('[sendOtpToNominee]', err.message); }
};
exports.sendDeadManSwitchWarning = async (userEmail, userName, daysInactive, checkinUrl, intervalDays) => {
  try {
    const interval = intervalDays || 30;
    const daysLeft = Math.max(1, interval - daysInactive);
    await transporter.sendMail({
      from: process.env.EMAIL_USER,
      to: userEmail,
      subject: `⚠️ Artha Sarvyan — Action Required: Check in within ${daysLeft} day(s)`,
      html: `
        <div style="font-family:sans-serif;max-width:600px;margin:auto;background:#f8fafc;padding:0;border-radius:12px;overflow:hidden">
          <div style="background:linear-gradient(135deg,#f59e0b,#d97706);padding:28px 24px;text-align:center">
            <div style="font-size:2.5rem;margin-bottom:8px">⚠️</div>
            <h1 style="color:white;margin:0;font-size:1.4rem;font-weight:800">Legacy Vault Check-In Required</h1>
          </div>
          <div style="padding:28px 24px">
            <p style="color:#1e293b;font-size:1rem">Hi <strong>${userName}</strong>,</p>
            <p style="color:#475569;line-height:1.6">
              You have not checked in to Artha Sarvyan for <strong style="color:#dc2626">${daysInactive} days</strong>.
              Your Legacy Vault has a Dead-Man Switch enabled.
            </p>
            <div style="background:#fffbeb;border:1px solid #fcd34d;border-radius:10px;padding:16px;margin:20px 0">
              <p style="margin:0;color:#92400e;font-weight:600">
                🚨 If you do not check in within <strong>${daysLeft} more day(s)</strong>,
                your nominees will be automatically notified and the heir access workflow will be triggered.
              </p>
            </div>
            <div style="text-align:center;margin:28px 0">
              <a href="${checkinUrl}"
                 style="background:#6366f1;color:white;padding:14px 36px;text-decoration:none;
                        border-radius:8px;font-weight:700;font-size:1rem;display:inline-block;
                        box-shadow:0 4px 14px rgba(99,102,241,0.4)">
                ✅ I'm Active — Check In Now
              </a>
            </div>
            <p style="color:#64748b;font-size:0.85rem;line-height:1.6">
              If you no longer want the Dead-Man Switch, you can disable it from your
              <a href="${checkinUrl}" style="color:#6366f1">Legacy Vault settings</a>.
            </p>
          </div>
          <div style="background:#f1f5f9;padding:16px 24px;text-align:center;border-top:1px solid #e2e8f0">
            <p style="margin:0;color:#94a3b8;font-size:0.8rem">— Artha Sarvyan Legacy Protection Team</p>
          </div>
        </div>`
    });
  } catch (err) { console.error('[sendDeadManSwitchWarning]', err.message); }
};

exports.sendDeadManSwitchTriggered = async (nomineeEmail, nomineeName, ownerName, ownerEmail, daysInactive) => {
  const appUrl    = process.env.APP_URL || 'http://localhost:5000';
  // Pre-fill the owner email in the heir access portal URL
  const portalUrl = `${appUrl}/pages/heir-access.html?email=${encodeURIComponent(ownerEmail || '')}`;
  const days      = daysInactive || 'several';

  try {
    await transporter.sendMail({
      from: process.env.EMAIL_USER,
      to: nomineeEmail,
      subject: `🔔 Artha Sarvyan — ${ownerName}'s Legacy Vault has triggered an inactivity alert`,
      html: `
        <div style="font-family:sans-serif;max-width:600px;margin:auto;background:#f8fafc;padding:0;border-radius:12px;overflow:hidden">
          <!-- Header -->
          <div style="background:linear-gradient(135deg,#6366f1,#4f46e5);padding:28px 24px;text-align:center">
            <div style="font-size:2.5rem;margin-bottom:8px">🔐</div>
            <h1 style="color:white;margin:0;font-size:1.4rem;font-weight:800">Legacy Vault Alert</h1>
            <p style="color:rgba(255,255,255,0.8);margin:8px 0 0;font-size:0.9rem">Artha Sarvyan Digital Financial Legacy System</p>
          </div>

          <!-- Body -->
          <div style="padding:28px 24px">
            <p style="color:#1e293b;font-size:1rem">Hi <strong>${nomineeName}</strong>,</p>

            <p style="color:#475569;line-height:1.6">
              The Artha Sarvyan Legacy Vault belonging to <strong style="color:#1e293b">${ownerName}</strong>
              has triggered an <strong style="color:#dc2626">inactivity alert</strong>.
            </p>

            <!-- Alert Box -->
            <div style="background:#fef2f2;border:1px solid #fca5a5;border-radius:10px;padding:16px;margin:20px 0">
              <p style="margin:0;color:#991b1b;font-weight:600;font-size:0.95rem">
                🚨 ${ownerName} has not been active for <strong>${days} days</strong>.
                You have been listed as a nominee for their financial assets.
              </p>
            </div>

            <!-- What to do -->
            <h3 style="color:#1e293b;font-size:1rem;margin:20px 0 12px">What you need to do:</h3>
            <ol style="color:#475569;line-height:2;padding-left:20px;margin:0 0 20px">
              <li>Click the button below to open the <strong>Heir Access Portal</strong></li>
              <li>Fill in your details and upload the <strong>Death Certificate</strong> + <strong>ID Proof</strong></li>
              <li>An admin will verify your documents</li>
              <li>You will receive an <strong>OTP by email</strong> to access the asset data</li>
            </ol>

            <!-- CTA Button -->
            <div style="text-align:center;margin:28px 0">
              <a href="${portalUrl}"
                 style="background:linear-gradient(135deg,#6366f1,#4f46e5);color:white;
                        padding:16px 40px;text-decoration:none;border-radius:8px;
                        font-weight:700;font-size:1rem;display:inline-block;
                        box-shadow:0 4px 14px rgba(99,102,241,0.4)">
                👉 Request Access to Assets
              </a>
            </div>

            <p style="color:#64748b;font-size:0.82rem;text-align:center;margin-bottom:0">
              Or copy this link:<br>
              <a href="${portalUrl}" style="color:#6366f1;word-break:break-all">${portalUrl}</a>
            </p>
          </div>

          <!-- Security Note -->
          <div style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:16px 24px">
            <p style="margin:0;color:#64748b;font-size:0.82rem;line-height:1.6">
              🔒 <strong>Security Note:</strong> No login is required to submit an access request.
              All requests are verified by an admin before any data is released.
              Sensitive financial data is always masked.
            </p>
          </div>

          <div style="background:#f1f5f9;padding:14px 24px;text-align:center;border-top:1px solid #e2e8f0">
            <p style="margin:0;color:#94a3b8;font-size:0.8rem">— Artha Sarvyan Legacy Protection Team</p>
          </div>
        </div>`
    });
  } catch (err) { console.error('[sendDeadManSwitchTriggered]', err.message); }
};
