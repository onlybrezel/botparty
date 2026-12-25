export function RobotRoomSkeleton() {
  return (
    <div
      className="min-h-[100svh] lg:min-h-[calc(100svh-61px)] lg:grid lg:grid-cols-[minmax(0,1fr)_20rem]"
      role="status"
      aria-busy="true"
      aria-label="Loading robot room"
    >
      <div className="lg:px-7">
        <div className="lg:mx-auto lg:max-w-[max(30rem,calc((100svh-22.5rem)*16/9))]">
          <div className="flex h-14 items-center px-4 lg:h-[68px] lg:px-0">
            <div className="h-6 w-44 animate-pulse rounded bg-[var(--muted)]" />
          </div>
          <div className="aspect-video bg-black lg:rounded-[10px]" />
        </div>
      </div>
      <div className="hidden border-l border-[var(--border)] lg:block" />
    </div>
  );
}
