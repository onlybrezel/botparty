'use client';

import { useId, type ReactNode } from 'react';
import { Label } from '@/components/ui/label';

export type FieldProps = {
  id: string;
  'aria-invalid'?: true;
  'aria-describedby'?: string;
};

export function Field({
  label,
  hint,
  error,
  below,
  children,
}: {
  label: string;
  hint?: string | undefined;
  error?: string | null | undefined;
  below?: ReactNode;
  children: (props: FieldProps) => ReactNode;
}) {
  const id = useId();
  const noteId = `${id}-note`;
  const note = error ?? hint;
  return (
    <div data-field className="min-w-0 space-y-2">
      <Label htmlFor={id}>{label}</Label>
      {children({
        id,
        ...(error ? { 'aria-invalid': true } : {}),
        ...(note ? { 'aria-describedby': noteId } : {}),
      })}
      {note ? (
        <p
          id={noteId}
          role={error ? 'alert' : undefined}
          className={`text-sm ${error ? 'text-red-700 dark:text-red-300' : 'text-[var(--muted-foreground)]'}`}
        >
          {note}
        </p>
      ) : null}
      {below}
    </div>
  );
}

export function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3 border-t border-[var(--border)] pt-5 first:border-t-0 first:pt-0">
      <div>
        <h2 className="text-[17px] font-bold">{title}</h2>
        {hint ? <p className="mt-0.5 text-[15px] text-[var(--muted-foreground)]">{hint}</p> : null}
      </div>
      {children}
    </section>
  );
}
