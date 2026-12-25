import { StripeProvider } from './stripe.provider';

function provider() {
  return new StripeProvider({ get: jest.fn().mockReturnValue(undefined) });
}

describe('StripeProvider', () => {
  const input = {
    intent: {
      id: 'intent-1',
      userId: 'user-1',
      amountCents: 499,
      creditsAmount: 500,
      currency: 'EUR',
      packageId: 'credits-500',
    },
    successUrl: 'https://example.test/success',
    cancelUrl: 'https://example.test/cancel',
  };

  it('limits checkout to card payments', async () => {
    const stripe = provider();
    const create = jest.fn().mockResolvedValue({ id: 'session-1' });
    Object.assign(stripe, { client: { checkout: { sessions: { create } } } });

    await stripe.createCheckout(input);

    const [params] = create.mock.calls[0];
    expect(params).toMatchObject({ mode: 'payment', allowed_payment_method_types: ['card'] });
    expect(params).not.toHaveProperty('payment_method_types');
  });

  it('fails closed for every provider operation when Stripe is not configured', async () => {
    const stripe = provider();
    await expect(stripe.createCheckout(input)).rejects.toThrow('Stripe is not configured');
    await expect(stripe.verifyWebhook(Buffer.from('{}'), {})).rejects.toThrow(
      'Stripe webhook is not configured',
    );
  });

  it.each([
    [
      'checkout.session.completed',
      {
        id: 'session-1',
        payment_status: 'paid',
        client_reference_id: 'intent-1',
        payment_intent: { id: 'payment-1' },
        customer: { id: 'customer-1' },
        amount_total: 499,
        currency: 'eur',
      },
      'completed',
    ],
    [
      'checkout.session.async_payment_failed',
      { id: 'session-2', metadata: { intentId: 'intent-2' } },
      'failed',
    ],
    ['checkout.session.expired', { id: 'session-3' }, 'failed'],
    ['charge.refunded', { id: 'charge-1', amount_refunded: 250, currency: 'eur' }, 'refunded'],
    ['charge.dispute.closed', { status: 'lost', amount: 499, currency: 'eur' }, 'chargeback'],
    ['new.provider.event', { id: 'object-1' }, 'unknown'],
  ])('maps stored %s events', (type, object, expectedType) => {
    const parsed = provider().parseStoredWebhookEvent({
      eventId: 'event-1',
      eventType: type,
      payload: { id: 'event-1', type, data: { object } },
    });

    expect(parsed).toEqual(expect.objectContaining({ eventId: 'event-1', type: expectedType }));
  });

  it.each([
    ['charge.refunded', { id: 'charge-1', amount_refunded: 250, currency: 'eur', payment_intent: 'payment-1' }],
    ['charge.dispute.closed', { status: 'lost', amount: 499, currency: 'eur', payment_intent: { id: 'payment-1' } }],
  ])('names the payment a %s belongs to', (type, object) => {
    const payload = { id: 'event-1', type, data: { object } };
    expect(
      provider().parseStoredWebhookEvent({ eventId: 'event-1', eventType: type, payload })?.paymentRef,
    ).toBe('payment-1');
  });

  it('ignores malformed stored webhook payloads', () => {
    const stripe = provider();
    expect(
      stripe.parseStoredWebhookEvent({ eventId: 'event-1', eventType: 'event', payload: null }),
    ).toBeNull();
    expect(
      stripe.parseStoredWebhookEvent({ eventId: 'event-1', eventType: 'event', payload: {} }),
    ).toBeNull();
  });
});
