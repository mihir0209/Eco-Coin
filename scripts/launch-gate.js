'use strict';

const required = [
  'MONGODB_URI', 'ATTESTATION_SECRET', 'ECOCOIN_ORIGIN',
];
const { publicLaunchApprovalConfigured } = require('./launch-approval');
const errors = [];
for (const name of required) if (!process.env[name]?.trim()) errors.push(`${name} is required`);
if (process.env.MONGODB_URI) {
  try { require('./mongodb-uri').requireNamedDatabase(process.env.MONGODB_URI); }
  catch { errors.push('MONGODB_URI must name one explicit database'); }
}
const origin = process.env.ECOCOIN_ORIGIN?.trim();
if (origin) {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'https:' || parsed.origin !== origin) errors.push('ECOCOIN_ORIGIN must be the exact HTTPS origin');
  } catch { errors.push('ECOCOIN_ORIGIN must be a valid HTTPS origin'); }
}
const mode = process.env.ECOCOIN_ACCESS_MODE || 'private_evaluation';
if (!['public_pilot', 'private_evaluation'].includes(mode)) errors.push('ECOCOIN_ACCESS_MODE is invalid');
if (mode === 'public_pilot') {
  if (!publicLaunchApprovalConfigured()) errors.push('A current signed launch approval with all required evidence gates is required');
  if (process.env.ECOCOIN_PUBLIC_VALUE_ISSUANCE !== 'enabled') errors.push('ECOCOIN_PUBLIC_VALUE_ISSUANCE must be enabled only after F01/F06/F07 evidence is approved');
  if (process.env.ECOCOIN_FUNDED_FULFILLMENT !== 'enabled') errors.push('ECOCOIN_FUNDED_FULFILLMENT must be enabled only after F02 evidence is approved');
  if (!/^[a-f0-9]{24}$/.test(process.env.ECOCOIN_PILOT_FULFILLER_ID ?? '')) errors.push('ECOCOIN_PILOT_FULFILLER_ID must name the approved pilot fulfiller');
  if (!/^[a-f0-9]{24}$/.test(process.env.ECOCOIN_PILOT_RECYCLER_ID ?? '')) errors.push('ECOCOIN_PILOT_RECYCLER_ID must name the approved pilot recycler');
  if (process.env.ECOCOIN_PILOT_RECYCLER_ID !== process.env.ECOCOIN_PILOT_FULFILLER_ID) errors.push('The one-partner pilot must use the same recycler and fulfiller ID');
  if (process.env.ECOCOIN_INVITATION_REGISTRATION !== 'enabled') errors.push('Invitation registration must be explicitly enabled for public pilot');
  const emailUrl = process.env.ECOCOIN_EMAIL_DELIVERY_URL?.trim();
  if (!emailUrl || !URL.canParse(emailUrl) || new URL(emailUrl).protocol !== 'https:' || !process.env.ECOCOIN_EMAIL_DELIVERY_TOKEN?.trim()) errors.push('HTTPS email delivery credentials are required for public pilot');
  if (process.env.ECOCOIN_REGISTRATION_PRIVACY_ACCEPTANCE !== 'required') errors.push('Registration privacy acceptance must be required for public pilot');
  if (!process.env.ECOCOIN_ABUSE_CONTACT?.trim()) errors.push('ECOCOIN_ABUSE_CONTACT must be configured with the pilot abuse contact');
}
if (process.env.ATTESTATION_SECRET && Buffer.byteLength(process.env.ATTESTATION_SECRET) < 32) errors.push('ATTESTATION_SECRET must contain at least 32 bytes');
if (errors.length) {
  console.error(`Launch gate blocked. ${errors.join('; ')}`);
  process.exitCode = 1;
} else {
  console.log(`Launch gate configuration passed for ${mode}. External evidence is not verified by this check.`);
}
