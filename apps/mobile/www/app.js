// The app runs this in every page before the page's own code. It adds the browser functions that the
// web views of Android and iPhone do not have, so the website needs no code of its own for the app.
(() => {
  const PHONE_ON_ITS_SIDE = '(orientation: landscape) and (max-height: 540px) and (pointer: coarse)';
  const VIDEO_CHECK_MS = 5000;

  // Looked up on every call: the bridge may be added to the page after this script.
  const native = (method, options = {}) => window.Capacitor.nativePromise('Phone', method, options);
  const send = (method, options) => void native(method, options).catch(() => undefined);
  const isIos = /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent);
  const define = (target, name, value) =>
    Object.defineProperty(target, name, { configurable: true, ...value });

  const sideways = window.matchMedia(PHONE_ON_ITS_SIDE);
  const light = window.matchMedia('(prefers-color-scheme: light)');
  const locks = new Set();
  let fullscreen = null;
  let sent = '';

  // ─── What the phone has to know about the page ────────────────

  const videoPlays = () =>
    [...document.querySelectorAll('video')].some((video) => !video.paused && video.videoWidth > 0);

  const themeChoice = () => {
    try {
      const { theme } = JSON.parse(localStorage.getItem('botparty.preferences.v2')).state;
      return theme === 'dark' || theme === 'light' ? theme : 'system';
    } catch {
      return 'system';
    }
  };

  const update = () => {
    const shown = document.documentElement?.dataset.theme ?? (light.matches ? 'light' : 'dark');
    const state = {
      fullscreen: fullscreen !== null,
      hideBars: fullscreen !== null || sideways.matches,
      black: fullscreen !== null || (sideways.matches && location.pathname.startsWith('/robot/')),
      dark: shown === 'dark',
      theme: themeChoice(),
      awake: !document.hidden && (locks.size > 0 || videoPlays()),
    };
    const text = JSON.stringify(state);
    if (text === sent) return;
    sent = text;
    send('show', state);
  };

  const style = new CSSStyleSheet();
  style.replaceSync(`
    ::-webkit-scrollbar { display: none; }
    [data-app-fullscreen] {
      position: fixed !important; inset: 0 !important; z-index: 60 !important; margin: 0 !important;
      width: auto !important; height: auto !important; min-height: 0 !important;
    }
  `);

  // ─── Fullscreen: the element covers the page, the phone turns and hides its bars ───

  const left = new MutationObserver(() => {
    if (!fullscreen?.isConnected) setFullscreen(null);
  });

  const setFullscreen = (element) => {
    if (element === fullscreen) return;
    fullscreen?.removeAttribute('data-app-fullscreen');
    left.disconnect();
    fullscreen = element;
    if (element) {
      element.setAttribute('data-app-fullscreen', '');
      left.observe(document, { childList: true, subtree: true });
    }
    update();
    document.dispatchEvent(new Event('fullscreenchange'));
  };

  define(Element.prototype, 'requestFullscreen', {
    value() {
      setFullscreen(this);
      return Promise.resolve();
    },
  });
  define(Document.prototype, 'exitFullscreen', {
    value() {
      setFullscreen(null);
      return Promise.resolve();
    },
  });
  define(Document.prototype, 'fullscreenElement', { get: () => fullscreen });
  define(Document.prototype, 'fullscreenEnabled', { get: () => true });

  // ─── Screen stays on ──────────────────────────────────────────

  define(navigator, 'wakeLock', {
    value: {
      async request() {
        if (document.hidden) throw new DOMException('The page is not visible', 'NotAllowedError');
        const lock = new EventTarget();
        lock.type = 'screen';
        lock.released = false;
        lock.release = async () => {
          if (!locks.delete(lock)) return;
          lock.released = true;
          update();
          lock.dispatchEvent(new Event('release'));
        };
        locks.add(lock);
        update();
        return lock;
      },
    },
  });

  // ─── Vibration, sharing, files ────────────────────────────────

  if (isIos) {
    define(navigator, 'vibrate', {
      value: () => {
        send('buzz');
        return true;
      },
    });
  } else {
    define(navigator, 'share', {
      value: ({ title = '', text = '', url = '' } = {}) =>
        native('share', { title, text: [text, url].filter(Boolean).join('\n') }),
    });
  }

  // Everything that is held down has this class: arrows, pads, the buttons in the arena, the emergency stop.
  window.addEventListener(
    'pointerdown',
    (event) => {
      if (event.target instanceof Element && event.target.closest('button.touch-none')) send('tap');
    },
    { capture: true, passive: true },
  );

  // Web views cannot download what the page made itself. The page may not fetch its own "blob:" addresses either.
  const files = new Map();
  const { createObjectURL, revokeObjectURL } = URL;
  URL.createObjectURL = (file) => {
    const address = createObjectURL.call(URL, file);
    files.set(address, file);
    return address;
  };
  URL.revokeObjectURL = (address) => {
    files.delete(address);
    revokeObjectURL.call(URL, address);
  };
  const click = HTMLAnchorElement.prototype.click;
  define(HTMLAnchorElement.prototype, 'click', {
    value() {
      const file = this.download ? files.get(this.href) : undefined;
      if (!file) return click.call(this);
      const name = this.download;
      void file.text().then((text) => send('save', { name, text }));
    },
  });

  // ─── Back button of Android ───────────────────────────────────

  /** Closes what is open. Says false when there is nothing to close. */
  window.botpartyBack = () => {
    if (fullscreen) {
      setFullscreen(null);
      return true;
    }
    if (document.getElementById('mobile-navigation')) {
      document.querySelector('[aria-controls="mobile-navigation"]').click();
      return true;
    }
    // Without the check Esc would be an emergency stop for the driver.
    if (!document.querySelector('[role="dialog"], [role="menu"]')) return false;
    (document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
    return true;
  };

  // ─── Start ────────────────────────────────────────────────────

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) for (const lock of [...locks]) void lock.release();
    update();
  });
  sideways.addEventListener('change', update);
  light.addEventListener('change', update);
  document.addEventListener('playing', update, true);
  window.setInterval(() => {
    if (!document.hidden) update();
  }, VIDEO_CHECK_MS);

  document.addEventListener('DOMContentLoaded', () => {
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, style];
    new MutationObserver(update).observe(document.documentElement, { attributeFilter: ['data-theme'] });
    update();
    // The second frame comes after the first one is on the screen.
    requestAnimationFrame(() => requestAnimationFrame(() => send('ready')));
  });
})();
