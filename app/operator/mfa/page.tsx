"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { startAuthentication, startRegistration } from "@simplewebauthn/browser"
import { Button } from "@/components/ui/button"
import { authApi } from "@/lib/api"

export default function OperatorMfaPage() {
  const router = useRouter()
  const [name, setName] = useState("Administrator passkey")
  const [enrollmentToken, setEnrollmentToken] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")

  async function enroll() {
    setBusy(true); setError(""); setMessage("")
    try {
      const options = await authApi.mfa.registerOptions(enrollmentToken.trim())
      if (!options.success || !options.data) throw new Error(options.error || "Couldn’t start MFA enrollment.")
      const response = await startRegistration({ optionsJSON: options.data as never })
      const result = await authApi.mfa.register(name, response)
      if (!result.success) throw new Error(result.error || "MFA enrollment failed.")
      setMessage("Passkey enrolled. Verify it to open the operator workspace.")
      await authenticate()
    } catch (cause) { setError(cause instanceof Error ? cause.message : "MFA enrollment failed.") }
    finally { setBusy(false) }
  }

  async function requestEnrollment() {
    setBusy(true); setError(""); setMessage("")
    const result = await authApi.mfa.requestEnrollment("Initial phishing-resistant MFA enrollment")
    if (result.success) setMessage("Enrollment request recorded. Ask a different reviewed access administrator to approve it and provide the one-time grant.")
    else setError(result.error || "Enrollment request could not be created.")
    setBusy(false)
  }

  async function authenticate() {
    setBusy(true); setError("")
    try {
      const options = await authApi.mfa.authenticateOptions()
      if (!options.success || !options.data) throw new Error(options.error || "Couldn’t start MFA verification.")
      const response = await startAuthentication({ optionsJSON: options.data as never })
      const result = await authApi.mfa.authenticate(response)
      if (!result.success) throw new Error(result.error || "MFA verification failed.")
      router.replace("/operator")
    } catch (cause) { setError(cause instanceof Error ? cause.message : "MFA verification failed.") }
    finally { setBusy(false) }
  }

  return <main className="account-page"><section className="account-form-card" aria-labelledby="mfa-title">
    <h1 id="mfa-title" className="account-form-title">Secure operator access</h1>
     <p className="account-form-copy">Public operator access requires a phishing-resistant passkey. First enrollment needs a short-lived grant from the two-administrator review or the recorded offline bootstrap process.</p>
     <label className="mt-6 block text-sm font-semibold" htmlFor="mfa-enrollment-grant">One-time enrollment grant</label>
     <input id="mfa-enrollment-grant" className="mt-2 min-h-11 w-full border p-3 font-mono" value={enrollmentToken} onChange={event => setEnrollmentToken(event.target.value)} maxLength={64} autoComplete="off" disabled={busy} />
    <label className="mt-8 block text-sm font-semibold" htmlFor="passkey-name">Passkey name</label>
    <input id="passkey-name" className="mt-2 min-h-11 w-full border p-3" value={name} onChange={event => setName(event.target.value)} maxLength={120} disabled={busy} />
    {error && <p role="alert" className="mt-4 text-destructive">{error}</p>}
    {message && <p role="status" className="mt-4">{message}</p>}
     <div className="mt-6 grid gap-3"><Button onClick={() => void enroll()} disabled={busy || !/^[a-f0-9]{64}$/.test(enrollmentToken.trim())}>{busy ? "Working…" : "Enroll with approved grant"}</Button><Button variant="outline" onClick={() => void requestEnrollment()} disabled={busy || !!enrollmentToken.trim()}>Request initial enrollment approval</Button><Button variant="outline" onClick={() => void authenticate()} disabled={busy}>Verify existing passkey</Button></div>
  </section></main>
}
