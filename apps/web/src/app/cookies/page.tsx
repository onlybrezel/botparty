import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Cookie Notice',
  description: 'How BotParty uses cookies and browser storage.',
};

const cookieRows = [
  {
    name: 'bp_access',
    purpose: 'Authenticated API session',
    storage: 'Cookie',
    lifetime: '15 minutes',
  },
  {
    name: 'bp_refresh',
    purpose: 'Renews the authenticated session',
    storage: 'Cookie',
    lifetime: '7 days',
  },
  {
    name: 'bp_csrf',
    purpose: 'Protects authenticated form and API requests',
    storage: 'Cookie',
    lifetime: '7 days',
  },
  {
    name: 'botparty.auth.session.v1',
    purpose: 'Restores account display state after a page reload',
    storage: 'Session storage',
    lifetime: 'Until the browser tab closes',
  },
  {
    name: 'botparty.room-access.<robot-id>',
    purpose: 'Keeps a room access grant during navigation',
    storage: 'Session storage',
    lifetime: 'Until the browser tab closes',
  },
  {
    name: 'botparty.guestSessionId.v1',
    purpose: 'Maintains queue and room identity for guests',
    storage: 'Local storage',
    lifetime: 'Until local site data is cleared',
  },
  {
    name: 'botparty.next.v1',
    purpose: 'Returns you to the robot after confirming your email',
    storage: 'Local storage',
    lifetime: 'One day, or until you sign in',
  },
  {
    name: 'botparty.preferences.v2 and room display keys',
    purpose: 'Stores theme, notification, audio, layout and analytics-consent preferences',
    storage: 'Local storage',
    lifetime: 'Until local site data is cleared',
  },
];

export default function CookieNoticePage() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:px-8">
      <div className="mb-8">
        <p className="text-xs uppercase tracking-[0.22em] text-emerald-700 dark:text-emerald-300">Legal</p>
        <h1 className="mt-2 text-3xl font-black tracking-tight">Cookie Notice</h1>
        <p className="mt-3 max-w-2xl text-sm text-[var(--muted-foreground)]">
          What BotParty stores in your browser and for how long.
        </p>
      </div>

      <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)]">
        <div className="grid grid-cols-1 border-b border-[var(--border)] bg-[var(--muted)]/30 px-5 py-3 text-xs font-semibold uppercase tracking-[0.18em] text-[var(--muted-foreground)] sm:grid-cols-[1.1fr,0.8fr,2fr,1fr]">
          <div>Name</div>
          <div>Storage</div>
          <div>Purpose</div>
          <div>Lifetime</div>
        </div>
        {cookieRows.map((row) => (
          <div
            key={row.name}
            className="grid grid-cols-1 gap-2 border-b border-[var(--border)] px-5 py-4 text-sm last:border-b-0 sm:grid-cols-[1.1fr,0.8fr,2fr,1fr]"
          >
            <div className="font-medium text-[var(--foreground)]">{row.name}</div>
            <div className="text-[var(--muted-foreground)]">{row.storage}</div>
            <div className="text-[var(--muted-foreground)]">{row.purpose}</div>
            <div className="text-[var(--muted-foreground)]">{row.lifetime}</div>
          </div>
        ))}
      </div>

      <div className="mt-6 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5 text-sm leading-7 text-[var(--muted-foreground)]">
        <p>These entries are provided by this BotParty deployment and are used only to deliver requested account, room and interface functions.</p>
        <p className="mt-3">No advertising or cross-site tracking storage is used. Optional product analytics is stored on the server only after a signed-in user enables it in Settings.</p>
      </div>
    </div>
  );
}
