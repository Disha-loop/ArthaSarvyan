const fs = require('fs');
const c = fs.readFileSync('controllers/remittanceController.js', 'utf8');
const m = c.match(/icon: .{1,20}/g);
if (m) m.slice(0, 11).forEach(x => console.log(JSON.stringify(x)));
