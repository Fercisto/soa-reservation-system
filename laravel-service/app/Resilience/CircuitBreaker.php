<?php

namespace App\Resilience;

use Illuminate\Support\Facades\Cache;

/**
 * Circuit breaker of an external service, shared by every request and the queue
 * consumer through the cache.
 *
 *   closed     the service is called normally
 *   open       after N failures in a row: the service is not called for a while
 *   half_open  the wait is over: the next call tries the service again
 */
class CircuitBreaker
{
    public function __construct(private readonly string $service)
    {
    }

    public function allows(): bool
    {
        return $this->state()['status'] !== 'open';
    }

    public function success(): void
    {
        Cache::forget($this->key('failures'));
        Cache::forget($this->key('opened_until'));
        Cache::forget($this->key('last_error'));
    }

    public function failure(string $reason): void
    {
        $failures = (int) Cache::get($this->key('failures'), 0) + 1;

        Cache::put($this->key('failures'), $failures, now()->addHour());
        Cache::put($this->key('last_error'), mb_strimwidth($reason, 0, 200, '…'), now()->addHour());

        if ($failures >= config('resilience.circuit.failures')) {
            Cache::put(
                $this->key('opened_until'),
                now()->addSeconds(config('resilience.circuit.open_seconds'))->timestamp,
                now()->addHour()
            );
        }
    }

    /**
     * @return array{service: string, status: string, failures: int, retry_in: ?int, last_error: ?string}
     */
    public function state(): array
    {
        $openedUntil = Cache::get($this->key('opened_until'));
        $now = now()->timestamp;

        return [
            'service' => $this->service,
            'status' => match (true) {
                $openedUntil === null => 'closed',
                $now < $openedUntil => 'open',
                default => 'half_open',
            },
            'failures' => (int) Cache::get($this->key('failures'), 0),
            'retry_in' => $openedUntil !== null && $now < $openedUntil ? $openedUntil - $now : null,
            'last_error' => Cache::get($this->key('last_error')),
        ];
    }

    private function key(string $suffix): string
    {
        return "circuit:{$this->service}:{$suffix}";
    }
}
