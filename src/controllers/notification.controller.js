const NotificationLog = require('../models/NotificationLog');
const UserIdentity = require('../models/UserIdentity');
const {
    generateTelegramLinkToken,
    getTelegramBotUsername,
    getVapidConfig,
    isEmailConfigured,
    isTelegramConfigured,
    notifyUserIfOffline,
    syncTelegramLinks,
} = require('../services/notification.service');

const buildConfigPayload = (user, logs = []) => {
    const n = user.notifications || {};
    const vapid = getVapidConfig();
    const botUsername = getTelegramBotUsername();

    return {
        capabilities: {
            emailConfigured: isEmailConfigured(),
            telegramConfigured: isTelegramConfigured(),
            telegramBotUsername: botUsername,
            browserPushConfigured: true,
            vapidPersistent: vapid.persistent,
            vapidPublicKey: vapid.publicKey,
        },
        preferences: {
            email: user.email,
            emailEnabled: n.emailEnabled !== false,
            telegramEnabled: n.telegramEnabled !== false,
            telegramConnected: Boolean(n.telegramChatId),
            telegramChatId: n.telegramChatId || '',
            telegramUsername: n.telegramUsername || '',
            telegramLinkCode: n.telegramLinkCode || '',
            telegramDeepLink:
                botUsername && n.telegramLinkCode
                    ? `https://t.me/${botUsername}?start=${encodeURIComponent(n.telegramLinkCode)}`
                    : '',
            browserPushEnabled: n.browserPushEnabled !== false,
            pushDeviceCount: Array.isArray(user.pushSubscriptions) ? user.pushSubscriptions.length : 0,
        },
        logs,
    };
};

const getNotificationConfig = async (req, res) => {
    try {
        const [user, logs] = await Promise.all([
            UserIdentity.findById(req.user.userId).select('email notifications pushSubscriptions'),
            NotificationLog.find({ recipientId: req.user.userId }).sort({ createdAt: -1 }).limit(30).lean(),
        ]);
        if (!user) return res.status(404).json({ message: 'User not found' });
        return res.json(buildConfigPayload(user, logs));
    } catch (err) {
        return res.status(500).json({ message: 'Failed to load notification settings', error: err.message });
    }
};

const updateNotificationPreferences = async (req, res) => {
    try {
        const user = await UserIdentity.findById(req.user.userId).select('email notifications pushSubscriptions');
        if (!user) return res.status(404).json({ message: 'User not found' });
        if (!user.notifications) user.notifications = {};

        const { emailEnabled, telegramEnabled, telegramChatId, browserPushEnabled } = req.body || {};

        if (emailEnabled !== undefined) {
            user.notifications.emailEnabled = Boolean(emailEnabled);
        }
        if (telegramEnabled !== undefined) {
            user.notifications.telegramEnabled = Boolean(telegramEnabled);
        }
        if (telegramChatId !== undefined) {
            const cleanChat = String(telegramChatId || '').trim();
            if (cleanChat && !/^-?\d{5,20}$/.test(cleanChat)) {
                return res.status(400).json({ message: 'Telegram Chat ID must be a numeric ID (e.g. 123456789)' });
            }
            user.notifications.telegramChatId = cleanChat;
            if (!cleanChat) {
                user.notifications.telegramUsername = '';
            }
        }
        if (browserPushEnabled !== undefined) {
            user.notifications.browserPushEnabled = Boolean(browserPushEnabled);
        }

        user.markModified('notifications');
        await user.save();

        const logs = await NotificationLog.find({ recipientId: user._id }).sort({ createdAt: -1 }).limit(30).lean();
        return res.json({
            message: 'Notification preferences saved',
            ...buildConfigPayload(user, logs),
        });
    } catch (err) {
        return res.status(500).json({ message: 'Failed to update notification preferences', error: err.message });
    }
};

const createTelegramLink = async (req, res) => {
    try {
        const user = await UserIdentity.findById(req.user.userId).select('email notifications pushSubscriptions');
        if (!user) return res.status(404).json({ message: 'User not found' });
        if (!user.notifications) user.notifications = {};

        const code = generateTelegramLinkToken();
        user.notifications.telegramLinkCode = code;
        user.markModified('notifications');
        await user.save();

        const botUsername = getTelegramBotUsername();
        const deepLink = botUsername
            ? `https://t.me/${botUsername}?start=${encodeURIComponent(code)}`
            : '';

        return res.json({
            message: botUsername
                ? 'Open the Telegram link and press Start, then click Verify Telegram Link.'
                : 'Generated link code. Send /start <code> to your configured Telegram bot, then click Verify.',
            linkCode: code,
            deepLink,
        });
    } catch (err) {
        return res.status(500).json({ message: 'Failed to generate Telegram link', error: err.message });
    }
};

const verifyTelegramLink = async (req, res) => {
    try {
        await syncTelegramLinks();
        const [user, logs] = await Promise.all([
            UserIdentity.findById(req.user.userId).select('email notifications pushSubscriptions'),
            NotificationLog.find({ recipientId: req.user.userId }).sort({ createdAt: -1 }).limit(30).lean(),
        ]);
        if (!user) return res.status(404).json({ message: 'User not found' });

        const connected = Boolean(user.notifications?.telegramChatId);
        return res.json({
            connected,
            message: connected
                ? `Telegram linked cleanly${user.notifications.telegramUsername ? ` (@${user.notifications.telegramUsername})` : ''}!`
                : 'Not linked yet. Make sure you clicked Start inside your DPIS Telegram bot first, then click Verify again.',
            ...buildConfigPayload(user, logs),
        });
    } catch (err) {
        return res.status(500).json({ message: 'Failed to verify Telegram connection', error: err.message });
    }
};

const disconnectTelegram = async (req, res) => {
    try {
        const user = await UserIdentity.findById(req.user.userId).select('email notifications pushSubscriptions');
        if (!user) return res.status(404).json({ message: 'User not found' });
        if (!user.notifications) user.notifications = {};

        user.notifications.telegramChatId = '';
        user.notifications.telegramUsername = '';
        user.notifications.telegramLinkCode = '';
        user.markModified('notifications');
        await user.save();

        const logs = await NotificationLog.find({ recipientId: user._id }).sort({ createdAt: -1 }).limit(30).lean();
        return res.json({
            message: 'Telegram disconnected',
            ...buildConfigPayload(user, logs),
        });
    } catch (err) {
        return res.status(500).json({ message: 'Failed to disconnect Telegram', error: err.message });
    }
};

const subscribeBrowserPush = async (req, res) => {
    try {
        const { subscription } = req.body || {};
        if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
            return res.status(400).json({ message: 'Invalid browser PushSubscription payload' });
        }

        const user = await UserIdentity.findById(req.user.userId).select('email notifications pushSubscriptions');
        if (!user) return res.status(404).json({ message: 'User not found' });

        if (!user.notifications) user.notifications = {};
        user.notifications.browserPushEnabled = true;

        const existing = Array.isArray(user.pushSubscriptions) ? user.pushSubscriptions : [];
        const filtered = existing.filter((s) => s.endpoint !== subscription.endpoint);
        filtered.push({
            endpoint: subscription.endpoint,
            expirationTime: subscription.expirationTime || null,
            keys: {
                p256dh: subscription.keys.p256dh,
                auth: subscription.keys.auth,
            },
            userAgent: String(req.headers['user-agent'] || '').slice(0, 180),
        });
        user.pushSubscriptions = filtered.slice(-5); // Keep up to 5 recent devices per account
        user.markModified('notifications');
        await user.save();

        const logs = await NotificationLog.find({ recipientId: user._id }).sort({ createdAt: -1 }).limit(30).lean();
        return res.json({
            message: 'Browser push notifications enabled on this device!',
            ...buildConfigPayload(user, logs),
        });
    } catch (err) {
        return res.status(500).json({ message: 'Failed to save browser push subscription', error: err.message });
    }
};

const unsubscribeBrowserPush = async (req, res) => {
    try {
        const { endpoint } = req.body || {};
        const user = await UserIdentity.findById(req.user.userId).select('email notifications pushSubscriptions');
        if (!user) return res.status(404).json({ message: 'User not found' });

        if (endpoint) {
            user.pushSubscriptions = (user.pushSubscriptions || []).filter((s) => s.endpoint !== endpoint);
        } else {
            user.pushSubscriptions = [];
            if (!user.notifications) user.notifications = {};
            user.notifications.browserPushEnabled = false;
            user.markModified('notifications');
        }
        await user.save();

        const logs = await NotificationLog.find({ recipientId: user._id }).sort({ createdAt: -1 }).limit(30).lean();
        return res.json({
            message: 'Browser push subscription updated',
            ...buildConfigPayload(user, logs),
        });
    } catch (err) {
        return res.status(500).json({ message: 'Failed to remove browser push subscription', error: err.message });
    }
};

const sendTestNotification = async (req, res) => {
    try {
        const { channel } = req.body || {};
        const onlyChannel = ['EMAIL', 'TELEGRAM', 'BROWSER_PUSH'].includes(channel) ? channel : null;

        const user = await UserIdentity.findById(req.user.userId).select('fullName');
        if (!user) return res.status(404).json({ message: 'User not found' });

        const outcome = await notifyUserIfOffline({
            userId: req.user.userId,
            category: 'TEST',
            title: 'DPIS Test Notification',
            body: `Hello ${user.fullName}, your DPIS alert channel test succeeded. Offline messages and counseling reminders will reach you here.`,
            force: true,
            onlyChannel,
        });

        const logs = await NotificationLog.find({ recipientId: req.user.userId }).sort({ createdAt: -1 }).limit(30).lean();
        return res.json({
            dispatched: outcome.dispatched,
            results: outcome.results,
            logs,
        });
    } catch (err) {
        return res.status(500).json({ message: 'Failed to send test notification', error: err.message });
    }
};

module.exports = {
    getNotificationConfig,
    updateNotificationPreferences,
    createTelegramLink,
    verifyTelegramLink,
    disconnectTelegram,
    subscribeBrowserPush,
    unsubscribeBrowserPush,
    sendTestNotification,
};
