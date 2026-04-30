-- Plan Gating Migration
-- Run once against your finlife database.

-- 1. Ensure subscription_plan column exists with correct values
ALTER TABLE users
  MODIFY COLUMN subscription_plan ENUM('free','starter','plus','pro') NOT NULL DEFAULT 'free';

-- 2. Plan metadata table — single source of truth for what each plan allows
CREATE TABLE IF NOT EXISTS plan_features (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  plan          ENUM('free','starter','plus','pro') NOT NULL,
  feature_key   VARCHAR(100) NOT NULL,
  is_enabled    BOOLEAN NOT NULL DEFAULT TRUE,
  ai_calls_per_day INT NOT NULL DEFAULT 0,  -- 0 = no AI for this feature on this plan
  UNIQUE KEY uq_plan_feature (plan, feature_key)
);

-- 3. Track AI usage per user per day (for rate limiting)
CREATE TABLE IF NOT EXISTS ai_usage_log (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  user_id     INT NOT NULL,
  feature_key VARCHAR(100) NOT NULL,
  used_at     TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_ai_usage_user_date (user_id, feature_key, used_at)
);

-- 4. Seed plan_features — defines every gated feature per plan
INSERT INTO plan_features (plan, feature_key, is_enabled, ai_calls_per_day) VALUES
-- FREE
('free', 'transactions.manual_entry',        TRUE,  0),
('free', 'transactions.basic_categories',    TRUE,  0),
('free', 'payments.basic',                   TRUE,  0),
('free', 'subscriptions.manual_list',        TRUE,  0),
('free', 'loans.basic_comparison',           TRUE,  0),
('free', 'chatbot.basic',                    TRUE,  0),
('free', 'insights.basic_summary',           TRUE,  0),
('free', 'fraud.upi_validation',             TRUE,  0),
('free', 'rewards.basic_tracking',           TRUE,  0),
('free', 'gifts.basic_tracking',             TRUE,  0),
('free', 'tax.basic',                        TRUE,  0),

-- STARTER (₹99) — AI for explanations only, 2 calls/day
('starter', 'transactions.anomaly_detection',    TRUE, 2),
('starter', 'transactions.anomaly_explanation',  TRUE, 2),
('starter', 'payments.smart_split_links',        TRUE, 0),
('starter', 'subscriptions.renewal_reminders',   TRUE, 0),
('starter', 'rewards.expiry_alerts',             TRUE, 0),
('starter', 'fraud.suspicious_alert',            TRUE, 2),
('starter', 'insights.monthly_report',           TRUE, 2),
('starter', 'loans.emi_planner',                 TRUE, 0),
('starter', 'gifts.gift_history',                TRUE, 0),
('starter', 'tax.ca_export',                     TRUE, 0),

-- PLUS (₹199) — AI for analysis + predictions, 10 calls/day
('plus', 'transactions.behavior_pattern',        TRUE, 5),
('plus', 'transactions.time_based_alerts',       TRUE, 3),
('plus', 'payments.timing_optimizer',            TRUE, 3),
('plus', 'subscriptions.usage_cost_analysis',    TRUE, 3),
('plus', 'subscriptions.auto_pause_suggestions', TRUE, 2),
('plus', 'rewards.best_usage_suggestion',        TRUE, 3),
('plus', 'fraud.realtime_fraud_score',           TRUE, 5),
('plus', 'insights.predictive_insights',         TRUE, 5),
('plus', 'insights.savings_suggestions',         TRUE, 3),
('plus', 'loans.eligibility_prediction',         TRUE, 3),
('plus', 'gifts.return_gift_suggestion',         TRUE, 2),
('plus', 'tax.tax_saving_suggestions',           TRUE, 3),

-- PRO (₹499) — AI autonomous + real-time, unlimited (50 calls/day)
('pro', 'transactions.spending_personality',     TRUE, 10),
('pro', 'transactions.auto_budget_correction',   TRUE, 5),
('pro', 'payments.mood_lock',                    TRUE, 10),
('pro', 'payments.auto_decision_engine',         TRUE, 10),
('pro', 'subscriptions.auto_cancel_engine',      TRUE, 5),
('pro', 'subscriptions.bundle_suggestion',       TRUE, 5),
('pro', 'rewards.stacking_optimizer',            TRUE, 10),
('pro', 'rewards.auto_redeem_engine',            TRUE, 5),
('pro', 'fraud.behavioral_finance_engine',       TRUE, 20),
('pro', 'fraud.behavior_biometrics',             TRUE, 10),
('pro', 'insights.full_financial_assistant',     TRUE, 20),
('pro', 'loans.prepayment_optimizer',            TRUE, 5),
('pro', 'loans.personalized_rates',              TRUE, 5),
('pro', 'tax.auto_tax_summary',                  TRUE, 5)

ON DUPLICATE KEY UPDATE is_enabled=VALUES(is_enabled), ai_calls_per_day=VALUES(ai_calls_per_day);

-- 5. Index for fast plan lookups
CREATE INDEX IF NOT EXISTS idx_users_plan ON users (subscription_plan);
