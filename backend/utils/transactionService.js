// Merchant map: keyword -> { description, category }
const merchantMap = {
  SWGY:       { description: 'Swiggy Food Order',         category: 'food' },
  ZOMATO:     { description: 'Zomato Food Order',         category: 'food' },
  DOMINOS:    { description: 'Dominos Pizza',             category: 'food' },
  MCDONALDS:  { description: 'McDonald\'s',               category: 'food' },
  STARBUCKS:  { description: 'Starbucks Coffee',          category: 'food' },
  BLINKIT:    { description: 'Blinkit Grocery',           category: 'food' },
  ZEPTO:      { description: 'Zepto Grocery',             category: 'food' },
  BIGBASKET:  { description: 'BigBasket Grocery',         category: 'food' },
  INSTAMART:  { description: 'Swiggy Instamart',          category: 'food' },
  UBER:       { description: 'Uber Ride',                 category: 'transport' },
  OLA:        { description: 'Ola Cab',                   category: 'transport' },
  RAPIDO:     { description: 'Rapido Bike Taxi',          category: 'transport' },
  IRCTC:      { description: 'IRCTC Train Booking',       category: 'transport' },
  MAKEMYTRIP: { description: 'MakeMyTrip Booking',        category: 'transport' },
  GOIBIBO:    { description: 'Goibibo Booking',           category: 'transport' },
  INDIGO:     { description: 'IndiGo Flight',             category: 'transport' },
  AMAZON:     { description: 'Amazon Shopping',           category: 'shopping' },
  FLIPKART:   { description: 'Flipkart Shopping',         category: 'shopping' },
  MYNTRA:     { description: 'Myntra Fashion',            category: 'shopping' },
  AJIO:       { description: 'AJIO Fashion',              category: 'shopping' },
  NYKAA:      { description: 'Nykaa Beauty',              category: 'shopping' },
  MEESHO:     { description: 'Meesho Shopping',           category: 'shopping' },
  NETFLIX:    { description: 'Netflix Subscription',      category: 'subscription' },
  SPOTIFY:    { description: 'Spotify Subscription',      category: 'subscription' },
  HOTSTAR:    { description: 'Disney+ Hotstar',           category: 'subscription' },
  PRIMEVIDEO: { description: 'Amazon Prime Video',        category: 'subscription' },
  YOUTUBE:    { description: 'YouTube Premium',           category: 'subscription' },
  ZERODHA:    { description: 'Zerodha Investment',        category: 'investment' },
  GROWW:      { description: 'Groww Investment',          category: 'investment' },
  UPSTOX:     { description: 'Upstox Investment',         category: 'investment' },
  KUVERA:     { description: 'Kuvera Mutual Fund',        category: 'investment' },
  COIN:       { description: 'Zerodha Coin MF',           category: 'investment' },
  PHONEPE:    { description: 'PhonePe Transfer',          category: 'transfer' },
  GPAY:       { description: 'Google Pay Transfer',       category: 'transfer' },
  PAYTM:      { description: 'Paytm Transfer',            category: 'transfer' },
  BHIM:       { description: 'BHIM UPI Transfer',         category: 'transfer' },
  ELECTRICITY:{ description: 'Electricity Bill',          category: 'utilities' },
  BESCOM:     { description: 'BESCOM Electricity Bill',   category: 'utilities' },
  TATAPOWER:  { description: 'Tata Power Bill',           category: 'utilities' },
  AIRTEL:     { description: 'Airtel Recharge/Bill',      category: 'utilities' },
  JIO:        { description: 'Jio Recharge/Bill',         category: 'utilities' },
  BSNL:       { description: 'BSNL Bill',                 category: 'utilities' },
  APOLLO:     { description: 'Apollo Pharmacy',           category: 'health' },
  PHARMEASY:  { description: 'PharmEasy Medicine Order',  category: 'health' },
  PRACTO:     { description: 'Practo Doctor Consultation',category: 'health' },
  CULT:       { description: 'Cult.fit Fitness',          category: 'health' },
  SALARY:     { description: 'Salary Credit',             category: 'salary' },
  NEFT:       { description: 'NEFT Bank Transfer',        category: 'transfer' },
  IMPS:       { description: 'IMPS Bank Transfer',        category: 'transfer' },
  RENT:       { description: 'Rent Payment',              category: 'rent' },
  LIC:        { description: 'LIC Insurance Premium',     category: 'insurance' },
  EMI:        { description: 'EMI Payment',               category: 'emi' },
};

exports.decodeTransaction = (rawDescription) => {
  if (!rawDescription) return { decoded: 'Unknown Transaction', category: 'other', needs_review: true };
  const upper = rawDescription.toUpperCase();
  for (const [key, val] of Object.entries(merchantMap)) {
    if (upper.includes(key)) return { decoded: val.description, category: val.category, needs_review: false };
  }
  // Unknown merchant — store raw description, flag for review
  return { decoded: rawDescription, category: 'other', needs_review: true };
};
