const express = require('express');
const {
    register,
    login,
    logout,
    verifyInviteCode,
    checkEmailDomain,
    getOrganizations,
} = require('../controllers/auth.controller');
const { verifyToken } = require('../middleware/auth');

const router = express.Router();

router.post('/register', register);
router.post('/login', login);
router.post('/logout', verifyToken, logout);
router.get('/invite/:code', verifyInviteCode);
router.get('/check-domain', checkEmailDomain);
router.get('/organizations', getOrganizations);

module.exports = router;
