const fs = require('fs');
let c = fs.readFileSync('public/pages/insurance.html', 'utf8');

// Fix 1: The has_health/has_life status cards have broken ? chars and are duplicated
// Find the section and replace it
const badHealth1 = `'+(d.has_health?'?':'?')+'`;
const badHealth2 = `'+(d.has_life?'?':'?')+'`;
const goodHealth = `'+(d.has_health?'✅':'❌')+'`;
const goodLife   = `'+(d.has_life?'✅':'❌')+'`;

// Count occurrences
const h1count = (c.match(/d\.has_health\?'[^']*':'[^']*'/g) || []).length;
const l1count = (c.match(/d\.has_life\?'[^']*':'[^']*'/g) || []).length;
console.log('has_health occurrences:', h1count);
console.log('has_life occurrences:', l1count);

// Replace all broken icon patterns for has_health and has_life
c = c.replace(/d\.has_health\?'[^']{0,5}':'[^']{0,5}'/g, "d.has_health?'✅':'❌'");
c = c.replace(/d\.has_life\?'[^']{0,5}':'[^']{0,5}'/g, "d.has_life?'✅':'❌'");

// Fix 2: Remove duplicate lines (the same card rendered twice)
// After fix, there will be two identical health lines - deduplicate
const healthCard = `'<div class="card" style="flex:1;min-width:120px;text-align:center;border-color:'+(d.has_health?'var(--success)':'var(--danger)')+'"><div style="font-size:1.5rem">'+(d.has_health?'✅':'❌')+'</div><div style="font-size:0.85rem;font-weight:600;margin-top:0.4rem">Health Insurance</div></div>' +`;
const lifeCard   = `'<div class="card" style="flex:1;min-width:120px;text-align:center;border-color:'+(d.has_life?'var(--success)':'var(--danger)')+'"><div style="font-size:1.5rem">'+(d.has_life?'✅':'❌')+'</div><div style="font-size:0.85rem;font-weight:600;margin-top:0.4rem">Life Insurance</div></div>' +`;

// Count duplicates
const hCount = (c.split(healthCard)).length - 1;
const lCount = (c.split(lifeCard)).length - 1;
console.log('Health card count after fix:', hCount);
console.log('Life card count after fix:', lCount);

// Remove duplicates - keep only first occurrence
if (hCount > 1) {
  const idx = c.indexOf(healthCard);
  const idx2 = c.indexOf(healthCard, idx + 1);
  if (idx2 !== -1) {
    c = c.substring(0, idx2) + c.substring(idx2 + healthCard.length + 1); // +1 for newline
  }
}
if (lCount > 1) {
  const idx = c.indexOf(lifeCard);
  const idx2 = c.indexOf(lifeCard, idx + 1);
  if (idx2 !== -1) {
    c = c.substring(0, idx2) + c.substring(idx2 + lifeCard.length + 1);
  }
}

// Fix 3: Wrong token key in uploadClaimDoc
c = c.replace("localStorage.getItem('finlife_token')", "localStorage.getItem('token')");

// Fix 4: Broken rupee symbols in JS strings (? -> ₹)
// These appear as ? in the rendered JS template literals
c = c.replace(/'?\?'\+d\.total_premium_monthly/g, "'₹'+d.total_premium_monthly");
c = c.replace(/'?\?'\+d\.coverage_gap/g, "'₹'+d.coverage_gap");

fs.writeFileSync('public/pages/insurance.html', c, 'utf8');

// Verify
const verify = fs.readFileSync('public/pages/insurance.html', 'utf8');
const hFinal = (verify.match(/d\.has_health\?'✅':'❌'/g) || []).length;
const lFinal = (verify.match(/d\.has_life\?'✅':'❌'/g) || []).length;
const tokenFixed = !verify.includes('finlife_token');
console.log('✅ has_health fixed occurrences:', hFinal);
console.log('✅ has_life fixed occurrences:', lFinal);
console.log('✅ token fixed:', tokenFixed);
