# Automatic organ-matching foundation proposal

**Status: design plus offline primitives only.** Nothing in this proposal is connected to registration, inventory writes, matching workers, notifications, or the database. No migration has been applied. The existing logistics evaluator is not a clinical compatibility evaluator.

## Existing boundaries

- Recipient self-registration creates a `users` row. It collects general profile fields, not organ-specific clinical eligibility or a match-consent reference.
- Approved hospital staff submit `organ_requests`; the current hospital form stores a patient name and clinician details, while `recipient_id` is set to the submitting hospital user. It therefore does not establish an identity link to a recipient account.
- Approved organ-bank staff submit `organ_inventory`. Inventory is marked `unverified`; clinical criteria and verified donor consent are not established by registration.
- Legacy `organ_pledges` express intent only. Separate `organ_retrieval_events` contain no donor identity and must not be inferred from a pledge or inventory row.
- `evaluateCentres` checks authorized centre services and route feasibility, ranks drive time, and returns `clinical_status: UNVERIFIED`. Do not pass its result to any clinical match interface.
- No `evaluateClinicalEligibility` implementation exists. The current `requireMatchingRuleSet` only checks that a configuration row exists; it permits a disabled row for the logistics evaluator and is not proof of clinical-rule approval. The logistics evaluator itself keeps `clinical_rules_enabled: false` and candidate eligibility `unverified`.
- The existing rule-set row `prototype-disabled-v1` and organ UI explicitly keep clinical eligibility/allocation disabled.
- `notify()` stores an in-app notification and may queue email. `email_status = pending` is not delivery. The email worker records attempts and statuses; in-app rows have no matching-specific idempotency key.
- `/transplant/*` uses authenticated roles and requires approved organization membership. Candidate review must add explicit participant-organization and clinical-review permission checks; `admin` alone must not imply transplant authority.

## Proposed MariaDB model (review only)

Keep the older retrieval-event/logistics tables separate. Add the following tables in a forward-only MariaDB migration after product, clinical, privacy, and security review. All JSON result objects below should contain criterion codes and states, never raw patient/donor data.

```sql
CREATE TABLE organ_match_consents (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  request_id INT UNSIGNED NULL,
  recipient_user_id INT UNSIGNED NULL,
  purpose VARCHAR(48) NOT NULL,
  consent_reference VARCHAR(160) NOT NULL,
  status ENUM('active','revoked','expired') NOT NULL,
  allowed_channels JSON NOT NULL,
  captured_by INT UNSIGNED NULL,
  captured_at DATETIME NOT NULL,
  expires_at DATETIME NULL,
  revoked_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_match_consent_request FOREIGN KEY (request_id) REFERENCES organ_requests(id),
  CONSTRAINT fk_match_consent_user FOREIGN KEY (recipient_user_id) REFERENCES users(id),
  CONSTRAINT fk_match_consent_actor FOREIGN KEY (captured_by) REFERENCES users(id),
  CONSTRAINT chk_match_consent_subject CHECK ((request_id IS NULL) <> (recipient_user_id IS NULL)),
  UNIQUE KEY uq_match_consent_reference (consent_reference),
  KEY idx_match_consent_subject (recipient_user_id, purpose, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE organ_match_event_cursors (
  aggregate_type ENUM('inventory','request','recipient') NOT NULL,
  aggregate_id BIGINT UNSIGNED NOT NULL,
  revision BIGINT UNSIGNED NOT NULL DEFAULT 0,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (aggregate_type, aggregate_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE organ_match_events (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  idempotency_key CHAR(64) NOT NULL,
  event_type VARCHAR(48) NOT NULL,
  aggregate_type ENUM('inventory','request','recipient') NOT NULL,
  aggregate_id BIGINT UNSIGNED NOT NULL,
  aggregate_revision BIGINT UNSIGNED NOT NULL,
  status ENUM('queued','processing','retry','completed','blocked','failed') NOT NULL DEFAULT 'queued',
  attempts SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  available_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  lease_until DATETIME NULL,
  last_error_code VARCHAR(48) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_match_event_key (idempotency_key),
  UNIQUE KEY uq_match_event_source_revision (event_type, aggregate_type, aggregate_id, aggregate_revision),
  KEY idx_match_event_claim (status, available_at, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE organ_match_runs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id BIGINT UNSIGNED NOT NULL,
  rule_version VARCHAR(40) NULL,
  outcome ENUM('candidates','no_candidates','blocked','error') NOT NULL,
  reason_codes JSON NOT NULL,
  missing_criteria JSON NOT NULL,
  started_at DATETIME NOT NULL,
  completed_at DATETIME NULL,
  CONSTRAINT fk_match_run_event FOREIGN KEY (event_id) REFERENCES organ_match_events(id),
  CONSTRAINT fk_match_run_rules FOREIGN KEY (rule_version) REFERENCES organ_matching_rule_sets(rule_version),
  KEY idx_match_run_event (event_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE organ_match_candidates (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  run_id BIGINT UNSIGNED NOT NULL,
  request_id INT UNSIGNED NOT NULL,
  inventory_id INT UNSIGNED NOT NULL,
  generation_key CHAR(64) NOT NULL,
  rule_version VARCHAR(40) NOT NULL,
  request_revision BIGINT UNSIGNED NOT NULL,
  inventory_revision BIGINT UNSIGNED NOT NULL,
  status ENUM('pending_review','accepted_for_review','rejected_for_review','needs_information','withdrawn','superseded') NOT NULL DEFAULT 'pending_review',
  criterion_results JSON NOT NULL,
  missing_criteria JSON NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_match_candidate_run FOREIGN KEY (run_id) REFERENCES organ_match_runs(id),
  CONSTRAINT fk_match_candidate_request FOREIGN KEY (request_id) REFERENCES organ_requests(id),
  CONSTRAINT fk_match_candidate_inventory FOREIGN KEY (inventory_id) REFERENCES organ_inventory(id),
  CONSTRAINT fk_match_candidate_rule FOREIGN KEY (rule_version) REFERENCES organ_matching_rule_sets(rule_version),
  UNIQUE KEY uq_match_candidate_generation (generation_key),
  KEY idx_match_candidate_review (status, created_at),
  KEY idx_match_candidate_request (request_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE organ_match_organization_subscriptions (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  organization_id INT UNSIGNED NOT NULL,
  purpose ENUM('no_candidate_availability') NOT NULL,
  channel ENUM('in_app','email') NOT NULL,
  subscription_reference VARCHAR(160) NOT NULL,
  status ENUM('active','revoked','expired') NOT NULL,
  captured_by INT UNSIGNED NULL,
  captured_at DATETIME NOT NULL,
  expires_at DATETIME NULL,
  revoked_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_match_org_subscription_org FOREIGN KEY (organization_id) REFERENCES organizations(id),
  CONSTRAINT fk_match_org_subscription_actor FOREIGN KEY (captured_by) REFERENCES users(id),
  UNIQUE KEY uq_match_org_subscription_reference (subscription_reference),
  KEY idx_match_org_subscription (organization_id, purpose, channel, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE organ_match_notification_outbox (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  idempotency_key CHAR(64) NOT NULL,
  run_id BIGINT UNSIGNED NOT NULL,
  candidate_id BIGINT UNSIGNED NULL,
  consent_id BIGINT UNSIGNED NULL,
  organization_subscription_id BIGINT UNSIGNED NULL,
  target_kind ENUM('recipient','donor','organization') NOT NULL,
  notice_scope ENUM('candidate_team','availability_broadcast') NOT NULL,
  target_user_id INT UNSIGNED NOT NULL,
  target_organization_id INT UNSIGNED NULL,
  channel ENUM('in_app','email') NOT NULL,
  template_key VARCHAR(64) NOT NULL,
  safe_payload JSON NOT NULL,
  status ENUM('queued','sending','retry','submitted','delivered','failed','cancelled') NOT NULL DEFAULT 'queued',
  attempts SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  available_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  provider_reference VARCHAR(160) NULL,
  last_error_code VARCHAR(48) NULL,
  notification_id INT UNSIGNED NULL,
  submitted_at DATETIME NULL,
  delivered_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_match_outbox_run FOREIGN KEY (run_id) REFERENCES organ_match_runs(id),
  CONSTRAINT fk_match_outbox_candidate FOREIGN KEY (candidate_id) REFERENCES organ_match_candidates(id),
  CONSTRAINT fk_match_outbox_consent FOREIGN KEY (consent_id) REFERENCES organ_match_consents(id),
  CONSTRAINT fk_match_outbox_org_subscription FOREIGN KEY (organization_subscription_id) REFERENCES organ_match_organization_subscriptions(id),
  CONSTRAINT fk_match_outbox_user FOREIGN KEY (target_user_id) REFERENCES users(id),
  CONSTRAINT fk_match_outbox_org FOREIGN KEY (target_organization_id) REFERENCES organizations(id),
  UNIQUE KEY uq_match_outbox_key (idempotency_key),
  KEY idx_match_outbox_claim (status, available_at, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE organ_match_delivery_attempts (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  outbox_id BIGINT UNSIGNED NOT NULL,
  attempt_number SMALLINT UNSIGNED NOT NULL,
  result ENUM('accepted','retryable_error','permanent_error','delivered','bounced') NOT NULL,
  provider_reference VARCHAR(160) NULL,
  safe_error_code VARCHAR(48) NULL,
  attempted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_match_delivery_outbox FOREIGN KEY (outbox_id) REFERENCES organ_match_notification_outbox(id),
  UNIQUE KEY uq_match_delivery_attempt (outbox_id, attempt_number)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
```

Use the existing `audit_log` for human review and workflow actions in the same transaction as the candidate state change; include actor, organization, candidate ID, action, reason code, and correlation ID only. Use explicit actions such as `organ.match_candidate.created` and `organ.match_candidate.reviewed`; do not record a “clinically approved match” action or state until a separately approved clinical decision workflow exists. Candidate statuses stop at `accepted_for_review`; none means clinically approved or allocated. Do not duplicate criteria payloads or identifiers in audit details. Add a nullable unique `notifications.idempotency_key` in the same migration if the outbox dispatcher writes through the existing notification table; write the notification row and mark the outbox `submitted` atomically. `submitted` means accepted by the internal/provider queue, not delivered. Email delivery remains separately pending/sent/failed under the existing email worker.

## Event and decision flow

1. **Inventory registration/status/clinical-info change:** within the source write transaction, increment that aggregate's revision and insert one event with unique `(event_type, aggregate_type, aggregate_id, revision)` and deterministic key. An unverified item emits an event but produces a `blocked` run until its source verification and required consent references exist. Withdrawals enqueue rematching to supersede stale candidates; they do not notify a recipient that an organ is available.
2. **Recipient registration/request/compatibility change:** write an event only after the recipient/request transaction succeeds. A new recipient account alone is not a transplant request and cannot be matched. Matchable requests require a verified linkage from the hospital request to the recipient account or a governed non-account patient workflow, active consent, and complete authorized clinical data. Compatibility edits increment revision and trigger a new generation.
3. **Worker claim:** atomically claim queued/retry events with a lease and increment attempts. A unique persisted key prevents inserting the same source event twice; it does not by itself prevent two workers from claiming one row. Claiming must use a transaction/row lock or compare-and-set lease. Record blocked reasons such as missing consent, identity link, rule set, or clinical fields; retry infrastructure/transient provider failures with backoff, then dead-letter after the configured cap. The offline key helper only proves deterministic key generation, not database deduplication or concurrent-worker safety.
4. **Clinical interface:** `evaluateClinicalEligibility(input, approvedRuleSet)` must reject missing, disabled, pending, retired, expired, or wrong-scope rules. Return only `eligible`, `ineligible`, or `indeterminate`, criterion codes, missing codes, and rule version. A route or logistics result is supporting transport feasibility only and must never satisfy this interface.
5. **Candidate/no-candidate run:** persist each run and privacy-minimized reason codes. Only `eligible` results under the approved rule set create `pending_review` candidates; they do not allocate, change request status, release inventory, or authorize transport. Unique generation key includes request revision, inventory revision, and rule version. A newer revision supersedes prior pending candidates.
6. **Review:** participant hospital clinical reviewers may request information or reject for review. Acceptance is only `accepted_for_review`, not transplant approval. Final allocation requires a separate permission/policy governed by the relevant authority and a distinct audited workflow.
7. **Notification outbox:** construct `safe_payload` field by field from the broadcast allowlist; never spread or forward patient, recipient, or donor objects. Queue one recipient notice only when a matching consent reference covers purpose and channel; queue team notices only for active staff memberships of the participating approved organizations. Donor notices additionally require a verified donor/retrieval relationship and scope-specific consent; pledges alone never qualify. The proposed `organ_match_consents` table cannot currently represent donor consent because no verified donor identity/retrieval link is established in the source schema. Therefore keep donor notice creation disabled until that relationship and consent model are approved and added. No-candidate hospital notices require an active `organ_match_organization_subscriptions` row and use only an allowlisted organ type, broad region code, and compatibility-profile code. Persist the subscription reference on the outbox row. No recipient/donor names, contact data, Aadhaar, request IDs, or patient-level criteria in broadcast payloads. Pattern checks in the offline helper constrain field values but are not a substitute for controlled codes and trusted source data.
8. **Delivery/retry:** a dispatcher claims outbox rows, records every attempt, uses an idempotency key for internal notification insertion, and distinguishes queued, provider-submitted, delivered, failed, and cancelled. Reconcile ambiguous provider timeouts before resending where the provider supports idempotency. Never display queued/submitted as delivered.

## Proposed migration order (do not execute)

1. Obtain transplant-specialist and applicable-authority approval for organ-specific eligibility and allocation policy, its source, effective dates, criteria, and version ownership.
2. Decide whether hospital requests represent an app recipient or a hospital-managed patient; define identity proof and consent capture/revocation without treating the current `recipient_id` as a patient link.
3. Complete privacy/security review of clinical-data minimization, encrypted storage/reference, retention, cross-organization visibility, recipient notice consent, donor retrieval notice consent, broadcast subscription, and audit retention.
4. Implement and test a forward-only MariaDB migration adding the tables above, source revision cursors, the explicit request/recipient linkage if approved, and the nullable unique notification idempotency key. Preserve old rows; backfill none as verified, consented, or clinically eligible. Do not modify `obbs` or `obbs_demo` until a separately authorized rollout plan exists.
5. Deploy the schema first, then a disabled-by-default worker and reviewed clinical-rule adapter. Keep event intake dark until the rule set and authorization data are approved. Enable one synthetic non-production workflow, verify audit and delivery lifecycle, then separately approve a staged rollout.

## Offline-tested primitives

`server/utils/organMatchFoundation.js` and its unit tests are in-memory helpers only: deterministic source-revision keys, bounded event retry transitions, outbox status transitions, a narrow notification preflight guard for participant teams and subscribed broadcast organizations, and a constrained broadcast-field allowlist. They are not imported by routes or workers and do not persist, match, or send anything. Tests show deterministic duplicate keys, not actual deduplication; that requires a unique database constraint and atomic event insertion/claiming. The guard trusts caller-supplied user, consent, subscription, organization, and membership objects and does not prove current membership, consent/subscription expiry or revocation, donor-to-retrieval linkage, professional credentials, or authorization in the database. No helper constructs a notification payload, so payload-construction/recipient filtering is not integration-tested. Do not treat these helpers as authorization or delivery verification; production adapters must obtain those facts from trusted persisted sources.

## Open decisions before activation

- Authoritative clinical criteria and allocation priority per organ, geography, urgency, ischemic/viability timing, and appeal/review process.
- Whether recipients are existing `users`, hospital-managed patient records, or both; lawful identity linkage and who may correct it.
- Consent language, purpose, channels, verification, withdrawal, retention, and donor-side notification trigger after actual donor/retrieval verification.
- A donor identity and verified retrieval relationship/consent reference are absent from the proposed consent schema; donor notices remain disabled until their authoritative source and linkage are designed.
- Authorized reviewer capabilities: current membership `staff_role` alone is insufficient proof of professional license, delegated scope, or transplant-authority delegation.
- Which hospitals may receive no-candidate notices and what compatibility-profile abstraction is safe to broadcast.
- Provider delivery guarantees, email opt-in, in-app meaning of delivered, retention of delivery traces, and incident handling for erroneous notices.
