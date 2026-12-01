<?php

namespace App\Resilience;

use Illuminate\Http\JsonResponse;
use RuntimeException;
use Throwable;

/**
 * An external service did not answer in time (after retrying) or its circuit is open.
 * Unless a controller handles it with a degraded response, it becomes a fast 503.
 */
class ServiceUnavailableException extends RuntimeException
{
    public function __construct(
        public readonly string $service,
        public readonly string $reason,
        ?Throwable $previous = null,
    ) {
        $name = config("resilience.services.{$service}.name", $service);

        parent::__construct("The {$name} service is not responding ({$reason}). Try again in a moment.", 503, $previous);
    }

    public function render(): JsonResponse
    {
        return response()->json([
            'message' => $this->getMessage(),
            'degraded' => ['service' => $this->service, 'reason' => $this->reason],
        ], 503);
    }
}
