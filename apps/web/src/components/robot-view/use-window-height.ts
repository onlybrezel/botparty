import { useEffect } from 'react';

/** Some phone browsers count their own bars as part of 100svh. The window height leaves them out. */
export function useWindowHeight() {
  useEffect(() => {
    const root = document.documentElement;
    const sync = () => root.style.setProperty('--window-height', `${window.innerHeight}px`);
    sync();
    window.addEventListener('resize', sync);
    return () => {
      window.removeEventListener('resize', sync);
      root.style.removeProperty('--window-height');
    };
  }, []);
}
