<?php

namespace App\Payments;

use App\Models\Payment;
use App\Resilience\Resilience;
use RuntimeException;
use Stripe\Exception\ApiConnectionException;
use Stripe\Exception\ApiErrorException;
use Stripe\Exception\RateLimitException;
use Throwable;
use Stripe\Checkout\Session;
use Stripe\Exception\SignatureVerificationException;
use Stripe\Exception\UnexpectedValueException;
use Stripe\StripeClient;
use Stripe\Webhook;

/**
 * Hotel payments use this service's own Stripe account. Payments of external systems
 * use the Stripe secret key that each system registered, so money goes to its account.
 */
class StripeGateway implements PaymentGateway
{
    private const WEBHOOK_EVENTS = [
        'checkout.session.completed',
        'checkout.session.async_payment_succeeded',
        'checkout.session.async_payment_failed',
        'checkout.session.expired',
    ];

    public function __construct(
        private readonly StripeClient $stripe,
        private readonly ?string $webhookSecret,
    ) {
    }

    public function name(): string
    {
        return 'stripe';
    }

    public function createCheckout(Payment $payment): GatewayResult
    {
        $params = [
            'mode' => 'payment',
            'client_reference_id' => (string) $payment->id,
            'metadata' => array_filter([
                'payment_id' => (string) $payment->id,
                'reservation_id' => $payment->reservation_id ? (string) $payment->reservation_id : null,
                'external_reference' => $payment->external_reference,
            ]),
            'line_items' => [[
                'quantity' => 1,
                'price_data' => [
                    'currency' => $payment->currency,
                    'unit_amount' => (int) round((float) $payment->amount * 100),
                    'product_data' => ['name' => $payment->description],
                ],
            ]],
            'success_url' => $payment->success_url,
            'cancel_url' => $payment->cancel_url,
        ];

        if ($payment->customer_email) {
            $params['customer_email'] = $payment->customer_email;
        }

        // Reservation payments close when the reservation hold ends, so nobody pays for released dates.
        if ($payment->expires_at) {
            $params['expires_at'] = $payment->expires_at->getTimestamp();
        }

        return $this->resultFromSession($this->resilient(
            fn () => $this->stripeFor($payment)->checkout->sessions->create($params)
        ));
    }

    public function retrieve(Payment $payment): GatewayResult
    {
        return $this->resultFromSession($this->resilient(
            fn () => $this->stripeFor($payment)->checkout->sessions->retrieve($payment->provider_reference)
        ));
    }

    public function refund(Payment $payment): void
    {
        $paymentIntent = $payment->provider_payment_intent
            ?? $this->retrieve($payment)->paymentIntent;

        $this->resilient(fn () => $this->stripeFor($payment)->refunds->create(['payment_intent' => $paymentIntent]));
    }

    public function cancelCheckout(Payment $payment): void
    {
        $this->resilient(fn () => $this->stripeFor($payment)->checkout->sessions->expire($payment->provider_reference));
    }

    public function parseWebhook(string $payload, ?string $signature): ?GatewayResult
    {
        if (! $this->webhookSecret) {
            throw new InvalidWebhookException('Stripe webhook secret is not configured.');
        }

        try {
            $event = Webhook::constructEvent($payload, $signature ?? '', $this->webhookSecret);
        } catch (SignatureVerificationException|UnexpectedValueException $exception) {
            throw new InvalidWebhookException($exception->getMessage());
        }

        if (! in_array($event->type, self::WEBHOOK_EVENTS, true)) {
            return null;
        }

        $result = $this->resultFromSession($event->data->object);

        if ($event->type === 'checkout.session.async_payment_failed') {
            return new GatewayResult($result->reference, 'failed', null, $result->paymentIntent);
        }

        return $result;
    }

    /**
     * Stripe calls go through the circuit breaker; timeouts, network errors, rate limits
     * and 5xx answers are retried. Stripe errors about the request itself are not.
     */
    private function resilient(callable $call): mixed
    {
        return Resilience::call('stripe', $call, fn (Throwable $exception) => $exception instanceof ApiConnectionException
            || $exception instanceof RateLimitException
            || ($exception instanceof ApiErrorException && ($exception->getHttpStatus() ?? 0) >= 500));
    }

    private function stripeFor(Payment $payment): StripeClient
    {
        if (! $payment->api_client_id) {
            return $this->stripe;
        }

        $secret = $payment->apiClient?->stripe_secret;

        if (! $secret) {
            throw new RuntimeException('The API client has no Stripe secret key configured.');
        }

        return new StripeClient(['api_key' => $secret]);
    }

    private function resultFromSession(Session $session): GatewayResult
    {
        $status = match (true) {
            $session->payment_status === 'paid' => 'paid',
            $session->status === 'expired' => 'failed',
            default => 'pending',
        };

        $paymentIntent = is_string($session->payment_intent)
            ? $session->payment_intent
            : $session->payment_intent?->id;

        return new GatewayResult($session->id, $status, $session->url, $paymentIntent);
    }
}
