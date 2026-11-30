import { useEffect, useState } from 'react';
import { notificationApi } from '../services/api';
import {
  isBrowserPushSupported,
  subscribeCurrentBrowserToPush,
  unsubscribeCurrentBrowserFromPush,
} from '../utils/pushNotifications';

export default function NotificationSettingsPanel({ onFeedback }) {
  const [loading, setLoading] = useState(true);
  const [config, setConfig] = useState(null);
  const [manualChatId, setManualChatId] = useState('');
  const [telegramLink, setTelegramLink] = useState({ code: '', deepLink: '' });
  const [busyAction, setBusyAction] = useState('');
  const [showLogs, setShowLogs] = useState(false);

  const applyConfigPayload = (data) => {
    setConfig(data);
    setManualChatId(data?.preferences?.telegramChatId || '');
    if (data?.preferences?.telegramDeepLink || data?.preferences?.telegramLinkCode) {
      setTelegramLink({
        code: data.preferences.telegramLinkCode || '',
        deepLink: data.preferences.telegramDeepLink || '',
      });
    } else if (data?.preferences?.telegramConnected) {
      setTelegramLink({ code: '', deepLink: '' });
    }
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    notificationApi
      .getConfig()
      .then((data) => {
        if (!cancelled) applyConfigPayload(data);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleToggle = async (field, nextVal) => {
    setBusyAction(field);
    onFeedback?.({ type: '', text: '' });
    try {
      const data = await notificationApi.updatePreferences({ [field]: nextVal });
      applyConfigPayload(data);
      onFeedback?.({ type: 'success', text: 'Notification preference updated.' });
    } catch (err) {
      onFeedback?.({ type: 'error', text: err.message || 'Failed to update preference' });
    } finally {
      setBusyAction('');
    }
  };

  const handleSaveChatId = async () => {
    setBusyAction('chatId');
    onFeedback?.({ type: '', text: '' });
    try {
      const data = await notificationApi.updatePreferences({ telegramChatId: manualChatId });
      applyConfigPayload(data);
      onFeedback?.({
        type: 'success',
        text: manualChatId.trim() ? 'Telegram Chat ID saved.' : 'Telegram Chat ID cleared.',
      });
    } catch (err) {
      onFeedback?.({ type: 'error', text: err.message || 'Invalid Telegram Chat ID' });
    } finally {
      setBusyAction('');
    }
  };

  const handleCreateTelegramLink = async () => {
    setBusyAction('tgLink');
    onFeedback?.({ type: '', text: '' });
    try {
      const res = await notificationApi.createTelegramLink();
      setTelegramLink({ code: res.linkCode || '', deepLink: res.deepLink || '' });
      if (res.deepLink) {
        window.open(res.deepLink, '_blank', 'noopener,noreferrer');
      }
      onFeedback?.({ type: 'success', text: res.message });
    } catch (err) {
      onFeedback?.({ type: 'error', text: err.message || 'Could not generate Telegram link' });
    } finally {
      setBusyAction('');
    }
  };

  const handleVerifyTelegram = async () => {
    setBusyAction('tgVerify');
    onFeedback?.({ type: '', text: '' });
    try {
      const res = await notificationApi.verifyTelegramLink();
      applyConfigPayload(res);
      onFeedback?.({ type: res.connected ? 'success' : 'error', text: res.message });
    } catch (err) {
      onFeedback?.({ type: 'error', text: err.message || 'Failed to verify Telegram link' });
    } finally {
      setBusyAction('');
    }
  };

  const handleDisconnectTelegram = async () => {
    setBusyAction('tgDisconnect');
    onFeedback?.({ type: '', text: '' });
    try {
      const res = await notificationApi.disconnectTelegram();
      applyConfigPayload(res);
      setTelegramLink({ code: '', deepLink: '' });
      onFeedback?.({ type: 'success', text: 'Telegram disconnected.' });
    } catch (err) {
      onFeedback?.({ type: 'error', text: err.message || 'Failed to disconnect Telegram' });
    } finally {
      setBusyAction('');
    }
  };

  const handleEnableBrowserPush = async () => {
    setBusyAction('pushEnable');
    onFeedback?.({ type: '', text: '' });
    try {
      const vapidKey = config?.capabilities?.vapidPublicKey;
      const res = await subscribeCurrentBrowserToPush(vapidKey);
      applyConfigPayload(res);
      onFeedback?.({ type: 'success', text: res.message || 'Browser push notifications enabled!' });
    } catch (err) {
      onFeedback?.({ type: 'error', text: err.message || 'Could not enable browser push' });
    } finally {
      setBusyAction('');
    }
  };

  const handleDisableBrowserPush = async () => {
    setBusyAction('pushDisable');
    onFeedback?.({ type: '', text: '' });
    try {
      const res = await unsubscribeCurrentBrowserFromPush();
      applyConfigPayload(res);
      onFeedback?.({ type: 'success', text: 'Browser push subscription removed for this device.' });
    } catch (err) {
      onFeedback?.({ type: 'error', text: err.message || 'Could not remove browser push' });
    } finally {
      setBusyAction('');
    }
  };

  const handleTest = async (channel) => {
    setBusyAction(`test-${channel}`);
    onFeedback?.({ type: '', text: '' });
    try {
      const res = await notificationApi.sendTest(channel);
      setConfig((prev) => (prev ? { ...prev, logs: res.logs || prev.logs } : prev));
      const summary = (res.results || [])
        .map((r) => `${r.channel}: ${r.status}${r.error ? ` (${r.error})` : ''}`)
        .join(' · ');
      onFeedback?.({
        type: res.dispatched ? 'success' : 'error',
        text: summary || 'Notification test executed.',
      });
    } catch (err) {
      onFeedback?.({ type: 'error', text: err.message || 'Failed to send test alert' });
    } finally {
      setBusyAction('');
    }
  };

  const caps = config?.capabilities || {};
  const prefs = config?.preferences || {};
  const logs = config?.logs || [];
  const pushSupported = isBrowserPushSupported();
  const browserPerm = typeof window !== 'undefined' && 'Notification' in window ? window.Notification.permission : 'unsupported';

  return (
    <div className="p-4 rounded-xl bg-surface-container-low/70 dark:bg-surface-container border border-outline-variant/60 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="material-symbols-outlined text-[18px] text-primary dark:text-primary-fixed-dim">
            notifications_active
          </span>
          <span className="text-xs font-bold text-on-surface dark:text-inverse-on-surface">
            Free Offline Alerts (Email · Telegram · Browser Push)
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowLogs((prev) => !prev)}
            className="text-[11px] font-semibold text-primary dark:text-primary-fixed-dim hover:underline cursor-pointer"
          >
            {showLogs ? 'Hide Logs' : `Delivery Log (${logs.length})`}
          </button>
          <button
            type="button"
            disabled={loading || Boolean(busyAction)}
            onClick={() => handleTest('ALL')}
            className="px-2.5 py-1 rounded-lg bg-[#33452f] hover:bg-[#4a5d45] disabled:opacity-50 dark:bg-[#3f573a] dark:hover:bg-[#4e6b48] text-white text-[11px] font-semibold cursor-pointer"
          >
            {busyAction === 'test-ALL' ? 'Testing...' : 'Test All Channels'}
          </button>
        </div>
      </div>

      {loading ? (
        <div className="text-[11px] text-on-surface-variant dark:text-tertiary-fixed-dim">
          Loading notification channels...
        </div>
      ) : (
        <div className="space-y-2.5">
          {/* 1. Email Channel */}
          <div className="p-2.5 rounded-lg bg-surface-container-lowest dark:bg-tertiary border border-outline-variant/50 flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-xs text-on-surface dark:text-inverse-on-surface cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(prefs.emailEnabled)}
                disabled={Boolean(busyAction)}
                onChange={(e) => handleToggle('emailEnabled', e.target.checked)}
                className="rounded border-outline-variant text-primary focus:ring-primary"
              />
              <span className="font-semibold">Email ({prefs.email})</span>
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                  caps.emailConfigured
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                    : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                }`}
              >
                {caps.emailConfigured ? 'SMTP Ready' : 'Set SMTP in .env'}
              </span>
            </label>
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => handleTest('EMAIL')}
              className="px-2 py-1 rounded bg-surface-container-high dark:bg-surface-container text-on-surface dark:text-inverse-on-surface text-[10px] font-semibold cursor-pointer"
            >
              {busyAction === 'test-EMAIL' ? 'Sending...' : 'Test Email'}
            </button>
          </div>

          {/* 2. Telegram Channel */}
          <div className="p-2.5 rounded-lg bg-surface-container-lowest dark:bg-tertiary border border-outline-variant/50 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-xs text-on-surface dark:text-inverse-on-surface cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(prefs.telegramEnabled)}
                  disabled={Boolean(busyAction)}
                  onChange={(e) => handleToggle('telegramEnabled', e.target.checked)}
                  className="rounded border-outline-variant text-primary focus:ring-primary"
                />
                <span className="font-semibold">Telegram Bot</span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                    prefs.telegramConnected
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                      : caps.telegramConfigured
                      ? 'bg-surface-container-high dark:bg-surface-container text-on-surface-variant'
                      : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  }`}
                >
                  {prefs.telegramConnected
                    ? `Linked ${prefs.telegramUsername ? `(@${prefs.telegramUsername})` : `(${prefs.telegramChatId})`}`
                    : caps.telegramConfigured
                    ? 'Not Linked'
                    : 'Set TELEGRAM_BOT_TOKEN in .env'}
                </span>
              </label>

              <div className="flex items-center gap-1.5">
                {prefs.telegramConnected ? (
                  <>
                    <button
                      type="button"
                      disabled={Boolean(busyAction)}
                      onClick={() => handleTest('TELEGRAM')}
                      className="px-2 py-1 rounded bg-surface-container-high dark:bg-surface-container text-on-surface dark:text-inverse-on-surface text-[10px] font-semibold cursor-pointer"
                    >
                      {busyAction === 'test-TELEGRAM' ? 'Sending...' : 'Test Telegram'}
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busyAction)}
                      onClick={handleDisconnectTelegram}
                      className="px-2 py-1 rounded bg-rose-500/10 text-rose-600 dark:text-rose-400 text-[10px] font-semibold cursor-pointer"
                    >
                      Disconnect
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={Boolean(busyAction)}
                      onClick={handleCreateTelegramLink}
                      className="px-2.5 py-1 rounded bg-[#33452f] hover:bg-[#4a5d45] text-white text-[10px] font-semibold cursor-pointer"
                    >
                      {busyAction === 'tgLink' ? 'Generating...' : 'Connect Telegram'}
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busyAction)}
                      onClick={handleVerifyTelegram}
                      className="px-2 py-1 rounded bg-surface-container-high dark:bg-surface-container text-on-surface dark:text-inverse-on-surface text-[10px] font-semibold cursor-pointer"
                    >
                      {busyAction === 'tgVerify' ? 'Checking...' : 'Verify Link'}
                    </button>
                  </>
                )}
              </div>
            </div>

            {!prefs.telegramConnected && telegramLink.code && (
              <div className="text-[11px] text-on-surface-variant dark:text-tertiary-fixed-dim bg-surface-container-low dark:bg-surface-container px-2.5 py-2 rounded border border-outline-variant/40">
                {telegramLink.deepLink ? (
                  <>
                    Open{' '}
                    <a
                      href={telegramLink.deepLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-primary dark:text-primary-fixed-dim font-bold underline"
                    >
                      {telegramLink.deepLink}
                    </a>
                    , tap <strong>Start</strong> in Telegram, then click <strong>Verify Link</strong>.
                  </>
                ) : (
                  <>
                    Send <code className="font-mono font-bold">/start {telegramLink.code}</code> to your DPIS Telegram bot, then click <strong>Verify Link</strong>.
                  </>
                )}
              </div>
            )}

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={manualChatId}
                onChange={(e) => setManualChatId(e.target.value)}
                placeholder="Or paste numeric Telegram Chat ID"
                className="flex-1 px-2.5 py-1 rounded bg-surface-container-low dark:bg-surface-container border border-outline-variant/50 text-[11px] text-on-surface dark:text-inverse-on-surface"
              />
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={handleSaveChatId}
                className="px-2.5 py-1 rounded bg-surface-container-high dark:bg-surface-container text-on-surface dark:text-inverse-on-surface text-[10px] font-semibold cursor-pointer"
              >
                Save Chat ID
              </button>
            </div>
          </div>

          {/* 3. Browser Web Push Channel */}
          <div className="p-2.5 rounded-lg bg-surface-container-lowest dark:bg-tertiary border border-outline-variant/50 flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-xs text-on-surface dark:text-inverse-on-surface cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(prefs.browserPushEnabled)}
                disabled={Boolean(busyAction)}
                onChange={(e) => handleToggle('browserPushEnabled', e.target.checked)}
                className="rounded border-outline-variant text-primary focus:ring-primary"
              />
              <span className="font-semibold">Browser Push</span>
              <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-primary/10 text-primary dark:text-primary-fixed-dim">
                {prefs.pushDeviceCount > 0
                  ? `${prefs.pushDeviceCount} device(s)`
                  : pushSupported
                  ? `Permission: ${browserPerm}`
                  : 'Unsupported'}
              </span>
            </label>

            <div className="flex items-center gap-1.5">
              {pushSupported && (
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={handleEnableBrowserPush}
                  className="px-2.5 py-1 rounded bg-[#33452f] hover:bg-[#4a5d45] text-white text-[10px] font-semibold cursor-pointer"
                >
                  {busyAction === 'pushEnable' ? 'Enabling...' : 'Enable on This Browser'}
                </button>
              )}
              {prefs.pushDeviceCount > 0 && (
                <>
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={() => handleTest('BROWSER_PUSH')}
                    className="px-2 py-1 rounded bg-surface-container-high dark:bg-surface-container text-on-surface dark:text-inverse-on-surface text-[10px] font-semibold cursor-pointer"
                  >
                    {busyAction === 'test-BROWSER_PUSH' ? 'Sending...' : 'Test Push'}
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={handleDisableBrowserPush}
                    className="px-2 py-1 rounded bg-rose-500/10 text-rose-600 dark:text-rose-400 text-[10px] font-semibold cursor-pointer"
                  >
                    Remove
                  </button>
                </>
              )}
            </div>
          </div>

          {showLogs && (
            <div className="pt-2 border-t border-outline-variant/40 max-h-40 overflow-y-auto space-y-1.5">
              {logs.length === 0 ? (
                <p className="text-[11px] text-on-surface-variant dark:text-tertiary-fixed-dim">
                  No offline alerts dispatched yet.
                </p>
              ) : (
                logs.map((log) => (
                  <div
                    key={log._id}
                    className="p-2 rounded bg-surface-container-lowest dark:bg-tertiary border border-outline-variant/40 text-[11px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-primary dark:text-primary-fixed-dim">
                        [{log.channel}] {log.category} · {log.status}
                      </span>
                      <span className="text-[10px] text-on-surface-variant">
                        {new Date(log.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-on-surface dark:text-inverse-on-surface mt-0.5">{log.messageBody}</p>
                    {log.error && (
                      <p className="text-[10px] text-rose-600 dark:text-rose-400 mt-0.5">{log.error}</p>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
