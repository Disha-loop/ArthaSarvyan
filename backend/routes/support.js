const router = require('express').Router();
const auth   = require('../middleware/auth');
const c      = require('../controllers/supportController');

// Auth is optional — guests can also raise tickets
router.post('/ticket', (req, res, next) => {
  const token = req.headers['authorization']?.split(' ')[1] || req.query.token;
  if (token) {
    const jwt = require('jsonwebtoken');
    try {
      req.user = jwt.verify(token, process.env.JWT_SECRET);
    } catch(e) {}
  }
  next();
}, c.raiseTicket);

module.exports = router;
