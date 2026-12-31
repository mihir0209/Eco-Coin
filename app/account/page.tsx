"use client"

import { useState, useEffect, useRef, useCallback } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Brand } from "@/components/brand"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { AccountSettings } from "@/components/account-settings"
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import {
  ArrowRight, Bell, CheckCircle, Coins, Cpu, Laptop, Loader2, Monitor, PcCase,
  Recycle, ScanLine, Smartphone, Tablet, Watch,
} from "lucide-react"
import { authApi, dashboardApi, deviceApi, notificationApi, rewardApi, transactionApi } from "@/lib/api"
import { pendingRedemptionSchema, type PendingRedemption, type Device, type Reward, type Fulfillment, type Notification as NotificationType, type DashboardData } from "@/lib/types"
import { RegisterDevice } from "@/components/register-device"

function restoreRedemption(storageKey: string): PendingRedemption | null {
  const stored = localStorage.getItem(storageKey)
  return stored === null ? null : pendingRedemptionSchema.parse(JSON.parse(stored))
}

function sameRequest(saved: PendingRedemption | null, intent: PendingRedemption) {
  return saved?.key === intent.key && saved.rewardId === intent.rewardId && saved.expectedCost === intent.expectedCost
}

type RedemptionReservation =
  | { kind: "ready"; intent: PendingRedemption }
  | { kind: "review"; intent: PendingRedemption }
  | { kind: "busy"; intent: PendingRedemption }
  | { kind: "cleared" }

type RedemptionAttempt = { reservation: RedemptionReservation; response?: Awaited<ReturnType<typeof rewardApi.redeem>> }

async function redeemWithinReservation(
  storageKey: string,
  ownerId: string,
  pending: PendingRedemption | null,
  setPending: (value: PendingRedemption | null) => void,
  offer?: Reward,
): Promise<RedemptionAttempt> {
  return await navigator.locks.request(`eco-coin:redemption:${ownerId}`, { ifAvailable: true }, async (lock): Promise<RedemptionAttempt> => {
    const stored = restoreRedemption(storageKey)
    if (!lock) return { reservation: stored ? { kind: "busy", intent: stored } : { kind: "cleared" } }
    const reservation: RedemptionReservation = stored
      ? (offer || !sameRequest(pending, stored) ? { kind: "review", intent: stored } : { kind: "ready", intent: stored })
      : offer
        ? { kind: "ready", intent: { rewardId: offer._id, expectedCost: offer.costInCoins, key: crypto.randomUUID() } }
        : { kind: "cleared" }
    if (reservation.kind !== "ready") return { reservation }
    if (!stored) localStorage.setItem(storageKey, JSON.stringify(reservation.intent))
    // Hold the browser-wide lock through the request and definitive cleanup.
    // Another tab must not submit the old key while this attempt is in flight.
    setPending(reservation.intent)
    const response = await rewardApi.redeem(reservation.intent, ownerId)
    const definitive = response.success || response.status === 400 || response.status === 404 || response.status === 412
    if (!response.uncertain && definitive) {
      const latest = restoreRedemption(storageKey)
      if (sameRequest(latest, reservation.intent)) {
        localStorage.removeItem(storageKey)
        setPending(null)
      } else setPending(latest)
    }
    return { reservation, response }
  })
}

const icons = { smartphone: Smartphone, laptop: Laptop, monitor: Monitor, tablet: Tablet, smartwatch: Watch, desktop: PcCase, other: Cpu }
const dates = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" })
const formatDate = (value: string) => dates.format(new Date(value))

type DeviceProps = { device: Device; onRecorded: (message: string) => void; canUseValueFlows?: boolean; canReportRecycling?: boolean }

function RecyclingAction({ device, onRecorded, canUseValueFlows = true, canReportRecycling = true }: DeviceProps) {
  const [open, setOpen] = useState(false)
  const [recording, setRecording] = useState(false)
  const [error, setError] = useState("")

  if (!canReportRecycling) {
    return <p className="max-w-prose text-muted-foreground sm:pl-15">Verify your email before recording value-bearing recycling points.</p>
  }
  if (!canUseValueFlows) {
    return (
      <div className="device-recycling-action">
        <p>Self-reported recycling · partner confirmation required for public value</p>
        <AlertDialog open={open} onOpenChange={value => { if (!recording) { setOpen(value); setError("") } }}>
          <AlertDialogTrigger asChild><Button variant="outline" className="h-11"><Recycle aria-hidden />Record self-report</Button></AlertDialogTrigger>
          <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Record a self-report for {device.name}?</AlertDialogTitle><AlertDialogDescription>Your report will remain owner-reported and will not issue public-value points.</AlertDialogDescription></AlertDialogHeader>
            {error && <p role="alert" className="text-destructive">{error}</p>}
            <AlertDialogFooter><AlertDialogCancel disabled={recording}>Cancel</AlertDialogCancel><Button onClick={record} disabled={recording}>{recording ? "Recording…" : "Record self-report"}</Button></AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    )
  }
  if (device.ecoCoins === null) {
    return <p className="max-w-prose text-muted-foreground sm:pl-15">Recycling credit unavailable. Contact the evaluation team to review this device.</p>
  }

  async function record() {
    if (recording) return
    setRecording(true)
    const response = canUseValueFlows
      ? await deviceApi.recycle(device._id)
      : await deviceApi.reportRecycling(device._id, crypto.randomUUID())
    setRecording(false)
    if (response.success && response.data) {
      setOpen(false)
      const coinsAwarded = 'coinsAwarded' in response.data ? response.data.coinsAwarded : null
      onRecorded(coinsAwarded !== null
        ? `Recycling recorded for ${device.name}. You earned ${coinsAwarded} Eco-Coins.`
        : `Self-reported recycling recorded for ${device.name}. No public-value points were issued.`)
    } else if (response.status === 409) {
      setOpen(false)
      onRecorded(`Recycling was already recorded for ${device.name}.`)
    } else {
      setError(response.error || "Couldn’t save this report. Try again.")
    }
  }

  return (
    <div className="device-recycling-action">
      <p>{canUseValueFlows ? `Recycling credit · ${device.ecoCoins} Eco-Coins` : 'Self-reported recycling · partner confirmation required for public value'}</p>
      <AlertDialog open={open} onOpenChange={value => { if (!recording) { setOpen(value); setError("") } }}>
        <AlertDialogTrigger asChild><Button variant="outline" className="h-11"><Recycle aria-hidden />Record recycling</Button></AlertDialogTrigger>
        <AlertDialogContent className="max-h-[90dvh] overflow-y-auto rounded-xl shadow-none [overflow-wrap:anywhere]">
          <AlertDialogHeader>
            <AlertDialogTitle>Record recycling for {device.name}?</AlertDialogTitle>
            <AlertDialogDescription className="text-base">Confirm only if you’ve already recycled this device. This permanently moves it to History and adds {device.ecoCoins} Eco-Coins. Eco-Coin cannot arrange pickup or verify recycling.</AlertDialogDescription>
          </AlertDialogHeader>
          {error && <p role="alert" className="text-destructive">{error}</p>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={recording} className="h-11">Cancel</AlertDialogCancel>
            <Button onClick={record} disabled={recording} className="h-11">{recording ? "Recording…" : "Confirm recycling"}</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function DeviceRow({ device, onRecorded, canUseValueFlows = true, canReportRecycling = true }: DeviceProps) {
  const Icon = icons[device.type]
  const hasReportedMeasurements = Boolean(device.measurementsReportedAt)
    || new Date(device.lastCheck).getTime() - new Date(device.createdAt || device.lastCheck).getTime() > 1000
  return (
    <li className="device-record">
      <div className="device-record-heading">
        <span className="device-specimen"><Icon aria-hidden="true" /></span>
        <div className="device-record-title"><h3>{device.name}</h3></div>
        <span className={`device-status device-status-${device.status}`}><span aria-hidden="true" />{device.status}</span>
      </div>
      <dl className="device-measurements">
        <div><dt>Overall health</dt><dd>{device.health}%</dd></div>
        <div><dt>Battery health</dt><dd>{device.batteryHealth == null ? "Unavailable" : `${device.batteryHealth}%`}</dd></div>
        <div><dt>Performance</dt><dd>{device.performanceScore}<span> / 100</span></dd></div>
        <div><dt>Life estimate</dt><dd>{device.eolPrediction}</dd></div>
      </dl>
      <div className="device-record-footer"><p>{hasReportedMeasurements ? `Device readings received · ${formatDate(device.measurementsReportedAt || device.lastCheck)}` : "No device readings received · initial health and performance are defaults"}</p><span>Remaining life is an estimate</span></div>
      <RecyclingAction device={device} onRecorded={onRecorded} canUseValueFlows={canUseValueFlows} canReportRecycling={canReportRecycling} />
    </li>
  )
}

function FulfillmentHistoryAction({ transactionId, ownerId }: { transactionId: string; ownerId: string }) {
  const [fulfillment, setFulfillment] = useState<Fulfillment | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  async function load() {
    setBusy(true)
    setError("")
    const response = await authApi.fulfillment(transactionId)
    setBusy(false)
    if (!response.success || !response.data) setError(response.error || "Fulfillment status could not be loaded.")
    else setFulfillment(response.data)
  }

  async function dispute() {
    if (!fulfillment) return
    setBusy(true)
    const response = await authApi.disputeFulfillment(fulfillment._id, ownerId, "I need the fulfiller to review this delivery.")
    setBusy(false)
    if (!response.success) setError(response.error || "Delivery dispute could not be opened.")
    else setFulfillment({ ...fulfillment, status: "disputed" })
  }

  return <div className="mt-2 space-y-1 text-sm">
    {!fulfillment ? <Button variant="link" className="h-9 px-0" disabled={busy} onClick={() => void load()}>{busy ? "Checking delivery…" : "Check delivery status"}</Button> : <p>Delivery: <strong className="capitalize">{fulfillment.status.replaceAll("_", " ")}</strong>{fulfillment.deliveryReference ? ` · ${fulfillment.deliveryReference}` : ""}</p>}
    {fulfillment?.status === "fulfilled" && <Button variant="link" className="h-9 px-0" disabled={busy} onClick={() => void dispute()}>Report a delivery problem</Button>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </div>
}

export default function EcoCoinDashboard() {
  const router = useRouter()
  const [initial, setInitial] = useState<DashboardData | null>(null)
  const [error, setError] = useState("")
  useEffect(() => {
    let active = true
      dashboardApi.getData().then(response => {
      if (!active) return
      if (response.success && response.data) setInitial(response.data)
      else if (response.status === 401) router.replace("/login")
      else if (response.status === 403) router.replace("/operator")
      else setError(response.error || "Unable to load your account.")
      })
    return () => { active = false }
  }, [router])

  if (error) return <AccountError message={error} />
  if (!initial) return (
    <main className="owner-loading" role="status">
      <Brand />
      <Loader2 className="size-6 animate-spin" aria-hidden />
      <span>Opening your device record…</span>
    </main>
  )
  return <OwnerDashboard key={initial.user._id} initial={initial} />
}

function AccountError({ message }: { message: string }) {
  return (
    <main className="account-status-page">
      <Brand />
      <div><h1>Your record didn’t open.</h1>
        <p role="alert">{message}</p>
        <Button onClick={() => window.location.reload()}>Try again</Button>
      </div>
    </main>
  )
}

function OwnerDashboard({ initial }: { initial: DashboardData }) {
  const [dashboardData, setDashboardData] = useState(initial)
  const { user, devices, recycledDevices, recentTransactions, hasOlderTransactions, earnings } = dashboardData
  const ownerId = initial.user._id
  const storageKey = `ecocoin_redemption:${ownerId}`
  const [notifications, setNotifications] = useState<NotificationType[] | null>(null)
  const [activeTab, setActiveTab] = useState("devices")
  const [showAlerts, setShowAlerts] = useState(false)
  const [dismissing, setDismissing] = useState<string | null>(null)
  const [notificationsError, setNotificationsError] = useState("")
  const [dashboardError, setDashboardError] = useState("")
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [historyError, setHistoryError] = useState("")
  const [confirmation, setConfirmation] = useState("")
  const refreshId = useRef(0)
  const alertsRequest = useRef(0)
  const historyTab = useRef<HTMLButtonElement>(null)
  const [rewards, setRewards] = useState<Reward[] | null>(null)
  const [rewardsError, setRewardsError] = useState("")
  const [pendingRedemption, setPendingRedemption] = useState<PendingRedemption | null>(null)
  const [redeeming, setRedeeming] = useState(false)
  const [intentError, setIntentError] = useState("")
  const [redemptionError, setRedemptionError] = useState("")
  const redeemLock = useRef(false)

  useEffect(() => {
    try {
      setPendingRedemption(restoreRedemption(storageKey))
    } catch {
      setIntentError("Pending redemption could not be restored. Enable browser storage or contact support before redeeming.")
    }
  }, [storageKey])

  const fetchDashboardData = useCallback(async () => {
    const request = ++refreshId.current
    const response = await dashboardApi.getData()
    if (request !== refreshId.current) return
    if (response.success && response.data?.user._id === ownerId) {
      setDashboardData(response.data)
      setDashboardError("")
      setHistoryError("")
    } else {
      setDashboardError(response.error || "Your account changed. Reload to see your current devices.")
    }
  }, [ownerId])

  async function loadOlder() {
    const before = recentTransactions.at(-1)?._id
    if (!before || loadingHistory) return
    const request = refreshId.current
    setLoadingHistory(true)
    setHistoryError("")
    const response = await transactionApi.older(ownerId, before)
    setLoadingHistory(false)
    if (request !== refreshId.current) return
    const { data, hasMore } = response
    if (!response.success || !data || typeof hasMore !== "boolean" || data.some(row => row.userId !== ownerId)) {
      setHistoryError(response.error || "Couldn’t load older entries. Reload to refresh your history.")
      return
    }
    setDashboardData(current => current.recentTransactions !== recentTransactions ? current : {
      ...current, recentTransactions: [...recentTransactions, ...data], hasOlderTransactions: hasMore,
    })
  }

  const fetchNotifications = useCallback(async () => {
    const request = ++alertsRequest.current
    const response = await notificationApi.unread()
    if (request !== alertsRequest.current) return
    if (response.success && response.data) {
      setNotifications(response.data.filter(item => item.userId === ownerId))
      setNotificationsError("")
    } else setNotificationsError(response.error || "Couldn’t load device alerts.")
  }, [ownerId])

  const fetchRewards = useCallback(async () => {
    const response = await rewardApi.list()
    if (response.success && response.data) {
      setRewards(response.data)
      setRewardsError("")
    } else {
      setRewards(null)
      setRewardsError(response.error || "Unable to load rewards")
    }
  }, [])

  useEffect(() => {
    void fetchNotifications()
    void fetchRewards()
  }, [fetchNotifications, fetchRewards])

  const handleRedeem = async (offer?: Reward) => {
    if (redeemLock.current) return
    redeemLock.current = true
    setRedeeming(true)
    setRedemptionError("")
    try {
      // Coordinate the reservation, request and cleanup across same-origin tabs.
      if (!navigator.locks) {
        setRedemptionError("This browser cannot safely coordinate redemptions across tabs. Use a current browser to start or retry a redemption.")
        return
      }
      const attempt = await redeemWithinReservation(storageKey, ownerId, pendingRedemption, setPendingRedemption, offer)
      if (attempt.reservation.kind === "review") {
        setPendingRedemption(attempt.reservation.intent)
        return
      }
      if (attempt.reservation.kind === "busy") {
        setPendingRedemption(attempt.reservation.intent)
        setRedemptionError("Another tab is checking this saved request. Wait a moment, then retry if it remains pending.")
        return
      }
      if (attempt.reservation.kind === "cleared") {
        setPendingRedemption(null)
        await fetchDashboardData()
        showHistory("The saved request was cleared in another tab. Check your recent receipts.")
        return
      }
      const response = attempt.response
      if (!response) throw new Error("Redemption attempt did not return a response")
      if (response.uncertain) return
      if (!response.success && response.status !== 400 && response.status !== 404 && response.status !== 412) {
        setRedemptionError(response.error || "Redemption could not be confirmed.")
        return
      }
      if (response.success && response.data) {
        const { reward, idempotent } = response.data
        await fetchDashboardData()
        showHistory(idempotent ? `Receipt restored for ${reward.title}. No additional points were deducted.` : `Redemption confirmed for ${reward.title}.`)
      } else {
        await Promise.all([fetchDashboardData(), fetchRewards()])
        setRedemptionError(response.error || "Redemption rejected.")
      }
    } catch {
      setIntentError("Can’t access the saved request. Check History and restore browser storage before redeeming again.")
    } finally {
      redeemLock.current = false
      setRedeeming(false)
    }
  }

  async function dismiss(id: string) {
    setDismissing(id)
    setNotificationsError("")
    const response = await notificationApi.markAsRead(id)
    setDismissing(null)
    if (response.success) setNotifications(items => items?.filter(item => item._id !== id) ?? null)
    else setNotificationsError(response.error || "Couldn’t dismiss this alert.")
  }

  function selectTab(tab: string) {
    if (tab !== "history") setConfirmation("")
    setActiveTab(tab)
  }

  function showHistory(message = "") {
    setConfirmation(message)
    setActiveTab("history")
    historyTab.current?.focus()
  }

  async function onRecorded(message: string) {
    void fetchNotifications()
    await fetchDashboardData()
    showHistory(message)
  }

  if (dashboardError) return <AccountError message={dashboardError} />

  return (
    <div className="min-h-dvh [overflow-wrap:anywhere]">
      <a className="app-skip-link" href="#owner-main">Skip to your account</a>
      <header className="owner-header account-header">
        <div className="owner-header-inner">
          <Brand />
          <div className="owner-header-actions flex min-w-0 items-center gap-2 sm:gap-4">
            <Button variant="ghost" className="owner-balance" aria-label={`View points history, ${user.totalEcoCoins} Eco-Coins`} onClick={() => showHistory()}>
              <Coins aria-hidden /><span className="owner-balance-value">{user.totalEcoCoins}</span><span className="owner-balance-unit">Eco-Coins</span><ArrowRight aria-hidden className="owner-balance-arrow" />
            </Button>
            <Button variant="ghost" size="icon" className="relative size-11" aria-label="Show notifications" onClick={() => { selectTab("devices"); setShowAlerts(true) }}>
              <Bell className="size-5" aria-hidden />
              {(!!notifications?.length || notificationsError) && <span className="absolute top-2 right-2 size-2 rounded-full bg-destructive" />}
            </Button>
            <AccountSettings user={user} onRecoveryChange={recovery => setDashboardData(current => ({ ...current, user: { ...current.user, recovery } }))} />
          </div>
        </div>
      </header>
      <main id="owner-main" className="owner-main" tabIndex={-1}>
        {!user.canUseValueFlows && !user.canReportRecycling && !user.canRedeemOffers && <section className="mb-6 rounded-xl border border-primary/30 bg-card p-5" role="status">
          <h2 className="font-semibold">Verify your email before using value flows</h2>
          <p className="mt-1 text-muted-foreground">Your account record is available, but device credits, recycling points and offer redemption stay disabled until email ownership is confirmed.</p>
          <Link className="account-text-link mt-3 inline-block" href={`/verify-email?email=${encodeURIComponent(user.email)}`}>Open email verification</Link>
        </section>}
        <section className="account-record-intro" aria-labelledby="return-route-title">
          <div className="account-record-intro-copy">
            <p className="account-kicker">YOUR ACCOUNT / DEVICE RECORD</p>
            <h1 id="return-route-title">Your record,<br /><em>thread by thread.</em></h1>
            <p>Device readings, recycling reports and account points stay together with their source shown.</p>
            <p className="account-record-boundary">You report recycling; Eco-Coin doesn’t collect devices or verify handoffs. Offers are for evaluation; redemption records a receipt, not delivery.</p>
          </div>
          <ol className="account-record-thread" aria-label="How entries appear in your record">
            <li><span>01</span><div><small>ACCOUNT · REGISTRATION</small><strong>Device added</strong></div><em>ACCOUNT ENTRY</em></li>
            <li><span>02</span><div><small>DEVICE · MEASUREMENT</small><strong>Readings from the device</strong></div><em>DEVICE DATA</em></li>
            <li><span>03</span><div><small>OWNER · RECYCLING</small><strong>You report</strong></div><em>SELF-REPORTED</em></li>
            <li><span>04</span><div><small>ACCOUNT · POINTS</small><strong>Points and receipt</strong></div><em>LEDGER</em></li>
          </ol>
        </section>
        <div className="account-reading-note"><span>READ THE SOURCE FIRST</span><p>Initial health and performance can be defaults. Remaining device life and CO₂ savings are estimates, not direct measurements.</p></div>
        <Tabs value={activeTab} onValueChange={selectTab} className="owner-tabs">
          <TabsList aria-label="Account" className="owner-tablist">
            <TabsTrigger value="devices">Devices</TabsTrigger>
            <TabsTrigger value="history" ref={historyTab}>History</TabsTrigger>
            <TabsTrigger value="rewards">Offers{pendingRedemption && <span className="pending-mark"><span className="sr-only"> pending</span></span>}</TabsTrigger>
          </TabsList>
          <TabsContent value="devices">
            <div className="owner-section-heading">
        <div><p className="account-section-index">YOUR DEVICES / ACTIVE RECORDS</p><h2>Devices in your record</h2><p>Review reported values here. Add the one-use manufacturer code for a device you own.</p></div>
              {user.canRegisterDevices
                ? <RegisterDevice ownerId={ownerId} onSuccess={fetchDashboardData} />
                : <p className="max-w-prose text-muted-foreground">Verify your email before adding a device for points.</p>}
            </div>
            <p className="owner-data-note">Each measurement shows its source and last update. Initial health and performance may begin at 100 until the device reports values; life left is an estimate.</p>
            {(showAlerts || !!notifications?.length || notificationsError) && (
              <section aria-label="Device alerts" className="mt-6 rounded-xl bg-card px-5 py-3">
                <div className="flex items-center justify-between gap-3"><h2 className="font-semibold">Device alerts</h2>
                  {!notifications?.length && !notificationsError && <Button variant="link" className="h-11" onClick={() => setShowAlerts(false)}>Close</Button>}
                </div>
                {notificationsError ? <div role="alert">{notificationsError}<Button variant="link" onClick={fetchNotifications}>Retry</Button></div> : !notifications?.length && <p role="status">{notifications ? "No unread alerts." : "Loading alerts…"}</p>}
                {notifications?.map(item => (
                  <div key={item._id} className="flex flex-wrap items-center justify-between gap-3 border-t py-3">
                    <div><p><strong>{item.deviceName}</strong> · {item.message}</p><p className="text-sm text-muted-foreground">{formatDate(item.timestamp)} · {item.ecoCoins} Eco-Coins</p></div>
                    <Button variant="outline" className="h-11" disabled={!!dismissing} onClick={() => dismiss(item._id)}>{dismissing === item._id ? "Dismissing…" : "Dismiss"}</Button>
                  </div>
                ))}
              </section>
            )}
            {devices.length ? (
              <>
                 <ul className="device-record-list">{devices.map(device => <DeviceRow key={device._id} device={device} onRecorded={onRecorded} canUseValueFlows={user.canUseValueFlows} canReportRecycling={user.canReportRecycling} />)}</ul>
              </>
            ) : (
              <div className="owner-empty">
                {recycledDevices.length ? <CheckCircle className="size-12 shrink-0 text-primary" aria-hidden /> : <ScanLine className="size-12 shrink-0 text-primary" aria-hidden />}
                <div>
                  <h3>{recycledDevices.length ? "No active devices" : "Your record starts with a device."}</h3>
                  {recycledDevices.length ? <Button variant="link" className="h-11 px-0 text-base" onClick={() => showHistory()}>View recycling history</Button> :
                    <p className="mt-1 max-w-prose text-muted-foreground">Choose Add device to enter the code or scan its QR. You’ll see the device’s condition here and the points you earned in History.</p>}
                </div>
              </div>
            )}
          </TabsContent>
          <TabsContent value="history">
            <div className="owner-section-heading"><div><p className="account-section-index">ACCOUNT LEDGER / NONTRANSFERABLE POINTS</p><h2>Every change, with a receipt.</h2><p>Entries below belong to this account. Points cannot be transferred and are not cryptocurrency.</p></div></div>
            {confirmation && <p role="status" className="mt-4 flex items-start gap-2 font-semibold text-primary">
              <CheckCircle aria-hidden className="mt-0.5 size-5 shrink-0" />{confirmation}
            </p>}
            <div className="history-layout">
              <section>
                <h3 className="owner-subhead">Points and receipts</h3>
                <p className="mt-1 text-muted-foreground">Balance · {user.totalEcoCoins} Eco-Coins</p>
                <ul aria-label="Points history" className="history-ledger">
                  {recentTransactions.map(item => (
                    <li key={item._id} className="history-entry">
                      <div className="min-w-0">
                        <p>{item.description}</p>
                        <p className="text-sm text-muted-foreground">{formatDate(item.timestamp)}</p>
                        {item.type === "redeem" && item.status === "settled" && item.receiptHash && (
                          <details className="mt-1 text-sm">
                            <summary className="cursor-pointer py-2 font-semibold text-primary">View receipt</summary>
                            <dl className="space-y-2 rounded-lg bg-card p-3">
                              <div><dt>Transaction ID</dt><dd className="font-mono">{item._id}</dd></div>
                              <div><dt>Receipt signature</dt><dd className="font-mono">{item.receiptHash}</dd></div>
                            </dl>
                          </details>
                        )}
                        {item.type === "redeem" && item.source === "funded_offer" && <FulfillmentHistoryAction transactionId={item._id} ownerId={user._id} />}
                      </div>
                      {item.status === "pending" || item.status === "failed" ? <span className="capitalize">{item.status}</span> :
                        <strong className={item.type === "redeem" || item.amount < 0 ? "" : "text-primary"}>{item.type === "redeem" || item.amount < 0 ? "−" : "+"}{Math.abs(item.amount)}</strong>}
                    </li>
                  ))}
                </ul>
                {!recentTransactions.length && <p className="pt-4 text-muted-foreground">Add a device to earn your first points.</p>}
                {historyError && <p role="alert" className="text-destructive">{historyError}</p>}
                {hasOlderTransactions && <Button className="mt-3 h-11 w-full" variant="outline" disabled={loadingHistory} onClick={loadOlder}>
                  {loadingHistory ? "Loading entries…" : "Load older entries"}
                </Button>}
                <p className="sr-only" role="status">Showing {recentTransactions.length} entries.</p>
              </section>
              <section>
                <h3 className="owner-subhead">Recycling records</h3>
                <p className="mt-1 text-muted-foreground">{user.devicesRecycled} recorded · {user.co2Saved} kg estimated CO₂ savings</p>
                <ul className="recycling-ledger">
                  {recycledDevices.map(device => (
                    <li key={device._id} className="flex items-center gap-3 py-4">
                      <Recycle className="size-5 shrink-0 text-primary" aria-hidden />
                      <div>{device.name}<p className="text-sm text-muted-foreground">{device.recycledAt ? formatDate(device.recycledAt) : "Date unavailable"}</p></div>
                    </li>
                  ))}
                </ul>
                {!recycledDevices.length && <p className="pt-4 text-muted-foreground">No recycling reports yet.</p>}
                <p className="mt-4 text-sm text-muted-foreground">Each report adds an estimated 0.5 kg. Eco-Coin doesn’t measure emissions or verify recycling.</p>
              </section>
            </div>
          </TabsContent>
          <TabsContent value="rewards">
             <div className="owner-section-heading offers-heading"><div><p className="account-section-index">EVALUATION CATALOG / NO FULFILLMENT</p><h2>Offers are listed for evaluation.</h2><p>Redeeming deducts points and creates a receipt. It does not deliver a product, discount or donation.</p></div><div className="offers-balance"><span>YOUR ACCOUNT BALANCE</span><strong>{user.totalEcoCoins}</strong><small>Eco-Coins · nontransferable entries</small></div></div>
             <div className="history-layout offers-layout">
               <section>
                 <h3 className="owner-subhead">Evaluation offers</h3>
                  <p className="mt-1 text-muted-foreground">{user.canRedeemOffers ? "Redeeming deducts points and opens a fulfillment record. A receipt does not prove delivery." : "Verify your email and wait for funded offers to become available before redeeming points."}</p>
                {(intentError || redemptionError) && <p className="mt-4 text-destructive" role="alert">{intentError || redemptionError}</p>}
                {rewardsError && <div className="mt-4" role="alert">{rewardsError}<Button variant="link" onClick={fetchRewards}>Retry catalog</Button></div>}
                {pendingRedemption && !intentError && <div className="mt-5 space-y-3 rounded-xl bg-card p-4" role="status">
                  {redeeming ? <p>Confirming redemption…</p> : <>
                    <p>{pendingRedemption.expectedCost === undefined
                      ? "Check for a receipt from your earlier request. This check won’t spend points."
                      : `Your ${pendingRedemption.expectedCost} Eco-Coin request is pending. Retry to finish it or recover your receipt. You’ll only be charged once.`}</p>
                     <Button className="h-11" onClick={() => handleRedeem()} disabled={!user.canRedeemOffers}>{pendingRedemption.expectedCost === undefined ? "Check for receipt" : "Retry pending redemption"}</Button>
                  </>}
                </div>}
                {!rewardsError && !rewards?.length && <p role="status" className="mt-6 text-muted-foreground">{rewards ? "No offers available." : "Loading offers…"}</p>}
                <ul className="offers-list">
                  {rewards?.map(reward => (
                    <li key={reward._id}>
                      <h3>{reward.title}</h3>
                      <p>{reward.description}</p>
                       <Button className="offer-redeem" aria-label={`Redeem ${reward.title} for ${reward.costInCoins} Eco-Coins`} onClick={() => handleRedeem(reward)} disabled={!user.canRedeemOffers || redeeming || !!pendingRedemption || !!intentError || user.totalEcoCoins < reward.costInCoins}>Redeem for {reward.costInCoins} Eco-Coins</Button>
                    </li>
                  ))}
                </ul>
              </section>
              <section>
                <h3 className="owner-subhead">Points earned</h3>
                <dl className="earning-ledger">
                  <div><dt>This month</dt><dd>{earnings.thisMonth}</dd></div>
                  <div><dt>Last month</dt><dd>{earnings.lastMonth}</dd></div>
                  <div><dt>All time</dt><dd>{earnings.allTime}</dd></div>
                </dl>
                <Button variant="link" className="h-11 px-0 text-base" onClick={() => showHistory()}>View points history</Button>
              </section>
            </div>
          </TabsContent>
        </Tabs>
      </main>
    </div>
  )
}
