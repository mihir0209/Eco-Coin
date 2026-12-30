export function Brand({ showEdition = true, wordmarkOnly = false }: { showEdition?: boolean; wordmarkOnly?: boolean }) {
  return (
    <span className="brand-lockup">
      {!wordmarkOnly && <span className="brand-mark" aria-hidden="true"><span className="brand-weave" /></span>}
      <span className="brand-wordmark">eco<span>—</span>coin</span>
      {!wordmarkOnly && showEdition && <span className="brand-edition" aria-hidden="true">DEVICE RECORD<br />EDITION 01</span>}
    </span>
  )
}
