import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';
import { formatCountdown } from '@/lib/utils';
import type { RoomAction, RoomStatus } from './room-status';

type Props = {
  status: RoomStatus;
  busy?: boolean;
  signInHref?: string;
  registerHref?: string;
  /** Length of a whole turn, for the bar under the time. */
  turnMs?: number;
  /** On the video the time is on one line everywhere, not only on phones. */
  compact?: boolean;
  /** Set while waiting, as long as the browser was not asked yet. */
  onNotify?: (() => void) | undefined;
  onAction?: (action: Exclude<RoomAction, 'sign-in' | 'other-robots'>) => void;
};

export function RoomStatusLine({
  status,
  busy = false,
  signInHref = '/login',
  registerHref,
  turnMs = 0,
  compact = false,
  onNotify,
  onAction,
}: Props) {
  const { action, turnLeftMs } = status;
  const quiet =
    action?.type === 'leave' || action?.type === 'end-turn' || action?.type === 'other-robots';
  const buttonClass = buttonVariants({
    variant: quiet ? 'secondary' : 'default',
    className: 'h-11 shrink-0',
  });

  let turnClass = '';
  if (turnLeftMs !== undefined) {
    turnClass = compact
      ? 'flex items-baseline gap-2'
      : 'max-sm:flex max-sm:items-baseline max-sm:gap-2';
  }

  return (
    <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className={`min-w-0 flex-1 basis-28 ${turnClass}`} data-testid="room-status">
        <p
          role="status"
          className={
            turnLeftMs === undefined ? 'text-[17px] font-semibold leading-snug' : 'text-[15px]'
          }
        >
          {status.text}
        </p>
        {/* The countdown changes every second, so it is not announced. */}
        {turnLeftMs === undefined ? null : (
          <p
            className={`text-2xl font-bold leading-tight tabular-nums ${compact ? '' : 'sm:text-[30px]'}`}
          >
            {formatCountdown(turnLeftMs)}
          </p>
        )}
        {status.detail ? (
          <p className="text-[15px] tabular-nums text-[var(--muted-foreground)]">{status.detail}</p>
        ) : null}
        {onNotify ? (
          <button
            type="button"
            onClick={onNotify}
            className="touch-target py-1 text-[15px] font-medium text-[var(--link)]"
          >
            Notify me when it is my turn
          </button>
        ) : null}
      </div>
      {action?.type === 'sign-in' || action?.type === 'other-robots' ? (
        <div className="flex flex-wrap gap-2">
          <Link
            href={action.type === 'sign-in' ? signInHref : '/'}
            prefetch={false}
            className={buttonClass}
          >
            {action.label}
          </Link>
          {action.orRegister && registerHref ? (
            <Link
              href={registerHref}
              prefetch={false}
              className={buttonVariants({ variant: 'secondary', className: 'h-11 shrink-0' })}
            >
              Create account
            </Link>
          ) : null}
        </div>
      ) : action ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            if (action.type !== 'sign-in' && action.type !== 'other-robots')
              onAction?.(action.type);
          }}
          className={buttonClass}
        >
          {action.label}
        </button>
      ) : null}
      {turnLeftMs !== undefined && turnMs > 0 ? (
        <div
          aria-hidden="true"
          className="h-1 basis-full overflow-hidden rounded-full bg-[var(--border)]"
        >
          <div
            className="h-full rounded-full bg-[var(--primary)] transition-[width] duration-500 ease-linear"
            style={{ width: `${Math.min(100, (turnLeftMs / turnMs) * 100)}%` }}
          />
        </div>
      ) : null}
      {status.hint ? (
        <p className="hidden basis-full text-sm text-[var(--muted-foreground)] lg:block">
          {status.hint}
        </p>
      ) : null}
    </div>
  );
}
