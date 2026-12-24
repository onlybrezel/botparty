import type { BillingIntent } from '@botparty/prisma';

export type CheckoutBillingIntent = Pick<
  BillingIntent,
  'id' | 'userId' | 'amountCents' | 'creditsAmount' | 'currency' | 'packageId'
>;

export interface CheckoutSession {
  intentId: string;
  redirectUrl: string;
  providerRef: string;
}

export interface VerifiedWebhookEvent {
  eventId: string;
  type: 'approved' | 'completed' | 'failed' | 'refunded' | 'chargeback' | 'canceled' | 'unknown';
  intentId: string | null;
  providerRef: string;
  paymentRef: string | null;
  relatedProviderRef: string | null;
  amountCents: number;
  currency: string;
  rawPayload: unknown;
}

export interface PaymentProvider {
  readonly name: 'stripe' | 'paypal';
  createCheckout(input: {
    intent: CheckoutBillingIntent;
    successUrl: string;
    cancelUrl: string;
  }): Promise<CheckoutSession>;
  verifyWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): Promise<VerifiedWebhookEvent>;
  parseStoredWebhookEvent(record: {
    eventId: string;
    eventType: string;
    payload: unknown;
  }): VerifiedWebhookEvent | null;
}
