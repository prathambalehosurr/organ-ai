# OrganAI rule-engine and shadow-mode design

**Status: synthetic-only foundation.** No clinical/allocation rules are implemented. No live-record reads, persistence, registration hooks, notifications, or allocation actions exist. Shadow output is not a recommendation.

## Deterministic evaluation boundary

`server/utils/organMatchShadow.js` accepts a fixture marked `synthetic: true` and has no database, transport, notification, or allocation dependencies. That marker is not an identity/authenticity proof; the present safety property comes from there being no real-record reader, route, worker, or caller. It requires an organ-specific policy to be `APPROVED` and `ACTIVE`, in its effective period, deeply frozen, digest-consistent, have unique rule IDs and source metadata including a SHA-256 document hash, version, retrieval date and locator, and pass an injected approval verifier. The digest binds policy metadata, rules and evaluator source text; it is not a digital signature and does not bind closure state or deployed dependencies. The verifier is an adapter boundary, not an implemented authorization check; the shipped default always denies. The evaluation callback receives only the `clinical` fixture field, never logistics. The result returns controlled codes and source IDs/locators/hash metadata, not the input clinical object. Input provenance accepts only a non-identifying revision token such as `rev-2`.

Every supported OrganAI type has a separate entry in `server/utils/organMatchPolicies.js`. All seven entries are unique `RESEARCH_REQUIRED` policies with no rules and return `RULESET_UNAVAILABLE`. They cannot produce a candidate. The approved synthetic policy in unit tests tests engineering behavior only and is not included in the production registry or medically validated.

Allowed result values are `INSUFFICIENT_DATA`, `RULESET_UNAVAILABLE`, `REQUIRES_CLINICAL_REVIEW`, `CANDIDATE_FOR_REVIEW`, `NOT_ELIGIBLE_UNDER_APPROVED_RULE`, and `ALLOCATION_REVIEW_REQUIRED`. There is no `MATCHED` or transplant-approved outcome. Candidate/negative outcomes from an injected active policy require at least one evaluated rule with source trace. Decision fields are deterministic for identical fixture, policy and evaluation time; evaluation ID and timestamp intentionally vary by default. Results include organ/scenario, policy version, evaluated rule IDs, non-identifying input-version reference, explanation code, unresolved condition codes, citations, and `SHADOW_ONLY` mode.

This prototype does not implement clinical expression parsing, rule conflict resolution, source supersession, input freshness, or organ-specific contradictory-data handling. It will safely surface `REQUIRES_CLINICAL_REVIEW` when a policy returns that result, but cannot detect clinical contradictions itself. Those belong in separately reviewed organ policy modules after source and approval work. It also does not verify citations against the source register; the approved-rule verifier must do that.

## Current source register and rule catalogue status

See [organ-match-source-register.md](organ-match-source-register.md). As of 2026-10-24, official India Code, Gazette, and NOTTO source documents were found. The Rules amendment chain was checked through G.S.R. 138(E), 2026. That is not a legal opinion or proof that each policy remains active for Karnataka. The source register records incomplete versions, page locators, jurisdiction, and hash gaps.

| Organ application enum | Independent policy boundary | Rule set/version | Lifecycle |
|---|---|---|---|
| `corneas` | `organMatchPolicyModules.corneas` | none | `RESEARCH_REQUIRED` |
| `kidneys` | `organMatchPolicyModules.kidneys` | none | `RESEARCH_REQUIRED` |
| `liver` | `organMatchPolicyModules.liver` | none | `RESEARCH_REQUIRED` |
| `heart` | `organMatchPolicyModules.heart` | none | `RESEARCH_REQUIRED` |
| `lungs` | `organMatchPolicyModules.lungs` | none | `RESEARCH_REQUIRED` |
| `pancreas` | `organMatchPolicyModules.pancreas` | none | `RESEARCH_REQUIRED` |
| `tissues` | `organMatchPolicyModules.tissues` | none; subtype taxonomy missing | `RESEARCH_REQUIRED` |

No criteria are extracted or activated. Every per-organ rule catalogue is empty until qualified specialists and competent authorities identify and approve applicable rules, exact source citations, donor/recipient scenarios, and effective versions.

## Trigger and reproducibility design (not connected)

On a committed organ-inventory, recipient-request, compatibility, or availability change, the future integration should increment an aggregate revision and insert a deterministic event in the same transaction. The event key includes event type, source type/id, and revision. A unique constraint deduplicates insertion; a transactional row lock/lease prevents concurrent workers from double-claiming. Evaluation provenance should refer to input version IDs only. A later run is reproducible only if the exact versioned policy and source snapshots remain immutable and permitted input versions are retained. Existing helper functions only compute keys and model state transitions; they do not provide these persistence guarantees.

Current data gaps block safe triggers: hospital requests do not prove a link to a recipient account, inventory is unverified, and the source tables lack the clinical data and consent references needed for evaluation. Pledges are not retrieval confirmations. Do not infer eligibility from existing registration data.

## Shadow boundary and deployment switch

Current configuration is effectively hard-off: the evaluator accepts only `synthetic: true`; all registered organ policies are unapproved; and the default approval verifier denies. There is no HTTP endpoint, event subscriber, DB adapter, result store, UI, or notification integration. Do not add a real-record switch until all gates below are met. A future switch must default off, be separately authorized, use a database principal with enforced SELECT-only grants to minimum approved columns/views, and have no write/notification service handles in its dependency graph. Any shadow store must be separate, access-restricted, audited, and retention-limited. Production API, matching, allocation, and notification code must have no path to consume shadow results.

### Threat model and access matrix

| Actor/component | Permitted in this phase | Prohibited |
|---|---|---|
| Unit tests | Synthetic fixture inputs; injected synthetic policy and approval-verifier stub | Real patient records, credentials, or network calls |
| Application routes/workers | Existing, unrelated workflows only | Importing the shadow module, reading real records for shadow, publishing candidates |
| Future shadow reader | Not implemented; future least-privilege read-only views after approvals | Writes to organ/request/consent/allocation tables; unrestricted user/profile reads |
| Clinical reviewer | No shadow UI now; future restricted internal review after credential/delegation checks | Treating shadow result as clinical clearance or allocation order |
| Notification service | Existing unrelated notification behavior | Shadow events/results, candidate or broadcast notifications |
| Administrators | No rule activation through app config | Self-approval or activation by default flag |

Synthetic payloads and explanations must not contain direct identifiers. The evaluation output excludes all clinical input values. Operational logs should record only evaluation ID, rule version, status/outcome, safe error code, and elapsed time. Do not log input objects, SQL rows, route payloads, consent references, names, phone numbers, Aadhaar, or tokens. The format validator is only a guardrail; it does not establish privacy compliance.

## Synthetic validation scope

### Synthetic event harness (implemented; in-memory only)

`server/utils/organMatchSyntheticHarness.js` accepts only fixture-marked events for organ registration, recipient registration, and availability changes. It deduplicates by event type/source/revision, clones and freezes fixture input, pins a deeply frozen policy reference/version at enqueue time, creates a stable evaluation request ID per attempt, bounds retries, and returns allowlisted audit/result metadata. Only explicitly synthetic test policies can be pinned. The broad `tissues` category is rejected before evaluation until an authoritative subtype/use taxonomy exists. The harness has no persistence or application callers. Its import allowlist and caller scan are tested. Injected approved policies in tests are synthetic software fixtures; no clinical policy is active.

This is single-process in-memory behavior only: it does not prove atomic enqueue, crash recovery, or concurrent-worker deduplication. Audit source IDs in these fixtures are synthetic integers and must not be reused as real-record identifiers.

The proposed database constraints, transaction boundaries, restart recovery and multi-worker integration plan are documented in [organ-match-concurrency-persistence.md](organ-match-concurrency-persistence.md); they remain design-only.

### Candidate-set evaluation pipeline (implemented; synthetic-only)

`server/utils/organMatchSyntheticAlgorithm.js` validates the synthetic request envelope and candidate references, blocks unsupported/tissue categories, checks structural organ-category equality and explicit inventory/recipient availability, and requires scenario, revision and both sides' synthetic clinical objects before delegating to the approved-policy verifier. Structural exclusions are returned separately from policy outcomes. Missing, contradictory, unknown, or unavailable policy information stays `REQUIRES_REVIEW` or `NOT_EVALUABLE`. The outcomes are `INELIGIBLE`, `REQUIRES_REVIEW`, `ELIGIBLE_FOR_REVIEW`, and `NOT_EVALUABLE`; each candidate includes reason codes, missing-information codes, rule IDs, policy version/source citations when evaluated, and synthetic input revision provenance.

There are no clinical criteria or ranking weights in this pipeline. An injected policy can only be a deeply frozen synthetic fixture; the real policy registry remains inactive. Multiple eligible fixtures are returned as a deterministic, explicitly **unranked** review set because there is no verified Karnataka allocation ranking source. “Eligible” here means only that the injected synthetic fixture policy returned a review candidate; it is not clinical eligibility, allocation priority, or an operational recommendation. No allocation action or production caller exists.

Future integration interfaces are **design-only** and are not exported or implemented:

```text
ShadowInputReader.readApprovedSnapshot(eventRef, reviewedFieldSet) -> versioned synthetic-shaped snapshot
ShadowResultsStore.append(evaluation, provenance) -> append-only result reference
```

The future reader must be a separately authenticated principal limited to approved read-only views and fields. The results store must be a separate, access-controlled append-only store with approved retention. Neither interface may receive allocation, notification, or operational write dependencies. No production adapter, route, worker, real-record reader, or results store exists.

Unit tests verify per-organ boundary separation, synthetic-marker gating, missing/unapproved/expired/suspended/superseded policy rejection, default and injected approval-verifier denial, frozen/digest-bound catalogue behavior, deterministic decision results, source traceability, invalid evaluator outputs, evaluator errors, sensitive-data minimization, separation from logistics, and a recursive static scan showing no production source imports or calls the engine. This scan covers existing `server` and `src` JavaScript callers; it is not a runtime sandbox. Staleness and contradictory clinical fields are policy-specific and cannot be clinically tested until rules are approved; a synthetic test confirms a policy-provided contradiction outcome stays review-only. The synthetic rule in tests is a software fixture with a synthetic source ID/hash, not a real clinical claim.

Integration guarantees still require isolated tests: no DB principal can write; live route/worker import graph cannot reach shadow evaluation; no retry or indirect callback can send notifications; atomic event insertion and locking deduplicate repeated events; audit events contain only safe metadata; storage retention/access is enforced; production allocation cannot consume shadow outputs. No such integration exists or is claimed here.

### Real-record shadow integration-test plan (future, gated)

1. **Read-only enforcement:** use a separate DB identity with SELECT-only grants on reviewed, column-limited views. In an isolated test database, assert SELECT works and INSERT/UPDATE/DELETE/DDL fail at the database boundary, including through any injected repositories. Confirm the app's ordinary DB credentials are not available to the shadow process.
2. **Identity/consent linkage:** use synthetic identities only. Test request-to-recipient relationship proof, donor-to-verified-retrieval relation, consent subject/purpose/channel/status/expiry/revocation, and cross-organization denial. Test missing, mismatched, expired and revoked relationships all block before reading clinical fields.
3. **Least privilege and access logs:** test only approved view/column queries, scoped service identity, actor/service principal, evaluation ID, rule/source digest and safe outcome in audit records. Assert no name, patient/recipient/donor ID, contact, Aadhaar, raw clinical value, token, or consent reference is logged.
4. **Retention and deletion:** test retention expiry, deletion of source links/provenance as approved, backups/snapshots, access review, and that deletion does not leave identifiers in logs or aggregates. Retention periods must be approved before implementation.
5. **Operational isolation:** instrument allocation, inventory/request writes, `notify`, email/SMS/push, realtime, and queues with fail-on-call test doubles. Exercise normal, error, timeout, retry, duplicate-event and shutdown paths; assert zero calls and zero operational writes. Static dependency/import checks supplement, not replace, these tests.
6. **Reproducibility:** for approved synthetic expert-reviewed fixtures, rerun with pinned input revision, rule version, evaluator build and source hashes; assert identical decision/explanation fields and capture version changes as new append-only records. No historical allocation agreement may be treated as validation by itself.

## Implementation/deployment plan

1. Obtain legal review of current THOTA/Rules and Karnataka’s current applicable allocation policies, including the 2025/2026 amendments, and a qualified clinical governance owner for every organ/tissue scenario.
2. Verify full primary documents, exact clauses/pages, versions/effective dates, supersession, and hashes; record each extracted rule with source IDs, test cases, limitations, and reviewer sign-off.
3. Approve a source-backed rule catalogue and immutable versions. Implement independent organ modules; no shared medical assumptions or unapproved scoring.
4. Complete privacy-impact/legal-basis review, define recipient/donor/request identity links and consent, and approve data minimization, retention, audit access, reviewer identity/delegation, and broadcast policies.
5. Design the read-only view/principal, separate result store, event/outbox persistence and authorization model. Do not run migrations or enable live records as part of this foundation.
6. Run synthetic integration tests in an isolated environment, then separately authorize a real-record shadow pilot. Validate aggregate reporting only; do not infer accuracy from agreement with historical allocation.

## Approval checklist before real-record shadow access

- [ ] Applicable current law and all amendments reviewed by counsel; jurisdiction and state policy determined.
- [ ] Each organ/tissue subtype and donor scenario has an approved, versioned, source-cited rule set.
- [ ] Clinical/allocation approval recorded by delegated qualified authority; immutable versions and suspension path tested.
- [ ] Data purpose/legal basis, privacy review, consent and identity linkage approved.
- [ ] Minimum-column read-only database role/view enforced and tested; no write credentials available to the shadow service.
- [ ] Storage, access controls, audit, retention/deletion, incident response, and aggregate disclosure thresholds approved.
- [ ] Dependency graph and retries proven unable to call notifications, allocations, or operational writes.
- [ ] Candidate language/UI explicitly non-actionable, hidden from allocation decision-makers, and access-controlled.
- [ ] Synthetic and approved expert reference test plan reviewed; no real records in fixtures.
- [ ] Separate staged rollout authorization signed; default remains disabled.

## BOMS concept mapping (research reference only)

The BOMS paper describes registration, candidate ranking, and a separate post-ranking cross-match stage. Its pseudocode also uses blood group, location, pair, size, age, condition and serial-number terms, then disqualifies candidates based on a cross-match result. These details are not copied into OrganAI: the paper is a research-system description, not an approved Karnataka clinical/allocation policy, and its score semantics are not a substitute for local authority approval.

| Concept | Existing OrganAI location | Current boundary |
|---|---|---|
| Hospital-mediated organ registration | server/routes/organs.js and src/components/OrganRegistryAdmin.jsx | Operational registration/inventory only; no matching trigger. |
| Recipient-side registration/request | server/routes/organs.js and src/components/OrganRequestSection.jsx | Requests do not establish a clinically reviewed recipient link or eligibility. |
| Candidate-set review | server/utils/organMatchSyntheticAlgorithm.js | Synthetic fixtures only; no route, reader, worker, or production caller. |
| Eligibility and allocation rules | server/utils/organMatchPolicies.js and server/utils/organMatchShadow.js | All seven policy modules remain RESEARCH_REQUIRED; default verifier denies. |
| Ranking | server/utils/organMatchSyntheticStages.js; separate paper reproduction in server/utils/organMatchBomsResearch.js | The generic contract stays optional and unranked without an approved policy. The paper reproduction is isolated, versioned, and synthetic-only; its score output is not allocation ranking. |
| Cross-match | server/utils/organMatchSyntheticStages.js; separate paper sequence in server/utils/organMatchBomsResearch.js | Generic synthetic states never advance. The paper reproduction follows its printed positive/negative loop only on synthetic fixtures; it assigns no clinical meaning and has no production caller. |
| Availability and logistics | server/utils/organMatching.js, server/routes/organs.js, transport UI | Estimates route feasibility between configured centres. clinical_rules_enabled remains false; logistics is not clinical compatibility or allocation. |
| Audit and privacy | Existing route audit helpers and synthetic evaluation provenance | No candidate result persistence or shadow audit integration. Synthetic outputs expose references and controlled codes only. |
| Blockchain-backed integrity | No OrganAI module | Not implemented or required by this architecture. BOMS blockchain claims are not transferred to this application. |
| Demand prediction | No OrganAI module | Not implemented; requires separate data, validation, governance and privacy review. |

The synthetic ranking contract records policy ID, version, direction, source references and deterministic tie groups. Missing, mutable, invalid, throwing, or unverified policies leave candidates unranked. Test fixtures use a hypothetical numeric field only to exercise ordering; it is not a clinical criterion or allocation weight. Ranking output is never used by the cross-match stage or an operational action.

The candidate request carries an explicit map of expected candidate revision tokens. The evaluator requires an exact key/version match and reports a stale or inconsistent snapshot as REQUIRES_REVIEW; revision tokens are opaque provenance identifiers and are never compared numerically or treated as clinical freshness proof.

The paper's named location, pair-registration, age/size/condition, serial-number and cross-match terms are reproduced only in the separate synthetic research module documented in [organ-match-boms-paper-reproduction.md](organ-match-boms-paper-reproduction.md). They remain inactive in clinical matching and allocation. The paper's blockchain, smart-contract and process-tracking designs are not implemented. Clinical meaning and allocation effect for every criterion require current source verification and qualified Karnataka clinical, allocation and legal review.
