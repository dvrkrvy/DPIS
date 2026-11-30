const crypto = require('crypto');
const nodemailer = require('nodemailer');
const webpush = require('web-push');
const Appointment = require('../models/Appointment');
const Message = require('../models/Message');
const NotificationLog = require('../models/NotificationLog');
const UserIdentity = require('../models/UserIdentity');
const { isUserActiveOnSite } = require('../utils/presence');

let cachedTransporter = null;
let cachedSmtpKey = '';
let lastTelegramUpdateId = 0;

// Web Push VAPID keys (read from env, or auto-generated fallback for local dev)
let runtimeVapidKeys = null;
let vapidConfigured = false;

const getVapidConfig = () => {
    const pub = (process.env.VAPID_PUBLIC_KEY || '').trim();
    const priv = (process.env.VAPID_PRIVATE_KEY || '').trim();
    const rawSubject = (process.env.VAPID_SUBJECT || 'mailto:admin@dpis.local').trim();
    const subject = rawSubject.startsWith('mailto:') || rawSubject.startsWith('https://')
        ? rawSubject
        : `mailto:${rawSubject}`;

    if (pub && priv) {
        try {
            if (!vapidConfigured) {
                webpush.setVapidDetails(subject, pub, priv);
                vapidConfigured = true;
            }
            return { publicKey: pub, privateKey: priv, subject, persistent: true };
        } catch (err) {
            console.warn('[DPIS Notifications] Invalid VAPID env keys, falling back to dev keys:', err.message);
            vapidConfigured = false;
        }
    }

    if (!runtimeVapidKeys) {
        runtimeVapidKeys = webpush.generateVAPIDKeys();
    }
    try {
        if (!vapidConfigured) {
            webpush.setVapidDetails(subject, runtimeVapidKeys.publicKey, runtimeVapidKeys.privateKey);
            vapidConfigured = true;
        }
    } catch {
        // Safe guard
    }

    return {
        publicKey: runtimeVapidKeys.publicKey,
        privateKey: runtimeVapidKeys.privateKey,
        subject,
        persistent: false,
    };
};

const isEmailConfigured = () => Boolean((process.env.SMTP_USER || '').trim() && (process.env.SMTP_PASS || '').trim());

const isTelegramConfigured = () => Boolean((process.env.TELEGRAM_BOT_TOKEN || '').trim());

const getTelegramBotUsername = () => (process.env.TELEGRAM_BOT_USERNAME || '').replace(/^@/, '').trim();

const getEmailTransporter = () => {
    if (!isEmailConfigured()) return null;
    const host = (process.env.SMTP_HOST || 'smtp.gmail.com').trim();
    const port = Number(process.env.SMTP_PORT || 587);
    const secure = String(process.env.SMTP_SECURE || '').toLowerCase() === 'true' || port === 465;
    const user = process.env.SMTP_USER.trim();
    const pass = process.env.SMTP_PASS.trim();
    const cacheKey = `${host}:${port}:${secure}:${user}`;

    if (!cachedTransporter || cachedSmtpKey !== cacheKey) {
        cachedTransporter = nodemailer.createTransport({
            host,
            port,
            secure,
            auth: { user, pass },
        });
        cachedSmtpKey = cacheKey;
    }
    return cachedTransporter;
};

const maskEmail = (email) => {
    if (!email || !email.includes('@')) return '';
    const [local, domain] = email.split('@');
    const head = local.slice(0, 2);
    return `${head}${'•'.repeat(Math.max(2, local.length - 2))}@${domain}`;
};

const sendEmailChannel = async ({ user, category, title, body, urlPath = '/dashboard' }) => {
    if (user.notifications?.emailEnabled === false) {
        return { channel: 'EMAIL', status: 'SKIPPED_DISABLED', skipped: true };
    }
    if (!user.email) {
        return { channel: 'EMAIL', status: 'SKIPPED_NOT_CONFIGURED', error: 'No email on account' };
    }
    const target = maskEmail(user.email);
    const transporter = getEmailTransporter();
    if (!transporter) {
        console.info(`[DPIS Email Skipped] to=${target} category=${category} reason=SMTP_NOT_CONFIGURED`);
        const log = await NotificationLog.create({
            recipientId: user._id,
            anonymousId: user.anonymousId || '',
            channel: 'EMAIL',
            category,
            recipientTarget: target,
            title,
            messageBody: body,
            status: 'SKIPPED_NOT_CONFIGURED',
            error: 'Set SMTP_USER and SMTP_PASS in .env to enable live email delivery',
        });
        return { channel: 'EMAIL', dispatched: false, status: 'SKIPPED_NOT_CONFIGURED', log };
    }

    const portalUrl = `${(process.env.APP_URL || 'http://localhost:5173').replace(/\/$/, '')}${urlPath}`;
    const fromAddr = (process.env.EMAIL_FROM || `DPIS Wellness <${process.env.SMTP_USER.trim()}>`).trim();

    try {
        const info = await transporter.sendMail({
            from: fromAddr,
            to: user.email,
            subject: title,
            text: `${body}\n\nOpen DPIS Portal: ${portalUrl}`,
            html: `
                <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 20px; border: 1px solid #d7e2d5; border-radius: 12px;">
                    <h2 style="color: #33452f; margin: 0 0 12px 0; font-size: 18px;">${title}</h2>
                    <p style="color: #2c312b; font-size: 14px; line-height: 1.5; margin: 0 0 18px 0;">${body}</p>
                    <a href="${portalUrl}" style="display: inline-block; background: #33452f; color: #ffffff; text-decoration: none; padding: 10px 18px; border-radius: 8px; font-weight: bold; font-size: 13px;">Open DPIS Portal</a>
                    <p style="color: #6b7268; font-size: 11px; margin-top: 18px;">Confidential alert from DPIS Psychological Wellness System. No clinical records are transmitted via email.</p>
                </div>
            `,
        });
        console.info(`[DPIS Email Sent] to=${target} category=${category} id=${info.messageId}`);
        const log = await NotificationLog.create({
            recipientId: user._id,
            anonymousId: user.anonymousId || '',
            channel: 'EMAIL',
            category,
            recipientTarget: target,
            title,
            messageBody: body,
            status: 'SENT',
            providerMessageId: info.messageId || '',
        });
        return { channel: 'EMAIL', dispatched: true, status: 'SENT', log };
    } catch (err) {
        console.warn(`[DPIS Email Failed] to=${target} err=${err.message}`);
        const log = await NotificationLog.create({
            recipientId: user._id,
            anonymousId: user.anonymousId || '',
            channel: 'EMAIL',
            category,
            recipientTarget: target,
            title,
            messageBody: body,
            status: 'FAILED',
            error: err.message,
        });
        return { channel: 'EMAIL', dispatched: false, status: 'FAILED', error: err.message, log };
    }
};

const sendTelegramChannel = async ({ user, category, title, body }) => {
    if (user.notifications?.telegramEnabled === false) {
        return { channel: 'TELEGRAM', status: 'SKIPPED_DISABLED', skipped: true };
    }
    const chatId = (user.notifications?.telegramChatId || '').trim();
    if (!chatId) {
        return { channel: 'TELEGRAM', status: 'SKIPPED_NOT_CONFIGURED', skipped: true };
    }
    const target = user.notifications?.telegramUsername ? `@${user.notifications.telegramUsername}` : `Chat ${chatId}`;
    const botToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
    if (!botToken) {
        console.info(`[DPIS Telegram Skipped] to=${target} category=${category} reason=BOT_TOKEN_NOT_CONFIGURED`);
        const log = await NotificationLog.create({
            recipientId: user._id,
            anonymousId: user.anonymousId || '',
            channel: 'TELEGRAM',
            category,
            recipientTarget: target,
            title,
            messageBody: body,
            status: 'SKIPPED_NOT_CONFIGURED',
            error: 'Set TELEGRAM_BOT_TOKEN in .env to enable Telegram alerts',
        });
        return { channel: 'TELEGRAM', dispatched: false, status: 'SKIPPED_NOT_CONFIGURED', log };
    }

    const portalUrl = `${(process.env.APP_URL || 'http://localhost:5173').replace(/\/$/, '')}/dashboard`;
    const fullText = `${title}\n\n${body}\n\nOpen DPIS: ${portalUrl}`;

    try {
        const resp = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                chat_id: chatId,
                text: fullText,
                disable_web_page_preview: true,
            }),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.ok) {
            throw new Error(data.description || `Telegram HTTP ${resp.status}`);
        }
        const msgId = String(data.result?.message_id || '');
        console.info(`[DPIS Telegram Sent] to=${target} category=${category} id=${msgId}`);
        const log = await NotificationLog.create({
            recipientId: user._id,
            anonymousId: user.anonymousId || '',
            channel: 'TELEGRAM',
            category,
            recipientTarget: target,
            title,
            messageBody: body,
            status: 'SENT',
            providerMessageId: msgId,
        });
        return { channel: 'TELEGRAM', dispatched: true, status: 'SENT', log };
    } catch (err) {
        console.warn(`[DPIS Telegram Failed] to=${target} err=${err.message}`);
        const log = await NotificationLog.create({
            recipientId: user._id,
            anonymousId: user.anonymousId || '',
            channel: 'TELEGRAM',
            category,
            recipientTarget: target,
            title,
            messageBody: body,
            status: 'FAILED',
            error: err.message,
        });
        return { channel: 'TELEGRAM', dispatched: false, status: 'FAILED', error: err.message, log };
    }
};

const sendBrowserPushChannel = async ({ user, category, title, body, urlPath = '/dashboard' }) => {
    if (user.notifications?.browserPushEnabled === false) {
        return { channel: 'BROWSER_PUSH', status: 'SKIPPED_DISABLED', skipped: true };
    }
    const subs = Array.isArray(user.pushSubscriptions) ? user.pushSubscriptions : [];
    if (subs.length === 0) {
        return { channel: 'BROWSER_PUSH', status: 'SKIPPED_NOT_CONFIGURED', skipped: true };
    }

    getVapidConfig();
    const payload = JSON.stringify({
        title,
        body,
        url: urlPath,
        tag: `dpis-${category.toLowerCase()}`,
    });

    let sentCount = 0;
    const staleEndpoints = [];
    let lastErr = '';

    await Promise.all(
        subs.map(async (sub) => {
            try {
                await webpush.sendNotification(
                    {
                        endpoint: sub.endpoint,
                        expirationTime: sub.expirationTime || null,
                        keys: sub.keys,
                    },
                    payload
                );
                sentCount += 1;
            } catch (err) {
                lastErr = err.message || 'Push send failed';
                if (err.statusCode === 404 || err.statusCode === 410) {
                    staleEndpoints.push(sub.endpoint);
                }
            }
        })
    );

    if (staleEndpoints.length > 0) {
        UserIdentity.updateOne(
            { _id: user._id },
            { $pull: { pushSubscriptions: { endpoint: { $in: staleEndpoints } } } }
        ).catch(() => {});
    }

    const target = `${subs.length} browser${subs.length === 1 ? '' : 's'}`;
    if (sentCount > 0) {
        console.info(`[DPIS BrowserPush Sent] user=${user.anonymousId || user._id} devices=${sentCount} category=${category}`);
        const log = await NotificationLog.create({
            recipientId: user._id,
            anonymousId: user.anonymousId || '',
            channel: 'BROWSER_PUSH',
            category,
            recipientTarget: `${sentCount} device(s)`,
            title,
            messageBody: body,
            status: 'SENT',
        });
        return { channel: 'BROWSER_PUSH', dispatched: true, status: 'SENT', log };
    }

    console.warn(`[DPIS BrowserPush Failed] to=${target} err=${lastErr}`);
    const log = await NotificationLog.create({
        recipientId: user._id,
        anonymousId: user.anonymousId || '',
        channel: 'BROWSER_PUSH',
        category,
        recipientTarget: target,
        title,
        messageBody: body,
        status: 'FAILED',
        error: lastErr || 'Push subscription expired',
    });
    return { channel: 'BROWSER_PUSH', dispatched: false, status: 'FAILED', error: lastErr, log };
};

/**
 * Dispatches multi-channel notifications (Email, Telegram, Browser Web Push) when the user is offline
 * (or always when `force` is true / test).
 */
const notifyUserIfOffline = async ({
    userId,
    category,
    title,
    body,
    urlPath = '/dashboard',
    force = false,
    onlyChannel = null, // optional: 'EMAIL' | 'TELEGRAM' | 'BROWSER_PUSH'
}) => {
    try {
        const user = await UserIdentity.findById(userId).select(
            'email anonymousId lastSeenAt notifications pushSubscriptions'
        );
        if (!user) return { dispatched: false, reason: 'USER_NOT_FOUND', results: [] };

        const isOnline = isUserActiveOnSite(userId, user.lastSeenAt);
        if (!force && isOnline) {
            console.info(`[DPIS Notify Skipped] user=${user.anonymousId || userId} category=${category} reason=USER_ONLINE_ON_SITE`);
            return { dispatched: false, reason: 'USER_ONLINE_ON_SITE', results: [] };
        }

        const tasks = [];
        if (!onlyChannel || onlyChannel === 'EMAIL') {
            tasks.push(sendEmailChannel({ user, category, title, body, urlPath }));
        }
        if (!onlyChannel || onlyChannel === 'TELEGRAM') {
            tasks.push(sendTelegramChannel({ user, category, title, body }));
        }
        if (!onlyChannel || onlyChannel === 'BROWSER_PUSH') {
            tasks.push(sendBrowserPushChannel({ user, category, title, body, urlPath }));
        }

        const results = await Promise.all(tasks);
        const anyDispatched = results.some((r) => r.dispatched);
        return { dispatched: anyDispatched, results };
    } catch (err) {
        return { dispatched: false, reason: 'INTERNAL_ERROR', error: err.message, results: [] };
    }
};

/**
 * Polls Telegram getUpdates for `/start <linkCode>` so users connect Telegram in 1 click without Webhook URLs.
 */
const syncTelegramLinks = async () => {
    const botToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
    if (!botToken) return 0;

    try {
        const url = `https://api.telegram.org/bot${botToken}/getUpdates?timeout=0&offset=${lastTelegramUpdateId + 1}`;
        const resp = await fetch(url);
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.ok || !Array.isArray(data.result)) return 0;

        let linkedCount = 0;
        for (const upd of data.result) {
            if (typeof upd.update_id === 'number' && upd.update_id >= lastTelegramUpdateId) {
                lastTelegramUpdateId = upd.update_id;
            }
            const msg = upd.message;
            if (!msg?.text || !msg?.chat?.id) continue;
            const match = msg.text.trim().match(/^\/start(?:\s+(\S+))?/i);
            if (!match || !match[1]) continue;

            const code = match[1].trim();
            const user = await UserIdentity.findOne({ 'notifications.telegramLinkCode': code });
            if (!user) continue;

            if (!user.notifications) user.notifications = {};
            user.notifications.telegramChatId = String(msg.chat.id);
            user.notifications.telegramUsername = msg.from?.username || msg.chat.username || '';
            user.notifications.telegramEnabled = true;
            user.notifications.telegramLinkCode = '';
            user.markModified('notifications');
            await user.save();
            linkedCount += 1;

            await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    chat_id: String(msg.chat.id),
                    text: 'DPIS Connected! You will now receive offline message alerts and counseling session reminders here.',
                }),
            }).catch(() => {});
            console.info(`[DPIS Telegram] Linked user ${user.anonymousId || user._id} to chat ${msg.chat.id}`);
        }
        return linkedCount;
    } catch {
        return 0;
    }
};

const getTodayDateAndMinutesInTz = () => {
    const tz = process.env.APP_TIMEZONE || 'Asia/Kolkata';
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    }).formatToParts(now);

    const getPart = (type) => parts.find((p) => p.type === type)?.value || '00';
    const dateStr = `${getPart('year')}-${getPart('month')}-${getPart('day')}`;
    const hour = Number(getPart('hour')) % 24;
    const minute = Number(getPart('minute'));
    return { dateStr, nowMinutes: hour * 60 + minute };
};

const parseHHMMToMinutes = (hhmm) => {
    const [h, m] = String(hhmm || '00:00').split(':').map(Number);
    return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
};

const runNotificationBackgroundSweep = async () => {
    try {
        await syncTelegramLinks();

        // 1. Unread clinician messages > 2 minutes old when student is offline
        const twoMinsAgo = new Date(Date.now() - 2 * 60 * 1000);
        const unreadMessages = await Message.find({
            senderRole: 'DOCTOR',
            readByStudent: false,
            offlineNotifiedAt: null,
            createdAt: { $lte: twoMinsAgo },
        })
            .populate('doctorId', 'fullName')
            .limit(40);

        for (const msg of unreadMessages) {
            const docName = msg.doctorId?.fullName ? `Dr. ${msg.doctorId.fullName}` : 'your DPIS clinician';
            const res = await notifyUserIfOffline({
                userId: msg.studentId,
                category: 'MESSAGE',
                title: 'New Confidential Message in DPIS',
                body: `${docName} sent you a confidential message while you were away. Open the DPIS portal to read and reply.`,
            });
            if (res.dispatched) {
                msg.offlineNotifiedAt = new Date();
                await msg.save();
            }
        }

        // 2. Upcoming sessions within 45 mins if student hasn't opened DPIS
        const { dateStr, nowMinutes } = getTodayDateAndMinutesInTz();
        const upcomingSessions = await Appointment.find({
            date: dateStr,
            status: { $in: ['SCHEDULED', 'RESCHEDULED'] },
            reminderSentAt: null,
        })
            .populate('doctorId', 'fullName')
            .limit(40);

        for (const appt of upcomingSessions) {
            const startMin = parseHHMMToMinutes(appt.slotStart);
            const diff = startMin - nowMinutes;
            if (diff >= 0 && diff <= 45) {
                const docName = appt.doctorId?.fullName ? `Dr. ${appt.doctorId.fullName}` : 'your clinician';
                const res = await notifyUserIfOffline({
                    userId: appt.studentId,
                    category: 'SESSION_REMINDER',
                    title: 'Upcoming Counseling Session Reminder',
                    body: `Your DPIS counseling session with ${docName} starts soon today (${appt.date}, ${appt.slot}). Open DPIS to join.`,
                });
                if (res.dispatched) {
                    appt.reminderSentAt = new Date();
                    await appt.save();
                }
            }
        }
    } catch (err) {
        console.warn('[DPIS Notifications Scheduler] Sweep error:', err.message);
    }
};

let schedulerTimer = null;
const startNotificationScheduler = () => {
    if (schedulerTimer) return schedulerTimer;
    const vapid = getVapidConfig();
    console.info(
        `[DPIS Notifications] Channels ready -> Email=${isEmailConfigured() ? 'SMTP_ACTIVE' : 'NEEDS_SMTP_ENV'} | Telegram=${
            isTelegramConfigured() ? 'BOT_ACTIVE' : 'NEEDS_BOT_ENV'
        } | BrowserPush=${vapid.persistent ? 'VAPID_ENV' : 'VAPID_DEV_EPHEMERAL'}`
    );
    schedulerTimer = setInterval(runNotificationBackgroundSweep, 60 * 1000);
    if (typeof schedulerTimer.unref === 'function') {
        schedulerTimer.unref();
    }
    return schedulerTimer;
};

const generateTelegramLinkToken = () => `dpis_${crypto.randomBytes(6).toString('hex')}`;

module.exports = {
    getVapidConfig,
    isEmailConfigured,
    isTelegramConfigured,
    getTelegramBotUsername,
    notifyUserIfOffline,
    syncTelegramLinks,
    runNotificationBackgroundSweep,
    startNotificationScheduler,
    generateTelegramLinkToken,
};
