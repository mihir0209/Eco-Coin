"use client"

import { useState, type FormEvent } from "react"
import { useRouter } from "next/navigation"
import { ChevronDown, LogOut } from "lucide-react"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { authApi, type AccountAction } from "@/lib/api"
import type { User } from "@/lib/types"
import Link from "next/link"
import { PRIVACY_POLICY_VERSION } from "@/lib/privacy-policy"

export function AccountSettings({ user, onRecoveryChange }: {
  user: User
  onRecoveryChange: (recovery: User["recovery"]) => void
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [action, setAction] = useState<AccountAction | null>(null)
  const [busy, setBusy] = useState(false)
  const [code, setCode] = useState("")
  const [error, setError] = useState("")
  const enabled = user.recovery === "enabled"
  const labels = {
    "create-code": enabled ? "Replace recovery code" : "Create recovery code",
    "remove-code": "Remove recovery code",
    "sign-out-all": "Sign out everywhere",
    "delete-account": "Request account deletion",
    "accept-privacy": "Accept current privacy policy",
  }

  function choose(next: AccountAction | null) {
    setAction(next)
    setError("")
    setCode("")
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !action) return
    const password = String(new FormData(event.currentTarget).get("password"))
    setBusy(true)
    setError("")
    if (action === "delete-account") {
      try {
        const response = await fetch("/api/auth/privacy/delete", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }) })
        const payload = await response.json()
        if (!response.ok) throw new Error(payload.error || "Deletion request could not be created.")
        router.replace("/login?deletion=requested")
        return
      } catch (cause) { setError(cause instanceof Error ? cause.message : "Deletion request could not be created.") }
      setBusy(false)
      return
    }
    const response = await authApi.account(action, user._id, password)
    if (!response.success || (action === "create-code" && !response.data?.code)) {
      setError(response.error || "Couldn’t confirm the change. Reload your account to check.")
    } else if (action === "sign-out-all") {
      router.replace("/login")
      return
    } else {
      choose(null)
      setCode(response.data?.code ?? "")
      onRecoveryChange(action === "create-code" ? "enabled" : "off")
    }
    setBusy(false)
  }

  async function signOut() {
    setBusy(true)
    const response = await authApi.logout()
    if (response.success) router.replace("/login")
    else {
      setBusy(false)
      setError(response.error || "Couldn’t sign out. Try again.")
    }
  }

  return (
    <Dialog open={open} onOpenChange={value => { if (!busy) { choose(null); setOpen(value) } }}>
      <DialogTrigger asChild>
        <Button variant="ghost" aria-label="Account settings" title="Account settings" className="account-menu-trigger h-11 min-w-11 gap-1 text-base has-[>svg]:px-1 sm:gap-2 sm:has-[>svg]:px-3">
          <Avatar><AvatarImage src={user.avatar} alt="" /><AvatarFallback className="account-avatar">{user.name.slice(0, 2).toUpperCase()}</AvatarFallback></Avatar>
          <span className="hidden max-w-32 truncate sm:inline">{user.name}</span><ChevronDown aria-hidden />
        </Button>
      </DialogTrigger>
      <DialogContent className="account-dialog">
        <DialogHeader>
          <DialogTitle>{code ? "Save your recovery code" : action ? labels[action] : "Account settings"}</DialogTitle>
          <DialogDescription className="text-base">{user.email}</DialogDescription>
        </DialogHeader>
        {code ? (
          <div className="space-y-4" role="status">
            <p>Store this code privately. You’ll see it only once. Anyone with the code and your email can reset your password.</p>
            <code className="block rounded-lg bg-card p-4 text-center leading-7 select-all">{code.match(/.{8}/g)?.join(" ")}</code>
            <Button className="h-11 w-full" onClick={() => { choose(null); setOpen(false) }}>I’ve saved it</Button>
          </div>
        ) : action ? (
          <form className="space-y-4" onSubmit={submit} aria-busy={busy}>
            <p>{action === "sign-out-all" ? "You’ll need to sign in again on every device, including this one." :
              action === "remove-code" ? "Your saved code will stop working. You’ll need your password to sign in." : action === "delete-account" ? "This requests account deletion and signs you out. Retained ledger, evidence, fulfillment and audit records remain under the retention policy." :
              enabled ? "Your old code will stop working immediately. Save the new code before closing this window." : "You’ll get a single-use code to save in case you forget your password."}</p>
            <div className="space-y-2">
              <Label htmlFor="current-password">Current password</Label>
              <Input id="current-password" name="password" autoComplete="current-password" type="password" autoFocus required maxLength={1024} disabled={busy} />
            </div>
            {error && <p role="alert" className="text-destructive">{error}</p>}
            <div className="flex flex-col gap-2 sm:flex-row-reverse">
              <Button className="h-11" type="submit" disabled={busy}>{busy ? "Confirming…" : labels[action]}</Button>
              <Button className="h-11" type="button" variant="ghost" disabled={busy} onClick={() => choose(null)}>Cancel</Button>
            </div>
          </form>
        ) : (
          <div className="space-y-4">
            {user.recovery !== "unavailable" && <section className="space-y-2 border-b pb-4">
              <h3 className="font-semibold">Password recovery</h3>
              <p className="text-muted-foreground">{enabled ? "Your single-use code is active. Replace it if you’ve lost it." : "Save a code now to reset your password later. Eco-Coin can’t send a reset email."}</p>
              <Button className="h-11 w-full" disabled={busy} onClick={() => choose("create-code")}>{labels["create-code"]}</Button>
              {enabled && <Button className="h-11 w-full" variant="ghost" disabled={busy} onClick={() => choose("remove-code")}>{labels["remove-code"]}</Button>}
            </section>}
            <div className="grid gap-1 min-[375px]:flex min-[375px]:justify-between">
              <Button className="h-11" variant="outline" disabled={busy} onClick={signOut}><LogOut aria-hidden />{busy ? "Signing out…" : "Sign out"}</Button>
              <Button className="h-11" variant="link" disabled={busy} onClick={() => choose("sign-out-all")}>{labels["sign-out-all"]}</Button>
            </div>
            <Button className="h-11 w-full" variant="outline" disabled={busy} onClick={() => choose("delete-account")}>Request account deletion</Button>
            <Button className="h-11 w-full" variant="outline" disabled={busy} onClick={async () => {
              setBusy(true); setError("")
              try {
                const response = await fetch("/api/auth/privacy/export", { method: "POST", headers: { "Content-Type": "application/json" } })
                const payload = await response.json()
                if (!response.ok) throw new Error(payload.error || "Export could not be created.")
                const blob = new Blob([JSON.stringify(payload.data.data, null, 2)], { type: "application/json" })
                const url = URL.createObjectURL(blob)
                const anchor = document.createElement("a")
                anchor.href = url
                anchor.download = "eco-coin-data-export.json"
                anchor.click()
                URL.revokeObjectURL(url)
              } catch (cause) { setError(cause instanceof Error ? cause.message : "Export could not be created.") }
              finally { setBusy(false) }
            }}>Download account export</Button>
            <Link className="account-text-link mt-2 inline-block" href="/privacy">Privacy and retention policy</Link>
            {!user.privacyPolicyAccepted && <section className="space-y-2 border-b pb-4">
              <h3 className="font-semibold">Privacy policy acceptance</h3>
              <p className="text-muted-foreground">Accept version {PRIVACY_POLICY_VERSION} to use public value-bearing features.</p>
              <Button className="h-11 w-full" variant="outline" disabled={busy} onClick={async () => {
                setBusy(true); setError("")
                const response = await authApi.acceptPrivacy(user._id, PRIVACY_POLICY_VERSION)
                if (response.success) window.location.reload()
                else setError(response.error || "Policy acceptance could not be saved.")
                setBusy(false)
              }}>{labels["accept-privacy"]}</Button>
            </section>}
            {error && <p role="alert" className="text-destructive">{error}</p>}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
