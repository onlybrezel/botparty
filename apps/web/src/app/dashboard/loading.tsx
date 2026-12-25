export default function Loading() {
  return (
    <div className="mx-auto max-w-5xl space-y-4 px-4 py-8" aria-busy="true">
      <h1 className="text-[22px] font-bold leading-tight">My robots</h1>
      <p className="animate-late text-[var(--muted-foreground)]">Loading...</p>
    </div>
  );
}
