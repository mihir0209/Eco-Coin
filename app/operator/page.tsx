"use client"

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Activity, Archive, ArrowUpRight, BadgeCheck, ChevronRight, CircleAlert, KeyRound, LogOut, Plus, RefreshCw, ShieldCheck, Tag, X } from "lucide-react"
import { Brand } from "@/components/brand"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { authApi, operatorApi, rewardApi } from "@/lib/api"
import type { OperatorOverview, RetiredRecord, RetiredResource, Reward } from "@/lib/types"

type Workspace = "overview" | "offers" | "retired" | "ledger"
type OfferDraft = { title: string; description: string; costInCoins: string; category: Reward["category"] }
type PayoutDraft = { reference: string; amount: string }
const emptyOffer: OfferDraft = { title: "", description: "", costInCoins: "", category: "other" }
const sections: { id: Workspace; title: string; note: string; icon: typeof Activity }[] = [
  { id: "overview", title: "Operations", note: "Read-only summary", icon: Activity },
  { id: "offers", title: "Evaluation offers", note: "Create · edit · deactivate", icon: Tag },
  { id: "retired", title: "Retired records", note: "Allowlisted close-out", icon: Archive },
  { id: "ledger", title: "Signed ledger", note: "Integrity · not verification", icon: ShieldCheck },
]

function formatTime(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? "Time unavailable" : date.toLocaleString()
}

function integrityLabel(status: NonNullable<OperatorOverview["ledger"]>["status"]) {
  if (status === "empty") return "No signed entries"
  if (status === "valid") return "Verified"
  if (status === "unknown") return "Status unavailable"
  return "Needs review"
}

export default function OperatorPortal() {
  const router = useRouter()
  const [workspace, setWorkspace] = useState<Workspace>("overview")
  const [overview, setOverview] = useState<OperatorOverview | null>(null)
  const [resources, setResources] = useState<RetiredResource[]>([])
  const [offers, setOffers] = useState<Reward[]>([])
  const [records, setRecords] = useState<RetiredRecord[]>([])
  const [resource, setResource] = useState("")
  const [ledger, setLedger] = useState<{ ledgerIntegrity: NonNullable<OperatorOverview["ledger"]> } | null>(null)
  const [selectedOffer, setSelectedOffer] = useState<Reward | null>(null)
  const [offerDraft, setOfferDraft] = useState<OfferDraft>(emptyOffer)
  const [selectedRecordId, setSelectedRecordId] = useState("")
  const [reason, setReason] = useState("")
  const [evidence, setEvidence] = useState("")
  const [payouts, setPayouts] = useState<PayoutDraft[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const resourceRequest = useRef(0)
  const recordRequest = useRef(0)
  const [password, setPassword] = useState("")
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")
  const [ready, setReady] = useState(false)

  const loadOverview = useCallback(async () => {
    const result = await operatorApi.overview()
    if (!result.success || !result.data) {
      if (result.status === 401) router.replace("/login")
      else if (result.status === 403) router.replace("/account")
      else setError(result.error || "Operator summary could not be loaded.")
      return
    }
    setOverview(result.data)
    setReady(true)
    setError("")
  }, [router])

  const loadOffers = useCallback(async () => {
    const result = await rewardApi.adminList()
    if (!result.success || !result.data) {
      if (result.status === 401) router.replace("/login")
      else if (result.status === 403) router.replace("/account")
      else setError(result.error || "Offer catalog could not be loaded.")
      return
    }
    setOffers(result.data)
    setError("")
  }, [router])

  const loadResources = useCallback(async () => {
    const requestId = ++resourceRequest.current
    const result = await operatorApi.resources()
    if (requestId !== resourceRequest.current) return
    if (!result.success || !result.data) {
      if (result.status === 401) router.replace("/login")
      else if (result.status === 403) router.replace("/account")
      else setError(result.error || "Historical collection counts are unavailable.")
      return
    }
    setResources(result.data)
    setResource(result.data[0]?.resource || "")
    setRecords([])
    setNextCursor(null)
    setSelectedRecordId("")
    setError("")
  }, [router])

  const loadRetired = useCallback(async (name: string, after?: string, append = false) => {
    if (!name) return
    const requestId = ++recordRequest.current
    const result = await operatorApi.retired(name, after)
    if (requestId !== recordRequest.current) return
    if (!result.success || !result.data) {
      if (result.status === 401) router.replace("/login")
      else if (result.status === 403) router.replace("/account")
      else setError(result.error || "Historical records could not be loaded.")
      return
    }
    setRecords(current => append ? [...current, ...result.data!.records] : result.data!.records)
    setNextCursor(result.data.next)
    setError("")
  }, [router])

  const loadLedger = useCallback(async () => {
    const result = await operatorApi.ledger()
    if (!result.success || !result.data) {
      if (result.status === 401) router.replace("/login")
      else if (result.status === 403) router.replace("/account")
      else setError(result.error || "Ledger integrity status is unavailable.")
      return
    }
    setLedger(result.data)
    setError("")
  }, [router])

  useEffect(() => { void loadOverview() }, [loadOverview])
  useEffect(() => {
    if (!ready) return
    if (workspace === "offers") void loadOffers()
    if (workspace === "retired") void loadResources()
    if (workspace === "ledger") void loadLedger()
  }, [loadLedger, loadOffers, loadResources, ready, workspace])
  useEffect(() => {
    if (workspace === "retired" && resource) void loadRetired(resource)
  }, [loadRetired, resource, workspace])

  const selectedResource = useMemo(() => resources.find(item => item.resource === resource), [resources, resource])

  function chooseOffer(offer: Reward | null) {
    setSelectedOffer(offer)
    setOfferDraft(offer ? { title: offer.title, description: offer.description, costInCoins: String(offer.costInCoins), category: offer.category } : emptyOffer)
    setError("")
    setMessage("")
  }

  async function saveOffer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const costInCoins = Number(offerDraft.costInCoins)
    if (!Number.isSafeInteger(costInCoins) || costInCoins < 0) {
      setError("Enter a whole-number point cost of zero or more.")
      return
    }
    setBusy(true)
    setError("")
    const offer = { title: offerDraft.title.trim(), description: offerDraft.description.trim(), costInCoins, category: offerDraft.category, isActive: selectedOffer?.isActive ?? true }
    const result = selectedOffer ? await rewardApi.update(selectedOffer._id, offer) : await rewardApi.create(offer)
    if (!result.success) setError(result.error || "Offer could not be saved.")
    else {
      setMessage("Evaluation offer saved. Listing does not confirm fulfillment.")
      setSelectedOffer(null)
      setOfferDraft(emptyOffer)
      await Promise.all([loadOffers(), loadOverview()])
    }
    setBusy(false)
  }

  async function deactivateOffer(offer: Reward) {
    if (!window.confirm(`Deactivate “${offer.title}”? It will leave the owner-facing evaluation list.`)) return
    setBusy(true)
    const result = await rewardApi.deactivate(offer._id)
    if (!result.success) setError(result.error || "Offer could not be deactivated.")
    else {
      setMessage("Offer deactivated. Existing receipts and account history are unchanged.")
      await Promise.all([loadOffers(), loadOverview()])
    }
    setBusy(false)
  }

  function openReview(record: RetiredRecord) {
    setSelectedRecordId(record.record._id)
    setReason("")
    setEvidence("")
    setPassword("")
    setPayouts([])
    setError("")
    setMessage("")
  }

  async function submitDisposition(event: FormEvent<HTMLFormElement>, record: RetiredRecord) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError("")
    setMessage("")
    const requestedPayouts = payouts.map(item => ({ reference: item.reference, amount: Number(item.amount) }))
    if (requestedPayouts.some(item => !Number.isFinite(item.amount) || item.amount <= 0 || Math.round(item.amount * 10000) !== item.amount * 10000)) {
      setError("Every payout must be positive and use no more than four decimal places.")
      return
    }
    const result = await operatorApi.dispose({ resource, recordId: record.record._id, snapshotHash: record.snapshotHash, reason, evidence, payouts: requestedPayouts, password })
    if (!result.success) {
      setError(result.uncertain
        ? "The disposition response could not be confirmed. Refresh and inspect this record before retrying."
        : result.error || "Disposition was not recorded.")
      if (result.uncertain) await loadRetired(resource)
    } else {
      setMessage(result.data?.idempotent ? "This exact disposition was already recorded; no second payout was made." : "Historical disposition recorded in the immutable journal.")
      setSelectedRecordId("")
      setReason("")
      setEvidence("")
      setPassword("")
      setPayouts([])
      await Promise.all([loadRetired(resource), loadOverview()])
    }
    setBusy(false)
  }

  async function signOut() {
    setBusy(true)
    const result = await authApi.logout()
    if (result.success) router.replace("/login")
    else {
      setError(result.error || "Could not sign out.")
      setBusy(false)
    }
  }

  const availableSections = sections.filter(item => {
    if (!overview) return item.id === 'overview'
    if (item.id === 'offers') return overview.roles.includes('catalog_operator')
    if (item.id === 'retired') return overview.roles.includes('retirement_operator')
    if (item.id === 'ledger') return overview.roles.includes('ledger_auditor')
    return true
  })
  const section = availableSections.find(item => item.id === workspace) ?? availableSections[0] ?? sections[0]
  const SectionIcon = section.icon

  return (
    <div className="operator-shell">
      <a className="app-skip-link" href="#operator-main">Skip to operator workspace</a>
      <aside className="operator-sidebar">
        <Link href="/" className="operator-brand-link"><Brand showEdition={false} /></Link>
        <div className="operator-role"><span className="operator-role-mark"><ShieldCheck aria-hidden /></span><div><strong>Operator access</strong><small>Administrative workspace</small></div></div>
        <nav className="operator-nav" aria-label="Operator tools">
          {availableSections.map(item => {
            const Icon = item.icon
            return <button type="button" key={item.id} aria-current={workspace === item.id ? "page" : undefined} onClick={() => { setWorkspace(item.id); setMessage(""); setError("") }}><Icon aria-hidden /><span><strong>{item.title}</strong><small>{item.note}</small></span><ChevronRight aria-hidden className="operator-nav-arrow" /></button>
          })}
        </nav>
        <div className="operator-sidebar-note"><BadgeCheck aria-hidden /><p>Role checked by the server for every request.</p></div>
        <button className="operator-signout" type="button" onClick={() => void signOut()} disabled={busy}><LogOut aria-hidden />Sign out</button>
      </aside>

      <div className="operator-main-column">
        <header className="operator-topbar"><div><span className="operator-context">ECO-COIN / ADMIN</span><span className="operator-session-state"><i />Authenticated operator session</span></div><span className="operator-topbar-limit">No owner or device history</span></header>
        <main id="operator-main" className="operator-main" tabIndex={-1}>
          <div className="operator-page-head"><div><p className="operator-kicker">Operator workspace / {workspace}</p><h1><SectionIcon aria-hidden />{section.title}</h1><p>{workspace === "overview" ? "Offer catalog counts and the current signed-ledger integrity result." : workspace === "offers" ? "Maintain evaluation listings. A listing or account receipt does not promise delivery." : workspace === "retired" ? "Review a bounded historical metadata summary and document an explicit record-bound disposition." : "Review global signed-ledger integrity without event-level or device-level history."}</p></div><Button variant="outline" className="operator-refresh" disabled={busy} onClick={() => { setError(""); if (workspace === "offers") void loadOffers(); else if (workspace === "retired") void loadRetired(resource); else if (workspace === "ledger") void loadLedger(); else void loadOverview() }}><RefreshCw aria-hidden />Refresh</Button></div>
          {error && <p className="operator-alert" role="alert"><CircleAlert aria-hidden />{error}</p>}
          {message && <p className="operator-success" role="status"><BadgeCheck aria-hidden />{message}</p>}

          {workspace === "overview" && <section className="operator-overview" aria-label="Offer counts and ledger integrity">
            {!overview ? <p className="operator-empty" role="status">{error ? "Operator summary unavailable." : "Checking administrator permissions and ledger status…"}</p> : <>
              {overview.ledger ? <div className="operator-ledger-banner" data-valid={overview.ledger.valid}><div className="operator-ledger-banner-icon">{overview.ledger.valid ? <ShieldCheck aria-hidden /> : <CircleAlert aria-hidden />}</div><div><span>Signed event ledger / integrity check</span><h2>{integrityLabel(overview.ledger.status)}</h2><p>{overview.ledger.error || `${overview.ledger.verifiedCount?.toLocaleString() ?? "Count unavailable"} stored entries recomputed against prior hashes.`}</p></div>{overview.roles.includes('ledger_auditor') && <button type="button" onClick={() => setWorkspace("ledger")}>Review integrity <ArrowUpRight aria-hidden /></button>}</div> : null}
              <dl className="operator-counts">{overview.offers && <><div><dt>Active evaluation listings<small>Available to owners</small></dt><dd>{overview.offers.active.toLocaleString()}</dd></div><div><dt>Inactive evaluation listings<small>Hidden from owners</small></dt><dd>{overview.offers.inactive.toLocaleString()}</dd></div></>}{overview.ledger && <div><dt>Verified ledger entries<small>Stored integrity check</small></dt><dd>{overview.ledger.verifiedCount?.toLocaleString() ?? "—"}</dd></div>}</dl>
              <div className="operator-overview-note"><KeyRound aria-hidden /><p><strong>Record boundary.</strong> A valid hash chain does not prove device identity, reported readings, or a physical recycling outcome.</p></div>
            </>}
          </section>}

          {workspace === "offers" && <section className="operator-offers-workspace" aria-label="Evaluation offer management">
            <div className="operator-workspace-intro"><div><p className="operator-section-index">WORKSPACE 02 · PUBLIC CATALOG</p><h2>Evaluation listings</h2><p>Offers describe an evaluation entry. Eco-Coin does not fulfill listings or promise delivery after redemption.</p></div><Button className="operator-primary-button" disabled={busy} onClick={() => chooseOffer(null)}><Plus aria-hidden />New listing</Button></div>
            <div className="operator-offer-layout">
              <div className="operator-offer-list" aria-label="Active and inactive listings">{offers.length === 0 && <p className="operator-empty">{error ? "Offer catalog unavailable." : "No valid listings have been created."}</p>}{offers.map(offer => <article key={offer._id} className="operator-offer-row" data-active={offer.isActive}><span className="operator-offer-state">{offer.isActive ? "ACTIVE" : "INACTIVE"}</span><div><h3>{offer.title}</h3><p>{offer.description}</p><small>{offer.costInCoins.toLocaleString()} nontransferable points · {offer.category}</small></div><div className="operator-offer-actions"><button type="button" disabled={busy} onClick={() => chooseOffer(offer)}>Edit</button>{offer.isActive && <button type="button" disabled={busy} onClick={() => void deactivateOffer(offer)}>Deactivate</button>}</div></article>)}</div>
              <form className="operator-form-card" onSubmit={saveOffer} aria-busy={busy}><div className="operator-form-heading"><div><p className="operator-section-index">{selectedOffer ? "EDIT LISTING" : "NEW LISTING"}</p><h3>{selectedOffer?.title || "Describe an offer"}</h3></div>{selectedOffer && <button type="button" className="operator-close-form" disabled={busy} onClick={() => chooseOffer(null)} aria-label="Close offer editor"><X aria-hidden /></button>}</div><p>Set the public wording and whole-number point cost. This does not set fulfillment status.</p><div className="operator-field"><Label htmlFor="offer-title">Listing title</Label><Input id="offer-title" required maxLength={160} value={offerDraft.title} onChange={event => setOfferDraft(current => ({ ...current, title: event.target.value }))} /></div><div className="operator-field"><Label htmlFor="offer-description">Listing description</Label><Textarea id="offer-description" required maxLength={4000} value={offerDraft.description} onChange={event => setOfferDraft(current => ({ ...current, description: event.target.value }))} /></div><div className="operator-field-row"><div className="operator-field"><Label htmlFor="offer-cost">Point cost</Label><Input id="offer-cost" type="number" min="0" step="1" required value={offerDraft.costInCoins} onChange={event => setOfferDraft(current => ({ ...current, costInCoins: event.target.value }))} /></div><div className="operator-field"><Label htmlFor="offer-category">Category</Label><select id="offer-category" value={offerDraft.category} onChange={event => setOfferDraft(current => ({ ...current, category: event.target.value as OfferDraft["category"] }))}><option value="discount">Discount</option><option value="environmental">Environmental</option><option value="donation">Donation</option><option value="other">Other</option></select></div></div><Button type="submit" className="operator-primary-button" disabled={busy}>{busy ? "Saving…" : selectedOffer ? "Save listing" : "Create listing"}</Button><p className="operator-form-footnote">Deactivation removes a listing from the owner catalog. Existing receipts and history remain unchanged.</p></form>
            </div>
          </section>}

          {workspace === "retired" && <section className="operator-retired-workspace" aria-label="Allowlisted retired record review">
            <div className="operator-workspace-intro"><div><p className="operator-section-index">WORKSPACE 03 · LEGACY RECORDS</p><h2>Retired resource register</h2><p>Review contains only bounded metadata, disposition status, a snapshot hash, and anonymous server-defined payout references.</p></div></div>
            <div className="operator-resource-select"><Label htmlFor="retired-resource">Allowlisted historical collection</Label><select id="retired-resource" value={resource} onChange={event => { setResource(event.target.value); setRecords([]); setNextCursor(null); setSelectedRecordId(""); setPayouts([]) }}>{resources.map(item => <option key={item.resource} value={item.resource}>{item.resource} · {item.historicalRecords} historical records</option>)}</select><p>{selectedResource ? `${selectedResource.historicalRecords.toLocaleString()} historical records in this collection. Some may not be eligible for disposition.` : "Loading historical collection counts…"}</p></div>
            <div className="operator-legacy-warning"><CircleAlert aria-hidden /><p><strong>Historical records are not current owner activity.</strong> The review omits account identities and individual owner history. The server checks the record snapshot and settlement policy again before writing any disposition.</p></div>
            {!resources.length && <p className="operator-empty">{error || "Loading the allowlisted collection list…"}</p>}
            <div className="operator-record-list">{records.length === 0 && resources.length > 0 && <p className="operator-empty">{error || "No records on this page."}</p>}{records.map((record, index) => <article className="operator-record-card" key={record.record._id}>
              <div className="operator-record-head"><span className="operator-record-index">RECORD {String(index + 1).padStart(2, "0")}</span><span className={record.disposition ? "operator-record-state is-settled" : "operator-record-state"}>{record.disposition ? "DISPOSITION RECORDED" : "REVIEW REQUIRED"}</span></div>
              <p className="operator-record-id">Internal record reference <code>{record.record._id}</code></p>
              <dl className="operator-review-fields">{Object.entries(record.record.fields).length ? Object.entries(record.record.fields).map(([field, value]) => <div key={field}><dt>{field.replace(/[A-Z]/g, letter => ` ${letter.toLowerCase()}`)}</dt><dd>{typeof value === "number" ? value.toLocaleString() : value}</dd></div>) : <div><dt>Review metadata</dt><dd>No approved summary fields are available for this resource.</dd></div>}</dl>
              {record.disposition ? <div className="operator-record-disposition"><BadgeCheck aria-hidden /><div><strong>Immutable disposition recorded</strong><p>{formatTime(record.disposition.settledAt)} · {record.disposition.payoutCount} payouts · {record.disposition.totalAmount.toLocaleString()} Eco-Coins</p></div></div> : <>
                <p className="operator-snapshot">Snapshot SHA-256 <code>{record.snapshotHash}</code></p>
                <Button type="button" variant="outline" disabled={busy} onClick={() => openReview(record)}>{selectedRecordId === record.record._id ? "Disposition form open" : "Review disposition"}</Button>
                 {selectedRecordId === record.record._id && <div className="operator-disposition-panel"><h3>Disposition for this record</h3><p>Selecting the anonymous payout plan applies the complete amounts authorized by this record’s current snapshot and settlement policy. Enter reason and supporting evidence before recording it.</p>
                     {record.record.payoutOptions.length > 0 && <section className="operator-payout-options" aria-label="Record-bound payout options"><h4>Record-bound payout references</h4><p>Beneficiary identities are hidden. Choose only the allocations supported by the evidence and consent you reviewed.</p>{record.record.payoutOptions.map(option => <div key={option.reference}><span>{option.label}</span><Button type="button" variant="outline" disabled={busy || payouts.some(item => item.reference === option.reference)} onClick={() => setPayouts(current => [...current, { reference: option.reference, amount: option.exactAmount ? String(option.maxAmount) : "" }])}>Add</Button></div>)}</section>}
                    <form className="operator-disposition-form" onSubmit={event => void submitDisposition(event, record)} aria-busy={busy}>
                     {payouts.map((payout, payoutIndex) => { const option = record.record.payoutOptions.find(item => item.reference === payout.reference); return <div className="operator-payout-entry" key={payout.reference}><div><strong>{option?.label || "Authorized allocation"}</strong><button type="button" className="operator-remove-payout" disabled={busy} onClick={() => setPayouts(current => current.filter(item => item.reference !== payout.reference))}>Remove</button></div><Label htmlFor={`payout-${index}-${payoutIndex}`}>Amount to allocate · maximum {option?.maxAmount.toLocaleString()}</Label><Input id={`payout-${index}-${payoutIndex}`} type="number" min="0.0001" max={option?.maxAmount} step="0.0001" required value={payout.amount} onChange={event => setPayouts(current => current.map(item => item.reference === payout.reference ? { ...item, amount: event.target.value } : item))} /></div> })}
                    <div className="operator-field"><Label htmlFor={`reason-${index}`}>Reason for disposition</Label><Textarea id={`reason-${index}`} required minLength={10} maxLength={2000} value={reason} onChange={event => setReason(event.target.value)} placeholder="State why this record is being closed out." /></div>
                    <div className="operator-field"><Label htmlFor={`evidence-${index}`}>Reconciliation and consent evidence</Label><Textarea id={`evidence-${index}`} required minLength={20} maxLength={10000} value={evidence} onChange={event => setEvidence(event.target.value)} placeholder="Describe the records and evidence reviewed; avoid personal details." /></div>
                    <div className="operator-field"><Label htmlFor={`admin-password-${index}`}>Current administrator password</Label><Input id={`admin-password-${index}`} type="password" required autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} /></div>
                    <div className="operator-form-actions"><Button type="button" variant="outline" disabled={busy} onClick={() => setSelectedRecordId("")}>Cancel</Button><Button className="operator-primary-button" type="submit" disabled={busy}>{busy ? "Checking and recording…" : "Record disposition"}</Button></div>
                  </form>
                </div>}
              </>}
            </article>)}</div>
            {nextCursor && <Button type="button" variant="outline" className="operator-load-more" disabled={busy} onClick={() => void loadRetired(resource, nextCursor, true)}>Load next 50 records</Button>}
          </section>}

          {workspace === "ledger" && <section className="operator-ledger-workspace" aria-label="Signed ledger integrity status">
            <div className="operator-workspace-intro"><div><p className="operator-section-index">WORKSPACE 04 · EVENT INTEGRITY</p><h2>Signed ledger integrity</h2><p>Only a global integrity result and counts are available. No device-level filters or signed event rows are exposed in this workspace.</p></div></div>
            {!ledger ? <p className="operator-empty">{error || "Checking the signed ledger…"}</p> : <div className="operator-ledger-summary" data-valid={ledger.ledgerIntegrity.valid}><div><span>CHAIN STATUS</span><strong>{integrityLabel(ledger.ledgerIntegrity.status)}</strong></div><div><span>VERIFIED ENTRIES</span><strong>{ledger.ledgerIntegrity.verifiedCount?.toLocaleString() ?? "Unavailable"}</strong></div><p>{ledger.ledgerIntegrity.error || "A valid hash chain confirms stored ledger consistency. It does not independently establish device identity, reading accuracy, or physical recycling."}</p></div>}
          </section>}
        </main>
      </div>
    </div>
  )
}
