# Design Document: FinBot & LoanBot Long-Term Memory

## Overview

This feature adds a persistent memory layer to FinBot and LoanBot, enabling cross-session continuity, automatic session summarization, smart context injection, topic affinity tracking, adaptive response style, and intelligent model routing. The design is additive — it wraps around the existing `chatbotController.js` and `loanController.js` without rewriting them.

The core idea: after each message, a lightweight background pipeline extracts facts/goals/preferences, tracks topic engagement, and enriches the next system prompt with what the bot already knows about the user.

---

## Architecture

```mermaid
flowchart TD
    User -->|POST /api/chatbot/message| CC[chatbotController.js]
    User -->|POST /api/loans/chat| LC[loanController.js]

    CC --> CI[ContextInjector]
    LC --> CI

    CI --> MS[MemoryService]
    CI --> SS[SessionSummaryStore]
    CI --> TA[TopicAffinityStore]

    CC --> MR[ModelRouter]
    LC --> MR

    MR -->|Fast: llama-3.1-8b-instant| Groq
    MR -->|Reasoning: llama-3.3-70b-versatile| Groq

    CC --> ME[MemoryExtractor]
    LC --> ME
    ME --> MS

    CC --> SumJob[SummarizationJob]
    LC --> SumJob
    SumJob --> SS
    SumJob --> ME

    User -->|GET/DELETE /api/memory| MemAPI[memoryController.js]
    MemAPI --> MS
    MemAPI --> SS
```

**Key design decisions:**
- Memory extraction and topic tracking run **after** the chat response is sent (fire-and-forget), so they never add latency to the user-facing response.
- Session summarization runs as a **background job** triggered by inactivity detection, not inline with the request.
- The `ContextInjector` is a pure function that takes user ID + bot type and returns enriched prompt sections — easy to test and easy to swap out.
- Model routing is a **synchronous keyword heuristic** — no extra LLM call, no latency.

---

## Components and Interfaces

### 1. MemoryService (`services/memoryService.js`)

Central read/write interface for the `user_memory` table.

```js
// Write
memoryService.upsertEntry({ userId, botType, memoryType, content, confidenceScore, sourceSessionId })
memoryService.softDelete(memoryId, userId)
memoryService.softDeleteAll(userId)

// Read
memoryService.getActiveEntries(userId, botType)          // returns all active entries
memoryService.getTopEntries(userId, botType, limit = 5)  // ranked by composite score
```

Upsert logic: match on `(user_id, bot_type, content_hash)` where `content_hash = SHA1(LOWER(TRIM(content)))`. On match, update `confidence_score` and `updated_at`. On insert, if count would exceed 50, delete the row with the lowest `confidence_score` first.

### 2. MemoryExtractor (`services/memoryExtractor.js`)

Calls the Fast_Model with a structured extraction prompt. Returns up to 3 `MemoryEntry` objects per message.

```js
// Returns: [{ memory_type, content, confidence_score }] or []
memoryExtractor.extract(userMessage, userId, botType, sessionId)
```

Extraction prompt template (sent to `llama-3.1-8b-instant`):
```
Extract financial facts, goals, or preferences from this message.
Return ONLY valid JSON array, max 3 items:
[{"memory_type":"goal|fact|preference","content":"...","confidence_score":0.9}]
If nothing to extract, return [].
Message: "{userMessage}"
```

### 3. SessionSummarizer (`services/sessionSummarizer.js`)

Triggered by the inactivity job. Checks if a session qualifies (≥6 message pairs, ≥30 min inactive), generates a summary, persists it, then triggers memory extraction on the summary text.

```js
sessionSummarizer.summarizeIfEligible(sessionId, userId, botType)
sessionSummarizer.getRecentSummaries(userId, botType, limit = 3)
```

### 4. ContextInjector (`services/contextInjector.js`)

Assembles the memory sections to append to any system prompt. Returns a string (empty string if nothing to inject).

```js
// Returns a string to append to the system prompt
contextInjector.buildMemoryBlock(userId, botType)
```

Output format:
```
LONG-TERM MEMORY (what I know about you):
- [goal] Save for house purchase in 3 years
- [preference] Prefers brief bullet-point responses
- [fact] Self-employed, no fixed salary

RECENT SESSION SUMMARIES:
- [2024-01-15] Discussed SIP vs lump sum for ₹50k. Decided on monthly SIP of ₹10k in index funds.

USER INTERESTS: investments, loans, tax
RESPONSE STYLE: Brief bullet points preferred
```

Total injected block is capped at 600 tokens. If the block would exceed this, entries are truncated starting from the lowest-ranked memory entries.

### 5. ModelRouter (`services/modelRouter.js`)

Pure synchronous function — no async, no LLM calls.

```js
// Returns: { model, maxTokens, temperature }
modelRouter.route(message, botType)
```

Complexity keywords that trigger the Reasoning_Model:
```js
const COMPLEX_KEYWORDS = [
  'compare', 'vs', 'versus', 'which is better', 'should i',
  'retirement', 'plan for', 'optimize', 'tax saving', 'multiple',
  'across', 'portfolio', 'rebalance', 'projection', 'forecast',
  '3 options', '4 options', 'all options', 'best strategy'
];
```

If 2+ keywords match, route to Reasoning_Model. Otherwise Fast_Model.

### 6. TopicTracker (`services/topicTracker.js`)

Classifies a message into topics and upserts engagement counts.

```js
topicTracker.track(message, userId, botType)  // fire-and-forget
topicTracker.getTopTopics(userId, botType, limit = 3)
```

Topic classification uses a keyword map (no LLM call):
```js
const TOPIC_KEYWORDS = {
  investments: ['invest', 'sip', 'mutual fund', 'stock', 'portfolio', 'nifty', 'sensex'],
  loans:       ['loan', 'emi', 'borrow', 'interest rate', 'loanbot', 'mortgage'],
  insurance:   ['insurance', 'policy', 'cover', 'premium', 'claim'],
  budgeting:   ['budget', 'spend', 'expense', 'overspend', 'category'],
  savings:     ['save', 'saving', 'fd', 'rd', 'ppf', 'emergency fund'],
  tax:         ['tax', 'itr', 'deduction', '80c', 'elss', 'tds'],
  subscriptions: ['subscription', 'netflix', 'spotify', 'debit'],
  rewards:     ['reward', 'cashback', 'points', 'redeem'],
  general:     []  // fallback
};
```

### 7. MemoryController (`controllers/memoryController.js`)

Thin HTTP layer over MemoryService and SessionSummarizer.

```
GET    /api/memory              → list active entries grouped by bot_type + memory_type
DELETE /api/memory/:id          → soft-delete one entry
DELETE /api/memory/all          → soft-delete all entries for user
GET    /api/memory/summaries    → 10 most recent session summaries
```

### 8. SummarizationJob (`jobs/summarizationJob.js`)

Runs every 5 minutes via the existing `jobs/index.js` scheduler. Queries for sessions that are eligible for summarization and calls `sessionSummarizer.summarizeIfEligible` for each.

---

## Data Models

### Table: `user_memory`

```sql
CREATE TABLE user_memory (
  id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id          INT UNSIGNED NOT NULL,
  bot_type         ENUM('finbot', 'loanbot') NOT NULL,
  memory_type      ENUM('fact', 'preference', 'goal') NOT NULL,
  content          TEXT NOT NULL,
  content_hash     CHAR(40) NOT NULL,           -- SHA1 of LOWER(TRIM(content))
  confidence_score DECIMAL(3,2) NOT NULL DEFAULT 0.80,
  source_session_id VARCHAR(100),
  is_deleted       TINYINT(1) NOT NULL DEFAULT 0,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  UNIQUE KEY uq_user_bot_hash (user_id, bot_type, content_hash),
  INDEX idx_user_bot_active (user_id, bot_type, is_deleted),
  INDEX idx_confidence (user_id, bot_type, confidence_score)
);
```

### Table: `session_summaries`

```sql
CREATE TABLE session_summaries (
  id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id       INT UNSIGNED NOT NULL,
  session_id    VARCHAR(100) NOT NULL,
  bot_type      ENUM('finbot', 'loanbot') NOT NULL,
  summary_text  TEXT NOT NULL,
  key_topics    JSON,                            -- ["investments", "loans"]
  decisions_made JSON,                           -- ["Decided on SIP of ₹10k"]
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

  UNIQUE KEY uq_session (session_id),
  INDEX idx_user_bot_recent (user_id, bot_type, created_at DESC)
);
```

### Table: `user_topic_affinity`

```sql
CREATE TABLE user_topic_affinity (
  id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id          INT UNSIGNED NOT NULL,
  bot_type         ENUM('finbot', 'loanbot') NOT NULL,
  topic            ENUM('investments','loans','insurance','budgeting','savings','tax','subscriptions','rewards','general') NOT NULL,
  engagement_count INT UNSIGNED NOT NULL DEFAULT 0,
  last_engaged_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

  UNIQUE KEY uq_user_bot_topic (user_id, bot_type, topic),
  INDEX idx_user_bot_count (user_id, bot_type, engagement_count DESC)
);
```

### Composite Score Formula (ContextInjector ranking)

```
score = confidence_score * recency_weight
recency_weight = 1.5  if updated_at >= NOW() - INTERVAL 30 DAY
               = 1.0  otherwise
```

---

## Integration with Existing Controllers

### chatbotController.js changes

```js
// In sendMessage(), before building systemPrompt:
const memoryBlock = await contextInjector.buildMemoryBlock(req.user.id, 'finbot');
const { model, maxTokens, temperature } = modelRouter.route(message, 'finbot');

// Append memoryBlock to the end of the existing systemPrompt string
const enrichedPrompt = systemPrompt + (memoryBlock ? '\n\n' + memoryBlock : '');

// Replace hardcoded model params in askGemini call:
const reply = await askGroq(enrichedPrompt, finalMessage, contextHistory, { model, maxTokens, temperature });

// After sending response (fire-and-forget):
setImmediate(() => {
  memoryExtractor.extract(message, req.user.id, 'finbot', sid).catch(console.error);
  topicTracker.track(message, req.user.id, 'finbot').catch(console.error);
});
```

### loanController.js changes

Same pattern in the `chat` export — append memory block to `systemPrompt`, use `modelRouter.route`, fire-and-forget extraction and tracking after response.

### aiService.js changes

Add a new `askGroq` export that accepts model/maxTokens/temperature as options, keeping `askGemini` as a backward-compatible alias:

```js
exports.askGroq = async (systemPrompt, userMessage, history = [], options = {}) => {
  const {
    model = 'llama-3.1-8b-instant',
    maxTokens = 1024,
    temperature = 0.7
  } = options;
  // ... same Groq call as askGemini but with dynamic params
};

exports.askGemini = (systemPrompt, userMessage, history) =>
  exports.askGroq(systemPrompt, userMessage, history);  // backward compat
```

---

## API Contracts

### GET /api/memory

**Auth:** Required (JWT)

**Response 200:**
```json
{
  "finbot": {
    "goal": [
      { "id": 1, "content": "Buy a house in 3 years", "confidence_score": 0.9, "updated_at": "2024-01-15T10:00:00Z" }
    ],
    "preference": [
      { "id": 2, "content": "Prefers brief bullet-point responses", "confidence_score": 0.85, "updated_at": "2024-01-14T09:00:00Z" }
    ],
    "fact": []
  },
  "loanbot": {
    "goal": [],
    "preference": [],
    "fact": [
      { "id": 3, "content": "Has an existing home loan", "confidence_score": 0.8, "updated_at": "2024-01-13T08:00:00Z" }
    ]
  }
}
```

### DELETE /api/memory/:id

**Auth:** Required

**Response 200:** `{ "deleted": true }`
**Response 403:** `{ "error": "Forbidden" }` (entry belongs to another user)
**Response 404:** `{ "error": "Not found" }`

### DELETE /api/memory/all

**Auth:** Required

**Response 200:** `{ "deleted": true, "count": 12 }`

### GET /api/memory/summaries

**Auth:** Required

**Response 200:**
```json
[
  {
    "id": 1,
    "session_id": "session_1705312800000",
    "bot_type": "finbot",
    "summary_text": "User asked about SIP vs lump sum for ₹50k. Decided on monthly SIP of ₹10k in index funds given moderate risk profile.",
    "key_topics": ["investments", "savings"],
    "decisions_made": ["Monthly SIP of ₹10k in index funds"],
    "created_at": "2024-01-15T10:30:00Z"
  }
]
```

---

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Memory entry round-trip

*For any* valid memory entry (with any combination of bot_type, memory_type, content, and confidence_score), writing it to the Memory_Store and reading it back should return an entry with all fields intact.

**Validates: Requirements 1.1**

---

### Property 2: Memory capacity invariant

*For any* user who already has 50 active memory entries for a given bot_type, inserting one additional entry should result in exactly 50 active entries remaining, with the entry having the lowest confidence_score having been removed.

**Validates: Requirements 1.3**

---

### Property 3: Memory upsert idempotence

*For any* memory entry content, inserting the same content N times for the same user and bot_type should result in exactly 1 active entry in the Memory_Store, with the confidence_score and updated_at reflecting the most recent upsert.

**Validates: Requirements 1.4**

---

### Property 4: Soft-delete preserves audit trail

*For any* active memory entry, soft-deleting it should cause it to be absent from all active-entry queries while still being present in a raw database query (is_deleted = 1).

**Validates: Requirements 1.5, 7.2, 7.3**

---

### Property 5: Session summarization eligibility gate

*For any* chat session, the Session_Summarizer should generate a summary if and only if the session has 6 or more message pairs AND has been inactive for 30 or more minutes. Sessions failing either condition should not be summarized.

**Validates: Requirements 2.1**

---

### Property 6: Summary token budget

*For any* chat session of any length, the generated Session_Summary text should contain 300 tokens or fewer.

**Validates: Requirements 2.3**

---

### Property 7: Context injection memory limit

*For any* user with any number of memory entries, the "LONG-TERM MEMORY" section built by the Context_Injector should contain at most 5 entries, and the total injected memory block should not exceed 600 tokens.

**Validates: Requirements 3.1, 3.4**

---

### Property 8: Memory ranking applies recency multiplier

*For any* set of memory entries with varying confidence scores and ages, the Context_Injector's ranking should assign a 1.5x multiplier to entries updated within the last 30 days, and the resulting order should reflect the composite score (confidence × recency_weight) descending.

**Validates: Requirements 3.3**

---

### Property 9: Topic classification returns valid topics

*For any* user message, the Topic_Tracker should classify it into at least one topic from the defined set {investments, loans, insurance, budgeting, savings, tax, subscriptions, rewards, general}, and never return a topic outside this set.

**Validates: Requirements 4.1**

---

### Property 10: Topic decay applies only to stale topics

*For any* user topic affinity record, triggering an engagement update should halve the engagement_count before incrementing if and only if last_engaged_at is 90 or more days in the past. Topics engaged within 90 days should not have their count halved.

**Validates: Requirements 4.5**

---

### Property 11: Model routing is deterministic and correct

*For any* user message, the ModelRouter should select the Reasoning_Model if and only if the message matches 2 or more complexity keywords, and the Fast_Model otherwise. The same message should always produce the same routing decision.

**Validates: Requirements 6.1, 6.2**

---

### Property 12: Model parameters match routing decision

*For any* routed request, if the Reasoning_Model is selected then max_tokens must be 2048 and temperature must be 0.4; if the Fast_Model is selected then max_tokens must be 1024 and temperature must be 0.7 (FinBot) or 0.3 (LoanBot).

**Validates: Requirements 6.4, 6.5**

---

### Property 13: Memory API authorization

*For any* DELETE request targeting a memory entry that belongs to user A, if the request is authenticated as user B (where B ≠ A), the response should be HTTP 403 and no deletion should occur.

**Validates: Requirements 7.4**

---

### Property 14: Memory extraction confidence scores

*For any* user message containing a goal statement, the extracted Memory_Entry should have memory_type = "goal" and confidence_score = 0.9. For preference statements, confidence_score = 0.85. For factual statements, confidence_score = 0.8.

**Validates: Requirements 8.1, 8.2, 8.3**

---

### Property 15: Extraction output bounded

*For any* user message, the memory extraction call should return at most 3 Memory_Entry objects, regardless of how many potential facts/goals/preferences the message contains.

**Validates: Requirements 8.4**

---

## Error Handling

| Scenario | Behavior |
|---|---|
| Groq API error during summarization | Log error, skip summary, retain raw `chatbot_history` rows |
| Malformed JSON from extraction prompt | Log extraction failure, skip persistence, chat response unaffected |
| Reasoning_Model API call fails | Fall back to Fast_Model, log fallback event with session_id |
| Memory store write fails | Log error, chat response still returned (memory is best-effort) |
| Topic tracker upsert fails | Log error, chat response unaffected |
| Context injection DB query fails | Log error, return empty memory block (prompt still works without memory) |
| DELETE /api/memory/:id — wrong user | Return HTTP 403, no DB write |
| DELETE /api/memory/:id — not found | Return HTTP 404 |

All background operations (extraction, topic tracking, summarization) are wrapped in try/catch and never propagate exceptions to the HTTP response layer.

---

## Testing Strategy

### Unit Tests (example-based)

- `modelRouter.route()` with known complex and simple messages → verify correct model returned
- `contextInjector.buildMemoryBlock()` with no entries → verify empty string returned
- `contextInjector.buildMemoryBlock()` with preference entry → verify RESPONSE STYLE section present
- `topicTracker.classify()` with messages for each topic → verify correct topic returned
- `memoryExtractor.extract()` with malformed JSON response → verify empty array returned, no throw
- `sessionSummarizer.summarizeIfEligible()` with < 6 message pairs → verify no summary generated

### Property-Based Tests

Use a property-based testing library (e.g., [fast-check](https://github.com/dubzzz/fast-check) for Node.js). Each property test runs a minimum of 100 iterations.

Tag format: `// Feature: finbot-loanbot-memory, Property N: <property_text>`

- **Property 1** — Generate arbitrary valid memory entry objects, write then read, assert field equality
- **Property 2** — Generate 51 entries with random confidence scores, insert all, assert count = 50 and min-confidence entry is gone
- **Property 3** — Generate a random content string, insert it N (2–10) times, assert exactly 1 active entry exists
- **Property 4** — Generate an entry, soft-delete it, assert absent from active query and present in raw query
- **Property 5** — Generate sessions with random message counts and inactivity durations, assert summarization triggers only for (count ≥ 6 AND inactivity ≥ 30 min)
- **Property 6** — Generate sessions of varying lengths, assert all summaries are ≤ 300 tokens
- **Property 7** — Generate users with 0–100 memory entries, assert injected block has ≤ 5 entries and ≤ 600 tokens
- **Property 8** — Generate entries with random confidence scores and ages, assert ranking order matches composite score formula
- **Property 9** — Generate arbitrary strings as messages, assert topic classification always returns a subset of the valid topic set
- **Property 10** — Generate topic records with random last_engaged_at dates, trigger update, assert decay applied iff age ≥ 90 days
- **Property 11** — Generate messages with random keyword combinations, assert routing is deterministic and matches keyword count threshold
- **Property 12** — Generate routed requests, assert model parameters match routing decision
- **Property 13** — Generate memory entries for user A, attempt DELETE as user B, assert HTTP 403 and no deletion
- **Property 14** — Generate messages with goal/preference/fact statements, assert extracted entries have correct memory_type and confidence_score
- **Property 15** — Generate messages with many potential extractions, assert at most 3 entries returned

### Integration Tests

- End-to-end: send a message to `POST /api/chatbot/message`, verify memory extraction fires and entry appears in `GET /api/memory`
- Topic upsert atomicity: run sequential upserts for the same topic, verify final count is correct
- Summarization job: insert eligible session, run job, verify summary row created in `session_summaries`
- Model fallback: mock Reasoning_Model to fail, verify Fast_Model is used and fallback is logged
