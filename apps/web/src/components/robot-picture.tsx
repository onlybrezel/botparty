'use client';

import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

/** The picture of a robot, or its initial when there is none or it cannot be loaded. The name is always next to it. */
export function RobotPicture({ src, name, className }: { src: string | null; name: string; className?: string }) {
  const image = useRef<HTMLImageElement>(null);
  const [failed, setFailed] = useState<string | null>(null);

  // A picture that failed before the page was interactive sent its error to nobody: load it again.
  useEffect(() => {
    const node = image.current;
    if (src && node?.complete && node.naturalWidth === 0) node.src = src;
  }, [src]);

  if (!src || failed === src) {
    return (
      <span
        aria-hidden="true"
        className={cn(
          'flex h-full w-full items-center justify-center bg-[var(--muted)] text-2xl font-semibold text-[var(--muted-foreground)]',
          className,
        )}
      >
        {name.trim().charAt(0).toUpperCase() || 'R'}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={image}
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      className={cn('h-full w-full object-cover', className)}
      onError={() => setFailed(src)}
    />
  );
}
