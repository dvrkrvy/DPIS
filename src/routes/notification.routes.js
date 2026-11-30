const express = require('express');
const router = express.Router();
const { verifyToken, requireRole } = require('../middleware/auth');
const {
    getNotificationConfig,
    updateNotificationPreferences,
    createTelegramLink,
    verifyTelegramLink,
    disconnectTelegram,
    subscribeBrowserPush,
    unsubscribeBrowserPush,
    sendTestNotification,
} = require('../controllers/notification.controller');

router.use(verifyToken, requireRole('USER', 'DOCTOR'));

router.get('/config', getNotificationConfig);
router.put('/preferences', updateNotificationPreferences);
router.post('/telegram/link-code', createTelegramLink);
router.post('/telegram/verify', verifyTelegramLink);
router.delete('/telegram', disconnectTelegram);
router.post('/push/subscribe', subscribeBrowserPush);
router.post('/push/unsubscribe', unsubscribeBrowserPush);
router.post('/test', sendTestNotification);

module.exports = router;
