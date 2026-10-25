import assert from 'node:assert/strict';
import test from 'node:test';
import {
    canQueueOrganMatchNotice, claimOrganMatchEvent, finishOrganMatchEvent, isPrivacySafeOrganMatchBroadcast,
    organMatchEventKey, transitionOrganMatchDelivery,
} from '../utils/organMatchFoundation.js';

const baseEvent = { id: 1, status: 'queued', attempts: 0 };

test('organ matching event keys are stable across retries and change with source revision', () => {
    const source = { eventType: 'inventory.availability_changed', sourceType: 'inventory', sourceId: 24, sourceVersion: 3 };
    assert.equal(organMatchEventKey(source), organMatchEventKey(source));
    // A unique persisted idempotency key can deduplicate this identity; this helper alone cannot serialize workers.
    assert.equal(new Set([organMatchEventKey(source), organMatchEventKey(source)]).size, 1);
    assert.notEqual(organMatchEventKey(source), organMatchEventKey({ ...source, sourceVersion: 4 }));
    assert.throws(() => organMatchEventKey({ ...source, sourceId: 0 }), TypeError);
    assert.throws(() => organMatchEventKey({ ...source, eventType: 'unknown' }), TypeError);
});

test('matching event retry claims are bounded and completion is terminal', () => {
    const first = claimOrganMatchEvent(baseEvent, 2);
    assert.deepEqual([first.status, first.attempts], ['processing', 1]);
    const retry = finishOrganMatchEvent(first, 'error', true, 2);
    assert.equal(retry.status, 'retry');
    const second = claimOrganMatchEvent(retry, 2);
    const failed = finishOrganMatchEvent(second, 'error', true, 2);
    assert.equal(failed.status, 'failed');
    assert.throws(() => claimOrganMatchEvent(failed, 2));
    assert.throws(() => finishOrganMatchEvent(baseEvent, 'success'));
    assert.throws(() => claimOrganMatchEvent(baseEvent, 0));
    assert.throws(() => finishOrganMatchEvent({ ...first, attempts: 0 }, 'success'));
    assert.throws(() => finishOrganMatchEvent(first, 'unknown'));
    assert.throws(() => finishOrganMatchEvent(first, 'error', 'yes'));
    assert.equal(finishOrganMatchEvent(first, 'error', false, 2).status, 'failed');
});

test('notification outbox distinguishes queued, provider-submitted, delivered and failed', () => {
    assert.equal(transitionOrganMatchDelivery('queued', 'sending'), 'sending');
    assert.equal(transitionOrganMatchDelivery('sending', 'submitted'), 'submitted');
    assert.notEqual(transitionOrganMatchDelivery('sending', 'submitted'), 'delivered');
    assert.equal(transitionOrganMatchDelivery('submitted', 'delivered'), 'delivered');
    assert.equal(transitionOrganMatchDelivery('sending', 'retry'), 'retry');
    assert.equal(transitionOrganMatchDelivery('queued', 'cancelled'), 'cancelled');
    assert.equal(transitionOrganMatchDelivery('retry', 'cancelled'), 'cancelled');
    assert.throws(() => transitionOrganMatchDelivery('delivered', 'sending'));
    assert.throws(() => transitionOrganMatchDelivery('sending', 'cancelled'));
});

test('recipient, donor and organization notices require matching consent or participating membership', () => {
    const recipient = { id: 10, role: 'recipient', status: 'approved', emailNotifications: true };
    const consent = { userId: 10, status: 'active', purpose: 'candidate_match_updates', channels: ['in_app', 'email'] };
    assert.equal(canQueueOrganMatchNotice({ kind: 'recipient', user: recipient, consent, channel: 'in_app' }), true);
    assert.equal(canQueueOrganMatchNotice({ kind: 'recipient', user: recipient, consent: { ...consent, status: 'revoked' }, channel: 'in_app' }), false);
    assert.equal(canQueueOrganMatchNotice({ kind: 'recipient', user: recipient, consent, channel: 'sms' }), false);

    const orgUser = { id: 20, role: 'hospital', status: 'approved', emailNotifications: false };
    const organization = { id: 3, status: 'approved' };
    const membership = { userId: 20, organizationId: 3, status: 'active', staffRole: 'clinical' };
    const args = { kind: 'organization', user: orgUser, organization, membership, channel: 'in_app', participatingOrganizationIds: [3] };
    assert.equal(canQueueOrganMatchNotice(args), true);
    assert.equal(canQueueOrganMatchNotice({ ...args, participatingOrganizationIds: [4] }), false);
    assert.equal(canQueueOrganMatchNotice({ ...args, membership: { ...membership, status: 'revoked' } }), false);
    assert.equal(canQueueOrganMatchNotice({ ...args, membership: { ...membership, userId: undefined } }), false);
    assert.equal(canQueueOrganMatchNotice({ ...args, channel: 'email' }), false);
    assert.equal(canQueueOrganMatchNotice({ ...args, user: { ...orgUser, id: undefined } }), false);

    const broadcast = { ...args, kind: 'organization_broadcast' };
    const subscription = { organizationId: 3, purpose: 'no_candidate_availability', channel: 'in_app', status: 'active' };
    assert.equal(canQueueOrganMatchNotice(broadcast), false);
    assert.equal(canQueueOrganMatchNotice({ ...broadcast, subscription }), true);
    assert.equal(canQueueOrganMatchNotice({ ...broadcast, subscription: { ...subscription, organizationId: 4 } }), false);
    assert.equal(canQueueOrganMatchNotice({ ...broadcast, subscription: { ...subscription, status: 'revoked' } }), false);

    assert.equal(canQueueOrganMatchNotice({ kind: 'donor', user: { id: 5, role: 'donor', status: 'approved' }, consent: null, channel: 'in_app' }), false);
    assert.equal(canQueueOrganMatchNotice({ kind: 'recipient', user: { role: 'recipient', status: 'approved' }, consent: { ...consent, userId: undefined }, channel: 'in_app' }), false);
});

test('no-candidate broadcasts allow only an anonymized, fixed field set', () => {
    assert.equal(isPrivacySafeOrganMatchBroadcast({ organ_type: 'kidneys', region_code: 'IN-KA' }), true);
    assert.equal(isPrivacySafeOrganMatchBroadcast({ organ_type: 'kidneys', patient_name: 'Synthetic Person' }), false);
    assert.equal(isPrivacySafeOrganMatchBroadcast({ organ_type: 'kidneys', recipient_id: '10' }), false);
    assert.equal(isPrivacySafeOrganMatchBroadcast({ organ_type: 'kidneys', region_code: 'Sensitive Person' }), false);
    assert.equal(isPrivacySafeOrganMatchBroadcast({ organ_type: 'kidneys', compatibility_profile_code: 'person@example.com' }), false);
    assert.equal(isPrivacySafeOrganMatchBroadcast({ organ_type: ['kidneys'], region_code: 'IN-KA' }), false);
    assert.equal(isPrivacySafeOrganMatchBroadcast({ organ_type: 'organs', region_code: 'IN-KA' }), false);
});
