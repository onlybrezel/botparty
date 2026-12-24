import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';

/** Shown instead of a room that cannot be opened. */
export function RoomMessage({ text, signInHref }: { text: string; signInHref?: string }) {
  return (
    <div className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center gap-5 px-4 text-center">
      <h1 className="text-xl font-bold">{text}</h1>
      <div className="flex flex-wrap justify-center gap-3">
        {signInHref && (
          <Link href={signInHref} prefetch={false} className={buttonVariants({ className: 'h-11' })}>
            Sign in
          </Link>
        )}
        <Link
          href="/"
          prefetch={false}
          className={buttonVariants({ variant: 'secondary', className: 'h-11' })}
        >
          See live robots
        </Link>
      </div>
    </div>
  );
}
