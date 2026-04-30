const router = require("express").Router();
const auth = require("../middleware/auth");
const c = require("../controllers/remittanceController");
const ex = require("../controllers/remittanceExecutionController");

// ── Existing: comparison + history ───────────────────────────────────────────
router.post("/calculate",       auth, c.calculate);
router.get("/compare-methods",  auth, c.compareMethods);
router.post("/compare",         auth, c.compare);
router.get("/compare",          auth, c.compareServices);
router.get("/insights",         auth, c.getInsights);
router.post("/history",         auth, c.addHistory);
router.get("/history",          auth, c.getHistory);

// ── New: execution engine ─────────────────────────────────────────────────────
router.post("/beneficiaries",        auth, ex.addBeneficiary);
router.get("/beneficiaries",         auth, ex.getBeneficiaries);
router.delete("/beneficiaries/:id",  auth, ex.deleteBeneficiary);
router.post("/initiate",             auth, ex.initiateTransfer);
router.get("/status/:id",            auth, ex.getTransferStatus);
router.get("/transactions",          auth, ex.getTransactions);
router.get("/purpose-codes",               ex.getPurposeCodes);

module.exports = router;
