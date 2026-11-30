const UserIdentity = require('../models/UserIdentity');

const ACTIVE_THRESHOLD_MS = 90 * 1000;
const DB_SYNC_INTERVAL_MS = 60 * 1000;

const lastActiveMap = new Map();
const lastDbSyncMap = new Map();

const markUserActive = (userId) => {
    if (!userId) return;
    const key = String(userId);
    const now = Date.now();
    lastActiveMap.set(key, now);

    const prevDbSync = lastDbSyncMap.get(key) || 0;
    if (now - prevDbSync >= DB_SYNC_INTERVAL_MS) {
        lastDbSyncMap.set(key, now);
        UserIdentity.updateOne({ _id: key }, { $set: { lastSeenAt: new Date(now) } }).catch(() => {
            // Non-blocking presence update
        });
    }
};

const isUserActiveOnSite = (userId, fallbackLastSeenAt = null, thresholdMs = ACTIVE_THRESHOLD_MS) => {
    const now = Date.now();
    const memTs = userId ? lastActiveMap.get(String(userId)) : null;
    if (memTs && now - memTs <= thresholdMs) {
        return true;
    }
    if (fallbackLastSeenAt) {
        const dbTs = new Date(fallbackLastSeenAt).getTime();
        if (!Number.isNaN(dbTs) && now - dbTs <= thresholdMs) {
            return true;
        }
    }
    return false;
};

const markUserOffline = (userId) => {
    if (!userId) return;
    const key = String(userId);
    lastActiveMap.delete(key);
    lastDbSyncMap.delete(key);
    UserIdentity.updateOne({ _id: key }, { $set: { lastSeenAt: null } }).catch(() => {
        // Non-blocking presence update
    });
};

module.exports = {
    ACTIVE_THRESHOLD_MS,
    markUserActive,
    markUserOffline,
    isUserActiveOnSite,
};
