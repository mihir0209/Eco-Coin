"use client"

import { FormEvent, useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Brand } from "@/components/brand"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { authApi } from "@/lib/api"

export default function VerifyEmailPage() {
  const router = useRouter()
  const [token, setToken] = useState("")
  const [email, setEmail] = useState("")
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const query = new URLSearchParams(window.location.search)
    setToken(query.get("token") || "")
    setEmail(query.get("email") || "")
  }, [])

  async function verify(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError("")
    setMessage("")
    try {
      const result = await authApi.verifyEmail(token.trim())
      if (result.success) {
        setMessage("Email verified. Returning to sign in…")
        router.replace("/login?verified=1")
        return
      }
      setError(result.error || "The verification token could not be accepted.")
    } finally {
      setBusy(false)
    }
  }

  async function requestAgain(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError("")
    try {
      const result = await authApi.requestVerification(email.trim())
      if (result.success) setMessage("If the account is eligible, verification instructions will be sent.")
      else setError(result.error || "Please try again later.")
    } finally {
      setBusy(false)
    }
  }

  return <main className="account-page">
    <section className="account-form-card" aria-labelledby="verify-title">
      <Link href="/" aria-label="Eco-Coin home"><Brand showEdition={false} /></Link>
      <h1 id="verify-title" className="account-form-title">Verify your email</h1>
      <p className="account-form-copy">Verification is required before invited-pilot value flows are available.</p>
      <form className="account-fields" onSubmit={verify}>
        <div className="space-y-2"><Label htmlFor="verification-token">Single-use token</Label><Input id="verification-token" value={token} onChange={event => setToken(event.target.value)} autoComplete="off" spellCheck={false} required maxLength={120} /></div>
        <Button type="submit" disabled={busy}>{busy ? "Verifying…" : "Verify email"}</Button>
      </form>
      <form className="account-fields mt-8" onSubmit={requestAgain}>
        <Label htmlFor="verification-email">Request another verification email</Label>
        <Input id="verification-email" type="email" value={email} onChange={event => setEmail(event.target.value)} autoComplete="email" required maxLength={200} />
        <Button type="submit" variant="outline" disabled={busy}>Send verification instructions</Button>
      </form>
      {message && <p role="status" className="account-reset-message">{message}</p>}
      {error && <p role="alert" className="auth-error">{error}</p>}
      <p className="account-switch"><Link className="account-text-link" href="/login">Return to sign in</Link></p>
    </section>
  </main>
}
