'use client';

import dynamic from 'next/dynamic';

const ArenaGame = dynamic(() => import('./arena-game'), {
  ssr: false,
  loading: () => (
    <div className="flex h-[calc(100dvh-57px)] items-center justify-center bg-[#1b1926] font-semibold text-white lg:h-[calc(100dvh-61px)]">
      Loading the arena…
    </div>
  ),
});

export function ArenaLoader() {
  return <ArenaGame />;
}
