import type { Metadata } from 'next';
import { getLegalConfig } from '@/lib/legal';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Imprint',
  description: 'Operator and legal contact details for this BotParty deployment.',
};

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="border-t border-[var(--border)] py-6">
      <h2 className="text-[17px] font-bold">{title}</h2>
      <div className="mt-3 space-y-3 text-[15px] leading-7">{children}</div>
    </section>
  );
}

export default function ImprintPage() {
  const legal = getLegalConfig();

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6 lg:px-8">
      <div className="mb-8">
        <h1 className="text-[22px] font-bold leading-tight">Imprint</h1>
        <p className="mt-2 text-[15px] text-[var(--muted-foreground)]">
          Operator details and the primary legal contact for this BotParty service.
        </p>
      </div>

      <div>
        <Section title="Operator">
          <p><strong className="text-[var(--foreground)]">Responsible entity:</strong> {legal.operatorName}</p>
          <p><strong className="text-[var(--foreground)]">Address:</strong> {legal.operatorAddress}</p>
          <p><strong className="text-[var(--foreground)]">Country:</strong> {legal.operatorCountry}</p>
          <p><strong className="text-[var(--foreground)]">Email:</strong> <a className="underline" href={`mailto:${legal.operatorEmail}`}>{legal.operatorEmail}</a></p>
        </Section>

        <Section title="Register information">
          <p><strong className="text-[var(--foreground)]">Commercial register:</strong> {legal.commercialRegister ?? 'Not applicable'}</p>
          <p><strong className="text-[var(--foreground)]">VAT ID:</strong> {legal.vatId ?? 'Not applicable'}</p>
        </Section>

        <Section title="Support and dispute contact">
          <p>
            General platform, moderation, and privacy inquiries should be sent to{' '}
            <a className="underline" href={`mailto:${legal.operatorEmail}`}>{legal.operatorEmail}</a>.
          </p>
          <p>
            Support portal:{' '}
            {legal.supportUrl ? (
              <a className="underline" href={legal.supportUrl} target="_blank" rel="noopener noreferrer">
                {legal.supportUrl}
              </a>
            ) : (
              'Contact us by email.'
            )}
          </p>
        </Section>
      </div>
    </div>
  );
}
