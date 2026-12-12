"use client"

import { useState, useEffect, useRef, useCallback } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Progress } from "@/components/ui/progress"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import {
  Smartphone,
  Laptop,
  Monitor,
  Coins,
  Recycle,
  AlertTriangle,
  CheckCircle,
  Leaf,
  Bell,
  Wallet,
  Loader2,
  LogOut,
  Plus,
} from "lucide-react"
import { authApi, dashboardApi, deviceApi, notificationApi, rewardApi } from "@/lib/api"
import type { User, Reward, Notification as NotificationType, DashboardData } from "@/lib/types"
import { toast } from "sonner"
import { RegisterDevice } from "@/components/register-device"

type PendingRedemption = { rewardId: string; key: string }

function restoreRedemption(storageKey: string): PendingRedemption | null {
  const stored = localStorage.getItem(storageKey)
  if (!stored) return null
  const value: unknown = JSON.parse(stored)
  if (typeof value !== "object" || value === null || !("rewardId" in value) || !("key" in value) ||
      typeof value.rewardId !== "string" || typeof value.key !== "string" ||
      !/^[a-f0-9]{24}$/i.test(value.rewardId) || !/^[A-Za-z0-9_-]{16,128}$/.test(value.key)) {
    throw new Error("Invalid pending redemption. Contact support before making another redemption.")
  }
  return { rewardId: value.rewardId, key: value.key }
}

const getDeviceIcon = (type: string) => {
  switch (type) {
    case "smartphone":
      return <Smartphone className="h-5 w-5" />
    case "laptop":
      return <Laptop className="h-5 w-5" />
    case "monitor":
      return <Monitor className="h-5 w-5" />
    default:
      return <Smartphone className="h-5 w-5" />
  }
}

const getStatusColor = (status: string) => {
  switch (status) {
    case "critical":
      return "destructive"
    case "warning":
      return "secondary"
    case "good":
      return "default"
    default:
      return "default"
  }
}

export default function EcoCoinDashboard() {
  const router = useRouter()
  const [currentUser, setCurrentUser] = useState<User | null>(null)
  const [dashboardData, setDashboardData] = useState<DashboardData | null>(null)
  const [notifications, setNotifications] = useState<NotificationType[]>([])
  const [loading, setLoading] = useState(true)
  const [activeTab, setActiveTab] = useState("dashboard")
  const [registerDeviceOpen, setRegisterDeviceOpen] = useState(false)
  const [rewards, setRewards] = useState<Reward[]>([])
  const [rewardsError, setRewardsError] = useState("")
  const [pendingRedemption, setPendingRedemption] = useState<PendingRedemption | null>(null)
  const [redeeming, setRedeeming] = useState(false)
  const [recycling, setRecycling] = useState<string | null>(null)
  const [authError, setAuthError] = useState("")
  const [intentError, setIntentError] = useState("")
  const redeemLock = useRef(false)
  const recycleLock = useRef(false)

  useEffect(() => {
    let active = true
    authApi.session().then((response) => {
      if (!active) return
      if (response.success && response.data) {
        setCurrentUser(response.data)
        try {
          const pending = restoreRedemption(`ecocoin_redemption:${response.data._id}`)
          if (pending) setPendingRedemption(pending)
        } catch {
          setIntentError("Pending redemption could not be restored. Enable browser storage or contact support before redeeming.")
        }
      } else if (response.status === 401) {
        router.replace('/login')
      } else {
        setAuthError(response.error || "Unable to check your session")
      }
    })
    return () => { active = false }
  }, [router])


  const fetchDashboardData = useCallback(async () => {
    try {
      const response = await dashboardApi.getData()
      if (response.success && response.data) {
        setDashboardData(response.data)
      } else {
        toast.error(response.error || "Failed to load dashboard data")
      }
    } catch (error: unknown) {
      toast.error("Error loading dashboard")
      console.error(error)
    } finally {
      setLoading(false)
    }
  }, [])

  const fetchNotifications = useCallback(async () => {
    try {
      const response = await notificationApi.list(false)
      if (response.success && response.data) {
        setNotifications(response.data)
      }
    } catch (error) {
      console.error("Error loading notifications:", error)
    }
  }, [])

  const fetchRewards = useCallback(async () => {
    const response = await rewardApi.list()
    if (response.success && response.data) {
      setRewards(response.data)
      setRewardsError("")
    } else setRewardsError(response.error || "Unable to load rewards")
  }, [])

  useEffect(() => {
    if (currentUser) {
      void fetchDashboardData()
      void fetchNotifications()
      void fetchRewards()
    }
  }, [currentUser, fetchDashboardData, fetchNotifications, fetchRewards])

  const handleRedeem = async (rewardId: string) => {
    if (!currentUser || redeemLock.current) return
    redeemLock.current = true
    setRedeeming(true)
    try {
      const storageKey = `ecocoin_redemption:${currentUser._id}`
      // Persist before sending. Reloads and unknown server outcomes must reuse this intent.
      const intent = restoreRedemption(storageKey) ?? { rewardId, key: crypto.randomUUID() }
      localStorage.setItem(storageKey, JSON.stringify(intent))
      setPendingRedemption(intent)
      const response = await rewardApi.redeem(intent.rewardId, intent.key)
      if (response.success && response.data) {
        localStorage.removeItem(storageKey)
        setPendingRedemption(null)
        toast.success(`Redeemed ${response.data.reward.title}. Balance: ${response.data.newBalance} Eco-Coins`)
        void fetchDashboardData()
      } else {
        if (!response.uncertain && (response.status === 400 || response.status === 404)) {
          localStorage.removeItem(storageKey)
          setPendingRedemption(null)
          toast.error(response.error || "Redemption rejected")
        } else {
          toast.error(`${response.error || "Redemption not confirmed"} Retry the pending redemption to confirm its outcome.`)
        }
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Browser storage unavailable; no new request was sent.")
    } finally {
      redeemLock.current = false
      setRedeeming(false)
    }
  }

  const handleRecycleAccept = async (deviceId: string) => {
    if (!currentUser || recycleLock.current) return
    recycleLock.current = true
    setRecycling(deviceId)
    try {
      const response = await deviceApi.recycle(deviceId)
      if (response.success && response.data) {
        toast.success(`Recycling recorded. Earned ${response.data.coinsAwarded} Eco-Coins`)
        void fetchDashboardData()
        void fetchNotifications()
      } else toast.error(response.error || "Failed to record recycling")
    } finally {
      recycleLock.current = false
      setRecycling(null)
    }
  }

  const handleSnoozeNotification = async (notificationId: string) => {
    const response = await notificationApi.markAsRead(notificationId)
    if (response.success) {
      toast.success("Notification dismissed")
      void fetchNotifications()
    } else toast.error(response.error || "Unable to dismiss notification")
  }

  const handleLogout = async () => {
    const response = await authApi.logout()
    if (response.success) router.replace('/login')
    else toast.error(response.error || "Logout failed. Please retry.")
  }

  const handleRegistrationSuccess = useCallback(() => {
    void fetchDashboardData()
    toast.success("Device registered successfully! Your dashboard has been updated.")
  }, [fetchDashboardData])

  // Show loading while checking auth
  if (authError) return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-4 p-4">
      <p role="alert">{authError}</p>
      <Button onClick={() => window.location.reload()}>Retry session check</Button>
    </div>
  )
  if (!currentUser) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="flex flex-col items-center space-y-4">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
          <p className="text-muted-foreground">Checking authentication...</p>
        </div>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="flex flex-col items-center space-y-4">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
          <p className="text-muted-foreground">Loading dashboard...</p>
        </div>
      </div>
    )
  }

  if (!dashboardData) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Card className="max-w-md">
          <CardHeader>
            <CardTitle>Error Loading Dashboard</CardTitle>
            <CardDescription>
              Unable to load your dashboard. Please retry or contact the operator if this continues.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button onClick={() => window.location.reload()} className="mt-4 w-full">
              Retry
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  const { user, devices, earnings } = dashboardData

  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <header className="border-b bg-card/50 backdrop-blur-sm sticky top-0 z-50">
        <div className="container mx-auto px-4 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-3">
              <div className="bg-primary rounded-lg p-2">
                <Leaf className="h-6 w-6 text-primary-foreground" />
              </div>
              <div>
                <h1 className="text-2xl font-bold font-serif text-primary">Eco-Coin</h1>
                <p className="text-sm text-muted-foreground">Device Recycling Rewards</p>
              </div>
            </div>
            <div className="flex items-center space-x-4">
              <div className="flex items-center space-x-2 bg-accent/10 px-3 py-2 rounded-lg">
                <Coins className="h-5 w-5 text-accent" />
                <span className="font-semibold text-accent">{user.totalEcoCoins}</span>
                <span className="text-sm text-muted-foreground">Eco-Coins</span>
              </div>
              <Button variant="ghost" size="icon" className="relative" aria-label="Show notifications" onClick={() => { setActiveTab("dashboard"); document.getElementById("notifications")?.scrollIntoView() }}>
                <Bell className="h-5 w-5" />
                {notifications.length > 0 && (
                  <span className="absolute top-0 right-0 h-2 w-2 bg-destructive rounded-full" />
                )}
              </Button>
              <Avatar>
                <AvatarImage src={user.avatar} />
                <AvatarFallback>{user.name.substring(0, 2).toUpperCase()}</AvatarFallback>
              </Avatar>
              <Button variant="ghost" size="icon" onClick={handleLogout} title="Logout">
                <LogOut className="h-5 w-5" />
              </Button>
            </div>
          </div>
        </div>
      </header>

      <div className="container mx-auto px-4 py-8">
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
          <TabsList className="grid w-full grid-cols-4">
            <TabsTrigger value="dashboard">Dashboard</TabsTrigger>
            <TabsTrigger value="devices">My Devices</TabsTrigger>
            <TabsTrigger value="rewards">Rewards</TabsTrigger>
            <TabsTrigger value="recycle">Recycle</TabsTrigger>
          </TabsList>

          <TabsContent value="dashboard" className="space-y-6">
            {/* Stats Overview */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium">Total Devices</CardTitle>
                  <Smartphone className="h-4 w-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{devices.length}</div>
                  <p className="text-xs text-muted-foreground">Active devices</p>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium">Eco-Coin Balance</CardTitle>
                  <Coins className="h-4 w-4 text-accent" />
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold text-accent">{user.totalEcoCoins}</div>
                  <p className="text-xs text-muted-foreground">+{earnings.thisMonth} this month</p>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium">Devices Recycled</CardTitle>
                  <Recycle className="h-4 w-4 text-primary" />
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{user.devicesRecycled}</div>
                  <p className="text-xs text-muted-foreground">Lifetime total</p>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium">Estimated CO₂ Savings</CardTitle>
                  <Leaf className="h-4 w-4 text-primary" />
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{user.co2Saved}kg</div>
                  <p className="text-xs text-muted-foreground">Recorded estimate, not measured impact</p>
                </CardContent>
              </Card>
            </div>

            {/* Critical Alerts */}
            {notifications.length > 0 && (
              <div id="notifications" className="space-y-4">
                <h2 className="text-xl font-semibold font-serif">Device Alerts</h2>
                {notifications.map((notification) => (
                  <Alert
                    key={notification._id}
                    className={
                      notification.type === "critical" ? "border-destructive" : "border-secondary"
                    }
                  >
                    <AlertTriangle className="h-4 w-4" />
                    <AlertDescription className="flex items-center justify-between">
                      <div>
                        <strong>{notification.deviceName}</strong> - {notification.message}
                        <div className="text-sm text-muted-foreground mt-1">
                          {new Date(notification.timestamp).toLocaleString()}
                        </div>
                      </div>
                      <div className="flex items-center space-x-2">
                        <Badge variant="secondary" className="bg-accent/10 text-accent">
                          +{notification.ecoCoins} Eco-Coins
                        </Badge>
                        {notification.type === "critical" && (
                          <div className="flex space-x-2">
                            <Button
                              size="sm"
                              onClick={() => handleRecycleAccept(notification.deviceId)}
                              disabled={recycling !== null}
                            >
                              Record Recycling
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleSnoozeNotification(notification._id)}
                            >
                              Dismiss
                            </Button>
                          </div>
                        )}
                      </div>
                    </AlertDescription>
                  </Alert>
                ))}
              </div>
            )}

            {/* Device Health Overview */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <Card>
                <CardHeader>
                  <CardTitle className="font-serif">Device Health Monitoring</CardTitle>
                  <CardDescription>Reported health and estimated remaining life; refresh to update</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {devices.map((device) => (
                    <div
                      key={device._id}
                      className="flex items-center justify-between p-3 border rounded-lg"
                    >
                      <div className="flex items-center space-x-3">
                        {getDeviceIcon(device.type)}
                        <div>
                          <p className="font-medium">{device.name}</p>
                          <p className="text-sm text-muted-foreground">Health: {device.health}%</p>
                        </div>
                      </div>
                      <div className="text-right">
                        <Badge variant={getStatusColor(device.status)}>{device.status}</Badge>
                        <p className="text-sm text-muted-foreground mt-1">
                          EOL: {device.eolPrediction}
                        </p>
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="font-serif">Recent Transactions</CardTitle>
                  <CardDescription>Recorded Eco-Coin credits and redemptions</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {dashboardData.recentTransactions.length === 0 && <p className="text-sm text-muted-foreground">No transactions yet.</p>}
                  {dashboardData.recentTransactions.map((transaction) => (
                    <div key={transaction._id} className="flex justify-between gap-4 border-b pb-3">
                      <div className="min-w-0"><p className="break-words">{transaction.description}</p><p className="text-sm text-muted-foreground">{new Date(transaction.timestamp).toLocaleString()}</p></div>
                      <span className="shrink-0">{transaction.type === "redeem" ? "−" : "+"}{Math.abs(transaction.amount)}</span>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="devices" className="space-y-6">
            {/* Register Device Button */}
            <div className="flex justify-between items-center">
              <div>
                <h2 className="text-2xl font-bold font-serif">My Devices</h2>
                <p className="text-muted-foreground">Manage and monitor your registered devices</p>
              </div>
              <Button onClick={() => setRegisterDeviceOpen(true)} className="gap-2">
                <Plus className="h-4 w-4" />
                Register New Device
              </Button>
            </div>

            {devices.length === 0 && <p className="text-muted-foreground">No active devices. Register a manufacturer code to get started.</p>}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {devices.map((device) => (
                <Card key={device._id} className="hover:shadow-lg transition-shadow">
                  <CardHeader>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center space-x-2">
                        {getDeviceIcon(device.type)}
                        <CardTitle className="text-lg">{device.name}</CardTitle>
                      </div>
                      <Badge variant={getStatusColor(device.status)}>{device.status}</Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div>
                      <div className="flex justify-between text-sm mb-2">
                        <span>Device Health</span>
                        <span>{device.health}%</span>
                      </div>
                      <Progress value={device.health} className="h-2" />
                    </div>
                    {device.batteryHealth != null && (
                      <div>
                        <div className="flex justify-between text-sm mb-2">
                          <span>Battery Health</span>
                          <span>{device.batteryHealth}%</span>
                        </div>
                        <Progress value={device.batteryHealth} className="h-2" />
                      </div>
                    )}
                    <div className="flex justify-between items-center pt-2">
                      <span className="text-sm text-muted-foreground">EOL Prediction</span>
                      <span className="font-medium">{device.eolPrediction}</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-sm text-muted-foreground">Reward Value</span>
                      <div className="flex items-center space-x-1">
                        <Coins className="h-4 w-4 text-accent" />
                        <span className="font-medium text-accent">{device.ecoCoins}</span>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="rewards" className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <Card>
                <CardHeader>
                  <CardTitle className="font-serif flex items-center space-x-2">
                    <Wallet className="h-5 w-5" />
                    <span>Eco-Coin Wallet</span>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="text-center p-6 bg-accent/10 rounded-lg">
                    <div className="text-4xl font-bold text-accent mb-2">
                      {user.totalEcoCoins}
                    </div>
                    <p className="text-muted-foreground">Total Eco-Coins</p>
                  </div>
                  <div className="space-y-3">
                    <div className="flex justify-between">
                      <span>This Month</span>
                      <span className="text-accent">+{earnings.thisMonth}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Last Month</span>
                      <span className="text-accent">+{earnings.lastMonth}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>All Time</span>
                      <span className="text-accent">{earnings.allTime}</span>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="font-serif">Redeem Rewards</CardTitle>
                  <CardDescription>Exchange points for an active catalog offer. See each offer&apos;s fulfillment terms.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {intentError && <p role="alert">{intentError}</p>}
                  {rewardsError && <div role="alert"><p>{rewardsError}</p><Button variant="outline" onClick={fetchRewards}>Retry catalog</Button></div>}
                  {pendingRedemption && <Alert><AlertDescription className="space-y-2"><p>A redemption is awaiting confirmation. Retry it before starting another; this will not charge twice.</p><Button onClick={() => handleRedeem(pendingRedemption.rewardId)} disabled={redeeming}>{redeeming ? "Confirming…" : "Retry pending redemption"}</Button></AlertDescription></Alert>}
                  {!rewardsError && rewards.length === 0 && <p className="text-sm text-muted-foreground">No active rewards are available.</p>}
                  {rewards.map((reward) => (
                    <div key={reward._id} className="space-y-2 border-b pb-4">
                      <h3 className="font-semibold break-words">{reward.title}</h3>
                      <p className="text-sm text-muted-foreground break-words">{reward.description}</p>
                      <p>{reward.costInCoins} Eco-Coins</p>
                      <Button onClick={() => handleRedeem(reward._id)} disabled={redeeming || !!pendingRedemption || !!intentError || user.totalEcoCoins < reward.costInCoins}>Redeem {reward.title}</Button>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="recycle" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle className="font-serif">Recycling Process</CardTitle>
                <CardDescription>Step-by-step guide to recycle your devices</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                  <div className="text-center space-y-3">
                    <div className="bg-primary/10 rounded-full w-16 h-16 flex items-center justify-center mx-auto">
                      <AlertTriangle className="h-8 w-8 text-primary" />
                    </div>
                    <h3 className="font-semibold">1. Review Device Health</h3>
                    <p className="text-sm text-muted-foreground">
                      Review reported device health and estimates before deciding
                    </p>
                  </div>
                  <div className="text-center space-y-3">
                    <div className="bg-accent/10 rounded-full w-16 h-16 flex items-center justify-center mx-auto">
                      <CheckCircle className="h-8 w-8 text-accent" />
                    </div>
                    <h3 className="font-semibold">2. Accept Recycling</h3>
                    <p className="text-sm text-muted-foreground">
                      Record a critical device as recycled; this does not arrange collection
                    </p>
                  </div>
                  <div className="text-center space-y-3">
                    <div className="bg-secondary/50 rounded-full w-16 h-16 flex items-center justify-center mx-auto">
                      <Coins className="h-8 w-8 text-primary" />
                    </div>
                    <h3 className="font-semibold">3. Earn Rewards</h3>
                    <p className="text-sm text-muted-foreground">
                      Receive Eco-Coins in your account after the recycling record is saved
                    </p>
                  </div>
                </div>

                <div className="border-t pt-6">
                  <h3 className="font-semibold mb-4">Ready to Recycle</h3>
                  <div className="space-y-3">
                    {devices
                      .filter((d) => d.status === "critical")
                      .map((device) => (
                        <div
                          key={device._id}
                          className="flex items-center justify-between p-4 border rounded-lg bg-destructive/5"
                        >
                          <div className="flex items-center space-x-3">
                            {getDeviceIcon(device.type)}
                            <div>
                              <p className="font-medium">{device.name}</p>
                              <p className="text-sm text-muted-foreground">
                                Health: {device.health}% - Critical
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center space-x-4">
                            <div className="text-right">
                              <p className="font-medium text-accent">+{device.ecoCoins} Eco-Coins</p>
                              <p className="text-sm text-muted-foreground">Reward value</p>
                            </div>
                            <Button disabled={recycling !== null} onClick={() => handleRecycleAccept(device._id)}>
                              {recycling === device._id ? "Recording…" : "Record Recycling"}
                            </Button>
                          </div>
                        </div>
                      ))}
                    {devices.filter((d) => d.status === "critical").length === 0 && (
                      <p className="text-center text-muted-foreground py-8">
                        No devices ready for recycling at the moment
                      </p>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>

      {/* Register Device Dialog */}
      {currentUser && (
        <RegisterDevice
          open={registerDeviceOpen}
          onOpenChange={setRegisterDeviceOpen}
          onSuccess={handleRegistrationSuccess}
        />
      )}
    </div>
  )
}
