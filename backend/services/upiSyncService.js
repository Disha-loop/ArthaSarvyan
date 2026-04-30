'use strict';
/**
 * FINLIFE — UPI Transaction Auto-Sync Service
 *
 * Parses SMS/email notification text to extract UPI transaction details.
 * Rule-based categorization using existing merchantMap.
 * Duplicate detection via UPI transaction ID or amount+date+merchant fingerprint.
 */

const { decodeTransaction } = require('../utils/transactionService');

// ─── Amount extractor ─────────────────────────────────────────────────────────
const extractAmount = (text) => {
  const m = text.match(/(?:rs\.?|inr\.?|₹)\s*([\d,]+(?:\.\d{1,2})?)/i);
  if (!m) return null;
  return parseFloat(m[1].replace(/,/g, ''));
};

// ─── UPI Ref extractor ────────────────────────────────────────────────────────
const extractUpiRef = (text) => {
  // Matches: UPI Ref 123456789012 / UPI Ref No. 123 / UPI transaction ID: 123 / Ref: 123 / Txn ID 123
  const m = text.match(/(?:upi\s*(?:ref(?:erence)?|transaction\s*id|txn\s*id|ref\s*no)\.?\s*:?\s*|ref(?:erence)?\s*(?:no\.?\s*)?:?\s*|txn\s*id\s*:?\s*)(\d{10,})/i);
  return m ? m[1] : null;
};

// ─── Merchant extractor ───────────────────────────────────────────────────────
const extractMerchant = (text) => {
  // "to VPA swiggy@ybl" or "to Zomato" or "Merchant: Ola"
  let m;
  m = text.match(/to\s+vpa\s+([a-z0-9._@-]+)/i);
  if (m) return m[1].split('@')[0]; // swiggy@ybl → swiggy

  m = text.match(/(?:to|merchant:?)\s+([a-z][a-z0-9 ._-]{1,30}?)(?:\s+(?:using|via|on|\.)|$)/i);
  if (m) return m[1].trim();

  m = text.match(/paid\s+(?:rs\.?|₹|inr\.?)?\s*[\d,]+(?:\.\d+)?\s+to\s+([a-z][a-z0-9 ._-]{1,30})/i);
  if (m) return m[1].trim();

  return '';
};

// ─── Transaction type detector ────────────────────────────────────────────────
const detectType = (text) => {
  const lower = text.toLowerCase();
  if (/credited|received|credit/.test(lower)) return 'credit';
  return 'debit'; // default for debited/paid/sent/transferred
};

// ─── Main SMS parser ──────────────────────────────────────────────────────────
const parseSms = (smsText, receivedAt) => {
  if (!smsText || smsText.trim().length < 10) return null;

  const amount = extractAmount(smsText);
  if (!amount || amount <= 0) return null;

  // Must look like a financial SMS — needs amount + at least one financial keyword
  const hasFinancialKeyword = /debited|credited|paid|sent|transferred|debit|credit|upi|imps|neft|rtgs/i.test(smsText);
  if (!hasFinancialKeyword) return null;

  const upiRef   = extractUpiRef(smsText);
  const merchant = extractMerchant(smsText);
  const type     = detectType(smsText);

  const { decoded, category, needs_review } = decodeTransaction(merchant || smsText);

  return {
    amount,
    type,
    raw_description:         merchant || smsText.slice(0, 100),
    decoded_description:     decoded,
    category,
    needs_review,
    payment_method:          'upi',
    transaction_id_external: upiRef,
    transaction_date:        receivedAt || new Date().toISOString(),
    source:                  'sms_parsed',
  };
};

// ─── Parse batch ──────────────────────────────────────────────────────────────
const parseBatch = (messages) => {
  const parsed   = [];
  const unparsed = [];

  for (const msg of messages) {
    const result = parseSms(msg.text, msg.received_at);
    if (result) {
      parsed.push({ ...result, original_sms: msg.text });
    } else {
      unparsed.push({ text: msg.text, reason: 'No financial pattern found' });
    }
  }

  return { parsed, unparsed };
};

// ─── Duplicate fingerprint ────────────────────────────────────────────────────
const buildFingerprint = (txn) => {
  if (txn.transaction_id_external) return `upi:${txn.transaction_id_external}`;
  const dateStr = new Date(txn.transaction_date).toISOString().split('T')[0];
  const descKey = (txn.raw_description || '').slice(0, 20).toLowerCase().replace(/\s+/g, '');
  return `fp:${txn.amount}:${dateStr}:${descKey}`;
};

module.exports = { parseSms, parseBatch, buildFingerprint };
