const router = require("express").Router();
const auth = require("../middleware/auth");
const c = require("../controllers/cashbackController");

router.post("/predict", auth, c.predictCashback);
router.post("/track", auth, c.trackCashback);
router.post("/update", auth, c.updateCashback);
router.get("/dashboard", auth, c.getDashboard);

module.exports = router;


