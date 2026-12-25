'use client';

import { useEffect, useState } from 'react';
import { UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';

/** The link leads into the same match. */
export function InviteButton({ match }: { match: number | null }) {
  const [answer, setAnswer] = useState<string | null>(null);
  useEffect(() => {
    if (!answer) return;
    const timer = setTimeout(() => setAnswer(null), 3000);
    return () => clearTimeout(timer);
  }, [answer]);

  const invite = async () => {
    const url = `${window.location.origin}/arena${match === null ? '' : `?match=${match}`}`;
    if (window.matchMedia('(pointer: coarse)').matches && 'share' in navigator) {
      // Closing the share sheet is no error.
      await navigator.share({ title: 'Robot football', url }).catch(() => undefined);
      return;
    }
    await navigator.clipboard.writeText(url).then(
      () => setAnswer('Link copied'),
      () => setAnswer('Copying failed'),
    );
  };

  return (
    <Button variant="secondary" className="h-12 gap-2 px-4" onClick={() => void invite()}>
      <UserPlus aria-hidden className="h-4 w-4" />
      <span aria-live="polite">{answer ?? 'Invite friends'}</span>
    </Button>
  );
}
