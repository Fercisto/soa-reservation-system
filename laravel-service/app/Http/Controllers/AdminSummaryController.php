<?php

namespace App\Http\Controllers;

use App\Models\Hotel;
use App\Models\Invoice;
use App\Models\Payment;
use App\Models\Reservation;
use App\Models\Room;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;

/**
 * Key figures for the admin dashboard: this month's income and invoicing,
 * today's occupancy and movements, and what still needs attention.
 */
class AdminSummaryController extends Controller
{
    private const UPCOMING_DAYS = 7;

    public function __invoke(Request $request)
    {
        Reservation::expireStale();

        $hotelId = $request->user()->hotel_id;

        $now = now(config('services.hotel.timezone'));
        $today = $now->toDateString();
        $monthStart = $now->copy()->startOfMonth()->utc();

        $paidThisMonth = Payment::query()
            ->whereHas('reservation', fn ($query) => $query->where('hotel_id', $hotelId))
            ->where('status', 'paid')
            ->where('paid_at', '>=', $monthStart);

        $refundedThisMonth = Payment::query()
            ->whereHas('reservation', fn ($query) => $query->where('hotel_id', $hotelId))
            ->where('status', 'refunded')
            ->where('updated_at', '>=', $monthStart);

        $issuedThisMonth = Invoice::query()
            ->where('hotel_id', $hotelId)
            ->where('status', 'issued')
            ->where('issued_at', '>=', $monthStart);

        $confirmed = Reservation::query()->where('hotel_id', $hotelId)->where('status', 'confirmed');

        $occupiedRooms = (clone $confirmed)
            ->where('check_in', '<=', $today)
            ->where('check_out', '>', $today)
            ->distinct()
            ->count('room_id');
        $rooms = Room::where('hotel_id', $hotelId)->where('status', '!=', 'inactive')->count();

        $uninvoicedPayments = Payment::query()
            ->where('status', 'paid')
            ->whereHas('reservation', fn ($query) => $query
                ->where('hotel_id', $hotelId)
                ->where('status', 'confirmed')
                ->whereDoesntHave('invoices', fn ($query) => $query->whereIn('status', ['pending', 'issued'])));

        $hotel = $request->user()->hotel;
        $version = $hotel->serviceVersion('overview');
        $uninvoicedCount = (clone $uninvoicedPayments)->count();
        $pendingPayments = Reservation::where('hotel_id', $hotelId)->where('status', 'pending')->count();

        return response()->json([
            'version' => $version,
            // Version 2: the last 7 days and what needs attention.
            'trend' => $version >= 2 ? $this->trend($hotelId, $now) : null,
            'alerts' => $version >= 2 ? $this->alerts($hotel, $pendingPayments, $uninvoicedCount) : null,
            'today' => $today,
            'month' => $now->format('Y-m'),
            'revenue_month' => (float) (clone $paidThisMonth)->sum('amount'),
            'payments_month' => (clone $paidThisMonth)->count(),
            'refunds_month' => (float) (clone $refundedThisMonth)->sum('amount'),
            'invoiced_month' => (float) (clone $issuedThisMonth)->sum('total'),
            'invoices_month' => (clone $issuedThisMonth)->count(),
            'uninvoiced_amount' => (float) (clone $uninvoicedPayments)->sum('amount'),
            'uninvoiced_count' => $uninvoicedCount,
            'occupied_rooms' => $occupiedRooms,
            'rooms' => $rooms,
            'occupancy_rate' => $rooms > 0 ? round($occupiedRooms / $rooms * 100, 1) : 0,
            'arrivals_today' => (clone $confirmed)->where('check_in', $today)->count(),
            'departures_today' => (clone $confirmed)->where('check_out', $today)->count(),
            'active_reservations' => (clone $confirmed)->where('check_out', '>', $today)->count(),
            'pending_payments' => $pendingPayments,
            'upcoming_arrivals' => (clone $confirmed)
                ->whereBetween('check_in', [$today, $now->copy()->addDays(self::UPCOMING_DAYS)->toDateString()])
                ->with(['room', 'user', 'latestPayment'])
                ->orderBy('check_in')
                ->limit(8)
                ->get(),
        ]);
    }

    /**
     * Income and occupied rooms of each of the last 7 days (version 2).
     */
    private function trend(int $hotelId, Carbon $now): array
    {
        return collect(range(6, 0))->map(function (int $back) use ($hotelId, $now) {
            $day = $now->copy()->subDays($back)->startOfDay();

            return [
                'date' => $day->toDateString(),
                'revenue' => (float) Payment::query()
                    ->whereHas('reservation', fn ($query) => $query->where('hotel_id', $hotelId))
                    ->where('status', 'paid')
                    ->whereBetween('paid_at', [$day->copy()->utc(), $day->copy()->endOfDay()->utc()])
                    ->sum('amount'),
                'occupied_rooms' => Reservation::query()
                    ->where('hotel_id', $hotelId)
                    ->where('status', 'confirmed')
                    ->where('check_in', '<=', $day->toDateString())
                    ->where('check_out', '>', $day->toDateString())
                    ->distinct()
                    ->count('room_id'),
            ];
        })->all();
    }

    /**
     * What needs the admin's attention (version 2).
     */
    private function alerts(Hotel $hotel, int $pendingPayments, int $uninvoiced): array
    {
        $alerts = [];
        $daysLeft = (int) now()->diffInDays($hotel->plan_expires_at, false);

        if ($daysLeft <= 5) {
            $alerts[] = ['level' => 'warning', 'message' => "Tu plan {$hotel->plan_name} vence en {$daysLeft} días. Renuévalo en Mi plan."];
        }

        if ($hotel->credits < 10) {
            $alerts[] = ['level' => 'warning', 'message' => "Te quedan {$hotel->credits} créditos: la facturación y los reportes los necesitan."];
        }

        if ($pendingPayments > 0) {
            $alerts[] = ['level' => 'info', 'message' => "{$pendingPayments} reservaciones esperan su pago con tarjeta."];
        }

        if ($uninvoiced > 0) {
            $alerts[] = ['level' => 'info', 'message' => "{$uninvoiced} estancias pagadas todavía no tienen factura."];
        }

        return $alerts;
    }
}
