<?php

/*
|--------------------------------------------------------------------------
| Resilience of the external services
|--------------------------------------------------------------------------
|
| Every call to an external service has a timeout and may be retried. After
| several failures in a row the circuit opens: for a while the service is not
| called and the system answers right away in degraded mode instead of making
| people wait for a timeout on every request.
|
*/

return [

    'circuit' => [
        // Failures in a row that open the circuit.
        'failures' => (int) env('CIRCUIT_FAILURES', 3),
        // Seconds the circuit stays open before trying the service again.
        'open_seconds' => (int) env('CIRCUIT_OPEN_SECONDS', 30),
    ],

    'services' => [
        'stripe' => [
            'name' => 'Stripe',
            'timeout' => (int) env('STRIPE_TIMEOUT', 8),
            'connect_timeout' => 3,
            'retries' => 1,
            'retry_delay_ms' => 300,
        ],
        'profact' => [
            'name' => 'Profact',
            'timeout' => (int) env('PROFACT_TIMEOUT', 10),
            'connect_timeout' => 5,
            // Stamping is not retried right away (it could stamp twice); a queued
            // invoice is retried later through RabbitMQ. Cancellations are retried.
            'retries' => 1,
            'retry_delay_ms' => 500,
        ],
    ],

    // Invoices that could not be stamped because Profact did not answer.
    'invoice_retry' => [
        'delay_seconds' => (int) env('INVOICE_RETRY_DELAY', 30),
        'max_attempts' => (int) env('INVOICE_RETRY_ATTEMPTS', 5),
    ],

];
