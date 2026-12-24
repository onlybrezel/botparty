export function RobotRoomSkeleton() {
  return (
    <div
      className="mx-auto w-full max-w-7xl px-4 pb-6 pt-3 lg:pt-5"
      role="status"
      aria-busy="true"
      aria-label="Loading robot room"
    >
      <div className="mb-3 flex h-11 items-center">
        <div className="h-6 w-44 animate-pulse rounded bg-[var(--border)]" />
      </div>
      <div className="lg:grid lg:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)] lg:gap-5">
        <div>
          <div className="-mx-4 aspect-video bg-black sm:mx-0 sm:rounded-xl" />
          <div className="mt-3 h-[4.75rem] animate-pulse rounded-xl border border-[var(--border)] bg-[var(--card)]" />
        </div>
        <div className="hidden animate-pulse rounded-xl border border-[var(--border)] bg-[var(--card)] lg:block" />
      </div>
    </div>
  );
}
