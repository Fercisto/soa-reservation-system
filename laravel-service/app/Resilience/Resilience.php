<?php

namespace App\Resilience;

use Throwable;

/**
 * Calls an external service with retries and its circuit breaker.
 *
 *   1. If the circuit is open, fail right away (the caller answers in degraded mode).
 *   2. Call; on a transient failure (timeout, connection, 5xx) wait and retry.
 *   3. If every attempt fails, count it in the circuit and throw ServiceUnavailableException.
 *
 * Errors that are not transient (invalid data, a rejected invoice) mean the service
 * did answer: they are thrown as they are and do not count against the circuit.
 */
class Resilience
{
    /**
     * @template T
     *
     * @param  callable(): T  $operation
     * @param  callable(Throwable): bool  $isTransient
     * @return T
     */
    public static function call(string $service, callable $operation, callable $isTransient, ?int $retries = null): mixed
    {
        $breaker = new CircuitBreaker($service);

        if (! $breaker->allows()) {
            $state = $breaker->state();

            throw new ServiceUnavailableException($service, "circuit open, next attempt in {$state['retry_in']} s");
        }

        $retries ??= (int) config("resilience.services.{$service}.retries", 0);
        $delay = (int) config("resilience.services.{$service}.retry_delay_ms", 300);
        $last = null;

        for ($attempt = 0; $attempt <= $retries; $attempt++) {
            if ($attempt > 0) {
                // Exponential backoff: 300 ms, 600 ms, 1.2 s...
                usleep($delay * (2 ** ($attempt - 1)) * 1000);
            }

            try {
                $result = $operation();
                $breaker->success();

                return $result;
            } catch (Throwable $exception) {
                if (! $isTransient($exception)) {
                    $breaker->success();

                    throw $exception;
                }

                $last = $exception;
            }
        }

        $breaker->failure($last->getMessage());

        throw new ServiceUnavailableException($service, mb_strimwidth($last->getMessage(), 0, 120, '…'), $last);
    }

    /**
     * Circuit state of every external service, for the platform panel.
     */
    public static function circuits(): array
    {
        return collect(array_keys(config('resilience.services')))
            ->map(fn (string $service) => (new CircuitBreaker($service))->state())
            ->all();
    }
}
