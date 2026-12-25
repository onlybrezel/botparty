/** The underline for switching between views. */
export const tabClass = (active: boolean) =>
  `-mb-px inline-flex min-h-11 items-center whitespace-nowrap border-b-2 text-[15px] transition-colors ${
    active
      ? 'border-[var(--primary)] font-semibold text-[var(--foreground)]'
      : 'border-transparent font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
  }`;

/** The pale chip for choices and filters. */
export const chipClass = (active: boolean) =>
  `inline-flex min-h-11 shrink-0 items-center rounded-lg px-3.5 text-[15px] font-medium transition-colors ${
    active
      ? 'bg-[var(--secondary)] text-[var(--secondary-foreground)]'
      : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
  }`;
