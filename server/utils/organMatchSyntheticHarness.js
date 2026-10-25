import { createHash } from 'node:crypto';
import { claimOrganMatchEvent, finishOrganMatchEvent, organMatchEventKey } from './organMatchFoundation.js';
import { evaluateOrganMatchShadow } from './organMatchShadow.js';
import { organMatchPolicyModules } from './organMatchPolicies.js';
import { ORGAN_TYPES } from './validate.js';

const EVENT_SOURCE_TYPES = Object.freeze({
    'inventory.registered': 'inventory',
    'inventory.availability_changed': 'inventory',
    'recipient.registered': 'recipient',
});

function deterministicUuid(value) {
    const hex = createHash('sha256').update(value).digest('hex').slice(0, 32);
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`;
}

function stableJson(value) {
    if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
    if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
    return JSON.stringify(value);
}

function freezeFixture(value, seen = new WeakSet()) {
    if (!value || typeof value !== 'object' || seen.has(value)) return value;
    seen.add(value);
    Object.values(value).forEach((child) => freezeFixture(child, seen));
    return Object.freeze(value);
}

function deeplyFrozen(value, seen = new WeakSet()) {
    if (!value || typeof value !== 'object') return true;
    if (seen.has(value)) return true;
    seen.add(value);
    return Object.isFrozen(value) && Reflect.ownKeys(value).every((key) => deeplyFrozen(value[key], seen));
}

function safeEvaluation(result, request, organType) {
    if (!result || result.mode !== 'SHADOW_ONLY' || result.evaluation_id !== request.evaluationId ||
        result.organ_type !== organType || typeof result.outcome !== 'string') {
        throw new Error('Synthetic shadow evaluator returned an invalid result');
    }
    return {
        evaluation_id: result.evaluation_id,
        evaluated_at: result.evaluated_at,
        organ_type: result.organ_type,
        scenario: result.scenario,
        rule_set_id: result.rule_set_id,
        rule_set_version: result.rule_set_version,
        rule_ids_evaluated: Array.isArray(result.rule_ids_evaluated) ? [...result.rule_ids_evaluated] : [],
        input_provenance: result.input_provenance,
        outcome: result.outcome,
        explanation_code: result.explanation_code,
        unresolved_conditions: Array.isArray(result.unresolved_conditions) ? [...result.unresolved_conditions] : [],
        source_citations: Array.isArray(result.source_citations) ? result.source_citations.map((source) => ({ ...source })) : [],
        mode: 'SHADOW_ONLY',
    };
}

/** In-memory synthetic harness. Never connect this module to routes, stores, or services. */
export function createOrganMatchSyntheticHarness({
    policies = organMatchPolicyModules,
    approvalVerifier = () => false,
    evaluator = evaluateOrganMatchShadow,
    now = () => new Date().toISOString(),
    maxAttempts = 3,
} = {}) {
    if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1) throw new TypeError('Invalid synthetic retry limit');
    const events = new Map();

    function audit(record, action, evaluationId = null) {
        record.audit.push(Object.freeze({
            action,
            occurred_at: now(),
            event_key: record.eventKey,
            event_type: record.eventType,
            source_type: record.sourceType,
            source_id: record.sourceId,
            source_version: record.sourceVersion,
            policy_id: record.policyId,
            policy_version: record.policyVersion,
            attempt: record.attempts,
            status: record.status,
            evaluation_id: evaluationId,
        }));
    }

    function snapshot(record) {
        return {
            event_key: record.eventKey,
            event_type: record.eventType,
            source_type: record.sourceType,
            source_id: record.sourceId,
            source_version: record.sourceVersion,
            organ_type: record.organType,
            status: record.status,
            attempts: record.attempts,
            policy_id: record.policyId,
            policy_version: record.policyVersion,
            evaluation_request_id: record.evaluationRequestId,
            evaluation_request: record.evaluationRequest ? { ...record.evaluationRequest } : null,
            evaluation: record.evaluation ? structuredClone(record.evaluation) : null,
            audit: record.audit.map((item) => ({ ...item })),
        };
    }

    function enqueue(event) {
        if (event?.synthetic !== true || event.input?.synthetic !== true)
            throw new TypeError('Synthetic harness accepts synthetic fixtures only');
        if (!ORGAN_TYPES.includes(event.organType) || EVENT_SOURCE_TYPES[event.eventType] !== event.sourceType ||
            event.input.inputVersion !== `rev-${event.sourceVersion}` ||
            event.input.organType !== event.organType)
            throw new TypeError('Synthetic event identity and fixture provenance do not match');
        if (event.organType === 'tissues')
            throw new TypeError('Tissues are non-evaluable until an authoritative subtype and use taxonomy exists');

        const identity = {
            eventType: event.eventType,
            sourceType: event.sourceType,
            sourceId: event.sourceId,
            sourceVersion: event.sourceVersion,
        };
        const eventKey = organMatchEventKey(identity);
        let fixture;
        try { fixture = freezeFixture(structuredClone(event.input)); } catch {
            throw new TypeError('Synthetic fixture must be cloneable');
        }
        const fixtureDigest = createHash('sha256').update(stableJson(fixture)).digest('hex');
        const prior = events.get(eventKey);
        if (prior) {
            if (prior.fixtureDigest !== fixtureDigest)
                throw new TypeError('Conflicting synthetic fixture for an existing event revision');
            return { ...snapshot(prior), inserted: false, duplicate: true };
        }

        const configuredPolicy = policies?.[event.organType] || null;
        const policy = configuredPolicy?.synthetic === true && deeplyFrozen(configuredPolicy) ? configuredPolicy : null;
        const record = {
            ...identity,
            eventKey,
            fixtureDigest,
            organType: event.organType,
            input: fixture,
            policy,
            policyId: policy?.policyId || null,
            policyVersion: policy?.version || null,
            status: 'queued',
            attempts: 0,
            evaluationRequestId: null,
            evaluationRequest: null,
            evaluation: null,
            audit: [],
        };
        events.set(eventKey, record);
        audit(record, 'synthetic_event_queued');
        return { ...snapshot(record), inserted: true, duplicate: false };
    }

    function run(eventKey) {
        const record = events.get(eventKey);
        if (!record) throw new TypeError('Unknown synthetic event');
        if (!['queued', 'retry'].includes(record.status)) return snapshot(record);

        const claimed = claimOrganMatchEvent(record, maxAttempts);
        record.status = claimed.status;
        record.attempts = claimed.attempts;
        record.evaluationRequestId = deterministicUuid(`${record.eventKey}:${record.attempts}:${record.policyVersion || 'none'}`);
        const request = Object.freeze({
            evaluationId: record.evaluationRequestId,
            eventKey: record.eventKey,
            eventType: record.eventType,
            sourceType: record.sourceType,
            sourceId: record.sourceId,
            sourceVersion: record.sourceVersion,
            organType: record.organType,
            inputVersion: record.input.inputVersion,
            policyId: record.policyId,
            policyVersion: record.policyVersion,
            mode: 'SHADOW_ONLY',
        });
        record.evaluationRequest = request;
        audit(record, 'synthetic_evaluation_started', request.evaluationId);

        let result;
        try {
            result = safeEvaluation(evaluator({
                input: record.input,
                policies: { [record.organType]: record.policy },
                approvalVerifier,
                now,
                evaluationId: request.evaluationId,
            }), request, record.organType);
        } catch {
            const finished = finishOrganMatchEvent({ status: record.status, attempts: record.attempts }, 'error', true, maxAttempts);
            record.status = finished.status;
            audit(record, record.status === 'retry' ? 'synthetic_evaluation_retry' : 'synthetic_evaluation_failed', request.evaluationId);
            return snapshot(record);
        }

        record.evaluation = result;
        const blocked = result.outcome === 'RULESET_UNAVAILABLE';
        const finished = finishOrganMatchEvent({ status: record.status, attempts: record.attempts }, blocked ? 'blocked' : 'success', false, maxAttempts);
        record.status = finished.status;
        audit(record, blocked ? 'synthetic_evaluation_blocked' : 'synthetic_evaluation_completed', result.evaluation_id);
        return snapshot(record);
    }

    return Object.freeze({ enqueue, run });
}
