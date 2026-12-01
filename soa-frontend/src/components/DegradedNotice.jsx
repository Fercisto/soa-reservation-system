import { useEffect, useState } from 'react'

const VISIBLE_MS = 15000

/**
 * Banner shown on every page when a service answered in degraded mode: the page keeps
 * working with saved data or without that service instead of freezing.
 */
function DegradedNotice() {
  const [notices, setNotices] = useState([])

  useEffect(() => {
    let timer

    function show(event) {
      setNotices(event.detail)
      clearTimeout(timer)
      timer = setTimeout(() => setNotices([]), VISIBLE_MS)
    }

    window.addEventListener('hospedia:degraded', show)

    return () => {
      window.removeEventListener('hospedia:degraded', show)
      clearTimeout(timer)
    }
  }, [])

  if (notices.length === 0) {
    return null
  }

  return (
    <div className="degraded-notice" role="status">
      <strong>Modo degradado</strong>
      <ul>
        {notices.map((notice) => (
          <li key={notice.service}>{notice.message}</li>
        ))}
      </ul>
      <button className="simple-link" onClick={() => setNotices([])} aria-label="Cerrar aviso">
        Cerrar
      </button>
    </div>
  )
}

export default DegradedNotice
