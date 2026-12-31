'use strict';
const mongoose = require('mongoose');
const crypto = require('node:crypto');
const { DatabaseUriError, requireNamedDatabase } = require('./mongodb-uri');

const roles = new Set(['catalog_operator', 'retirement_operator', 'ledger_auditor', 'access_administrator']);
class CommandError extends Error {}

async function main() {
  const uri = requireNamedDatabase(process.env.MONGODB_URI);
  const [emailInput, role, action, actorInput, note, grantAction, grantTarget] = process.argv.slice(2);
  const email = emailInput?.trim().toLowerCase();
  const actorEmail = actorInput?.trim().toLowerCase();
  const mfaBootstrap = role === 'mfa-bootstrap' && action === 'grant' && grantAction === '--bootstrap-mfa' && grantTarget?.trim().toLowerCase() === email;
  if (mfaBootstrap) {
    if (process.env.ECOCOIN_ACCESS_MODE === 'public_pilot') throw new CommandError('MFA bootstrap is allowed only while access mode is private_evaluation');
    if (!email || !actorEmail || process.argv.length !== 9 || !note?.trim() || note.length > 500) throw new CommandError('MFA bootstrap requires target email, distinct offline reviewer email, and a review reference');
  } else if (!email || !actorEmail || process.argv.length !== 7 || !roles.has(role) || !['grant', 'revoke'].includes(action) || !note?.trim() || note.length > 500) {
    throw new CommandError('Run: npm run access:role -- <target-email> <role> <grant|revoke> <actor-email> <review-reference>');
  }
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    const db = mongoose.connection.db;
    const user = await db.collection('users').findOne({ email });
    const actor = await db.collection('users').findOne({ email: actorEmail });
    if (!user) throw new CommandError('Existing account not found');
    if (!actor || String(actor._id) === String(user._id)) throw new CommandError('A distinct reviewed access administrator actor is required');
    if (mfaBootstrap) {
      if (role !== 'mfa-bootstrap' || action !== 'grant' || process.env.ECOCOIN_ACCESS_MODE === 'public_pilot') throw new CommandError('MFA bootstrap is private-evaluation-only');
      if (actor.roleGrantSource !== 'reviewed' || !actor.roles?.includes('access_administrator') || actor.accessState !== 'verified' || !(actor.emailVerifiedAt instanceof Date)) {
        throw new CommandError('Bootstrap reviewer must already be a reviewed, verified access administrator');
      }
      if (user.roleGrantSource !== 'reviewed' || !user.roles?.some((currentRole) => roles.has(currentRole)) || user.accessState !== 'verified' || !(user.emailVerifiedAt instanceof Date)) {
        throw new CommandError('MFA bootstrap target must be a reviewed, verified operator account');
      }
      let enrollmentToken;
      await mongoose.connection.transaction(async session => {
        const marker = await db.collection('schema_migrations').findOne({ _id: 'operator-mfa-offline-bootstrap-v1', targetUserId: user._id }, { session });
        if (marker) throw new CommandError('The offline MFA bootstrap was already consumed for this operator');
        if (await db.collection('mfaenrollmentgrants').countDocuments({ userId: user._id, consumedAt: null, expiresAt: { $gt: new Date() } }, { session })) {
          throw new CommandError('Operator already has an active MFA enrollment grant');
        }
        const active = await db.collection('webauthncredentials').countDocuments({ userId: user._id, revokedAt: null }, { session });
        if (active > 0) throw new CommandError('An operator with an existing passkey must use the two-person MFA recovery route');
        enrollmentToken = crypto.randomBytes(32).toString('hex');
        await db.collection('mfaenrollmentgrants').insertOne({
          userId: user._id, tokenHash: crypto.createHash('sha256').update(enrollmentToken).digest('hex'), createdBy: actor._id,
          reason: note.trim(), expiresAt: new Date(Date.now() + 15 * 60 * 1000), consumedAt: null,
          createdAt: new Date(), updatedAt: new Date(),
        }, { session });
        await db.collection('schema_migrations').insertOne({
          _id: 'operator-mfa-offline-bootstrap-v1', targetUserId: user._id, actorUserId: actor._id,
          requestId: crypto.randomUUID(), reference: note.trim(), completedAt: new Date(),
        }, { session });
        const audit = await db.collection('operationalaudits').insertOne({
          actorUserId: actor._id, action: 'mfa_offline_bootstrap_grant_issued', targetType: 'User', targetId: String(user._id),
          requestId: crypto.randomUUID(), metadata: { reference: note.trim() }, occurredAt: new Date(), createdAt: new Date(), updatedAt: new Date(),
        }, { session });
        if (!audit.acknowledged) throw new CommandError('MFA bootstrap audit was not recorded');
      });
      console.log(`One-time MFA enrollment grant for ${email}: ${enrollmentToken}`);
      return;
    }
    const requestId = crypto.randomUUID();
    await mongoose.connection.transaction(async (session) => {
      const reviewedActor = actor.roleGrantSource === 'reviewed'
        && actor.roles?.includes('access_administrator')
        && actor.accessState === 'verified'
        && actor.emailVerifiedAt instanceof Date;
      const bootstrap = !reviewedActor && actor.isAdmin === true && process.env.ECOCOIN_ACCESS_MODE !== 'public_pilot';
      if (bootstrap && (role !== 'access_administrator' || action !== 'grant')) {
        throw new CommandError('The initial bootstrap must grant access_administrator; use its reviewed operator for later changes');
      }
      if (!reviewedActor && !bootstrap) throw new CommandError('Actor must be a distinct verified reviewed access administrator');
      if (action === 'grant' && role === 'access_administrator'
          && (user.accessState !== 'verified' || !(user.emailVerifiedAt instanceof Date))) {
        throw new CommandError('Access administrators require a verified account and verified email');
      }
      if (action === 'grant' && process.env.ECOCOIN_ACCESS_MODE === 'public_pilot'
          && (user.accessState !== 'verified' || !(user.emailVerifiedAt instanceof Date))) {
        throw new CommandError('Public operator roles require a verified account and verified email');
      }
      if (bootstrap) {
        const marker = await db.collection('schema_migrations').findOne({ _id: 'reviewed-access-admin-bootstrap-v1' }, { session });
        if (marker) throw new CommandError('The reviewed access-administrator bootstrap has already been used');
        await db.collection('schema_migrations').insertOne({
          _id: 'reviewed-access-admin-bootstrap-v1', targetUserId: user._id,
          actorUserId: actor._id, requestId, completedAt: new Date(),
        }, { session });
      }
      const expectedVersion = user.sessionVersion;
      const versionFilter = {
        _id: user._id,
        ...(expectedVersion === undefined ? { sessionVersion: { $exists: false } } : { sessionVersion: expectedVersion }),
        roles: user.roles ?? { $exists: false },
        roleGrantSource: user.roleGrantSource ?? { $exists: false },
      };
      const actorReview = await db.collection('users').updateOne({
        _id: actor._id,
        ...(reviewedActor ? {
          roleGrantSource: 'reviewed', roles: 'access_administrator', accessState: 'verified',
          emailVerifiedAt: { $type: 'date' },
          roleReviewVersion: actor.roleReviewVersion === undefined ? { $in: [0, null] } : actor.roleReviewVersion,
        } : { isAdmin: true }),
      }, { $inc: { roleReviewVersion: 1 } }, { session });
      if (actorReview.matchedCount !== 1) throw new CommandError('Provisioning actor changed during role review');
      const currentRoles = Array.isArray(user.roles) ? user.roles : [];
      const reviewedRoles = user.roleGrantSource === 'reviewed' ? currentRoles : [];
      const nextRoles = action === 'grant'
        ? [...new Set([...reviewedRoles, role])]
        : reviewedRoles.filter((current) => current !== role);
      if (action === 'revoke' && role === 'access_administrator' && user.roles?.includes(role)) {
        const remaining = await db.collection('users').countDocuments({
          _id: { $ne: user._id }, roleGrantSource: 'reviewed', roles: role,
          accessState: 'verified', emailVerifiedAt: { $type: 'date' },
        }, { session });
        if (remaining === 0) throw new CommandError('Cannot revoke the last verified access administrator');
      }
      const result = await db.collection('users').updateOne(versionFilter, {
        $set: { roles: nextRoles, roleGrantSource: 'reviewed', roleMigrationVersion: 1 },
        $inc: { sessionVersion: 1 },
        $unset: { isAdmin: 1, recoveryCodeHash: 1 },
      }, { session });
      if (result.matchedCount !== 1) throw new CommandError('Account changed during role provisioning');
      await db.collection('sessions').deleteMany({ userId: user._id }, { session });
      const audit = await db.collection('accessroleaudits').insertOne({
        targetUserId: user._id,
        actorType: 'user',
        actorUserId: actor._id,
        action: action === 'grant' ? 'role_granted' : 'role_revoked',
        role,
        source: 'reviewed',
        note: note.trim(),
        requestId,
        occurredAt: new Date(),
      }, { session });
      if (!audit.acknowledged) throw new CommandError('Role audit was not recorded');
    });
    console.log(`Role ${action} recorded. All existing sessions were revoked; sign in again.`);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof CommandError || error instanceof DatabaseUriError
    ? error.message
    : 'Role provisioning failed; check explicit database configuration.');
  process.exitCode = 1;
});
