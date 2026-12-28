import { Recycle } from "lucide-react"

export function Brand({ showEdition = true }: { showEdition?: boolean }) {
  return (
    <span className="brand-lockup">
      <span className="brand-mark"><Recycle aria-hidden="true" /></span>
      <span className="brand-wordmark">eco<span>—</span>coin</span>
      {showEdition && <span className="brand-edition">FIELD GUIDE<br />No. 01</span>}
    </span>
  )
}
