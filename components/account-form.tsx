"use client"

import { useState } from "react"
import type { FormEvent } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Brand } from "@/components/brand"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { authApi } from "@/lib/api"
import { PRIVACY_POLICY_VERSION } from "@/lib/privacy-policy"
import { ArrowRight, Coins, Recycle, Smartphone } from "lucide-react"

export function AccountForm({ mode }: { mode: "login" | "register" }) {
  const registering = mode === "register"
  const [recovering, setRecovering] = useState(false)
  const [reset, setReset] = useState(false)
  const newPassword = registering || recovering
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const fields = new FormData(event.currentTarget)
    const email = String(fields.get("email"))
    const password = String(fields.get("password"))
    if (newPassword && fields.get("confirmPassword") !== password) {
      setError("Passwords don’t match. Enter the same password in both fields.")
      return
    }
    setBusy(true)
    setError("")
    const result = recovering ? await authApi.recover(email, String(fields.get("code")), password)
      : registering ? await authApi.register(String(fields.get("name")), email, password, String(fields.get("invitationToken") || "") || undefined, fields.get("privacyAccepted") === "on" ? String(fields.get("privacyPolicyVersion") || "") || undefined : undefined)
      : await authApi.login(email, password)
    if (!result.success) {
      setError(recovering && result.uncertain
        ? "We couldn’t confirm the reset. Try signing in with the new password before using the code again."
        : result.error || "Check your details and try again.")
    } else if (recovering) {
      setReset(true)
      setRecovering(false)
    } else if (registering && result.data && "registrationPending" in result.data) {
      router.replace(`/verify-email?email=${encodeURIComponent(email)}`)
      return
    } else if (result.data && "mfaRequired" in result.data && result.data.mfaRequired) {
      router.replace("/operator/mfa")
      return
    } else if (result.data && "workspace" in result.data) {
      router.replace(result.data.workspace === "operator" ? "/operator" : "/account")
      return
    } else {
      setError("The account response was incomplete. Please sign in again.")
    }
    setBusy(false)
  }

  return (
    <main className="account-page" data-mode={mode}>
      <a className="app-skip-link" href="#account-form">Skip to account form</a>
      <section className="account-story" aria-label="Eco-Coin device record">
        <Link href="/" className="account-story-home" aria-label="Back to Eco-Coin home"><Brand showEdition={false} /></Link>
        <div className="account-story-copy">
          <p className="account-story-title">One device.<br /><em>Every entry in its thread.</em></p>
          <ol className="account-route-list">
            <li><span>01</span><Smartphone aria-hidden="true" /><strong>Device added by account</strong></li>
            <li><span>02</span><ArrowRight aria-hidden="true" /><strong>Readings reported by device</strong></li>
            <li><span>03</span><Recycle aria-hidden="true" /><strong>Recycling reported by owner</strong></li>
            <li><span>04</span><Coins aria-hidden="true" /><strong>Points and receipts stay here</strong></li>
          </ol>
        </div>
        <p className="account-story-note">A personal record, not independent physical evidence. Points are nontransferable. Offers are for evaluation and are not fulfilled by Eco-Coin.</p>
      </section>
      <section id="account-form" className="account-form-card" aria-labelledby="account-form-title" tabIndex={-1}>
          <h1 id="account-form-title" className="account-form-title">{recovering ? "Reset password" : registering ? "Create an account" : "Sign in"}</h1>
          {reset ? <p role="status" className="account-reset-message">Password changed. Sign in again and save a new recovery code in Account settings.</p> :
            <p className="account-form-copy">{recovering ? "Use the code you saved in Account settings. Resetting your password signs you out everywhere." : registering ? "You’ll need a manufacturer code to add your first device." : "Review your devices, recycling records and points."}</p>}
          <form className="account-fields" onSubmit={submit} aria-busy={busy}>
            {registering && <div className="space-y-2">
              <Label htmlFor="name">Full name</Label>
              <Input id="name" name="name" autoComplete="name" required maxLength={200} disabled={busy} />
            </div>}
            {registering && <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="privacyAccepted" required disabled={busy} /><span>I accept the <Link className="account-text-link" href="/privacy">current privacy and retention policy</Link>.</span><input type="hidden" name="privacyPolicyVersion" value={PRIVACY_POLICY_VERSION} /></label>}
            {registering && <div className="space-y-2">
              <Label htmlFor="invitationToken">Invitation token <span className="text-muted-foreground">(invited pilot)</span></Label>
              <Input id="invitationToken" name="invitationToken" autoComplete="off" spellCheck={false} autoCapitalize="none" maxLength={120} disabled={busy} />
            </div>}
            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <Input id="email" name="email" type="email" autoComplete="username" required maxLength={200} disabled={busy} />
            </div>
            {recovering && <div className="space-y-2">
              <Label htmlFor="code">Recovery code</Label>
              <Input id="code" name="code" autoComplete="off" spellCheck={false} autoCapitalize="none" required maxLength={200} disabled={busy} aria-describedby="code-help" />
              <p id="code-help" className="text-sm text-muted-foreground">Enter all 48 characters. Spaces and hyphens are fine.</p>
            </div>}
            <div className="space-y-2" key={newPassword ? "new" : "current"}>
              <Label htmlFor="password">{recovering ? "New password" : "Password"}</Label>
              <Input id="password" name="password" type="password" autoComplete={newPassword ? "new-password" : "current-password"}
                required minLength={newPassword ? 8 : undefined} maxLength={1024} aria-describedby={newPassword ? "password-help" : undefined} disabled={busy} />
              {newPassword && <p id="password-help" className="text-sm text-muted-foreground">Use at least 8 characters.</p>}
            </div>
            {newPassword && <div className="space-y-2">
              <Label htmlFor="confirmPassword">Confirm password</Label>
              <Input id="confirmPassword" name="confirmPassword" type="password" autoComplete="new-password" required minLength={8} maxLength={1024} disabled={busy} />
            </div>}
            {error && <p role="alert" className="auth-error">{error}</p>}
            <Button type="submit" className="account-submit" disabled={busy}>
              {recovering ? (busy ? "Resetting password…" : "Reset password") : registering ? (busy ? "Creating account…" : "Create account") : (busy ? "Signing in…" : "Sign in")}
            </Button>
          </form>
          {!registering && <Button variant="link" className="mt-2 h-11 w-full text-base" disabled={busy}
            onClick={() => { setRecovering(!recovering); setReset(false); setError("") }}>
            {recovering ? "Back to sign in" : "Use a recovery code"}
          </Button>}
          {!recovering && <p className="account-switch">{registering ? "Already have an account?" : "New to Eco-Coin?"}{" "}
            <Link className="account-text-link" href={registering ? "/login" : "/register"}>{registering ? "Sign in" : "Create an account"}</Link>
          </p>}
          {registering && <p className="account-form-copy">Paste the single-use invitation token if your invitation requires one. Leave this blank for private-evaluation registration.</p>}
          <p className="account-form-footnote">Eco-Coins are nontransferable evaluation points. No cryptocurrency or delivery service.</p>
      </section>
    </main>
  )
}
