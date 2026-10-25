# BOMS paper algorithm reproduction (synthetic research only)

## Scope and source

This is an isolated software reproduction of the matching pseudocode in **Algorithm 1, p. 6** of Igboanusi et al., “BOMS: Blockchain-enabled organ matching system,” *Scientific Reports* 14, 16069 (2024), DOI [10.1038/s41598-024-66375-5](https://doi.org/10.1038/s41598-024-66375-5). The hospital-registration and paired-donor discussion is on p. 5; the two-stage biological workflow and post-ranking cross-match description is on p. 6; the process flow is Fig. 1, p. 4 and Fig. 3, p. 7.

The implementation identity is `BOMS_PAPER_REPRODUCTION`, version `Scientific-Reports-2024-14-16069-Algorithm-1-v1`. It accepts only synthetic fixtures and has no production callers. The result is always `SYNTHETIC_RESEARCH_ONLY`; it does not confer clinical suitability, allocation approval, or transplant authorization.

## Algorithm reproduced

The source is Algorithm 1 on p. 6. The symbolic terms below are preserved as supplied synthetic inputs because the paper names these scores but does not define their numeric values or weights.

1. Require that the donor is registered and not already assigned; require the organ type to be the same for all recipients. The module reports an unregistered or assigned donor as a failed precondition and reports an organ mismatch as an excluded candidate.
2. Initialize each candidate score to zero.
3. Only when the supplied synthetic blood-compatibility flag is true, enter the scoring block:
   - for a deceased donor, check recipient location (p. 6, Algorithm 1); the paper gives no threshold or location score;
   - if the recipient has a confirmed donor, add the supplied donor/recipient pair score (pair-registration discussion, p. 5; score term, p. 6, Algorithm 1);
   - if size compatibility is true, add the supplied compatible-size score;
   - if age compatibility is true, add the supplied compatible-age score;
   - add recipient condition score and subtract recipient serial number.
4. Sort descending by resulting score (p. 6, Algorithm 1).
5. Iterate from the highest score: a synthetic `POSITIVE` cross-match sets the paper loop state positive and stops; otherwise an explicit synthetic `NEGATIVE` disqualifies that candidate and the loop tries the next. A missing or invalid result stops at review. If all candidates are negative, this implementation terminates with no survivor rather than attempting to select from an empty list.

The formula is:

```text
score = 0
if bloodCompatible:
    if hasConfirmedDonor: score += pairScore
    if sizeCompatible:    score += sizeScore
    if ageCompatible:     score += ageScore
    score += conditionScore
    score -= serialNumber
```

Worked synthetic example: a candidate with a fixture pair score of 4, compatible-size score 2, compatible-age score 1, condition score 12, and serial number 3 receives `4 + 2 + 1 + 12 - 3 = 16`. A candidate with no applicable pair/size/age additions, condition score 8, and serial number 3 receives `8 - 3 = 5`. These amounts are chosen only to verify the arithmetic; the paper supplies none of these numeric values.

The algorithm reports every applied term and its signed operation. Score amounts in tests are illustrative arithmetic inputs, not paper-defined weights. Size/age compatibility, pair status, condition score, blood compatibility, location check, and cross-match outcomes are not inferred from donor/recipient data; the caller must supply synthetic fixture values. Missing required values yield `REQUIRES_REVIEW` instead of a default.

## Source ambiguities and implementation choices

- **Unspecified score values:** Algorithm 1 says to add pair, size, age, and condition “scores” but supplies no equations, weights, scales, or units. The module accepts those numeric terms as synthetic inputs; it does not invent them.
- **Blood-incompatible candidate handling:** Algorithm 1 initializes a score to zero, enters the score block only if the blood types are compatible, then records the score for every recipient. The prose on p. 6 describes ranking compatible patients. This is ambiguous. The implementation follows the pseudocode literally: an explicitly incompatible synthetic fixture retains score zero and can appear in the paper-order ranking. It is visibly labeled with `BLOOD_GATE_NOT_ENTERED_SCORE_REMAINS_ZERO`; this behavior must not be used clinically.
- **Location:** Algorithm 1 says to check location only for deceased donors, but gives no geography source, feasibility condition, cutoff, or score contribution. The fixture must state that the check was performed. No location score or threshold is added.
- **Tie behavior:** Algorithm 1 does not define score ties. This implementation groups exact ties and orders references lexically only to make runs deterministic; the response labels this as implementation-only.
- **Cross-match labels:** The printed pseudocode treats a positive result as the stop condition and disqualifies on the `else` branch, while the prose only describes cross-match as a laboratory test. The reproduction preserves those labels and branch order without assigning clinical meaning. Real cross-match interpretation remains entirely outside this module.
- **Exhaustion:** The source does not describe an empty list after every candidate is disqualified. This implementation returns `NO_CANDIDATE_SURVIVED_SYNTHETIC_SEQUENCE` for a finite, safe result.
- **Preconditions:** The source says all recipient organs must match the donor. For explainability, this module represents a mismatch as a candidate exclusion instead of rejecting the whole synthetic batch; this is an implementation-only representation of the same-organ requirement.

## Safety boundary and verification

The module imports no policy evaluator, database layer, route, notification service, or allocation service. The existing `organMatchSyntheticAlgorithm.js` and `organMatchPolicies.js` are unchanged in behavior: the seven clinical policy modules remain `RESEARCH_REQUIRED`, and the existing evaluator remains fail-closed. A synthetic paper-selected candidate is not an approved candidate match. `allocation_authorization` is always `NOT_GRANTED`; cross-match fixtures do not authorize a subsequent stage.

Focused tests exercise manually calculated fixture arithmetic, each score term, score order and ties, same-organ precondition, registered/unassigned preconditions, blood-gate behavior, location-check presence, negative cross-match disqualification, positive stop, missing/invalid inputs, order independence, separation from the current evaluator, and absence of production callers.

The paper's blockchain tracking, registration transactions, smart contracts, notifications, donor/recipient acceptance, and surgery workflow are not reproduced here. This module is a research-only pseudocode reproduction, not an implementation of the BOMS application or a clinically valid transplant algorithm.
