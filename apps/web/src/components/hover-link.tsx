'use client';

import Link from 'next/link';
import { useState, type ComponentProps } from 'react';

/** Starts to load the page as soon as somebody points at the link or touches it. */
export function HoverLink(props: Omit<ComponentProps<typeof Link>, 'prefetch' | 'onPointerEnter'>) {
  const [near, setNear] = useState(false);
  return <Link {...props} prefetch={near ? null : false} onPointerEnter={() => setNear(true)} />;
}
