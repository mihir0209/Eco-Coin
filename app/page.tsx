import type { Metadata } from "next"
import Link from "next/link"
import { Brand } from "@/components/brand"

export const metadata: Metadata = {
  title: "Eco-Coin — a device record with the source shown",
  description: "Keep device readings, self-reported recycling and nontransferable account points in one private record.",
}

const threads = [
  { label: "Owner · registration", title: "Device added to your account", detail: "A one-use manufacturer code links this device.", source: "Account entry" },
  { label: "Device · measurement", title: "Health reading reported", detail: "Values appear after the device reports them.", source: "Device data" },
  { label: "Owner · recycling", title: "You record what you did", detail: "This is your report, not verified collection.", source: "Self-reported" },
  { label: "Account · points", title: "Point change and receipt", detail: "Points stay in this account.", source: "Ledger" },
]

export default function LandingPage() {
  return (
    <div className="woven-site">
      <a className="app-skip-link" href="#landing-main">Skip to main content</a>
      <header className="woven-nav">
        <Link href="/" className="woven-wordmark" aria-label="Eco-Coin home"><Brand wordmarkOnly /></Link>
        <nav className="woven-links" aria-label="Main navigation">
          <a href="#how-it-works">How it works</a>
          <a href="#what-counts">What counts</a>
          <Link href="/login">Sign in</Link>
          <Link className="woven-action" href="/register">Create your record</Link>
        </nav>
      </header>

      <main id="landing-main" tabIndex={-1}>
        <section className="woven-landing-hero" aria-labelledby="landing-title">
          <div className="woven-hero-copy">
            <h1 id="landing-title">One device.<br />Every entry in<br />its thread.</h1>
            <p className="woven-hero-lede">Keep device readings, your recycling report and account points together—and see who reported each part.</p>
            <div className="woven-hero-action-group"><Link className="woven-action woven-action-large" href="/register">Create your record</Link></div>
          </div>
          <ol id="how-it-works" className="woven-record-thread" tabIndex={-1} aria-label="How it works: an example device record">
            {threads.map((item, index) => (
              <li key={item.label} className="woven-record-row">
                <span className="woven-record-number" aria-hidden="true">0{index + 1}</span>
                <div>
                  <p className="woven-record-label">{item.label}</p>
                  <strong>{item.title}</strong>
                  <p className="woven-record-detail">{item.detail}</p>
                </div>
                <span className="woven-record-source">{item.source}</span>
              </li>
            ))}
          </ol>
        </section>

        <section id="what-counts" className="woven-explainer" aria-labelledby="what-counts-title" tabIndex={-1}>
          <div>
            <h2 id="what-counts-title">What each thread means</h2>
            <dl className="woven-definitions">
              <div><dt>Device reading</dt><dd>Reported values and estimates are labeled separately.</dd></div>
              <div><dt>Recycling report</dt><dd>You enter it. Eco-Coin doesn’t collect or verify a handoff.</dd></div>
              <div><dt>Points and offers</dt><dd>Nontransferable account entries. Offers are for evaluation; a redemption records a receipt, not delivery.</dd></div>
            </dl>
          </div>
          <aside className="woven-example">
            <p><strong>Example record shown.</strong> Device availability and any estimate depend on the values recorded. No physical activity or offer fulfillment is implied.</p>
          </aside>
        </section>
      </main>
      <footer className="woven-footer">
        <Brand wordmarkOnly />
        <span>Private evaluation · Device records stay in your account.</span>
        <Link href="/login">Sign in</Link>
      </footer>
    </div>
  )
}
