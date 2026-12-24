import type { InputHTMLAttributes } from 'react';

type SwitchProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & {
  label: string;
  description?: string;
};

export function Switch({ label, description, className = '', ...props }: SwitchProps) {
  return (
    <label
      data-switch
      className={`flex cursor-pointer items-center justify-between gap-4 py-1 ${className}`}
    >
      <span className="min-w-0">
        <span className="block text-[15px] font-semibold text-[var(--foreground)]">{label}</span>
        {description ? (
          <span className="mt-0.5 block text-sm text-[var(--muted-foreground)]">{description}</span>
        ) : null}
      </span>
      <span className="relative inline-flex shrink-0 items-center">
        <input {...props} type="checkbox" className="peer sr-only" />
        <span className="h-[26px] w-11 rounded-full bg-[var(--control-border)] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--ring)] transition peer-checked:bg-[var(--primary)]" />
        <span className="pointer-events-none absolute left-[3px] h-5 w-5 rounded-full bg-white transition peer-checked:translate-x-[18px]" />
      </span>
    </label>
  );
}
