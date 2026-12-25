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
    name: 'bp_notice',
    purpose: 'Keeps a site notice closed after you close it',
    storage: 'Cookie',
    lifetime: '30 days',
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
        <h1 className="text-[22px] font-bold leading-tight">Cookie Notice</h1>
        <p className="mt-2 text-[15px] text-[var(--muted-foreground)]">
          What BotParty stores in your browser and for how long.
        </p>
      </div>

      <div className="border-t border-[var(--border)]">
        <div className="grid gap-x-4 border-b border-[var(--border)] py-3 text-sm font-semibold max-sm:hidden sm:grid-cols-[1.3fr_0.8fr_1.6fr_1.1fr]">
          <div>Name</div>
          <div>Storage</div>
          <div>Purpose</div>
          <div>Lifetime</div>
        </div>
        {cookieRows.map((row) => (
          <div
            key={row.name}
            className="grid grid-cols-1 gap-1 border-b border-[var(--border)] py-4 text-sm sm:grid-cols-[1.3fr_0.8fr_1.6fr_1.1fr] sm:gap-x-4"
          >
            <div className="min-w-0 break-words font-medium">{row.name}</div>
            <div className="text-[var(--muted-foreground)]">{row.storage}</div>
            <div className="text-[var(--muted-foreground)]">{row.purpose}</div>
            <div className="text-[var(--muted-foreground)]">{row.lifetime}</div>
          </div>
        ))}
      </div>

      <div className="mt-6 text-[15px] leading-7">
        <p>These entries are provided by this BotParty deployment and are used only to deliver requested account, room and interface functions.</p>
        <p className="mt-3">No advertising or cross-site tracking storage is used. Optional product analytics is stored on the server only after a signed-in user enables it in Settings.</p>
      </div>
    </div>
  );
}
