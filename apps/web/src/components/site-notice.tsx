'use client';

import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { X } from 'lucide-react';

const HIDDEN = /^\/(robot|embed|arena)(\/|$)/;

export function SiteNotice({ text, mark }: { text: string; mark: string }) {
  const pathname = usePathname();
  const [closed, setClosed] = useState('');
  if (closed === mark || HIDDEN.test(pathname)) return null;

  return (
    <aside aria-label="Notice" className="bg-[var(--secondary)] text-[var(--secondary-foreground)]">
      <div className="mx-auto flex max-w-[90rem] items-center gap-3 py-0.5 pl-4 pr-2 text-sm font-medium sm:pl-7 sm:pr-5">
        <p className="min-w-0 flex-1 break-words py-2">{text}</p>
        <button
          type="button"
          aria-label="Close notice"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg"
          onClick={() => {
            document.cookie = `bp_notice=${mark}; path=/; max-age=2592000; samesite=lax`;
            setClosed(mark);
          }}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </aside>
  );
}
