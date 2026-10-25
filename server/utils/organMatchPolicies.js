import { ORGAN_TYPES } from './validate.js';

function researchRequiredPolicy(organType) {
    return Object.freeze({
        policyId: `organ-${organType}-shadow`,
        organType,
        version: null,
        lifecycle: 'RESEARCH_REQUIRED',
        rules: Object.freeze([]),
        evaluate: () => ({ outcome: 'RULESET_UNAVAILABLE', ruleIds: [], explanationCode: 'POLICY_RESEARCH_REQUIRED' }),
    });
}

// Independent policy boundaries exist, but none contains approved clinical or allocation rules.
export const organMatchPolicyModules = Object.freeze(Object.fromEntries(
    ORGAN_TYPES.map((organType) => [organType, researchRequiredPolicy(organType)]),
));
