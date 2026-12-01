import { AsyncLocalStorage } from 'node:async_hooks';

export interface DegradedNotice {
  service: string;
  message: string;
}

/**
 * Per-request record of the services that answered in degraded mode, so the GraphQL
 * response can tell the frontend (extensions.degraded).
 */
export const degradedContext = new AsyncLocalStorage<{ notices: DegradedNotice[] }>();

export function reportDegraded(notice: DegradedNotice): void {
  const store = degradedContext.getStore();

  if (store && !store.notices.some((item) => item.service === notice.service)) {
    store.notices.push(notice);
  }
}
