'use client';

import { useEffect, useState } from 'react';
import { UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';

/** Opens the share menu of a phone. Everywhere else it copies the link. */
export function ShareButton({
  title,
  path,
  label,
  className,
}: {
  title: string;
  path: string;
  label: string;
  className?: string;
}) {
  const [answer, setAnswer] = useState<string | null>(null);
  useEffect(() => {
    if (!answer) return;
    const timer = setTimeout(() => setAnswer(null), 3000);
    return () => clearTimeout(timer);
  }, [answer]);

  const share = async () => {
    const url = `${window.location.origin}${path}`;
    if (window.matchMedia('(pointer: coarse)').matches && 'share' in navigator) {
      // Closing the share sheet is no error.
      await navigator.share({ title, url }).catch(() => undefined);
      return;
    }
    await navigator.clipboard.writeText(url).then(
      () => setAnswer('Link copied'),
      () => setAnswer('Copying failed'),
    );
  };

  return (
    <Button type="button" variant="secondary" className={`gap-2 ${className ?? ''}`} onClick={() => void share()}>
      <UserPlus aria-hidden className="h-4 w-4" />
      <span aria-live="polite">{answer ?? label}</span>
    </Button>
  );
}
