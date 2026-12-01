import { ServiceStatus } from './platform-admin.models.js';

/**
 * Services people use in the system, with the pieces each one depends on.
 * Names match the service names of the usage log.
 *
 * Components: laravel, database, stripe, profact, rabbitmq (as seen by Laravel),
 * worker (queue consumer), restaurant-menu, restaurant-staff.
 */
interface BusinessService {
  name: string;
  group: string;
  requires: string[];
  // Pieces whose failure leaves the service working with limitations.
  optional?: string[];
  // Required pieces that have a degraded mode: what still works when they fail.
  fallback?: Record<string, string>;
}

const BUSINESS_SERVICES: BusinessService[] = [
  { name: 'Autenticación', group: 'Hotel', requires: ['laravel', 'database'] },
  { name: 'Hoteles', group: 'Hotel', requires: ['laravel', 'database'] },
  { name: 'Habitaciones', group: 'Hotel', requires: ['laravel', 'database'] },
  {
    name: 'Reservaciones',
    group: 'Hotel',
    requires: ['laravel', 'database', 'stripe'],
    fallback: { stripe: 'Modo degradado: Stripe no responde; las reservaciones se apartan y se pagan después' },
  },
  { name: 'Pagos', group: 'Pagos y facturación', requires: ['laravel', 'database', 'stripe'] },
  {
    name: 'Facturación',
    group: 'Pagos y facturación',
    requires: ['laravel', 'database', 'profact'],
    fallback: { profact: 'Modo degradado: Profact no responde; las facturas quedan en cola y se timbran solas al volver' },
  },
  { name: 'Suscripción y créditos', group: 'Pagos y facturación', requires: ['laravel', 'database', 'stripe'] },
  { name: 'Resumen', group: 'Módulos del hotel', requires: ['laravel', 'database'] },
  { name: 'Reportes', group: 'Módulos del hotel', requires: ['laravel', 'database'] },
  { name: 'Analítica', group: 'Módulos del hotel', requires: ['laravel', 'database'] },
  { name: 'Campañas', group: 'Módulos del hotel', requires: ['laravel', 'database'], optional: ['rabbitmq', 'worker'] },
  { name: 'Notificaciones', group: 'Módulos del hotel', requires: ['laravel', 'database'], optional: ['rabbitmq', 'worker'] },
  {
    name: 'Restaurante',
    group: 'Sistema del restaurante',
    requires: ['laravel', 'restaurant-menu'],
    fallback: { 'restaurant-menu': 'Modo degradado: el servicio de menú no responde; se muestra el último menú guardado y no se puede editar' },
  },
  {
    name: 'Personal',
    group: 'Sistema del restaurante',
    requires: ['laravel', 'restaurant-staff'],
    fallback: { 'restaurant-staff': 'Modo degradado: el servicio de personal no responde; se muestra la última lista guardada y no se puede editar' },
  },
];

// What a failing piece means for the people using the service.
const IMPACT: Record<string, string> = {
  laravel: 'la API de negocio (Laravel) no responde',
  database: 'la base de datos no responde',
  stripe: 'Stripe no responde: no se pueden cobrar pagos con tarjeta',
  profact: 'Profact no responde: no se pueden timbrar facturas',
  'restaurant-menu': 'el servicio de menú del restaurante no responde',
  'restaurant-staff': 'el servicio de personal del restaurante no responde',
  rabbitmq: 'RabbitMQ no responde: las notificaciones se guardan directo, sin cola',
  worker: 'el consumidor de colas está detenido: las notificaciones esperan en la cola',
};

const FAILING = ['down', 'degraded'];

/**
 * The status of each service, from the status of the pieces it depends on.
 */
export function businessServices(components: ServiceStatus[]): ServiceStatus[] {
  const byId = new Map(components.map((component) => [component.id, component]));

  return BUSINESS_SERVICES.map((service) => {
    const required = service.requires.map((id) => byId.get(id)).filter(Boolean) as ServiceStatus[];
    const optional = (service.optional || []).map((id) => byId.get(id)).filter(Boolean) as ServiceStatus[];
    const brokenRequired = required.filter((component) => FAILING.includes(component.status));
    const brokenOptional = optional.filter((component) => FAILING.includes(component.status));
    const latency = Math.max(0, ...required.map((component) => component.latency_ms ?? 0));

    let status = 'up';
    let detail = describe(service, required, optional);

    // A broken piece with a degraded mode leaves the service working with limitations.
    const withoutFallback = brokenRequired.filter((component) => !service.fallback?.[component.id]);
    const withFallback = brokenRequired.filter((component) => service.fallback?.[component.id]);

    if (withoutFallback.length) {
      status = withoutFallback.some((component) => component.status === 'down') ? 'down' : 'degraded';
      detail = capitalize(withoutFallback.map((component) => IMPACT[component.id] || component.name).join('; '));
    } else if (withFallback.length) {
      status = 'degraded';
      detail = service.fallback![withFallback[0].id];
    } else if (brokenOptional.length) {
      status = 'degraded';
      detail = capitalize(IMPACT[brokenOptional[0].id] || brokenOptional[0].name);
    }

    return {
      id: service.name,
      name: service.name,
      group: service.group,
      status,
      latency_ms: latency,
      detail,
    };
  });
}

function describe(service: BusinessService, required: ServiceStatus[], optional: ServiceStatus[]): string {
  const external = required.find((component) =>
    ['stripe', 'profact', 'restaurant-menu', 'restaurant-staff'].includes(component.id),
  );

  if (service.optional?.length) {
    return optional.some((component) => component.status === 'disabled')
      ? 'Operando · se guardan directo (RabbitMQ desactivado)'
      : 'Operando · se entregan por RabbitMQ';
  }

  if (!external) {
    return 'Operando';
  }

  if (external.status === 'disabled') {
    return 'Operando en modo de pruebas, sin conexión externa';
  }

  const connected: Record<string, string> = {
    stripe: external.detail?.includes('prueba') ? 'conectado a Stripe (modo de prueba)' : 'conectado a Stripe',
    profact: 'conectado a Profact',
    'restaurant-menu': 'conectado al sistema del restaurante',
    'restaurant-staff': 'conectado al sistema del restaurante',
  };

  return `Operando · ${connected[external.id]}`;
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
