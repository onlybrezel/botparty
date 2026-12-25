/** Chrome on Android has the class but throws when it is used. */
const canShow = () => 'Notification' in window && !/Android/i.test(navigator.userAgent);

export function showBrowserNotification(title: string, body: string, tag: string) {
  if (!canShow() || Notification.permission !== 'granted') return;
  try {
    new Notification(title, { body, tag });
  } catch (error) {
    console.error('Failed to show a notification', error);
  }
}

/** True when the visitor has not been asked yet. */
export function canAskForNotifications() {
  return canShow() && Notification.permission === 'default';
}
