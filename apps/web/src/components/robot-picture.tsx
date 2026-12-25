'use client';

import { useState } from 'react';

/** The picture of a robot, or its initial when there is none or it cannot be loaded. */
export function RobotPicture({
  src,
  name,
  className = '',
}: {
  src: string | null;
  name: string;
  className?: string;
}) {
  const [brokenSrc, setBrokenSrc] = useState<string | null>(null);

  if (!src || src === brokenSrc) {
    return (
      <span
        aria-hidden="true"
        className={`flex items-center justify-center bg-[var(--muted)] text-5xl font-semibold text-[var(--muted-foreground)] ${className}`}
      >
        {name.trim().charAt(0).toUpperCase() || 'R'}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      // It may have failed before the page was ready to notice.
      ref={(image) => {
        if (image?.complete && image.naturalWidth === 0) setBrokenSrc(src);
      }}
      src={src}
      alt=""
      onError={() => setBrokenSrc(src)}
      className={`object-cover ${className}`}
    />
  );
}
