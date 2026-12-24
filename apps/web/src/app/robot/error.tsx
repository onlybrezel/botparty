'use client';

import { useEffect } from 'react';
import { Button } from '@/components/ui/button';

export default function RobotError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    console.error('[RobotError]', error);
  }, [error]);

  return (
    <div className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center gap-5 px-4 text-center">
      <h1 className="text-xl font-bold">The robot could not be loaded.</h1>
      <Button type="button" className="h-11" onClick={() => window.location.reload()}>
        Try again
      </Button>
    </div>
  );
}
