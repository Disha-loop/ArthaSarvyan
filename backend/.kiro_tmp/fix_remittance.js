const fs = require('fs');

const filePath = 'controllers/remittanceController.js';
let content = fs.readFileSync(filePath, 'utf8');

// Log the raw content around the corrupted areas for debugging
const lines = content.split('\n');
lines.forEach((line, i) => {
  if (i < 100) {
    // Show lines with non-ASCII chars
    if (/[^\x00-\x7F]/.test(line)) {
      console.log(`Line ${i+1}: ${JSON.stringify(line)}`);
    }
  }
});
