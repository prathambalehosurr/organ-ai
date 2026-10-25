-- Online Blood Banking System - database schema (MySQL 8 / MariaDB 10.4+)
-- Run with:  npm run db:init   (creates the database named in .env and these tables)
-- Or import manually in phpMyAdmin after creating and selecting a database.

SET FOREIGN_KEY_CHECKS = 0;

CREATE TABLE IF NOT EXISTS users (
    id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    role            ENUM('donor', 'recipient', 'bloodbank', 'hospital', 'organ_bank', 'admin') NOT NULL,
    status          ENUM('pending', 'approved', 'rejected', 'suspended') NOT NULL DEFAULT 'approved',
    name            VARCHAR(120) NOT NULL,
    email           VARCHAR(160) NOT NULL,
    password_hash   VARCHAR(100) NOT NULL,
    phone           VARCHAR(30) NULL,
    blood_type      ENUM('O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+') NULL,
    -- NULL = typed by the donor; set when a blood bank confirms the group on a donation day
    blood_type_confirmed_at DATETIME NULL,
    blood_type_confirmed_by INT UNSIGNED NULL,
    date_of_birth   DATE NULL,
    region          VARCHAR(80) NULL,
    address         VARCHAR(200) NULL,
    verified        TINYINT(1) NOT NULL DEFAULT 0,
    profile         JSON NULL,
    -- sessions (JWTs) issued before this moment are refused, e.g. after a password reset
    password_changed_at DATETIME NULL,
    session_version INT UNSIGNED NOT NULL DEFAULT 0,
    -- language of the emails sent to the user: the one they last chose in the interface
    language        ENUM('en', 'kn', 'sw') NOT NULL DEFAULT 'en',
    -- 1 = notifications are also sent to the user's email
    email_notifications TINYINT(1) NOT NULL DEFAULT 1,
    created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_users_email (email),
    KEY idx_users_role_status (role, status)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

CREATE TABLE IF NOT EXISTS appointments (
    id                INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    donor_id          INT UNSIGNED NOT NULL,
    blood_bank_id     INT UNSIGNED NOT NULL,
    blood_type        ENUM('O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+') NOT NULL,
    units             INT NOT NULL DEFAULT 1,
    appointment_date  DATE NOT NULL,
    status            ENUM('pending', 'approved', 'completed', 'rejected', 'deferred') NOT NULL DEFAULT 'pending',
    collected_volume_ml SMALLINT UNSIGNED NULL,
    notes             VARCHAR(255) NULL,
    questionnaire     JSON NULL,   -- donor's answers to the health questions when booking
    screening         JSON NULL,   -- blood bank's health check on the donation day
    appeal_id         INT UNSIGNED NULL,   -- donor_appeals.id when booked in answer to an appeal
    campaign_id       INT UNSIGNED NULL,   -- campaigns.id when the donor registered for a campaign
    rejection_reason  VARCHAR(255) NULL,
    created_at        TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT chk_appointments_units CHECK (units > 0),
    CONSTRAINT fk_appointments_donor FOREIGN KEY (donor_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_appointments_bank FOREIGN KEY (blood_bank_id) REFERENCES users (id) ON DELETE CASCADE,
    KEY idx_appointments_status (status)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

CREATE TABLE IF NOT EXISTS donations (
    id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    appointment_id  INT UNSIGNED NOT NULL,
    donor_id        INT UNSIGNED NOT NULL,
    blood_bank_id   INT UNSIGNED NOT NULL,
    blood_type      ENUM('O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+') NOT NULL,
    units           INT NOT NULL DEFAULT 1,
    volume_ml       SMALLINT UNSIGNED NULL,
    classification  ENUM('standard', 'low_volume') NULL,
    donation_date   DATE NOT NULL,
    expiry_date     DATE NOT NULL,
    reminder_sent_at DATETIME NULL,   -- when the donor was told they may donate again
    created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_donations_appointment (appointment_id),
    CONSTRAINT chk_donations_units CHECK (units > 0),
    CONSTRAINT fk_donations_appointment FOREIGN KEY (appointment_id) REFERENCES appointments (id) ON DELETE CASCADE,
    CONSTRAINT fk_donations_donor FOREIGN KEY (donor_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_donations_bank FOREIGN KEY (blood_bank_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

CREATE TABLE IF NOT EXISTS blood_stock (
    id             INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    blood_bank_id  INT UNSIGNED NOT NULL,
    blood_type     ENUM('O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+') NOT NULL,
    units          INT NOT NULL DEFAULT 0,
    last_updated   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_stock_bank_type (blood_bank_id, blood_type),
    CONSTRAINT chk_stock_units CHECK (units >= 0),
    CONSTRAINT fk_stock_bank FOREIGN KEY (blood_bank_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

CREATE TABLE IF NOT EXISTS blood_requests (
    id                INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    recipient_id      INT UNSIGNED NOT NULL,
    blood_bank_id     INT UNSIGNED NOT NULL,
    blood_type        ENUM('O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+') NOT NULL,
    units             INT NOT NULL,
    urgency           ENUM('normal', 'urgent', 'critical') NOT NULL DEFAULT 'normal',
    reason            VARCHAR(255) NULL,   -- clinical notes (optional)
    -- The patient is in hospital and a doctor asked for the blood; the bank confirms with them.
    patient_name      VARCHAR(120) NULL,
    hospital          VARCHAR(150) NULL,
    ward              VARCHAR(80) NULL,
    indication        ENUM('surgery', 'childbirth', 'anaemia', 'trauma', 'blood_disorder', 'cancer', 'other') NULL,
    doctor_name       VARCHAR(120) NULL,
    doctor_reg_no     VARCHAR(40) NULL,    -- Karnataka Medical Council (KMC) / NMC registration number
    doctor_phone      VARCHAR(30) NULL,
    status            ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
    rejection_reason  VARCHAR(255) NULL,
    confirmed_with    VARCHAR(120) NULL,   -- who at the hospital confirmed the request before approval
    confirmed_at      DATETIME NULL,
    decided_at        DATETIME NULL,   -- when the bank approved or rejected the request
    -- After approval (like LifeBank in Nigeria): preparing -> ready for collection, or dispatched -> received
    delivery_status   ENUM('preparing', 'ready', 'dispatched', 'received') NULL,
    courier_name      VARCHAR(120) NULL,
    courier_phone     VARCHAR(30) NULL,
    ready_at          DATETIME NULL,
    dispatched_at     DATETIME NULL,
    received_at       DATETIME NULL,
    received_confirmed_by ENUM('recipient', 'bank') NULL,
    created_at        TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT chk_requests_units CHECK (units > 0),
    CONSTRAINT fk_requests_recipient FOREIGN KEY (recipient_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_requests_bank FOREIGN KEY (blood_bank_id) REFERENCES users (id) ON DELETE CASCADE,
    KEY idx_requests_status (status)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

-- from_bank_id = the bank asking for blood, to_bank_id = the bank asked to supply it.
CREATE TABLE IF NOT EXISTS inter_bank_requests (
    id                INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    from_bank_id      INT UNSIGNED NOT NULL,
    to_bank_id        INT UNSIGNED NOT NULL,
    blood_type        ENUM('O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+') NOT NULL,
    units             INT NOT NULL,
    urgency           ENUM('normal', 'urgent', 'critical') NOT NULL DEFAULT 'normal',
    notes             VARCHAR(255) NULL,
    status            ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
    rejection_reason  VARCHAR(255) NULL,
    created_at        TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT chk_interbank_units CHECK (units > 0),
    CONSTRAINT fk_interbank_from FOREIGN KEY (from_bank_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_interbank_to FOREIGN KEY (to_bank_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

-- One row per blood bag (Recommendation 7). blood_stock.units is the number of a bank's
-- 'available' bags of a group that have not passed their expiry date.
CREATE TABLE IF NOT EXISTS blood_units (
    id                INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    blood_bank_id     INT UNSIGNED NOT NULL,   -- bank holding the bag now
    blood_type        ENUM('O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+') NOT NULL,
    source            ENUM('donation', 'received', 'opening') NOT NULL,
    donation_id       INT UNSIGNED NULL,       -- verified donation the bag came from
    classification    ENUM('standard', 'low_volume') NULL,
    collected_on      DATE NOT NULL,
    expiry_date       DATE NOT NULL,
    status            ENUM('available', 'issued', 'expired', 'discarded') NOT NULL DEFAULT 'available',
    blood_request_id  INT UNSIGNED NULL,       -- request the bag was issued for
    transfer_id       INT UNSIGNED NULL,       -- latest inter-bank transfer that moved the bag
    discard_reason    ENUM('damaged', 'cold_chain', 'missing', 'other') NULL,
    discard_notes     VARCHAR(255) NULL,
    expiry_warned_at  DATETIME NULL,
    status_changed_at DATETIME NULL,
    created_at        TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_units_bank FOREIGN KEY (blood_bank_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_units_donation FOREIGN KEY (donation_id) REFERENCES donations (id) ON DELETE SET NULL,
    CONSTRAINT fk_units_request FOREIGN KEY (blood_request_id) REFERENCES blood_requests (id) ON DELETE SET NULL,
    CONSTRAINT fk_units_transfer FOREIGN KEY (transfer_id) REFERENCES inter_bank_requests (id) ON DELETE SET NULL,
    KEY idx_units_stock (blood_bank_id, blood_type, status, expiry_date)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

CREATE TABLE IF NOT EXISTS notifications (
    id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    recipient_id  INT UNSIGNED NOT NULL,
    sender_id     INT UNSIGNED NULL,
    category      VARCHAR(40) NOT NULL DEFAULT 'general',
    title         VARCHAR(150) NOT NULL,
    message       TEXT NOT NULL,
    params        JSON NULL,
    method        ENUM('in_app', 'email', 'sms') NOT NULL DEFAULT 'in_app',
    is_read       TINYINT(1) NOT NULL DEFAULT 0,
    sent_at       TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- email copy: NULL = not emailed, pending = waiting to be sent (or retried), sent, failed
    email_status  ENUM('pending', 'sent', 'failed') NULL,
    email_attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
    -- last attempt to send the email; the time it was sent once email_status = 'sent'
    emailed_at    DATETIME NULL,
    CONSTRAINT fk_notifications_recipient FOREIGN KEY (recipient_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_notifications_sender FOREIGN KEY (sender_id) REFERENCES users (id) ON DELETE SET NULL,
    KEY idx_notifications_recipient (recipient_id, is_read),
    KEY idx_notifications_email (email_status)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

-- A donor who did not pass the donation-day health check. deferred_until NULL = permanent.
CREATE TABLE IF NOT EXISTS deferrals (
    id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    donor_id        INT UNSIGNED NOT NULL,
    blood_bank_id   INT UNSIGNED NULL,
    appointment_id  INT UNSIGNED NULL,
    reason          ENUM('low_hemoglobin', 'low_weight', 'blood_pressure', 'pulse', 'temperature',
                         'recent_illness', 'medication', 'other_medical') NOT NULL,
    notes           VARCHAR(255) NULL,
    deferred_until  DATE NULL,
    created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_deferrals_donor FOREIGN KEY (donor_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_deferrals_bank FOREIGN KEY (blood_bank_id) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_deferrals_appointment FOREIGN KEY (appointment_id) REFERENCES appointments (id) ON DELETE SET NULL,
    KEY idx_deferrals_donor (donor_id, deferred_until)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

-- A blood bank's urgent call to eligible donors of a blood group (like BISKIT in Nigeria).
CREATE TABLE IF NOT EXISTS donor_appeals (
    id                  INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    blood_bank_id       INT UNSIGNED NOT NULL,
    blood_type          ENUM('O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+') NOT NULL,
    include_compatible  TINYINT(1) NOT NULL DEFAULT 0,
    all_regions         TINYINT(1) NOT NULL DEFAULT 0,
    message             VARCHAR(255) NULL,
    status              ENUM('active', 'closed') NOT NULL DEFAULT 'active',
    expires_at          DATE NOT NULL,
    created_at          TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_appeals_bank FOREIGN KEY (blood_bank_id) REFERENCES users (id) ON DELETE CASCADE,
    KEY idx_appeals_bank_status (blood_bank_id, status)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

-- Blood donation campaigns at schools, places of worship or workplaces on a set day (as NBTS runs
-- them). Donors register through an appointment with campaign_id.
CREATE TABLE IF NOT EXISTS campaigns (
    id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    blood_bank_id   INT UNSIGNED NOT NULL,
    title           VARCHAR(150) NOT NULL,
    venue           VARCHAR(200) NOT NULL,
    region          VARCHAR(80) NOT NULL,
    campaign_date   DATE NOT NULL,
    start_time      TIME NOT NULL,
    end_time        TIME NOT NULL,
    target_units    SMALLINT UNSIGNED NOT NULL,
    description     VARCHAR(500) NULL,
    status          ENUM('scheduled', 'cancelled') NOT NULL DEFAULT 'scheduled',
    created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_campaigns_bank FOREIGN KEY (blood_bank_id) REFERENCES users (id) ON DELETE CASCADE,
    KEY idx_campaigns_date (campaign_date)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

-- Donors an appeal was sent to.
CREATE TABLE IF NOT EXISTS appeal_recipients (
    appeal_id  INT UNSIGNED NOT NULL,
    donor_id   INT UNSIGNED NOT NULL,
    PRIMARY KEY (appeal_id, donor_id),
    CONSTRAINT fk_recipients_appeal FOREIGN KEY (appeal_id) REFERENCES donor_appeals (id) ON DELETE CASCADE,
    CONSTRAINT fk_recipients_donor FOREIGN KEY (donor_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

-- Single-use links for resetting a forgotten password. Only a SHA-256 hash of each token is
-- stored, so a copy of the database cannot be used to reset anyone's password.
CREATE TABLE IF NOT EXISTS password_resets (
    id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id     INT UNSIGNED NOT NULL,
    token_hash  CHAR(64) NOT NULL,
    expires_at  DATETIME NOT NULL,
    used_at     DATETIME NULL,
    created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_resets_token (token_hash),
    CONSTRAINT fk_resets_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

-- Audit trail: who did what, to whom and when (OWASP A09:2021). Rows are only ever added.
-- Names are copied so the record stays readable after an account is deleted.
CREATE TABLE IF NOT EXISTS audit_log (
    id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    actor_id      INT UNSIGNED NULL,       -- NULL = the system (scheduled checks) or an unknown visitor
    actor_name    VARCHAR(120) NULL,
    actor_role    VARCHAR(20) NULL,
    action        VARCHAR(50) NOT NULL,    -- e.g. request.approved (see server/utils/audit.js)
    entity_type   VARCHAR(30) NULL,
    entity_id     INT UNSIGNED NULL,
    subject_id    INT UNSIGNED NULL,       -- the person the action was about, if any
    subject_name  VARCHAR(120) NULL,
    details       JSON NULL,
    ip_address    VARCHAR(45) NULL,
    created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_audit_created (created_at),
    KEY idx_audit_actor (actor_id),
    KEY idx_audit_subject (subject_id),
    KEY idx_audit_action (action)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

-- Organ and Tissue Donation Pledges (Karnataka Organ Donation Registry / Jeevasarthakathe)
CREATE TABLE IF NOT EXISTS organ_pledges (
    id                         INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id                    INT UNSIGNED NOT NULL,
    organs                     JSON NOT NULL,
    emergency_contact_name     VARCHAR(120) NOT NULL,
    emergency_contact_phone    VARCHAR(30) NOT NULL,
    emergency_contact_relation VARCHAR(60) NOT NULL,
    pledge_date                DATE NOT NULL,
    status                     ENUM('active', 'revoked') NOT NULL DEFAULT 'active',
    notes                      VARCHAR(255) NULL,
    created_at                 TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at                 TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_organ_pledges_user (user_id),
    CONSTRAINT fk_organ_pledges_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    KEY idx_organ_pledges_status (status)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

-- Verified organization identity and staff membership for dedicated transplant workflows.
CREATE TABLE IF NOT EXISTS organizations (
    id                    INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    organization_type     ENUM('hospital', 'organ_bank') NOT NULL,
    name                  VARCHAR(150) NOT NULL,
    registration_identifier VARCHAR(80) NOT NULL,
    region                VARCHAR(80) NOT NULL,
    address               VARCHAR(200) NULL,
    status                ENUM('pending', 'needs_information', 'approved', 'rejected', 'suspended') NOT NULL DEFAULT 'pending',
    created_by            INT UNSIGNED NOT NULL,
    approved_by           INT UNSIGNED NULL,
    approved_at           DATETIME NULL,
    created_at            TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at            TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_organizations_type_registration (organization_type, registration_identifier),
    UNIQUE KEY uq_organizations_creator (created_by),
    CONSTRAINT fk_organizations_creator FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE RESTRICT,
    CONSTRAINT fk_organizations_approver FOREIGN KEY (approved_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

CREATE TABLE IF NOT EXISTS organization_memberships (
    id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    organization_id INT UNSIGNED NOT NULL,
    user_id         INT UNSIGNED NOT NULL,
    staff_role      ENUM('administrator', 'coordinator', 'clinical') NOT NULL DEFAULT 'administrator',
    status          ENUM('pending', 'active', 'revoked') NOT NULL DEFAULT 'pending',
    created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_organization_membership_user (user_id),
    KEY idx_organization_membership_org (organization_id, status),
    CONSTRAINT fk_organization_membership_org FOREIGN KEY (organization_id) REFERENCES organizations (id) ON DELETE CASCADE,
    CONSTRAINT fk_organization_membership_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

-- Hospital Organ & Tissue Match Requests
CREATE TABLE IF NOT EXISTS organ_requests (
    id                INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    recipient_id      INT UNSIGNED NOT NULL,
    organization_id   INT UNSIGNED NULL,
    submission_key    VARCHAR(80) NULL,
    hospital          VARCHAR(150) NOT NULL,
    district          VARCHAR(80) NOT NULL,
    organ_type        ENUM('corneas', 'kidneys', 'liver', 'heart', 'lungs', 'pancreas', 'tissues') NOT NULL,
    blood_type        ENUM('O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+') NOT NULL,
    urgency           ENUM('normal', 'urgent', 'critical') NOT NULL DEFAULT 'normal',
    patient_name      VARCHAR(120) NULL,
    doctor_name       VARCHAR(120) NOT NULL,
    doctor_phone      VARCHAR(30) NOT NULL,
    doctor_reg_no     VARCHAR(40) NULL,    -- Karnataka Medical Council (KMC) / NMC registration
    status            ENUM('pending', 'approved', 'matched', 'transplanted', 'rejected', 'cancelled') NOT NULL DEFAULT 'pending',
    rejection_reason  VARCHAR(255) NULL,
    notes             VARCHAR(255) NULL,
    created_at        TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_organ_requests_recipient FOREIGN KEY (recipient_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_organ_requests_org FOREIGN KEY (organization_id) REFERENCES organizations (id) ON DELETE RESTRICT,
    UNIQUE KEY uq_organ_request_submission (organization_id, submission_key),
    KEY idx_organ_requests_status (status),
    KEY idx_organ_requests_organ (organ_type, blood_type)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

CREATE TABLE IF NOT EXISTS organ_inventory (
    id                    INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    organization_id       INT UNSIGNED NOT NULL,
    inventory_reference   VARCHAR(80) NOT NULL,
    organ_type            ENUM('corneas', 'kidneys', 'liver', 'heart', 'lungs', 'pancreas', 'tissues') NOT NULL,
    availability          ENUM('available', 'withdrawn') NOT NULL DEFAULT 'available',
    verification_status   ENUM('unverified') NOT NULL DEFAULT 'unverified',
    preserved_at          DATETIME NULL,
    expires_at            DATETIME NULL,
    clinical_info         JSON NULL,
    created_by            INT UNSIGNED NOT NULL,
    created_at            TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at            TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_organ_inventory_reference (organization_id, inventory_reference),
    KEY idx_organ_inventory_available (organ_type, availability, organization_id),
    CONSTRAINT fk_organ_inventory_org FOREIGN KEY (organization_id) REFERENCES organizations (id) ON DELETE RESTRICT,
    CONSTRAINT fk_organ_inventory_creator FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE RESTRICT
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

-- Transplant centres are linked to existing blood-bank accounts; these records never come from pledges.
CREATE TABLE IF NOT EXISTS organ_transplant_centres (
    id                         INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id                    INT UNSIGNED NOT NULL,
    latitude                   DECIMAL(10,7) NULL,
    longitude                  DECIMAL(10,7) NULL,
    requested_services         JSON NOT NULL,
    organ_services             JSON NOT NULL,
    is_verified                TINYINT(1) NOT NULL DEFAULT 0,
    transplant_authorized      TINYINT(1) NOT NULL DEFAULT 0,
    retrieval_authorized       TINYINT(1) NOT NULL DEFAULT 0,
    verification_reference    VARCHAR(160) NULL,
    authorization_reference   VARCHAR(160) NULL,
    authorization_expires_on   DATE NULL,
    verified_by                INT UNSIGNED NULL,
    verified_at                DATETIME NULL,
    created_at                 TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at                 TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_organ_transplant_centres_user (user_id),
    KEY idx_organ_transplant_centres_verified (is_verified, transplant_authorized),
    CONSTRAINT fk_organ_transplant_centres_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_organ_transplant_centres_verifier FOREIGN KEY (verified_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

-- A retrieval event is recorded by authorized staff and contains no donor identity.
CREATE TABLE IF NOT EXISTS organ_retrieval_events (
    id                  INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    centre_id           INT UNSIGNED NULL,
    organ_type          ENUM('corneas', 'kidneys', 'liver', 'heart', 'lungs', 'pancreas', 'tissues') NOT NULL,
    event_reference     VARCHAR(160) NOT NULL,
    is_active           TINYINT(1) NOT NULL DEFAULT 1,
    created_by          INT UNSIGNED NULL,
    created_at          TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_organ_retrieval_events_active (is_active, organ_type),
    CONSTRAINT fk_organ_retrieval_events_centre FOREIGN KEY (centre_id) REFERENCES organ_transplant_centres (id) ON DELETE SET NULL,
    CONSTRAINT fk_organ_retrieval_events_creator FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

CREATE TABLE IF NOT EXISTS organ_matching_rule_sets (
    rule_version       VARCHAR(40) PRIMARY KEY,
    source_reference   VARCHAR(500) NOT NULL,
    definition         JSON NOT NULL,
    approval_status    ENUM('disabled', 'pending', 'approved', 'retired') NOT NULL DEFAULT 'disabled',
    effective_date     DATE NULL,
    change_history     JSON NOT NULL,
    created_at         TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

CREATE TABLE IF NOT EXISTS organ_matching_evaluations (
    id                  INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    request_id          INT UNSIGNED NULL,
    event_id            INT UNSIGNED NOT NULL,
    evaluator_id        INT UNSIGNED NULL,
    rule_version        VARCHAR(40) NOT NULL,
    result              JSON NOT NULL,
    created_at          TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_organ_matching_evaluations_request (request_id, created_at),
    CONSTRAINT fk_organ_matching_evaluations_request FOREIGN KEY (request_id) REFERENCES organ_requests (id) ON DELETE SET NULL,
    CONSTRAINT fk_organ_matching_evaluations_event FOREIGN KEY (event_id) REFERENCES organ_retrieval_events (id),
    CONSTRAINT fk_organ_matching_evaluations_user FOREIGN KEY (evaluator_id) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_organ_matching_evaluations_rule FOREIGN KEY (rule_version) REFERENCES organ_matching_rule_sets (rule_version)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

CREATE TABLE IF NOT EXISTS organ_matching_decisions (
    id                  INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    evaluation_id       INT UNSIGNED NOT NULL,
    centre_id           INT UNSIGNED NULL,
    reviewer_id         INT UNSIGNED NULL,
    decision            ENUM('accept_for_review', 'reject_for_review', 'request_information') NOT NULL,
    reason              VARCHAR(500) NOT NULL,
    created_at          TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_organ_matching_decisions_evaluation (evaluation_id, created_at),
    CONSTRAINT fk_organ_matching_decisions_evaluation FOREIGN KEY (evaluation_id) REFERENCES organ_matching_evaluations (id),
    CONSTRAINT fk_organ_matching_decisions_centre FOREIGN KEY (centre_id) REFERENCES organ_transplant_centres (id) ON DELETE SET NULL,
    CONSTRAINT fk_organ_matching_decisions_reviewer FOREIGN KEY (reviewer_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

CREATE TABLE IF NOT EXISTS organ_route_cache (
    origin_centre_id      INT UNSIGNED NOT NULL,
    destination_centre_id INT UNSIGNED NOT NULL,
    provider              VARCHAR(40) NOT NULL,
    distance_meters       INT UNSIGNED NOT NULL,
    duration_seconds      INT UNSIGNED NOT NULL,
    geometry              JSON NULL,
    calculated_at         DATETIME NOT NULL,
    PRIMARY KEY (origin_centre_id, destination_centre_id, provider),
    CONSTRAINT fk_organ_route_cache_origin FOREIGN KEY (origin_centre_id) REFERENCES organ_transplant_centres (id) ON DELETE CASCADE,
    CONSTRAINT fk_organ_route_cache_destination FOREIGN KEY (destination_centre_id) REFERENCES organ_transplant_centres (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

-- Authorized organ transports tracking road routing, transit milestones and status history
CREATE TABLE IF NOT EXISTS organ_transports (
    id                    INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    request_id            INT UNSIGNED NOT NULL,
    origin_centre_id      INT UNSIGNED NOT NULL,
    destination_centre_id INT UNSIGNED NOT NULL,
    authorized_by         INT UNSIGNED NOT NULL,
    authorized_at         DATETIME NOT NULL,
    status                ENUM('authorized', 'in_transit', 'delivered', 'cancelled') NOT NULL DEFAULT 'authorized',
    status_history        JSON NOT NULL,
    notes                 VARCHAR(500) NULL,
    created_at            TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at            TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY idx_organ_transports_request (request_id),
    KEY idx_organ_transports_status (status),
    CONSTRAINT fk_organ_transports_request FOREIGN KEY (request_id) REFERENCES organ_requests (id) ON DELETE CASCADE,
    CONSTRAINT fk_organ_transports_origin FOREIGN KEY (origin_centre_id) REFERENCES organ_transplant_centres (id) ON DELETE RESTRICT,
    CONSTRAINT fk_organ_transports_dest FOREIGN KEY (destination_centre_id) REFERENCES organ_transplant_centres (id) ON DELETE RESTRICT,
    CONSTRAINT fk_organ_transports_authorizer FOREIGN KEY (authorized_by) REFERENCES users (id) ON DELETE RESTRICT
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

SET FOREIGN_KEY_CHECKS = 1;

