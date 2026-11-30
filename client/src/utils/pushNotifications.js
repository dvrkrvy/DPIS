import { notificationApi } from '../services/api';

export const isBrowserPushSupported = () =>
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  'PushManager' in window &&
  'Notification' in window;

const urlBase64ToUint8Array = (base64String) => {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
};

export const subscribeCurrentBrowserToPush = async (vapidPublicKey) => {
  if (!isBrowserPushSupported()) {
    throw new Error('Browser push notifications are not supported in this browser.');
  }
  if (!vapidPublicKey) {
    throw new Error('Missing Web Push VAPID public key from server.');
  }

  const permission = await window.Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error(
      permission === 'denied'
        ? 'Browser notification permission is blocked. Enable notifications in your browser site settings.'
        : 'Browser notification permission was dismissed.'
    );
  }

  await navigator.serviceWorker.register('/sw.js');
  const registration = await navigator.serviceWorker.ready;

  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
    });
  }

  return notificationApi.subscribePush(subscription.toJSON());
};

export const unsubscribeCurrentBrowserFromPush = async () => {
  if (!isBrowserPushSupported()) {
    return notificationApi.unsubscribePush('');
  }
  const registration = await navigator.serviceWorker.getRegistration('/sw.js');
  const sub = registration ? await registration.pushManager.getSubscription() : null;
  const endpoint = sub?.endpoint || '';
  if (sub) {
    await sub.unsubscribe().catch(() => {});
  }
  return notificationApi.unsubscribePush(endpoint);
};
