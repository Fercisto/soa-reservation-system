<?php

namespace App\Invoicing;

use App\Messaging\RabbitMq;
use App\Models\Invoice;
use App\Models\User;
use App\Notifications\ReservationNotifier;
use App\Resilience\ServiceUnavailableException;
use App\Saas\InsufficientCreditsException;

/**
 * Stamps invoices with the PAC. When Profact does not answer, the invoice is not lost:
 * it waits as "queued" and RabbitMQ brings it back every few seconds until it is
 * stamped or the attempts run out (degraded mode).
 */
class InvoiceIssuer
{
    public function __construct(
        private readonly InvoiceGateway $gateway,
        private readonly CfdiBuilder $builder,
    ) {
    }

    /**
     * Stamps the invoice now, charges the hotel and notifies.
     *
     * @throws InvoicingException when the SAT or the PAC rejects it
     * @throws ServiceUnavailableException when Profact does not answer
     */
    public function stamp(Invoice $invoice, ?User $requestedBy = null): Invoice
    {
        $reservation = $invoice->reservation()->with(['room', 'hotel', 'user'])->firstOrFail();
        $description = "Hospedaje habitación {$reservation->room->number} ({$reservation->room->type}), "
            ."{$reservation->nights()} noches del {$reservation->check_in->toDateString()} "
            ."al {$reservation->check_out->toDateString()}";
        $issuedAt = now(config('services.hotel.timezone'))->subMinute();

        $result = $this->gateway->stamp(
            $invoice,
            $this->builder->build($invoice, $description, $issuedAt->format('Y-m-d\TH:i:s'))
        );

        $invoice->update([
            'status' => 'issued',
            'uuid' => $result->uuid,
            'xml' => $result->xml,
            'qr_code' => $result->qrCode,
            'issued_at' => now(),
            'last_error' => null,
        ]);

        $requestedBy ??= $reservation->user;

        // Each stamped CFDI costs the hotel credits, like the stamps a PAC sells.
        try {
            $reservation->hotel->spendCredits(
                (int) config('saas.credit_features.invoice.cost'),
                'invoice',
                "Factura {$invoice->series}{$invoice->folio} a {$invoice->name} ({$invoice->rfc})",
                $requestedBy,
                "invoice:{$invoice->id}"
            );
        } catch (InsufficientCreditsException $exception) {
            // Another request spent the last credits meanwhile; the CFDI is already stamped.
            report($exception);
        }

        ReservationNotifier::invoiced($reservation, $invoice, $requestedBy);

        return $invoice;
    }

    /**
     * Profact did not answer: keep the invoice and try again later through RabbitMQ.
     */
    public function queue(Invoice $invoice, string $reason): void
    {
        $invoice->update(['status' => 'queued', 'last_error' => $reason]);

        $this->scheduleRetry($invoice);
    }

    /**
     * Called by the queue consumer for each queued invoice.
     */
    public function retry(int $invoiceId): void
    {
        $invoice = Invoice::find($invoiceId);

        if (! $invoice || $invoice->status !== 'queued') {
            return;
        }

        // The stay was cancelled while the invoice waited: there is nothing to invoice.
        if ($invoice->reservation?->status !== 'confirmed') {
            $invoice->update(['status' => 'cancelled', 'last_error' => 'The reservation was cancelled before stamping.']);

            return;
        }

        $invoice->increment('attempts');

        try {
            $this->stamp($invoice);
        } catch (ServiceUnavailableException $exception) {
            if ($invoice->attempts >= config('resilience.invoice_retry.max_attempts')) {
                $this->fail($invoice, "Profact did not answer after {$invoice->attempts} attempts.");

                return;
            }

            $invoice->update(['last_error' => $exception->reason]);
            $this->scheduleRetry($invoice);
        } catch (InvoicingException $exception) {
            $this->fail($invoice, $exception->getMessage());
        }
    }

    private function scheduleRetry(Invoice $invoice): void
    {
        app(RabbitMq::class)->publish(
            'invoices',
            ['invoice_id' => $invoice->id],
            delaySeconds: (int) config('resilience.invoice_retry.delay_seconds')
        );
    }

    private function fail(Invoice $invoice, string $reason): void
    {
        $invoice->update(['status' => 'failed', 'last_error' => $reason]);

        ReservationNotifier::invoiceFailed($invoice->reservation()->with(['room', 'user'])->first(), $invoice);
    }
}
