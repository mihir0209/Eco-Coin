"use client"

import { useState, useEffect, useRef, useCallback } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Brand } from "@/components/brand"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { AccountSettings } from "@/components/account-settings"
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import {
  Bell, CheckCircle, Coins, Cpu, Laptop, Loader2, Monitor, PcCase,
  Recycle, ScanLine, Smartphone, Tablet, Watch,
} from "lucide-react"
import { dashboardApi, deviceApi, notificationApi, rewardApi, transactionApi } from "@/lib/api"
import { pendingRedemptionSchema, type PendingRedemption, type Device, type Reward, type Notification as NotificationType, type DashboardData } from "@/lib/types"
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
const statusColors = { good: "text-primary", warning: "text-amber-800", critical: "text-destructive" }
const dates = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" })
const formatDate = (value: string) => dates.format(new Date(value))

type DeviceProps = { device: Device; onRecorded: (message: string) => void }

function RecyclingAction({ device, onRecorded }: DeviceProps) {
  const [open, setOpen] = useState(false)
  const [recording, setRecording] = useState(false)
  const [error, setError] = useState("")

  if (device.ecoCoins === null) {
    return <p className="max-w-prose text-muted-foreground sm:pl-15">Recycling credit unavailable. Contact the evaluation team to review this device.</p>
  }

  async function record() {
    if (recording) return
    setRecording(true)
    const response = await deviceApi.recycle(device._id)
    setRecording(false)
    if (response.success && response.data) {
      setOpen(false)
      onRecorded(`Recycling recorded for ${device.name}. You earned ${response.data.coinsAwarded} Eco-Coins.`)
    } else if (response.status === 409) {
      setOpen(false)
      onRecorded(`Recycling was already recorded for ${device.name}.`)
    } else {
      setError(response.error || "Couldn’t save this report. Try again.")
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 sm:pl-15">
      <p className="text-sm text-muted-foreground">Recycling credit · {device.ecoCoins} Eco-Coins</p>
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

function DeviceRow({ device, onRecorded }: DeviceProps) {
  const Icon = icons[device.type]
  return (
    <li className="py-6">
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3">
        <span className="row-span-2 rounded-lg bg-card p-3 text-primary"><Icon className="size-6" aria-hidden /></span>
        <h2 className="text-xl font-semibold">{device.name}</h2>
        <span className={`font-semibold capitalize ${statusColors[device.status]}`}>{device.status}</span>
        <p className="col-span-2 text-sm text-muted-foreground">Last update {formatDate(device.lastCheck)}</p>
      </div>
      <dl className="my-5 grid grid-cols-2 gap-4 tabular-nums sm:grid-cols-4 sm:pl-15">
        <div><dt className="text-sm text-muted-foreground">Health</dt><dd className="font-semibold">{device.health}%</dd></div>
        <div><dt className="text-sm text-muted-foreground">Battery health</dt><dd className="font-semibold">{device.batteryHealth == null ? "Unavailable" : `${device.batteryHealth}%`}</dd></div>
        <div><dt className="text-sm text-muted-foreground">Performance</dt><dd className="font-semibold">{device.performanceScore}/100</dd></div>
        <div><dt className="text-sm text-muted-foreground">Estimated life left</dt><dd className="font-semibold">{device.eolPrediction}</dd></div>
      </dl>
      <RecyclingAction device={device} onRecorded={onRecorded} />
    </li>
  )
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
      else setError(response.error || "Unable to load your account.")
    })
    return () => { active = false }
  }, [router])

  if (error) return <AccountError message={error} />
  if (!initial) return (
    <main className="grid min-h-dvh place-content-center justify-items-center gap-3 text-primary" role="status">
      <Loader2 className="size-6 animate-spin" aria-hidden />Loading devices…
    </main>
  )
  return <OwnerDashboard key={initial.user._id} initial={initial} />
}

function AccountError({ message }: { message: string }) {
  return (
    <main className="grid min-h-dvh place-content-center justify-items-center gap-4 p-5">
      <p role="alert">{message}</p>
      <Button onClick={() => window.location.reload()}>Reload account</Button>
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
      <header className="border-b bg-card">
        <div className="mx-auto grid max-w-5xl grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-5 py-4 sm:px-8">
          <Brand />
          <div className="flex min-w-0 items-center gap-2 sm:gap-4">
            <Button variant="ghost" className="hidden h-11 text-base text-primary sm:inline-flex" onClick={() => showHistory()}>
              <Coins aria-hidden />{user.totalEcoCoins} Eco-Coins
            </Button>
            <Button variant="ghost" size="icon" className="relative size-11" aria-label="Show notifications" onClick={() => { selectTab("devices"); setShowAlerts(true) }}>
              <Bell className="size-5" aria-hidden />
              {(!!notifications?.length || notificationsError) && <span className="absolute top-2 right-2 size-2 rounded-full bg-destructive" />}
            </Button>
            <AccountSettings user={user} onRecoveryChange={recovery => setDashboardData(current => ({ ...current, user: { ...current.user, recovery } }))} />
          </div>
          <div className="col-span-2 flex justify-between gap-3 text-sm sm:hidden"><span className="truncate">{user.name}</span><span className="shrink-0 font-semibold text-primary">{user.totalEcoCoins} Eco-Coins</span></div>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-5 pb-16 sm:px-8">
        <Tabs value={activeTab} onValueChange={selectTab} className="gap-8 sm:gap-10">
          <TabsList aria-label="Account" className="h-14 w-full justify-start gap-5 rounded-none border-b bg-transparent p-0 sm:gap-8 [&>button]:flex-none [&>button]:rounded-none [&>button]:border-0 [&>button]:border-b-2 [&>button]:px-0 [&>button]:text-base [&>button]:text-muted-foreground [&>button[data-state=active]]:border-primary [&>button[data-state=active]]:text-primary [&>button[data-state=active]]:shadow-none">
            <TabsTrigger value="devices">Devices</TabsTrigger>
            <TabsTrigger value="history" ref={historyTab}>History</TabsTrigger>
            <TabsTrigger value="rewards">Rewards{pendingRedemption && <span className="size-2 rounded-full bg-amber-700"><span className="sr-only"> pending</span></span>}</TabsTrigger>
          </TabsList>
          <TabsContent value="devices">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <h1 className="font-serif text-3xl font-bold tracking-tight max-[360px]:text-2xl sm:text-4xl">My devices</h1>
              <RegisterDevice ownerId={ownerId} onSuccess={fetchDashboardData} />
            </div>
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
                <p className="mt-3 max-w-prose text-muted-foreground">{devices.length} active · Health and performance start at 100 until the device reports them. Lifespan is an estimate.</p>
                <ul className="mt-6 divide-y border-y">{devices.map(device => <DeviceRow key={device._id} device={device} onRecorded={onRecorded} />)}</ul>
              </>
            ) : (
              <div className="mt-7 flex flex-col gap-5 rounded-xl bg-card p-6 sm:flex-row sm:items-center sm:gap-7 sm:p-10">
                {recycledDevices.length ? <CheckCircle className="size-12 shrink-0 text-primary" aria-hidden /> : <ScanLine className="size-12 shrink-0 text-primary" aria-hidden />}
                <div>
                  <h2 className="text-xl font-semibold">{recycledDevices.length ? "No active devices" : "Start with a manufacturer code"}</h2>
                  {recycledDevices.length ? <Button variant="link" className="h-11 px-0 text-base" onClick={() => showHistory()}>View recycling history</Button> :
                    <p className="mt-1 max-w-prose text-muted-foreground">Choose Add device to enter the code or scan its QR. You’ll see the device’s condition here and the points you earned in History.</p>}
                </div>
              </div>
            )}
          </TabsContent>
          <TabsContent value="history">
            <h1 className="font-serif text-3xl font-bold tracking-tight sm:text-4xl">History</h1>
            {confirmation && <p role="status" className="mt-4 flex items-start gap-2 font-semibold text-primary">
              <CheckCircle aria-hidden className="mt-0.5 size-5 shrink-0" />{confirmation}
            </p>}
            <div className="mt-8 grid gap-10 md:grid-cols-[3fr_2fr]">
              <section>
                <h2 className="text-xl font-semibold">Points and receipts</h2>
                <p className="mt-1 text-muted-foreground">Balance · {user.totalEcoCoins} Eco-Coins</p>
                <ul aria-label="Points history" className="mt-4 divide-y border-t tabular-nums">
                  {recentTransactions.map(item => (
                    <li key={item._id} className="grid grid-cols-[minmax(0,1fr)_max-content] items-start gap-4 py-4">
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
                <h2 className="text-xl font-semibold">Recycling records</h2>
                <p className="mt-1 text-muted-foreground">{user.devicesRecycled} recorded · {user.co2Saved} kg estimated CO₂ savings</p>
                <ul className="mt-4 divide-y border-t">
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
            <h1 className="font-serif text-3xl font-bold tracking-tight sm:text-4xl">Rewards</h1>
            <div className="mt-8 grid gap-10 md:grid-cols-[3fr_2fr]">
              <section>
                <h2 className="text-xl font-semibold">Evaluation offers</h2>
                <p className="mt-1 text-muted-foreground">Redeeming deducts points and creates a receipt. No goods, discounts or donations are delivered.</p>
                {(intentError || redemptionError) && <p className="mt-4 text-destructive" role="alert">{intentError || redemptionError}</p>}
                {rewardsError && <div className="mt-4" role="alert">{rewardsError}<Button variant="link" onClick={fetchRewards}>Retry catalog</Button></div>}
                {pendingRedemption && !intentError && <div className="mt-5 space-y-3 rounded-xl bg-card p-4" role="status">
                  {redeeming ? <p>Confirming redemption…</p> : <>
                    <p>{pendingRedemption.expectedCost === undefined
                      ? "Check for a receipt from your earlier request. This check won’t spend points."
                      : `Your ${pendingRedemption.expectedCost} Eco-Coin request is pending. Retry to finish it or recover your receipt. You’ll only be charged once.`}</p>
                    <Button className="h-11" onClick={() => handleRedeem()}>{pendingRedemption.expectedCost === undefined ? "Check for receipt" : "Retry pending redemption"}</Button>
                  </>}
                </div>}
                {!rewardsError && !rewards?.length && <p role="status" className="mt-6 text-muted-foreground">{rewards ? "No offers available." : "Loading offers…"}</p>}
                <ul className="mt-5 divide-y border-t">
                  {rewards?.map(reward => (
                    <li key={reward._id} className="space-y-2 py-5">
                      <h3 className="text-lg font-semibold">{reward.title}</h3>
                      <p className="text-muted-foreground">{reward.description}</p>
                      <Button className="mt-2 h-auto min-h-11 max-w-full whitespace-normal" aria-label={`Redeem ${reward.title} for ${reward.costInCoins} Eco-Coins`} onClick={() => handleRedeem(reward)} disabled={redeeming || !!pendingRedemption || !!intentError || user.totalEcoCoins < reward.costInCoins}>Redeem for {reward.costInCoins} Eco-Coins</Button>
                    </li>
                  ))}
                </ul>
              </section>
              <section>
                <h2 className="text-xl font-semibold">Points earned</h2>
                <dl className="mt-4 divide-y border-y tabular-nums [&>div]:flex [&>div]:justify-between [&>div]:gap-3 [&>div]:py-3 [&_dd]:font-semibold">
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
