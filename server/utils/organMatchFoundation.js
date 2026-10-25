import { createHash } from 'node:crypto';

const EVENT_TYPES = new Set([
    'inventory.registered', 'inventory.availability_changed', 'inventory.clinical_info_changed',
    'recipient.registered', 'recipient.compatibility_changed', 'recipient.request_submitted',
]);
const EVENT_TRANSITIONS = Object.freeze({
    queued: ['processing'], retry: ['processing'],
    processing: ['completed', 'blocked', 'retry', 'failed'],
    completed: [], blocked: [], failed: [],
});
const DELIVERY_TRANSITIONS = Object.freeze({
    queued: ['sending', 'cancelled'], retry: ['sending', 'cancelled'], sending: ['submitted', 'retry', 'failed'],
    submitted: ['delivered', 'retry', 'failed'], delivered: [], failed: [], cancelled: [],
});

function transition(status, action, transitions) {
    const next = transitions[status]?.find((value) => value === action);
    if (!next) throw new Error(`Invalid ${status} -> ${action} transition`);
    return next;
}

// Stable over retries; contains source identity/version only, never recipient or donor data.
export function organMatchEventKey({ eventType, sourceType, sourceId, sourceVersion }) {
    if (!EVENT_TYPES.has(eventType) || !['inventory', 'recipient', 'request'].includes(sourceType) ||
        !Number.isSafeInteger(sourceId) || sourceId < 1 || !Number.isSafeInteger(sourceVersion) || sourceVersion < 1)
        throw new TypeError('Invalid organ matching event identity');
    return createHash('sha256').update(JSON.stringify([eventType, sourceType, sourceId, sourceVersion])).digest('hex');
}

export function claimOrganMatchEvent(event, maxAttempts = 5) {
    if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || !Number.isSafeInteger(event.attempts) ||
        event.attempts < 0 || event.attempts >= maxAttempts)
        throw new Error('Organ matching event has no attempts remaining');
    return { ...event, status: transition(event.status, 'processing', EVENT_TRANSITIONS), attempts: event.attempts + 1 };
}

export function finishOrganMatchEvent(event, outcome, retryable = false, maxAttempts = 5) {
    if (event.status !== 'processing' || !Number.isSafeInteger(event.attempts) || event.attempts < 1 ||
        !Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || !['success', 'blocked', 'error'].includes(outcome) ||
        typeof retryable !== 'boolean')
        throw new Error('Only a valid processing event can finish');
    const status = outcome === 'success' ? 'completed' : outcome === 'blocked' ? 'blocked'
        : retryable && event.attempts < maxAttempts ? 'retry' : 'failed';
    return { ...event, status: transition(event.status, status, EVENT_TRANSITIONS) };
}

export function transitionOrganMatchDelivery(status, action) {
    return transition(status, action, DELIVERY_TRANSITIONS);
}

// This is a pure policy guard for later persistence adapters, not an authorization source.
export function canQueueOrganMatchNotice({ kind, user, organization, membership, participatingOrganizationIds = [], consent, subscription, channel }) {
    if (!user || !Number.isSafeInteger(user.id) || user.id < 1 || user.status !== 'approved' ||
        !['in_app', 'email'].includes(channel)) return false;
    if (kind === 'recipient') {
        return user.role === 'recipient' && consent?.status === 'active' && consent.userId === user.id &&
            consent.purpose === 'candidate_match_updates' && Array.isArray(consent.channels) && consent.channels.includes(channel) &&
            (channel !== 'email' || user.emailNotifications === true);
    }
    if (kind === 'donor') {
        return user.role === 'donor' && consent?.status === 'active' && consent.userId === user.id &&
            consent.purpose === 'verified_retrieval_updates' && consent.verifiedWorkflow === true &&
            Array.isArray(consent.channels) && consent.channels.includes(channel) &&
            (channel !== 'email' || user.emailNotifications === true);
    }
    if (kind === 'organization') {
        return ['hospital', 'organ_bank'].includes(user.role) && Number.isSafeInteger(organization?.id) && organization.id > 0 &&
            organization.status === 'approved' && Number.isSafeInteger(membership?.userId) && membership.userId > 0 &&
            Number.isSafeInteger(membership?.organizationId) && membership.organizationId > 0 &&
            membership?.status === 'active' && membership.userId === user.id && membership.organizationId === organization.id &&
            participatingOrganizationIds.includes(organization.id) &&
            ['administrator', 'coordinator', 'clinical'].includes(membership.staffRole) &&
            (channel !== 'email' || user.emailNotifications === true);
    }
    if (kind === 'organization_broadcast') {
        return ['hospital', 'organ_bank'].includes(user.role) && Number.isSafeInteger(organization?.id) && organization.id > 0 &&
            organization.status === 'approved' && Number.isSafeInteger(membership?.userId) && membership.userId === user.id &&
            membership.status === 'active' && membership.organizationId === organization.id &&
            ['administrator', 'coordinator', 'clinical'].includes(membership.staffRole) &&
            subscription?.status === 'active' && subscription.organizationId === organization.id &&
            subscription.purpose === 'no_candidate_availability' && subscription.channel === channel &&
            (channel !== 'email' || user.emailNotifications === true);
    }
    return false;
}

const BROADCAST_FIELDS = new Set(['organ_type', 'region_code', 'compatibility_profile_code']);
const ORGAN_TYPES = new Set(['corneas', 'kidneys', 'liver', 'heart', 'lungs', 'pancreas', 'tissues']);
const BROADCAST_VALUE_PATTERNS = {
    region_code: /^[A-Z]{2}(?:-[A-Z0-9]{1,8}){1,3}$/,
    compatibility_profile_code: /^[A-Z0-9][A-Z0-9._-]{0,39}$/,
};
export function isPrivacySafeOrganMatchBroadcast(payload) {
    return Boolean(payload && typeof payload === 'object' && !Array.isArray(payload) &&
        Object.keys(payload).length > 0 && Object.keys(payload).every((key) => BROADCAST_FIELDS.has(key)) &&
        Object.entries(payload).every(([key, value]) => typeof value === 'string' &&
            (key === 'organ_type' ? ORGAN_TYPES.has(value) : BROADCAST_VALUE_PATTERNS[key]?.test(value) === true)));
}
