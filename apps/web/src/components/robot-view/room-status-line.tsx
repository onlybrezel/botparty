import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';
import { formatCountdown } from './controls';
import type { RoomAction, RoomStatus } from './room-status';

type Props = {
  status: RoomStatus;
  busy?: boolean;
  signInHref?: string;
  /** Length of a whole turn, for the bar under the time. */
  turnMs?: number;
  /** Set while waiting, as long as the browser was not asked yet. */
  onNotify?: (() => void) | undefined;
  onAction?: (action: Exclude<RoomAction, 'sign-in' | 'other-robots'>) => void;
};

export function RoomStatusLine({ status, busy = false, signInHref = '/login', turnMs = 0, onNotify, onAction }: Props) {
  const { action, turnLeftMs } = status;
  const quiet = action?.type === 'leave' || action?.type === 'end-turn' || action?.type === 'other-robots';
  const buttonClass = buttonVariants({ variant: quiet ? 'secondary' : 'default', className: 'h-11 shrink-0' });

  return (
    <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="min-w-0 flex-1 basis-28" data-testid="room-status">
        <p role="status" className={turnLeftMs === undefined ? 'text-[17px] font-semibold leading-snug' : 'text-[15px]'}>
          {status.text}
        </p>
        {/* The countdown changes every second, so it is not announced. */}
        {turnLeftMs === undefined ? null : (
          <p className="text-[30px] font-bold leading-tight tabular-nums">{formatCountdown(turnLeftMs)}</p>
        )}
        {status.detail ? (
          <p className="text-[15px] tabular-nums text-[var(--muted-foreground)]">{status.detail}</p>
        ) : null}
        {onNotify ? (
          <button type="button" onClick={onNotify} className="touch-target py-1 text-[15px] font-medium text-[var(--link)]">
            Notify me when it is my turn
          </button>
        ) : null}
      </div>
      {action?.type === 'sign-in' || action?.type === 'other-robots' ? (
        <Link href={action.type === 'sign-in' ? signInHref : '/'} prefetch={false} className={buttonClass}>
          {action.label}
        </Link>
      ) : action ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            if (action.type !== 'sign-in' && action.type !== 'other-robots') onAction?.(action.type);
          }}
          className={buttonClass}
        >
          {action.label}
        </button>
      ) : null}
      {turnLeftMs !== undefined && turnMs > 0 ? (
        <div aria-hidden="true" className="h-1 basis-full overflow-hidden rounded-full bg-[var(--border)]">
          <div
            className="h-full rounded-full bg-[var(--primary)] transition-[width] duration-500 ease-linear"
            style={{ width: `${Math.min(100, (turnLeftMs / turnMs) * 100)}%` }}
          />
        </div>
      ) : null}
      {status.hint ? (
        <p className="hidden basis-full text-sm text-[var(--muted-foreground)] lg:block">{status.hint}</p>
      ) : null}
    </div>
  );
}
