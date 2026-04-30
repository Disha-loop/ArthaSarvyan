const router = require("express").Router();
const auth = require("../middleware/auth");
const c  = require("../controllers/investmentController");
const ci = require("../controllers/investmentIntelController");

// ── Existing ──────────────────────────────────────────────────────────────────
router.post("/profile",       auth, c.investProfile);
router.get("/recommendation", auth, c.getRecommendation);
router.get("/explain",        auth, c.explainTerm);
router.get("/simulate",       auth, c.simulate);
router.post("/",              auth, c.addInvestment);
router.get("/portfolio",      auth, c.getPortfolio);
router.get("/summary",        auth, c.getSummary);
router.get("/",               auth, c.getInvestments);
router.put("/:id",            auth, c.updateInvestment);
router.delete("/:id",         auth, c.deleteInvestment);

// ── New: broker sync + live prices ───────────────────────────────────────────
router.post("/broker/link",     auth, ci.linkBroker);
router.get("/broker/accounts",  auth, ci.getBrokerAccounts);
router.post("/sync",            auth, ci.syncHoldings);
router.get("/prices/live",      auth, ci.getLivePrices);

module.exports = router;
