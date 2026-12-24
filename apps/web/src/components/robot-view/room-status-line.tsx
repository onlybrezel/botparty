import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';
import type { RoomAction, RoomStatus } from './room-status';

type Props = {
  status: RoomStatus;
  busy?: boolean;
  signInHref?: string;
  onAction?: (action: Exclude<RoomAction, 'sign-in' | 'other-robots'>) => void;
};

export function RoomStatusLine({ status, busy = false, signInHref = '/login', onAction }: Props) {
  const { action } = status;
  const quiet = action?.type === 'leave' || action?.type === 'end-turn' || action?.type === 'other-robots';
  const buttonClass = buttonVariants({
    variant: quiet ? 'secondary' : 'default',
    className: 'h-11 flex-shrink-0 max-sm:grow',
  });

  return (
    <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-2">
      {/* The countdown changes every second, so it is not announced. */}
      <p className="min-w-0 text-base" data-testid="room-status">
        {status.strong && <strong role="status">{status.strong}</strong>}
        <span {...(status.strong || /\d:\d\d/.test(status.text) ? {} : { role: 'status' })}>{status.text}</span>
        {status.hint && (
          <span className="hidden text-sm text-[var(--muted-foreground)] lg:inline">{status.hint}</span>
        )}
      </p>
      {action?.type === 'sign-in' || action?.type === 'other-robots' ? (
        <Link
          href={action.type === 'sign-in' ? signInHref : '/'}
          prefetch={false}
          className={buttonClass}
        >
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
    </div>
  );
}
