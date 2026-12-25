'use client';

import dynamic from 'next/dynamic';
import { useAuth } from '@/lib/store';

// Most visitors are not signed in and never need it.
const OwnRobots = dynamic(() => import('./own-robots'), { ssr: false });

export function OwnRobotsLoader(props: { shown: readonly string[]; q: string; tag: string }) {
  const { accessToken, userId } = useAuth();
  return accessToken ? <OwnRobots key={userId} {...props} /> : null;
}
