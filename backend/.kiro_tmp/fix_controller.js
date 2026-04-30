const fs = require('fs');

// Read the file as a buffer
const buf = fs.readFileSync('controllers/remittanceController.js');
let content = buf.toString('utf8');

// The file has mojibake - UTF-8 bytes interpreted as latin-1 then re-encoded
// Fix by replacing the corrupted sequences with correct UTF-8

// Strategy: find the DOMESTIC_METHODS and INTL_SERVICES blocks and replace them entirely
const cleanConstants = `// ── Fee simulation tables (clearly simulated) ──
const DOMESTIC_METHODS = [
  {
    method: "UPI",
    flat_fee: 0,
    pct_fee: 0,
    gst_applicable: false,
    icon: "⚡",
    color: "#10b981",
  },
  {
    method: "Wallet (P2P)",
    flat_fee: 0,
    pct_fee: 0,
    gst_applicable: false,
    icon: "💛",
    color: "#6366f1",
  },
  {
    method: "Wallet → Bank",
    flat_fee: 0,
    pct_fee: 0.015,
    gst_applicable: true,
    icon: "🏦",
    color: "#8b5cf6",
  },
  {
    method: "IMPS",
    flat_fee: 5,
    pct_fee: 0,
    gst_applicable: true,
    icon: "🔄",
    color: "#f59e0b",
  },
  {
    method: "NEFT",
    flat_fee: 2.5,
    pct_fee: 0,
    gst_applicable: true,
    icon: "📋",
    color: "#06b6d4",
  },
  {
    method: "RTGS",
    flat_fee: 25,
    pct_fee: 0,
    gst_applicable: true,
    icon: "🚀",
    color: "#ef4444",
  },
];

const INTL_SERVICES = [
  {
    method: "Wise",
    markup: 0.005,
    flat_fee: 150,
    rating: 5,
    icon: "🌐",
    color: "#10b981",
  },
  {
    method: "Remitly",
    markup: 0.01,
    flat_fee: 200,
    rating: 4,
    icon: "💸",
    color: "#6366f1",
  },
  {
    method: "Western Union",
    markup: 0.025,
    flat_fee: 350,
    rating: 3,
    icon: "🏛️",
    color: "#f59e0b",
  },
  {
    method: "PayPal",
    markup: 0.035,
    flat_fee: 400,
    rating: 2,
    icon: "💳",
    color: "#3b82f6",
  },
  {
    method: "Bank SWIFT",
    markup: 0.04,
    flat_fee: 500,
    rating: 2,
    icon: "🏦",
    color: "#ef4444",
  },
];`;

// Find the start of the constants block (after the requires)
// and the end (before const GST_RATE)
const startMarker = content.indexOf('const DOMESTIC_METHODS');
const endMarker = content.indexOf('const GST_RATE');

if (startMarker === -1 || endMarker === -1) {
  console.error('Could not find markers. startMarker:', startMarker, 'endMarker:', endMarker);
  // Show what's around line 4-5
  console.log('Content around start:', JSON.stringify(content.substring(0, 500)));
  process.exit(1);
}

// Also fix the comment line before DOMESTIC_METHODS
const commentStart = content.lastIndexOf('\n', startMarker - 1);
const before = content.substring(0, commentStart + 1);
const after = content.substring(endMarker);

const fixed = before + cleanConstants + '\n\n' + after;

// Also fix corrupted strings in the rest of the file
let result = fixed;

// Fix recommendation strings with corrupted em-dash and rupee
result = result.replace(/\u20b9\u201c\u20ac/g, '\u2014'); // ₹"€ -> —
result = result.replace(/\u20b9\u201a\u00b9/g, '\u20b9'); // ₹‚¹ -> ₹

// Write back
fs.writeFileSync('controllers/remittanceController.js', result, 'utf8');
console.log('Done! File size:', result.length);
console.log('Icons check:');
const icons = result.match(/icon: "[^"]+"/g);
if (icons) icons.forEach(i => console.log(' ', i));
