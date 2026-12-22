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
      : registering ? await authApi.register(String(fields.get("name")), email, password)
      : await authApi.login(email, password)
    if (!result.success) {
      setError(recovering && result.uncertain
        ? "We couldn’t confirm the reset. Try signing in with the new password before using the code again."
        : result.error || "Check your details and try again.")
    } else if (recovering) {
      setReset(true)
      setRecovering(false)
    } else {
      router.replace("/")
      return
    }
    setBusy(false)
  }

  return (
    <main className="grid min-h-dvh place-items-center bg-card px-5 py-10">
      <div className="w-full max-w-[26rem]">
        <Brand />
        <section className="mt-6 rounded-xl border bg-background p-6 sm:p-8">
          <h1 className="font-serif text-3xl font-bold tracking-tight">{recovering ? "Reset password" : registering ? "Create an account" : "Sign in"}</h1>
          {reset ? <p role="status" className="mt-2 text-primary">Password changed. Sign in again and save a new recovery code in Account settings.</p> :
            <p className="mt-2 text-muted-foreground">{recovering ? "Use the code you saved in Account settings. Resetting your password signs you out everywhere." : registering ? "You’ll need a manufacturer code to add your first device." : "Review your devices, recycling records and points."}</p>}
          <form className="mt-7 space-y-5" onSubmit={submit} aria-busy={busy}>
            {registering && <div className="space-y-2">
              <Label htmlFor="name">Full name</Label>
              <Input id="name" name="name" autoComplete="name" required maxLength={200} disabled={busy} />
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
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <Button type="submit" className="h-11 w-full text-base" disabled={busy}>
              {recovering ? (busy ? "Resetting password…" : "Reset password") : registering ? (busy ? "Creating account…" : "Create account") : (busy ? "Signing in…" : "Sign in")}
            </Button>
          </form>
          {!registering && <Button variant="link" className="mt-2 h-11 w-full text-base" disabled={busy}
            onClick={() => { setRecovering(!recovering); setReset(false); setError("") }}>
            {recovering ? "Back to sign in" : "Use a recovery code"}
          </Button>}
        </section>
        {!recovering && <p className="mt-5 text-center">{registering ? "Already have an account?" : "New to Eco-Coin?"}{" "}
          <Link className="font-semibold text-primary underline underline-offset-4" href={registering ? "/login" : "/register"}>{registering ? "Sign in" : "Create an account"}</Link>
        </p>}
      </div>
    </main>
  )
}
