const FAILURES_TO_OPEN = Number(process.env.CIRCUIT_FAILURES || 3);
const OPEN_MS = Number(process.env.CIRCUIT_OPEN_SECONDS || 30) * 1000;

export interface CircuitState {
  service: string;
  status: 'closed' | 'open' | 'half_open';
  failures: number;
  retry_in: number | null;
  last_error: string | null;
}

/**
 * closed: calls go through · open: after N failures in a row, calls fail right away
 * for a while · half_open: the wait is over and the next call tries the service again.
 */
export class CircuitBreaker {
  private failures = 0;
  private openedUntil: number | null = null;
  private lastError: string | null = null;

  constructor(readonly service: string) {}

  allows(): boolean {
    return this.state().status !== 'open';
  }

  success(): void {
    this.failures = 0;
    this.openedUntil = null;
    this.lastError = null;
  }

  failure(reason: string): void {
    this.failures += 1;
    this.lastError = reason;

    if (this.failures >= FAILURES_TO_OPEN) {
      this.openedUntil = Date.now() + OPEN_MS;
    }
  }

  state(): CircuitState {
    const now = Date.now();
    const status =
      this.openedUntil === null ? 'closed' : now < this.openedUntil ? 'open' : 'half_open';

    return {
      service: this.service,
      status,
      failures: this.failures,
      retry_in: status === 'open' ? Math.ceil((this.openedUntil! - now) / 1000) : null,
      last_error: this.lastError,
    };
  }
}
