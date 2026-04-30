'use strict';
/**
 * FINLIFE — Receipt OCR Service
 *
 * Extracts transaction data from receipt images.
 * Uses rule-based pattern matching on text (simulated OCR output).
 * In production: integrate with Google Vision API / AWS Textract / Tesseract.js
 *
 * Pipeline:
 *  1. Receive image buffer
 *  2. Simulate OCR text extraction
 *  3. Parse: amount, merchant, date, items
 *  4. Return structured data with confidence score
 */

const { decodeTransaction } = require('../utils/transactionService');

// ─── Mock OCR text samples (simulate what real OCR would return) ──────────────
const MOCK_OCR_OUTPUTS = [
  `SWIGGY
   Order #SWG8823
   Butter Chicken x1    ₹280
   Garlic Naan x2       ₹80
   Delivery Fee         ₹40
   GST                  ₹20
   TOTAL                ₹420
   Date: 24/04/2026
   Payment: UPI`,

  `AMAZON.IN
   Invoice #402-1234567
   USB Cable            ₹299
   Phone Case           ₹499
   Subtotal             ₹798
   Delivery             ₹0
   Total                ₹798
   Date: 24 Apr 2026
   Paid via: Credit Card`,

  `UBER
   Trip Receipt
   From: Koramangala
   To: MG Road
   Distance: 8.2 km
   Fare                 ₹185
   Surge                ₹0
   Total                ₹185
   Date: 24-04-2026
   UPI Ref: 123456789`,

  `BIGBASKET
   Order #BB9921
   Milk 1L x2           ₹120
   Bread                ₹45
   Eggs 12pcs           ₹90
   Total                ₹255
   Date: 24/04/26
   Payment: PhonePe`,
];

// ─── Amount extractor from OCR text ──────────────────────────────────────────
const extractAmountFromOcr = (text) => {
  // Look for TOTAL / Grand Total / Amount Due patterns
  const patterns = [
    /(?:grand\s+)?total\s*:?\s*₹?\s*([\d,]+(?:\.\d{1,2})?)/i,
    /amount\s+(?:due|paid|charged)\s*:?\s*₹?\s*([\d,]+(?:\.\d{1,2})?)/i,
    /₹\s*([\d,]+(?:\.\d{1,2})?)\s*$/m,
    /(?:rs\.?|inr\.?)\s*([\d,]+(?:\.\d{1,2})?)/i,
  ];
  for (const p of patterns) {
    const m = text.match(p);
    if (m) return parseFloat(m[1].replace(/,/g, ''));
  }
  return null;
};

// ─── Date extractor from OCR text ────────────────────────────────────────────
const extractDateFromOcr = (text) => {
  const patterns = [
    /(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/,   // DD/MM/YYYY or DD-MM-YY
    /(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\s+(\d{4})/i,
  ];
  for (const p of patterns) {
    const m = text.match(p);
    if (m) {
      try {
        const raw = m[0];
        const d = new Date(raw);
        if (!isNaN(d.getTime())) return d.toISOString().split('T')[0];
        // Try DD/MM/YYYY manually
        const parts = raw.split(/[\/\-\s]/);
        if (parts.length >= 3) {
          const year = parts[2].length === 2 ? '20' + parts[2] : parts[2];
          return `${year}-${parts[1].padStart(2,'0')}-${parts[0].padStart(2,'0')}`;
        }
      } catch (_) {}
    }
  }
  return new Date().toISOString().split('T')[0];
};

// ─── Merchant extractor from OCR text ────────────────────────────────────────
const extractMerchantFromOcr = (text) => {
  // First non-empty line is usually the merchant name
  const lines = text.split('\n').map(l => l.trim()).filter(l => l.length > 2);
  return lines[0] || 'Unknown Merchant';
};

// ─── Line items extractor ─────────────────────────────────────────────────────
const extractItemsFromOcr = (text) => {
  const items = [];
  // Pattern: "Item name    ₹amount" or "Item name x qty    ₹amount"
  const linePattern = /^(.+?)\s+(?:x\d+\s+)?₹?\s*([\d,]+(?:\.\d{1,2})?)$/gm;
  let m;
  const skipWords = /total|subtotal|tax|gst|delivery|fee|discount|payment|date|order|invoice|receipt/i;
  while ((m = linePattern.exec(text)) !== null) {
    const name = m[1].trim();
    const amount = parseFloat(m[2].replace(/,/g, ''));
    if (!skipWords.test(name) && amount > 0 && amount < 100000) {
      items.push({ name, amount });
    }
  }
  return items.slice(0, 10); // max 10 items
};

// ─── Confidence scorer ────────────────────────────────────────────────────────
const scoreConfidence = (amount, merchant, date, items) => {
  let score = 0;
  if (amount && amount > 0)    score += 40;
  if (merchant && merchant !== 'Unknown Merchant') score += 25;
  if (date)                    score += 20;
  if (items && items.length)   score += 15;
  return score;
};

// ─── Main OCR parser ──────────────────────────────────────────────────────────
/**
 * In production: pass image buffer to Google Vision / Tesseract
 * and get back text. Here we simulate with mock text.
 */
const parseReceipt = (imageBuffer, filename = '') => {
  // Simulate OCR — pick a mock based on filename hint or random
  let ocrText;
  const lower = filename.toLowerCase();
  if (lower.includes('swiggy') || lower.includes('food'))   ocrText = MOCK_OCR_OUTPUTS[0];
  else if (lower.includes('amazon') || lower.includes('shop')) ocrText = MOCK_OCR_OUTPUTS[1];
  else if (lower.includes('uber') || lower.includes('cab'))  ocrText = MOCK_OCR_OUTPUTS[2];
  else ocrText = MOCK_OCR_OUTPUTS[Math.floor(Math.random() * MOCK_OCR_OUTPUTS.length)];

  const amount   = extractAmountFromOcr(ocrText);
  const date     = extractDateFromOcr(ocrText);
  const merchant = extractMerchantFromOcr(ocrText);
  const items    = extractItemsFromOcr(ocrText);
  const confidence = scoreConfidence(amount, merchant, date, items);

  const { decoded, category, needs_review } = decodeTransaction(merchant);

  return {
    ocr_text:            ocrText,
    extracted: {
      merchant,
      amount,
      date,
      items,
      decoded_description: decoded,
      category,
    },
    confidence_score:    confidence,
    needs_review:        confidence < 70 || needs_review,
    source:              'receipt_ocr',
  };
};

module.exports = { parseReceipt, extractAmountFromOcr, extractDateFromOcr, extractMerchantFromOcr };
