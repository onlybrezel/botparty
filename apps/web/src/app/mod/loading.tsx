export default function Loading() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-8" aria-busy="true">
      <p className="animate-late text-[var(--muted-foreground)]">Loading...</p>
    </div>
  );
}
