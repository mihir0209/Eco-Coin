import Link from 'next/link';
import { ABUSE_CONTACT, PRIVACY_POLICY_VERSION } from '@/lib/privacy-policy';

export default function PrivacyPage() {
  return <main className="account-page"><section className="account-form-card" aria-labelledby="privacy-title">
    <h1 id="privacy-title" className="account-form-title">Privacy and retention</h1>
    <p className="account-form-copy">Policy version {PRIVACY_POLICY_VERSION}. Eco-Coin keeps owner records, partner evidence, settled ledger records and fulfillment records separate by source.</p>
    <h2 className="mt-8 text-xl font-semibold">Your controls</h2>
    <p className="account-form-copy">Signed-in owners can request an export or account deletion from account settings. Deletion anonymizes owner identity while retaining records required for ledger integrity, disputes, fulfillment obligations and audit retention.</p>
    <h2 className="mt-8 text-xl font-semibold">Recovery limits</h2>
    <p className="account-form-copy">Offline recovery codes are stored as hashes. Email recovery depends on verified delivery. Eco-Coin does not promise self-service recovery when both factors are lost.</p>
    <p className="account-form-copy">Abuse contact: {ABUSE_CONTACT}</p>
    <Link className="account-text-link mt-8 inline-block" href="/register">Return to registration</Link>
  </section></main>;
}
