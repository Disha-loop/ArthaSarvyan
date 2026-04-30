/**
 * memoryService.js
 * Three-layer long-term memory for FinBot and LoanBot.
 *
 * Layer 1 — Persistent facts   : goals, preferences, recurring concerns stated by user
 * Layer 2 — Topic affinity      : which topics the user asks about most (auto-tracked)
 * Layer 3 — Session summaries   : compact AI-generated summary saved after each session
 *
 * DB table: user_memory
 *   id, user_id, memory_type (fact|topic|summary), key, value, source (finbot|loanbot|both),
 *   confidence (0-1), created_at, updated_at
 */

const db = require('../config/db');
const Groq = require('groq-sdk');

// ── Ensure table exists ──────────────────────────────────────────────────────
const ensureTable = async () => {
  await db.query(`
    CREATE TABLE IF NOT EXISTS user_memory (
      id            INT AUTO_INCREMENT PRIMARY KEY,
      user_id       INT NOT NULL,
      memory_type   ENUM('fact','topic','summary') NOT NULL,
      mem_key       VARCHAR(120) NOT NULL,
      mem_value     TEXT NOT NULL,
      source        ENUM('finbot','loanbot','both') DEFAULT 'both',
      confidence    FLOAT DEFAULT 1.0,
      created_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at    DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_user_type (user_id, memory_type),
      INDEX idx_user_key  (user_id, mem_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
};

// ── Read all memory for a user ───────────────────────────────────────────────
const getMemory = async (userId) => {
  await ensureTable();
  const [rows] = await db.query(
    `SELECT memory_type, mem_key, mem_value, source, confidence, updated_at
     FROM user_memory WHERE user_id=? ORDER BY updated_at DESC`,
    [userId]
  );

  const facts    = rows.filter(r => r.memory_type === 'fact');
  const topics   = rows.filter(r => r.memory_type === 'topic');
  const summaries = rows.filter(r => r.memory_type === 'summary')
                        .slice(0, 5); // last 5 session summaries

  return { facts, topics, summaries };
};

// ── Upsert a single memory entry ─────────────────────────────────────────────
const upsertMemory = async (userId, type, key, value, source = 'both', confidence = 1.0) => {
  await ensureTable();
  await db.query(
    `INSERT INTO user_memory (user_id, memory_type, mem_key, mem_value, source, confidence)
     VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE mem_value=VALUES(mem_value), confidence=VALUES(confidence), updated_at=NOW()`,
    [userId, type, key, value, source, confidence]
  );
};

// ── Build memory context string to inject into prompts ───────────────────────
const buildMemoryContext = async (userId) => {
  const { facts, topics, summaries } = await getMemory(userId);

  let ctx = '';

  if (facts.length) {
    ctx += '\nUSER MEMORY — KNOWN FACTS & PREFERENCES:\n';
    facts.forEach(f => {
      ctx += `- ${f.mem_key}: ${f.mem_value}\n`;
    });
  }

  if (topics.length) {
    ctx += '\nUSER INTEREST PATTERNS (topics asked about most):\n';
    const sorted = [...topics].sort((a, b) => parseFloat(b.mem_value) - parseFloat(a.mem_value));
    sorted.slice(0, 5).forEach(t => {
      ctx += `- ${t.mem_key}: asked ${t.mem_value} times\n`;
    });
  }

  if (summaries.length) {
    ctx += '\nPREVIOUS SESSION SUMMARIES (most recent first):\n';
    summaries.forEach(s => {
      const date = new Date(s.updated_at).toLocaleDateString('en-IN');
      ctx += `[${date}] ${s.mem_value}\n`;
    });
  }

  return ctx;
};

// ── Track topic affinity ──────────────────────────────────────────────────────
const TOPIC_KEYWORDS = {
  'home loan':        ['home loan', 'house loan', 'property loan', 'housing loan'],
  'personal loan':    ['personal loan', 'pl loan'],
  'car loan':         ['car loan', 'vehicle loan', 'auto loan'],
  'SIP':              ['sip', 'systematic investment', 'mutual fund sip'],
  'mutual funds':     ['mutual fund', 'mf ', 'elss', 'index fund'],
  'stocks':           ['stock', 'share', 'equity', 'nse', 'bse', 'sensex', 'nifty'],
  'overspending':     ['overspend', 'spending too much', 'expenses high', 'budget'],
  'savings':          ['save', 'saving', 'savings goal'],
  'insurance':        ['insurance', 'term plan', 'health cover', 'policy'],
  'tax':              ['tax', 'itr', '80c', 'tax saving'],
  'emergency fund':   ['emergency fund', 'emergency money', 'contingency'],
  'retirement':       ['retirement', 'pension', 'nps', 'ppf'],
};

const trackTopics = async (userId, message, source) => {
  const lower = message.toLowerCase();
  for (const [topic, keywords] of Object.entries(TOPIC_KEYWORDS)) {
    if (keywords.some(kw => lower.includes(kw))) {
      // Get current count
      const [rows] = await db.query(
        `SELECT mem_value FROM user_memory WHERE user_id=? AND memory_type='topic' AND mem_key=?`,
        [userId, topic]
      );
      const current = rows.length ? parseInt(rows[0].mem_value) : 0;
      await upsertMemory(userId, 'topic', topic, String(current + 1), source);
    }
  }
};

// ── Extract facts from a message using AI ────────────────────────────────────
const extractFacts = async (userId, message, source) => {
  if (!process.env.GROQ_API_KEY) return;

  // Only run fact extraction if message is substantial
  if (message.length < 20) return;

  const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

  try {
    const response = await groq.chat.completions.create({
      model: 'llama-3.1-8b-instant',
      messages: [
        {
          role: 'system',
          content: `You extract persistent user facts from financial chat messages. 
Return ONLY a JSON array of facts found, or empty array [] if none.
Each fact: {"key": "short_label", "value": "what user said", "confidence": 0.0-1.0}

Extract ONLY these types of facts:
- Financial goals: saving for X, planning to buy X
- Preferences: prefers brief answers, wants aggressive advice
- Stated concerns: worried about X, stressed about Y
- Life events: getting married, having a baby, changing jobs
- Specific targets: wants to save ₹X by date Y

Do NOT extract: current financial numbers (those come from DB), generic questions, one-time queries.
Examples of valid facts:
{"key": "goal_house", "value": "saving for a house in 3 years", "confidence": 0.9}
{"key": "preference_brief", "value": "prefers brief answers", "confidence": 0.8}
{"key": "concern_overspending", "value": "worried about overspending on food", "confidence": 0.85}`
        },
        { role: 'user', content: `Extract facts from: "${message}"` }
      ],
      max_tokens: 300,
      temperature: 0.1,
      response_format: { type: 'json_object' }
    });

    const content = response.choices[0].message.content.trim();
    let parsed;
    try {
      parsed = JSON.parse(content);
    } catch { return; }

    // Handle both {facts: [...]} and [...] responses
    const facts = Array.isArray(parsed) ? parsed : (parsed.facts || []);

    for (const fact of facts) {
      if (fact.key && fact.value && fact.confidence >= 0.7) {
        await upsertMemory(userId, 'fact', fact.key, fact.value, source, fact.confidence);
      }
    }
  } catch (e) {
    // Non-critical — silently skip if fact extraction fails
    console.log('[Memory] Fact extraction skipped:', e.message);
  }
};

// ── Generate and save session summary ────────────────────────────────────────
const summarizeSession = async (userId, sessionId, source) => {
  if (!process.env.GROQ_API_KEY) return;

  try {
    // Get all messages from this session
    const [messages] = await db.query(
      `SELECT role, message FROM chatbot_history
       WHERE user_id=? AND session_id=? ORDER BY created_at ASC LIMIT 30`,
      [userId, sessionId]
    );

    if (messages.length < 4) return; // Too short to summarize

    const conversation = messages
      .map(m => `${m.role === 'user' ? 'User' : 'Bot'}: ${m.message}`)
      .join('\n');

    const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
    const response = await groq.chat.completions.create({
      model: 'llama-3.1-8b-instant',
      messages: [
        {
          role: 'system',
          content: `Summarize this financial chat session in 1-2 sentences. 
Focus on: what the user was trying to achieve, key decisions made, important concerns raised.
Be specific with ₹ amounts if mentioned. Keep it under 100 words.`
        },
        { role: 'user', content: conversation }
      ],
      max_tokens: 150,
      temperature: 0.3
    });

    const summary = response.choices[0].message.content.trim();
    const summaryKey = `session_${sessionId}`;
    await upsertMemory(userId, 'summary', summaryKey, summary, source);

    console.log(`[Memory] Session ${sessionId} summarized for user ${userId}`);
  } catch (e) {
    console.log('[Memory] Session summary skipped:', e.message);
  }
};

module.exports = {
  getMemory,
  upsertMemory,
  buildMemoryContext,
  trackTopics,
  extractFacts,
  summarizeSession,
  ensureTable
};
