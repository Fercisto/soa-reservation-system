import { useEffect, useState } from 'react'
import NotificationBell from './NotificationBell.jsx'
import { PLATFORM_NAME } from '../utils/brand.js'
import { money } from '../utils/reservation.js'
import { formatDate, formatDateTime } from '../utils/saas.js'
import { actionLabel } from '../utils/serviceLog.js'

const TABS = [
  { id: 'services', label: 'Servicios' },
  { id: 'logs', label: 'Bitácora' },
  { id: 'hotels', label: 'Hoteles' },
]

const STATUS = {
  up: { label: 'Operando', tone: 'available' },
  degraded: { label: 'Con fallas', tone: 'occupied' },
  down: { label: 'Sin respuesta', tone: 'down' },
  disabled: { label: 'Desactivado', tone: 'inactive' },
}

const ROLES = {
  customer: 'Huésped',
  admin: 'Administrador de hotel',
  superadmin: 'Operador de la plataforma',
  external: 'Sistema externo',
}

const GROUPS = ['Hotel', 'Pagos y facturación', 'Módulos del hotel', 'Sistema del restaurante']

const REFRESH_MS = 10000

function formatTimeShort(value) {
  return new Date(value).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

/**
 * Status of the services people use, with their usage of the last 24 hours.
 * Refreshes every 10 seconds.
 */
function ServicesTab({ gql }) {
  const [status, setStatus] = useState(null)
  const [usage, setUsage] = useState({})
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(false)

  useEffect(() => {
    check()
    const timer = setInterval(check, REFRESH_MS)
    return () => clearInterval(timer)
  }, [])

  async function check() {
    setChecking(true)

    try {
      const data = await gql(`
        query ServiceStatus {
          serviceStatus {
            checked_at
            services { id name group status latency_ms detail }
          }
          serviceLogSummary { services }
        }
      `)
      setStatus(data.serviceStatus)
      setUsage(
        Object.fromEntries(
          data.serviceLogSummary.services.map((item) => [item.service, item])
        )
      )
      setError('')
    } catch (err) {
      setError(err.message)
    } finally {
      setChecking(false)
    }
  }

  const services = status?.services || []
  const down = services.filter((service) => ['down', 'degraded'].includes(service.status))

  return (
    <>
      <section className="simple-heading">
        <div>
          <h1>Servicios del sistema</h1>
          <p>
            {status
              ? `Revisado a las ${formatTimeShort(status.checked_at)} · se actualiza cada 10 segundos.`
              : 'Revisando los servicios...'}
          </p>
        </div>
        <button className="simple-link" disabled={checking} onClick={check}>
          {checking ? 'Revisando...' : 'Revisar ahora'}
        </button>
      </section>

      {error && <div className="simple-message error">{error}</div>}

      {status && (
        <div className={`simple-message ${down.length ? 'error' : 'success'}`}>
          {down.length
            ? `${down.length} ${down.length === 1 ? 'servicio tiene' : 'servicios tienen'} problemas: ${down.map((service) => service.name).join(', ')}.`
            : 'Todos los servicios activos están operando.'}
        </div>
      )}

      {GROUPS.map((group) => {
        const items = services.filter((service) => service.group === group)

        if (items.length === 0) {
          return null
        }

        return (
          <section key={group} className="service-group">
            <h2>{group}</h2>
            <div className="service-cards">
              {items.map((service) => {
                const state = STATUS[service.status] || STATUS.down

                return (
                  <article key={service.id} className={`service-card status-${service.status}`}>
                    <div>
                      <strong>{service.name}</strong>
                      <span className={`simple-status ${state.tone}`}>
                        <i className="status-dot" aria-hidden="true" />
                        {state.label}
                      </span>
                    </div>
                    <p>{service.detail}</p>
                    <small>
                      {usage[service.name]
                        ? `${usage[service.name].calls} usos en 24 h · ${usage[service.name].errors} con error`
                        : 'Sin uso en las últimas 24 h'}
                    </small>
                  </article>
                )
              })}
            </div>
          </section>
        )
      })}
    </>
  )
}

/**
 * Usage log: who did what, in which service and whether it worked. Every entry
 * arrives through RabbitMQ: NestJS publishes it and Laravel's consumer stores it.
 */
function LogsTab({ gql }) {
  const [logs, setLogs] = useState(null)
  const [page, setPage] = useState(1)
  const [error, setError] = useState('')

  useEffect(() => {
    load()
    const timer = setInterval(load, REFRESH_MS)
    return () => clearInterval(timer)
  }, [page])

  async function load() {
    try {
      const data = await gql(
        `
        query ServiceLogs($page: Int) {
          serviceLogs(page: $page) {
            total page last_page
            data { id service operation source actor role success error occurred_at }
          }
        }
      `,
        { page }
      )
      setLogs(data.serviceLogs)
      setError('')
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <>
      <section className="simple-heading">
        <div>
          <h1>Bitácora</h1>
          <p>Cada operación realizada en el sistema, quién la hizo y si terminó con éxito.</p>
        </div>
      </section>

      {error && <div className="simple-message error">{error}</div>}

      <section className="simple-table-card logs-card">
        <table>
          <thead>
            <tr>
              <th>Fecha</th>
              <th>Usuario</th>
              <th>Servicio</th>
              <th>Acción</th>
              <th>Estado</th>
            </tr>
          </thead>
          <tbody>
            {!logs ? (
              <tr>
                <td colSpan="5" className="simple-empty">Cargando bitácora...</td>
              </tr>
            ) : logs.data.length === 0 ? (
              <tr>
                <td colSpan="5" className="simple-empty">Todavía no hay operaciones registradas.</td>
              </tr>
            ) : (
              logs.data.map((log) => (
                <tr key={log.id}>
                  <td>{formatDateTime(log.occurred_at)}</td>
                  <td>
                    {log.source === 'worker' ? 'Sistema' : log.actor || 'Visitante'}
                    {log.role && <span className="cell-note">{ROLES[log.role] || log.role}</span>}
                  </td>
                  <td>{log.service}</td>
                  <td>{actionLabel(log.operation)}</td>
                  <td>
                    <span className={`simple-status ${log.success ? 'available' : 'down'}`}>
                      {log.success ? 'Éxito' : 'Error'}
                    </span>
                    {log.error && <span className="cell-note">{log.error}</span>}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>

        {logs && logs.last_page > 1 && (
          <div className="pagination">
            <button className="simple-link" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              Anterior
            </button>
            <span>
              Página {logs.page} de {logs.last_page} · {logs.total.toLocaleString('es-MX')} operaciones
            </span>
            <button className="simple-link" disabled={page >= logs.last_page} onClick={() => setPage(page + 1)}>
              Siguiente
            </button>
          </div>
        )}
      </section>
    </>
  )
}

function HotelsTab({ hotels, error }) {
  const active = hotels.filter((hotel) => hotel.plan_active)
  const byPlan = (plan) => active.filter((hotel) => hotel.plan === plan).length

  return (
    <>
      <section className="simple-heading">
        <div>
          <h1>Hoteles en {PLATFORM_NAME}</h1>
          <p>Todos los hoteles registrados, con su plan, créditos y última actividad.</p>
        </div>
      </section>

      {error && <div className="simple-message error">{error}</div>}

      <section className="stat-grid">
        <article className="stat-tile">
          <span>Hoteles registrados</span>
          <strong>{hotels.length}</strong>
          <small>{active.length} con plan activo</small>
        </article>
        <article className="stat-tile">
          <span>Gold</span>
          <strong>{byPlan('gold')}</strong>
        </article>
        <article className="stat-tile">
          <span>Silver</span>
          <strong>{byPlan('silver')}</strong>
        </article>
        <article className="stat-tile">
          <span>Bronze</span>
          <strong>{byPlan('bronze')}</strong>
        </article>
      </section>

      <section className="simple-table-card">
        <table>
          <thead>
            <tr>
              <th>Hotel</th>
              <th>Plan</th>
              <th>Vence</th>
              <th className="num">Créditos</th>
              <th className="num">Habitaciones</th>
              <th className="num">Reservaciones</th>
              <th>Administradores</th>
              <th>Última actividad</th>
            </tr>
          </thead>
          <tbody>
            {hotels.map((hotel) => (
              <tr key={hotel.id}>
                <td>
                  <strong>{hotel.name}</strong>
                  <span className="cell-note">{hotel.city}</span>
                </td>
                <td>
                  <span className={`simple-status ${hotel.plan_active ? 'available' : 'down'}`}>
                    {hotel.plan_active ? hotel.plan_name : hotel.plan ? `${hotel.plan_name} vencido` : 'Sin plan'}
                  </span>
                </td>
                <td>{hotel.plan_expires_at ? formatDate(hotel.plan_expires_at) : '—'}</td>
                <td className="num">{hotel.credits}</td>
                <td className="num">
                  {hotel.rooms_count}
                  {hotel.room_limit ? ` / ${hotel.room_limit}` : ''}
                </td>
                <td className="num">{hotel.reservations_count}</td>
                <td>
                  {hotel.admins.map((admin) => (
                    <span key={admin.id} className="cell-note">
                      {admin.email}
                    </span>
                  ))}
                </td>
                <td>{hotel.last_activity_at ? formatDateTime(hotel.last_activity_at) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <p className="module-note">
        Precio de referencia: Bronze {money(499)}, Silver {money(999)} y Gold {money(1999)} al mes.
      </p>
    </>
  )
}

/**
 * Panel of the platform operator (superadmin).
 */
function PlatformDashboard({ gql, logout, notificationProps }) {
  const [tab, setTab] = useState('services')
  const [hotels, setHotels] = useState([])
  const [hotelsError, setHotelsError] = useState('')

  useEffect(() => {
    gql(`query PlatformHotels { platformHotels }`)
      .then((data) => setHotels(data.platformHotels))
      .catch((err) => setHotelsError(err.message))
  }, [])

  return (
    <main className="simple-app">
      <header className="simple-nav">
        <strong className="brand">
          {PLATFORM_NAME}
          <small>Operación de la plataforma</small>
        </strong>

        <div className="nav-actions">
          <NotificationBell {...notificationProps} />
          <button className="simple-link" onClick={logout}>
            Cerrar sesión
          </button>
        </div>
      </header>

      <nav className="admin-tabs" aria-label="Secciones">
        {TABS.map((item) => (
          <button
            key={item.id}
            className={tab === item.id ? 'active' : ''}
            aria-current={tab === item.id ? 'page' : undefined}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </nav>

      {tab === 'services' && <ServicesTab gql={gql} />}
      {tab === 'logs' && <LogsTab gql={gql} />}
      {tab === 'hotels' && <HotelsTab hotels={hotels} error={hotelsError} />}
    </main>
  )
}

export default PlatformDashboard
