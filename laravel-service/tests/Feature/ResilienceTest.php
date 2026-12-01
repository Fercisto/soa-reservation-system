<?php

namespace Tests\Feature;

use App\Invoicing\InvoiceGateway;
use App\Invoicing\InvoiceIssuer;
use App\Invoicing\InvoicingException;
use App\Invoicing\StampResult;
use App\Messaging\RabbitMq;
use App\Models\Invoice;
use App\Models\Reservation;
use App\Models\User;
use App\Payments\FakeGateway;
use App\Payments\GatewayResult;
use App\Payments\PaymentGateway;
use App\Models\Payment;
use App\Resilience\CircuitBreaker;
use App\Resilience\Resilience;
use App\Resilience\ServiceUnavailableException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use RuntimeException;
use Tests\TestCase;

class ResilienceTest extends TestCase
{
    use RefreshDatabase;

    private const FISCAL_DATA = [
        'rfc' => 'MISC491214B86',
        'name' => 'CECILIA MIRANDA SANCHEZ',
        'postal_code' => '01010',
        'tax_regime' => '612',
        'cfdi_use' => 'G03',
    ];

    public function test_transient_failures_are_retried_and_open_the_circuit(): void
    {
        config(['resilience.services.stripe.retries' => 2, 'resilience.services.stripe.retry_delay_ms' => 1]);
        $calls = 0;

        // Succeeds on the third attempt.
        $result = Resilience::call('stripe', function () use (&$calls) {
            if (++$calls < 3) {
                throw new RuntimeException('timeout');
            }

            return 'ok';
        }, fn () => true);

        $this->assertSame('ok', $result);
        $this->assertSame(3, $calls);

        // Three calls that fail every attempt open the circuit.
        foreach (range(1, 3) as $ignored) {
            try {
                Resilience::call('stripe', fn () => throw new RuntimeException('timeout'), fn () => true);
            } catch (ServiceUnavailableException) {
            }
        }

        $this->assertSame('open', (new CircuitBreaker('stripe'))->state()['status']);

        // While open the service is not called at all.
        $calls = 0;
        try {
            Resilience::call('stripe', function () use (&$calls) {
                $calls++;
            }, fn () => true);
            $this->fail('The open circuit should fail right away.');
        } catch (ServiceUnavailableException $exception) {
            $this->assertStringContainsString('circuit open', $exception->reason);
        }
        $this->assertSame(0, $calls);

        // After the wait it tries again, and a success closes it.
        $this->travel(31)->seconds();
        $this->assertSame('half_open', (new CircuitBreaker('stripe'))->state()['status']);
        Resilience::call('stripe', fn () => 'ok', fn () => true);
        $this->assertSame('closed', (new CircuitBreaker('stripe'))->state()['status']);
    }

    public function test_errors_that_are_not_transient_are_not_retried(): void
    {
        $calls = 0;

        $this->expectException(InvoicingException::class);

        try {
            Resilience::call('profact', function () use (&$calls) {
                $calls++;
                throw new InvoicingException('RFC not valid');
            }, fn ($exception) => ! $exception instanceof InvoicingException);
        } finally {
            $this->assertSame(1, $calls);
            $this->assertSame(0, (new CircuitBreaker('profact'))->state()['failures']);
        }
    }

    public function test_reservation_keeps_its_dates_when_stripe_is_down(): void
    {
        $this->app->instance(PaymentGateway::class, new class extends FakeGateway
        {
            public function createCheckout(Payment $payment): GatewayResult
            {
                throw new ServiceUnavailableException('stripe', 'timeout');
            }
        });
        $room = $this->hotel()->rooms()->create(['number' => '1', 'type' => 'doble', 'price' => 500, 'capacity' => 2]);

        $this->actingAs(User::factory()->create())
            ->postJson('/api/reservations', [
                'room_id' => $room->id,
                'check_in' => now()->addDay()->toDateString(),
                'check_out' => now()->addDays(2)->toDateString(),
            ])
            ->assertCreated()
            ->assertJsonPath('status', 'pending')
            ->assertJsonPath('latest_payment.status', 'failed');

        $this->assertNotNull(Reservation::first()->expires_at);
    }

    public function test_unhandled_outage_answers_fast_with_503(): void
    {
        $this->app->instance(PaymentGateway::class, new class extends FakeGateway
        {
            public function createCheckout(Payment $payment): GatewayResult
            {
                throw new ServiceUnavailableException('stripe', 'circuit open');
            }
        });

        $this->actingAs($this->admin())
            ->postJson('/api/billing/credits', ['package' => 'starter'])
            ->assertStatus(503)
            ->assertJsonPath('degraded.service', 'stripe');
    }

    public function test_invoice_is_queued_while_profact_is_down_and_stamped_later(): void
    {
        $published = $this->fakeBroker();
        $gateway = $this->profactThatFails(times: 1);
        [$customer, $reservation] = $this->paidReservation();

        $this->actingAs($customer)
            ->postJson('/api/invoices', ['reservation_id' => $reservation->id, ...self::FISCAL_DATA])
            ->assertStatus(202)
            ->assertJsonPath('status', 'queued');

        $invoice = Invoice::first();
        $this->assertSame('queued', $invoice->status);
        $this->assertSame([['invoices', ['invoice_id' => $invoice->id], 30]], $published->messages);

        // The consumer gets the message back after the delay; Profact answers now.
        app(InvoiceIssuer::class)->retry($invoice->id);

        $invoice->refresh();
        $this->assertSame('issued', $invoice->status);
        $this->assertSame(1, $invoice->attempts);
        $this->assertNotNull($invoice->uuid);
        $this->assertSame(2, $gateway->calls);
    }

    public function test_queued_invoice_fails_after_the_last_attempt(): void
    {
        config(['resilience.invoice_retry.max_attempts' => 2]);
        $published = $this->fakeBroker();
        $gateway = $this->profactThatFails(times: 99);
        [$customer, $reservation] = $this->paidReservation();

        $this->actingAs($customer)->postJson('/api/invoices', ['reservation_id' => $reservation->id, ...self::FISCAL_DATA]);
        $invoice = Invoice::first();

        app(InvoiceIssuer::class)->retry($invoice->id);
        $this->assertSame('queued', $invoice->fresh()->status);

        app(InvoiceIssuer::class)->retry($invoice->id);
        $this->assertSame('failed', $invoice->fresh()->status);
        $this->assertCount(2, $published->messages);
        $this->assertTrue($customer->notifications()->where('type', 'invoice_failed')->exists());

        // A failed invoice can be requested again once Profact answers.
        $gateway->failures = 0;
        $this->actingAs($customer)
            ->postJson('/api/invoices', ['reservation_id' => $reservation->id, ...self::FISCAL_DATA])
            ->assertCreated();
    }

    private function fakeBroker(): object
    {
        config(['services.rabbitmq.enabled' => true]);

        $broker = new class extends RabbitMq
        {
            public array $messages = [];

            public function publish(string $queue, array $payload, ?int $delaySeconds = null): void
            {
                // Notifications are delivered right away in tests.
                if ($queue === 'notifications') {
                    app(\App\Messaging\MessageHandler::class)->handle('notifications', $payload);

                    return;
                }

                $this->messages[] = [$queue, $payload, $delaySeconds];
            }
        };

        $this->app->instance(RabbitMq::class, $broker);

        return $broker;
    }

    private function profactThatFails(int $times): object
    {
        $gateway = new class($times) implements InvoiceGateway
        {
            public int $calls = 0;

            public function __construct(public int $failures)
            {
            }

            public function name(): string
            {
                return 'profact';
            }

            public function stamp(Invoice $invoice, string $xml): StampResult
            {
                if (++$this->calls <= $this->failures) {
                    throw new ServiceUnavailableException('profact', 'Could not connect to host');
                }

                return new StampResult('AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE', $xml);
            }

            public function cancel(Invoice $invoice, string $reason): void
            {
            }
        };

        $this->app->instance(InvoiceGateway::class, $gateway);

        return $gateway;
    }

    private function paidReservation(): array
    {
        $customer = User::factory()->create();
        $room = $this->hotel()->rooms()->create(['number' => '7', 'type' => 'doble', 'price' => 500, 'capacity' => 2]);
        $reservation = $customer->reservations()->create([
            'room_id' => $room->id,
            'check_in' => now()->addDay()->toDateString(),
            'check_out' => now()->addDays(2)->toDateString(),
            'status' => 'pending',
        ]);
        $reservation->payments()->create([
            'user_id' => $customer->id,
            'amount' => 500,
            'currency' => 'mxn',
            'method' => 'card',
            'status' => 'pending',
            'provider' => 'fake',
        ])->markPaid('fake_pi');

        return [$customer, $reservation->fresh()];
    }
}
