# Requirements Document

## Introduction

FinBot and LoanBot currently operate with short-term, session-scoped memory — each conversation starts fresh with no knowledge of past interactions, user preferences, or recurring financial goals. This feature introduces a long-term memory layer and improved intelligence for both bots, enabling cross-session continuity, user preference learning, topic affinity tracking, automatic session summarization, and smarter context injection into AI prompts. The goal is to make both bots feel like a knowledgeable financial advisor who remembers you, not a stateless Q&A tool.

---

## Glossary

- **Memory_Store**: The persistent database layer that stores long-term facts, preferences, and goals extracted from user conversations.
- **Session_Summarizer**: The component responsible for generating and persisting a compact summary of a completed chat session.
- **Context_Injector**: The component that assembles the final system prompt by combining real-time financial data with relevant long-term memory entries.
- **Topic_Tracker**: The component that records and aggregates which financial topics a user engages with most frequently.
- **Memory_Entry**: A single persisted fact, preference, or goal extracted from a conversation (e.g., "User prefers brief responses", "User's goal is to buy a house in 3 years").
- **Session_Summary**: A compact, AI-generated text record of the key decisions, questions, and insights from a completed chat session.
- **FinBot**: The general-purpose financial chatbot powered by `chatbotController.js`.
- **LoanBot**: The loan-specialist chatbot powered by `loanController.js`.
- **Memory_Service**: The shared backend service that provides read/write access to the Memory_Store for both FinBot and LoanBot.
- **Groq_Client**: The existing Groq SDK wrapper in `utils/aiService.js` used to call the LLM.
- **Topic_Affinity**: A numeric score representing how frequently a user engages with a specific financial topic (e.g., loans, investments, insurance).
- **Reasoning_Model**: A more capable LLM variant (e.g., llama-3.3-70b-versatile) used for complex multi-step financial reasoning tasks.
- **Fast_Model**: The current lightweight LLM (llama-3.1-8b-instant) used for simple, conversational responses.

---

## Requirements

### Requirement 1: Persistent Long-Term Memory Storage

**User Story:** As a user, I want the chatbot to remember important facts I've shared across sessions, so that I don't have to repeat my financial goals and preferences every time I start a new conversation.

#### Acceptance Criteria

1. THE Memory_Store SHALL persist memory entries with the fields: `user_id`, `bot_type` (finbot | loanbot), `memory_type` (fact | preference | goal), `content`, `confidence_score`, `source_session_id`, `created_at`, and `updated_at`.
2. WHEN a chat session ends or a user explicitly states a financial goal or preference, THE Memory_Service SHALL extract and persist relevant Memory_Entry records to the Memory_Store.
3. THE Memory_Store SHALL enforce a maximum of 50 active Memory_Entry records per user per bot_type, replacing the lowest-confidence entry when the limit is reached.
4. WHEN a Memory_Entry with identical semantic content already exists for a user, THE Memory_Service SHALL update the existing entry's `confidence_score` and `updated_at` rather than creating a duplicate.
5. THE Memory_Store SHALL support soft-deletion so that users can remove specific memory entries without losing audit history.

---

### Requirement 2: Session Summarization

**User Story:** As a user, I want the chatbot to automatically summarize what we discussed at the end of each session, so that future sessions can pick up where we left off without re-reading the full history.

#### Acceptance Criteria

1. WHEN a chat session has 6 or more message pairs and has been inactive for 30 or more minutes, THE Session_Summarizer SHALL generate a Session_Summary using the Groq_Client.
2. THE Session_Summarizer SHALL persist each Session_Summary with the fields: `user_id`, `session_id`, `bot_type`, `summary_text`, `key_topics` (JSON array), `decisions_made` (JSON array), `created_at`.
3. THE Session_Summarizer SHALL limit each Session_Summary to 300 tokens or fewer to remain suitable for prompt injection.
4. IF the Groq_Client returns an error during summarization, THEN THE Session_Summarizer SHALL log the error and retain the raw session messages in `chatbot_history` without interrupting the user experience.
5. THE Memory_Service SHALL extract Memory_Entry records from each completed Session_Summary before persisting it, so that stated goals and preferences are captured automatically.

---

### Requirement 3: Smart Context Injection

**User Story:** As a user, I want the chatbot to use what it knows about me from past sessions when answering my questions, so that advice feels personalized and continuous rather than generic.

#### Acceptance Criteria

1. WHEN FinBot or LoanBot builds a system prompt, THE Context_Injector SHALL retrieve the 5 most relevant Memory_Entry records for the user and append them to the prompt under a clearly labeled "LONG-TERM MEMORY" section.
2. WHEN FinBot or LoanBot builds a system prompt, THE Context_Injector SHALL retrieve the most recent 3 Session_Summary records for the user and append them under a "RECENT SESSION SUMMARIES" section.
3. THE Context_Injector SHALL rank Memory_Entry records by a composite score of `confidence_score` multiplied by recency weight, where entries updated within the last 30 days receive a 1.5x multiplier.
4. THE Context_Injector SHALL cap the total token budget for injected memory at 600 tokens to avoid exceeding the model's context window.
5. IF no Memory_Entry records exist for a user, THEN THE Context_Injector SHALL omit the "LONG-TERM MEMORY" section from the prompt entirely rather than injecting an empty placeholder.

---

### Requirement 4: Topic Affinity Tracking

**User Story:** As a user, I want the chatbot to understand which financial topics I care about most, so that it can proactively surface relevant insights and tailor its responses to my interests.

#### Acceptance Criteria

1. WHEN a user sends a message to FinBot or LoanBot, THE Topic_Tracker SHALL classify the message into one or more of the following topic categories: `investments`, `loans`, `insurance`, `budgeting`, `savings`, `tax`, `subscriptions`, `rewards`, `general`.
2. THE Topic_Tracker SHALL persist topic engagement counts per user in a `user_topic_affinity` table with fields: `user_id`, `bot_type`, `topic`, `engagement_count`, `last_engaged_at`.
3. WHEN a user's engagement count for a topic exceeds 5, THE Context_Injector SHALL include a "USER INTERESTS" line in the system prompt listing the user's top 3 topics by engagement count.
4. THE Topic_Tracker SHALL update `engagement_count` and `last_engaged_at` atomically using an upsert operation to prevent race conditions.
5. WHEN a user has not engaged with a topic for 90 or more days, THE Topic_Tracker SHALL decay the `engagement_count` for that topic by 50% during the next engagement update.

---

### Requirement 5: Adaptive Response Style

**User Story:** As a user, I want the chatbot to learn how I prefer to receive information (brief vs. detailed, bullet points vs. prose), so that responses match my communication style without me having to ask every time.

#### Acceptance Criteria

1. WHEN a user explicitly states a response style preference (e.g., "keep it short", "give me bullet points", "explain in detail"), THE Memory_Service SHALL persist a Memory_Entry of type `preference` with the stated style.
2. WHEN a Memory_Entry of type `preference` exists for a user, THE Context_Injector SHALL append a "RESPONSE STYLE" instruction to the system prompt reflecting the stored preference.
3. WHEN a user states a new response style preference that conflicts with an existing one, THE Memory_Service SHALL replace the existing preference entry rather than appending a duplicate.
4. IF no response style preference exists for a user, THEN THE Context_Injector SHALL use the default response style defined in the existing FinBot and LoanBot system prompts.

---

### Requirement 6: Model Selection Based on Query Complexity

**User Story:** As a user, I want complex financial questions to be answered with deeper reasoning, so that I receive accurate multi-step advice rather than shallow responses.

#### Acceptance Criteria

1. WHEN a user's message contains multi-step reasoning indicators (e.g., loan comparison across 3+ options, tax optimization across multiple instruments, retirement planning projections), THE Groq_Client SHALL route the request to the Reasoning_Model (llama-3.3-70b-versatile).
2. WHEN a user's message is conversational or single-step (e.g., "what is my safe balance?", "remind me of my goal"), THE Groq_Client SHALL route the request to the Fast_Model (llama-3.1-8b-instant).
3. THE Groq_Client SHALL classify query complexity using a keyword-based heuristic before making the API call, without making an additional LLM call for classification.
4. WHEN the Reasoning_Model is selected, THE Groq_Client SHALL set `max_tokens` to 2048 and `temperature` to 0.4.
5. WHEN the Fast_Model is selected, THE Groq_Client SHALL retain the existing `max_tokens` of 1024 and `temperature` of 0.7 for FinBot and 0.3 for LoanBot.
6. IF the Reasoning_Model API call fails, THEN THE Groq_Client SHALL fall back to the Fast_Model and log the fallback event.

---

### Requirement 7: User Memory Management API

**User Story:** As a user, I want to view and delete the facts the chatbot has stored about me, so that I have control over my personal data and can correct inaccurate memories.

#### Acceptance Criteria

1. THE Memory_Service SHALL expose a `GET /api/memory` endpoint that returns all active Memory_Entry records for the authenticated user, grouped by `bot_type` and `memory_type`.
2. THE Memory_Service SHALL expose a `DELETE /api/memory/:id` endpoint that soft-deletes a specific Memory_Entry by its ID for the authenticated user.
3. THE Memory_Service SHALL expose a `DELETE /api/memory/all` endpoint that soft-deletes all Memory_Entry records for the authenticated user across both bot types.
4. WHEN a `DELETE` request is made for a Memory_Entry that does not belong to the authenticated user, THE Memory_Service SHALL return HTTP 403 without performing any deletion.
5. THE Memory_Service SHALL expose a `GET /api/memory/summaries` endpoint that returns the 10 most recent Session_Summary records for the authenticated user.

---

### Requirement 8: Memory Extraction from Conversations

**User Story:** As a user, I want the chatbot to automatically identify and remember important things I say — like my financial goals or risk preferences — without me having to explicitly save them.

#### Acceptance Criteria

1. WHEN a user message contains a financial goal statement (e.g., "I want to buy a house in 3 years", "I'm saving for my child's education"), THE Memory_Service SHALL extract and persist a Memory_Entry of type `goal` with a `confidence_score` of 0.9.
2. WHEN a user message contains a risk preference statement (e.g., "I don't like risky investments", "I'm okay with high risk"), THE Memory_Service SHALL extract and persist a Memory_Entry of type `preference` with a `confidence_score` of 0.85.
3. WHEN a user message contains a factual personal statement (e.g., "I'm self-employed", "I have a home loan already"), THE Memory_Service SHALL extract and persist a Memory_Entry of type `fact` with a `confidence_score` of 0.8.
4. THE Memory_Service SHALL perform memory extraction using a lightweight prompt to the Fast_Model that returns a structured JSON array of extracted entries, with a maximum of 3 entries per message.
5. IF the memory extraction prompt returns malformed JSON or an empty array, THEN THE Memory_Service SHALL skip persistence for that message and log the extraction failure without interrupting the chat response.

