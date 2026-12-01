import { useState } from 'react'

/**
 * Asks the hotel to upgrade the services it uses in a deprecated version.
 */
export async function setServiceVersion(gql, service, version) {
  await gql(
    `mutation SetServiceVersion($service: String!, $version: Int!) {
      setServiceVersion(service: $service, version: $version) { id }
    }`,
    { service, version }
  )
}

function VersionNotices({ gql, account, refreshAccount, onOpenTab }) {
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState('')
  const outdated = (account?.versioned_services || []).filter((service) => service.deprecated)

  if (outdated.length === 0) {
    return null
  }

  async function upgrade(service) {
    setBusy(service.service)
    setError('')

    try {
      await setServiceVersion(gql, service.service, service.latest)
      await refreshAccount()
      onOpenTab?.(service.service === 'overview' ? 'overview' : 'reports')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="version-notices" aria-label="Servicios con versión anterior">
      {outdated.map((service) => (
        <div key={service.service} className="version-notice">
          <div>
            <strong>
              Estás usando {service.name} v{service.version}, una versión anterior.
            </strong>
            <span>
              La v{service.latest} {service.latest_summary?.charAt(0).toLowerCase()}
              {service.latest_summary?.slice(1)}
            </span>
          </div>
          <button className="simple-button" disabled={busy !== null} onClick={() => upgrade(service)}>
            {busy === service.service ? 'Actualizando...' : `Actualizar a v${service.latest}`}
          </button>
        </div>
      ))}
      {error && <div className="simple-message error">{error}</div>}
    </section>
  )
}

export default VersionNotices
