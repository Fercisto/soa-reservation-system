<?php

namespace App\Notifications;

use App\Models\Invoice;
use App\Models\Reservation;
use App\Models\User;

/**
 * A queued invoice could not be stamped: Profact never answered or rejected it.
 */
class InvoiceFailed extends ReservationNotification
{
    public function __construct(Reservation $reservation, public readonly Invoice $invoice)
    {
        parent::__construct($reservation);
    }

    public function databaseType(object $notifiable): string
    {
        return 'invoice_failed';
    }

    public function toArray(object $notifiable): array
    {
        return [
            ...parent::toArray($notifiable),
            'invoice_id' => $this->invoice->id,
            'reason' => $this->invoice->last_error,
        ];
    }

    protected function title(User $notifiable): string
    {
        return 'No se pudo timbrar la factura';
    }

    protected function message(User $notifiable): string
    {
        $reason = $this->invoice->last_error ? " Motivo: {$this->invoice->last_error}" : '';

        if ($notifiable->role === 'admin') {
            return "La factura de {$this->reservation->user->name} para {$this->stay()} no se pudo timbrar.{$reason}";
        }

        return "No pudimos timbrar tu factura de {$this->stay()}. Puedes solicitarla de nuevo desde Mis reservaciones.{$reason}";
    }
}
