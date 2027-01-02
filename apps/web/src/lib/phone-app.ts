import { useSyncExternalStore } from 'react';

/** The BotParty app for phones (apps/mobile) shows this website. */
export const isPhoneApp = () => navigator.userAgent.includes('BotPartyApp');

function onVisibilityChange(listener: () => void) {
  document.addEventListener('visibilitychange', listener);
  return () => document.removeEventListener('visibilitychange', listener);
}

/** True while the phone shows another app. A hidden browser tab does not count: its sound goes on on purpose. */
export const usePhoneAppLeft = () =>
  useSyncExternalStore(onVisibilityChange, () => document.hidden && isPhoneApp(), () => false);
