import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import axios, { AxiosError, AxiosResponse, InternalAxiosRequestConfig } from 'axios';

import { CircuitBreaker, CircuitState } from './circuit-breaker.js';
import { reportDegraded } from './degraded.context.js';

interface Policy {
  id: string;
  name: string;
  baseUrl: string;
  readTimeout: number;
  writeTimeout: number;
  retries: number;
}

// Per-call options: { resilience: { fallback: false, retries: 0 } } (e.g. health checks).
interface CallOptions {
  fallback?: boolean;
  retries?: number;
}

interface Tracked {
  policy: Policy;
  attempt: number;
  options: CallOptions;
}

type ResilientConfig = InternalAxiosRequestConfig & {
  resilience?: CallOptions;
  __resilience?: Tracked;
};

type CachedResponse = AxiosResponse & { fromCache?: boolean };

const BACKOFF_MS = 300;
const CACHE_LIMIT = 500;

/**
 * Timeout, retry, circuit breaker and degraded mode for every call NestJS makes to
 * Laravel and to the restaurant system. Installed once as interceptors of the axios
 * instance that every HttpService uses.
 *
 *   reads (GET):  short timeout, retried with backoff; if the service still fails, the
 *                 last good answer is served and the response is marked as degraded.
 *   writes:       longer timeout, never retried (they could run twice); they fail fast.
 *   circuit:      after 3 failures in a row the service is not called for 30 s.
 */
@Injectable()
export class ResilienceService implements OnModuleInit {
  private readonly logger = new Logger(ResilienceService.name);
  private readonly breakers = new Map<string, CircuitBreaker>();
  private readonly cache = new Map<string, { response: AxiosResponse; at: number }>();
  private readonly policies: Policy[] = [
    {
      id: 'laravel',
      name: 'Hospedia',
      baseUrl: process.env.AUTH_SERVICE_URL || 'http://127.0.0.1:8000/api',
      readTimeout: Number(process.env.LARAVEL_READ_TIMEOUT_MS || 5000),
      // Stamping an invoice waits for Profact; writes get more time.
      writeTimeout: Number(process.env.LARAVEL_WRITE_TIMEOUT_MS || 45000),
      retries: 2,
    },
    {
      id: 'restaurant-menu',
      name: 'Menú del restaurante',
      baseUrl: process.env.RESTAURANT_MENU_URL || '',
      readTimeout: 3000,
      writeTimeout: 5000,
      retries: 2,
    },
    {
      id: 'restaurant-staff',
      name: 'Personal',
      baseUrl: process.env.RESTAURANT_EMPLOYEES_URL || '',
      readTimeout: 3000,
      writeTimeout: 5000,
      retries: 2,
    },
  ].filter((policy) => policy.baseUrl);

  onModuleInit() {
    axios.interceptors.request.use((config) => this.beforeRequest(config as ResilientConfig));
    axios.interceptors.response.use(
      (response) => this.onSuccess(response),
      (error) => this.onFailure(error),
    );
  }

  circuits(): CircuitState[] {
    return this.policies.map((policy) => this.breaker(policy.id).state());
  }

  private beforeRequest(config: ResilientConfig): ResilientConfig {
    const policy = this.policyFor(config.url);

    if (!policy) {
      return config;
    }

    const isRead = (config.method || 'get').toLowerCase() === 'get';
    config.__resilience ??= { policy, attempt: 0, options: config.resilience || {} };
    config.timeout = isRead ? policy.readTimeout : policy.writeTimeout;

    const breaker = this.breaker(policy.id);

    if (!breaker.allows()) {
      const { retry_in } = breaker.state();
      const cached = isRead && config.__resilience.options.fallback !== false && this.cache.get(this.key(config));

      // Circuit open: do not call the service; answer with the saved data or fail right away.
      config.adapter = async () => {
        if (cached) {
          this.degraded(policy, `no responde; se muestran los datos guardados a las ${this.time(cached.at)}`);
          return this.fromCache(cached.response, config);
        }

        this.degraded(policy, `no responde; se reintentará en ${retry_in} s`);
        throw Object.assign(new AxiosError(`${policy.name} circuit open`, 'ECIRCUITOPEN', config), {
          degraded: true,
        });
      };
    }

    return config;
  }

  private onSuccess(response: AxiosResponse): AxiosResponse {
    const tracked = (response.config as ResilientConfig).__resilience;

    // Saved answers served in degraded mode do not prove the service is back.
    if (!tracked || (response as CachedResponse).fromCache) {
      return response;
    }

    this.breaker(tracked.policy.id).success();

    if ((response.config.method || 'get').toLowerCase() === 'get' && response.config.responseType !== 'arraybuffer') {
      this.remember(this.key(response.config as ResilientConfig), response);
    }

    return response;
  }

  private async onFailure(error: AxiosError & { degraded?: boolean }): Promise<AxiosResponse> {
    const config = error.config as ResilientConfig | undefined;
    const tracked = config?.__resilience;

    if (!config || !tracked || error.degraded) {
      throw error;
    }

    const { policy, options } = tracked;
    const breaker = this.breaker(policy.id);
    const isRead = (config.method || 'get').toLowerCase() === 'get';

    // The service answered (4xx, or a 503 about a service behind it): not its fault.
    if (!this.isTransient(error)) {
      breaker.success();
      throw error;
    }

    const retries = options.retries ?? policy.retries;

    if (isRead && tracked.attempt < retries) {
      tracked.attempt += 1;
      await new Promise((resolve) => setTimeout(resolve, BACKOFF_MS * 2 ** (tracked.attempt - 1)));
      return axios.request(config);
    }

    breaker.failure(error.code || error.message);
    this.logger.warn(`${policy.name}: ${error.code || error.message} after ${tracked.attempt + 1} attempt(s)`);

    const cached = isRead && options.fallback !== false && this.cache.get(this.key(config));

    if (cached) {
      this.degraded(policy, `no respondió a tiempo; se muestran los datos guardados a las ${this.time(cached.at)}`);
      return this.fromCache(cached.response, config);
    }

    this.degraded(policy, 'no respondió a tiempo');
    throw error;
  }

  private isTransient(error: AxiosError): boolean {
    if (!error.response) {
      return true; // timeout, connection refused, DNS...
    }

    const data = error.response.data as { degraded?: unknown } | undefined;

    return error.response.status >= 500 && !data?.degraded;
  }

  private degraded(policy: Policy, message: string) {
    reportDegraded({ service: policy.name, message: `${policy.name} ${message}`.replace(/\.?$/, '.') });
  }

  private policyFor(url?: string): Policy | undefined {
    return url ? this.policies.find((policy) => url.startsWith(policy.baseUrl)) : undefined;
  }

  private breaker(id: string): CircuitBreaker {
    if (!this.breakers.has(id)) {
      this.breakers.set(id, new CircuitBreaker(id));
    }

    return this.breakers.get(id)!;
  }

  // Saved answers are per user (Authorization) and per hotel (X-Api-Key), never shared.
  private key(config: ResilientConfig): string {
    const headers = config.headers || {};

    return JSON.stringify([
      config.url,
      config.params || null,
      headers['Authorization'] || headers['authorization'] || null,
      headers['X-Api-Key'] || headers['x-api-key'] || null,
    ]);
  }

  private remember(key: string, response: AxiosResponse) {
    this.cache.delete(key);
    this.cache.set(key, { response: { ...response, request: undefined }, at: Date.now() });

    if (this.cache.size > CACHE_LIMIT) {
      this.cache.delete(this.cache.keys().next().value!);
    }
  }

  private fromCache(response: AxiosResponse, config: ResilientConfig): CachedResponse {
    return { ...response, config, fromCache: true };
  }

  private time(at: number): string {
    return new Date(at).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
  }
}
