import bcrypt from 'bcryptjs';
import { pool, query, withTransaction } from '../db.js';
import { demoCredential, recordDemoCredential } from '../utils/development.js';

const credential = demoCredential();

export async function seedOrganLogisticsData(customQuery = query, customWithTx = withTransaction) {
    const [admin] = await customQuery("SELECT id FROM users WHERE role = 'admin' AND status = 'approved' ORDER BY id LIMIT 1");
    if (!admin) throw new Error('Create an approved manager account before seeding organ logistics demos.');

    const passwordHash = await bcrypt.hash(credential, 10);

    // Ensure clinical assessment extension tables exist
    await customQuery(`
        CREATE TABLE IF NOT EXISTS organ_donor_clinical_assessments (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            event_id INT UNSIGNED NOT NULL,
            donor_hospital_id INT UNSIGNED NULL,
            donor_type ENUM('DBD', 'DCD', 'LIVING') NOT NULL DEFAULT 'DBD',
            chronological_age DECIMAL(4,1) NOT NULL,
            biological_sex ENUM('MALE', 'FEMALE', 'OTHER', 'UNKNOWN') NOT NULL,
            blood_type ENUM('O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+') NOT NULL,
            graft_assessment_verified TINYINT(1) NOT NULL DEFAULT 0,
            graft_inspection_notes TEXT NULL,
            assessment_status ENUM('PRELIMINARY', 'VERIFIED', 'SUPERSEDED') NOT NULL DEFAULT 'PRELIMINARY',
            verified_by_user_id INT UNSIGNED NULL,
            verified_at DATETIME NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            CONSTRAINT uq_donor_assessment_event UNIQUE (event_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await customQuery(`
        CREATE TABLE IF NOT EXISTS organ_recipient_clinical_assessments (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            request_id INT UNSIGNED NOT NULL,
            sequence_number INT UNSIGNED NOT NULL DEFAULT 1,
            is_current_active TINYINT(1) NOT NULL DEFAULT 1,
            blood_type ENUM('O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+') NOT NULL,
            dialysis_history_confirmed TINYINT(1) NOT NULL DEFAULT 0,
            dialysis_first_date DATE NULL,
            severity_variables_verified TINYINT(1) NOT NULL DEFAULT 0,
            crossmatch_verified TINYINT(1) NOT NULL DEFAULT 0,
            assessment_status ENUM('PRELIMINARY', 'VERIFIED', 'SUPERSEDED') NOT NULL DEFAULT 'PRELIMINARY',
            assessed_by_clinician_id INT UNSIGNED NOT NULL,
            verified_by_user_id INT UNSIGNED NULL,
            verified_at DATETIME NULL,
            effective_from DATETIME NOT NULL,
            expires_at DATETIME NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            CONSTRAINT uq_recipient_request_seq UNIQUE (request_id, sequence_number)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await customQuery(`
        CREATE TABLE IF NOT EXISTS organ_clinical_lab_results (
            id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            donor_assessment_id INT UNSIGNED NULL,
            recipient_assessment_id INT UNSIGNED NULL,
            test_panel ENUM('BIOCHEMISTRY', 'HEMATOLOGY', 'IMMUNOLOGY', 'SEROLOGY', 'HISTOPATHOLOGY') NOT NULL,
            test_code_loinc VARCHAR(16) NULL,
            test_canonical_name VARCHAR(64) NOT NULL,
            numeric_value DECIMAL(10,3) NULL,
            text_value VARCHAR(128) NULL,
            unit_of_measure VARCHAR(32) NULL,
            reference_range_low DECIMAL(10,3) NULL,
            reference_range_high DECIMAL(10,3) NULL,
            sampled_at DATETIME NOT NULL,
            reported_at DATETIME NULL,
            performing_facility VARCHAR(128) NOT NULL,
            verification_status ENUM('PRELIMINARY', 'VERIFIED', 'CORRECTED') NOT NULL DEFAULT 'PRELIMINARY',
            verified_by_pathologist VARCHAR(64) NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // 1. Transplant centres across NOTTO tiers
    const hospitalConfigs = [
        {
            key: 'host',
            name: 'Demo Bengaluru Retrieval Hospital',
            email: 'retrieval-hospital@demo.local',
            latitude: 12.9716, longitude: 77.5946,
            region: 'Bengaluru',
            retrieval: true, services: ['kidneys', 'liver', 'heart'],
        },
        {
            key: 'city',
            name: 'Demo Bengaluru Transplant Centre North',
            email: 'transplant-north@demo.local',
            latitude: 13.0358, longitude: 77.5970,
            region: 'Bengaluru',
            retrieval: false, services: ['kidneys', 'liver', 'heart'],
        },
        {
            key: 'state',
            name: 'Demo Mysuru Transplant Institute',
            email: 'transplant-mysuru@demo.local',
            latitude: 12.2958, longitude: 76.6394,
            region: 'Mysuru',
            retrieval: false, services: ['kidneys', 'liver'],
        },
        {
            key: 'regional',
            name: 'Demo Chennai Regional Transplant Centre',
            email: 'transplant-chennai@demo.local',
            latitude: 13.0827, longitude: 80.2707,
            region: 'Chennai',
            retrieval: false, services: ['kidneys', 'liver'],
        },
        {
            key: 'national',
            name: 'Demo Delhi Apex Transplant Centre',
            email: 'transplant-delhi@demo.local',
            latitude: 28.6139, longitude: 77.2090,
            region: 'Delhi',
            retrieval: false, services: ['kidneys', 'liver', 'heart'],
        },
    ];

    const hospitalIds = {};
    const centreIds = {};

    for (const h of hospitalConfigs) {
        let [acc] = await customQuery('SELECT id FROM users WHERE email = ?', [h.email]);
        if (!acc) {
            const res = await customQuery(
                `INSERT INTO users (role, status, name, email, password_hash, region, address, verified)
                 VALUES ('bloodbank', 'approved', ?, ?, ?, ?, 'Fictional demo transplant facility', 1)`,
                [h.name, h.email, passwordHash, h.region]
            );
            acc = { id: res.insertId };
            await recordDemoCredential(h.email, credential);
        }
        hospitalIds[h.key] = acc.id;

        await customQuery(
            `INSERT INTO organ_transplant_centres
             (user_id, latitude, longitude, requested_services, organ_services, is_verified,
              transplant_authorized, retrieval_authorized, verification_reference, authorization_reference,
              authorization_expires_on, verified_by, verified_at)
             VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, DATE_ADD(CURRENT_DATE(), INTERVAL 1 YEAR), ?, UTC_TIMESTAMP())
             ON DUPLICATE KEY UPDATE latitude = VALUES(latitude), longitude = VALUES(longitude),
              requested_services = VALUES(requested_services), organ_services = VALUES(organ_services),
              is_verified = 1, transplant_authorized = VALUES(transplant_authorized),
              retrieval_authorized = VALUES(retrieval_authorized), verification_reference = VALUES(verification_reference),
              authorization_reference = VALUES(authorization_reference), authorization_expires_on = VALUES(authorization_expires_on),
              verified_by = VALUES(verified_by), verified_at = VALUES(verified_at)`,
            [acc.id, h.latitude, h.longitude, JSON.stringify(h.services), JSON.stringify(h.services),
                h.services.length > 0, h.retrieval, `DEMO-VERIFY-${h.key}`, `DEMO-AUTH-${h.key}`, admin.id]
        );
        const [cRow] = await customQuery('SELECT id FROM organ_transplant_centres WHERE user_id = ?', [acc.id]);
        centreIds[h.key] = cRow.id;
    }

    // 2. Active Donor Retrieval Events
    // Event 1: Kidney Deceased Donor (Blood A+, Age 34, DBD)
    let [kidneyEvent] = await customQuery("SELECT id FROM organ_retrieval_events WHERE event_reference = 'DEMO-KIDNEY-RETRIEVAL-001'");
    if (kidneyEvent) {
        await customQuery('UPDATE organ_retrieval_events SET centre_id = ?, is_active = 1 WHERE id = ?', [centreIds.host, kidneyEvent.id]);
    } else {
        const res = await customQuery(
            `INSERT INTO organ_retrieval_events (centre_id, organ_type, event_reference, is_active, created_by)
             VALUES (?, 'kidneys', 'DEMO-KIDNEY-RETRIEVAL-001', 1, ?)`,
            [centreIds.host, admin.id]
        );
        kidneyEvent = { id: res.insertId };
    }

    // Insert or update Verified Donor Assessment for Kidney Event
    await customQuery(
        `INSERT INTO organ_donor_clinical_assessments
         (event_id, donor_hospital_id, donor_type, chronological_age, biological_sex, blood_type,
          graft_assessment_verified, graft_inspection_notes, assessment_status, verified_by_user_id, verified_at)
         VALUES (?, ?, 'DBD', 34.0, 'MALE', 'A+', 1, 'Bilateral kidneys macroscopic appearance normal. Excellent perfusion.', 'VERIFIED', ?, NOW())
         ON DUPLICATE KEY UPDATE blood_type = 'A+', chronological_age = 34.0, assessment_status = 'VERIFIED', graft_assessment_verified = 1`,
        [kidneyEvent.id, centreIds.host, admin.id]
    );

    const [donorAssessment] = await customQuery('SELECT id FROM organ_donor_clinical_assessments WHERE event_id = ?', [kidneyEvent.id]);
    await customQuery('DELETE FROM organ_clinical_lab_results WHERE donor_assessment_id = ?', [donorAssessment.id]);
    await customQuery(
        `INSERT INTO organ_clinical_lab_results
         (donor_assessment_id, test_panel, test_canonical_name, numeric_value, text_value, unit_of_measure, sampled_at, performing_facility, verification_status)
         VALUES
         (?, 'IMMUNOLOGY', 'HLA_TYPING', NULL, 'A*02, A*24; B*07, B*44; DR*04, DR*15', NULL, NOW(), 'Demo Central Lab', 'VERIFIED'),
         (?, 'BIOCHEMISTRY', 'SERUM_CREATININE', 0.95, '0.95', 'mg/dL', NOW(), 'Demo Central Lab', 'VERIFIED'),
         (?, 'BIOCHEMISTRY', 'DONOR_WEIGHT', 72.0, '72', 'kg', NOW(), 'Demo Central Lab', 'VERIFIED')`,
        [donorAssessment.id, donorAssessment.id, donorAssessment.id]
    );

    // Event 2: Liver Deceased Donor (Blood O+, Age 28, DBD)
    let [liverEvent] = await customQuery("SELECT id FROM organ_retrieval_events WHERE event_reference = 'DEMO-LIVER-RETRIEVAL-001'");
    if (liverEvent) {
        await customQuery('UPDATE organ_retrieval_events SET centre_id = ?, is_active = 1 WHERE id = ?', [centreIds.host, liverEvent.id]);
    } else {
        const res = await customQuery(
            `INSERT INTO organ_retrieval_events (centre_id, organ_type, event_reference, is_active, created_by)
             VALUES (?, 'liver', 'DEMO-LIVER-RETRIEVAL-001', 1, ?)`,
            [centreIds.host, admin.id]
        );
        liverEvent = { id: res.insertId };
    }

    await customQuery(
        `INSERT INTO organ_donor_clinical_assessments
         (event_id, donor_hospital_id, donor_type, chronological_age, biological_sex, blood_type,
          graft_assessment_verified, graft_inspection_notes, assessment_status, verified_by_user_id, verified_at)
         VALUES (?, ?, 'DBD', 28.0, 'FEMALE', 'O+', 1, 'Whole liver graft with intact vasculature. No macrosteatosis.', 'VERIFIED', ?, NOW())
         ON DUPLICATE KEY UPDATE blood_type = 'O+', chronological_age = 28.0, assessment_status = 'VERIFIED', graft_assessment_verified = 1`,
        [liverEvent.id, centreIds.host, admin.id]
    );

    const [liverDonorAssessment] = await customQuery('SELECT id FROM organ_donor_clinical_assessments WHERE event_id = ?', [liverEvent.id]);
    await customQuery('DELETE FROM organ_clinical_lab_results WHERE donor_assessment_id = ?', [liverDonorAssessment.id]);
    await customQuery(
        `INSERT INTO organ_clinical_lab_results
         (donor_assessment_id, test_panel, test_canonical_name, numeric_value, text_value, unit_of_measure, sampled_at, performing_facility, verification_status)
         VALUES
         (?, 'BIOCHEMISTRY', 'DONOR_WEIGHT', 65.0, '65', 'kg', NOW(), 'Demo Central Lab', 'VERIFIED'),
         (?, 'BIOCHEMISTRY', 'GRAFT_WEIGHT', 1400.0, '1400', 'g', NOW(), 'Demo Central Lab', 'VERIFIED')`,
        [liverDonorAssessment.id, liverDonorAssessment.id]
    );

    // 3. Active Waiting Recipients across NOTTO tiers and exclusion gates
    const recipientProfiles = [
        {
            key: 'tier1_pediatric',
            name: 'Demo Tier 1 Host Pediatric Patient',
            email: 'recip.tier1.pediatric@demo.local',
            dob: '2010-06-15', // Age 16 (Pediatric priority +15 pts)
            blood: 'A+',
            region: 'Bengaluru',
            hospital: 'Demo Bengaluru Retrieval Hospital', // Tier 1 Match!
            organ: 'kidneys',
            urgency: 'urgent',
            status: 'pending',
            waitDays: 180,
            hla: 'A*02, A*03; B*07, B*08; DR*04, DR*07',
            crossmatch: 'Negative',
            dialysis: 1,
            dialysisYears: 1.5,
            creatinine: 6.8,
            weightKg: 52,
        },
        {
            key: 'tier2_city',
            name: 'Demo Tier 2 City Metro Patient',
            email: 'recip.tier2.city@demo.local',
            dob: '1984-04-10', // Age 42
            blood: 'A+',
            region: 'Bengaluru',
            hospital: 'Demo Bengaluru Transplant Centre North', // Tier 2 City Match!
            organ: 'kidneys',
            urgency: 'urgent',
            status: 'pending',
            waitDays: 360,
            hla: 'A*02, A*24; B*07, B*44; DR*04, DR*15', // 0-Mismatch!
            crossmatch: 'Negative',
            dialysis: 1,
            dialysisYears: 3.0,
            creatinine: 7.4,
            weightKg: 68,
        },
        {
            key: 'tier3_state',
            name: 'Demo Tier 3 State SOTTO Patient',
            email: 'recip.tier3.state@demo.local',
            dob: '1978-08-22', // Age 48
            blood: 'AB+', // Compatible with Donor A+
            region: 'Mysuru',
            hospital: 'Demo Mysuru Transplant Institute', // Tier 3 State Match!
            organ: 'kidneys',
            urgency: 'urgent',
            status: 'pending',
            waitDays: 240,
            hla: 'A*01, A*02; B*08, B*44; DR*03, DR*04',
            crossmatch: 'Negative',
            dialysis: 1,
            dialysisYears: 2.0,
            creatinine: 5.9,
            weightKg: 70,
        },
        {
            key: 'tier4_regional',
            name: 'Demo Tier 4 Regional ROTTO Patient',
            email: 'recip.tier4.regional@demo.local',
            dob: '1990-11-05', // Age 36
            blood: 'A+',
            region: 'Chennai',
            hospital: 'Demo Chennai Regional Transplant Centre', // Tier 4 Regional Match!
            organ: 'kidneys',
            urgency: 'normal',
            status: 'pending',
            waitDays: 150,
            hla: 'A*02, A*11; B*07, B*35; DR*04, DR*11',
            crossmatch: 'Negative',
            dialysis: 0,
            dialysisYears: 0.5,
            creatinine: 4.8,
            weightKg: 65,
        },
        {
            key: 'tier5_national',
            name: 'Demo Tier 5 National NOTTO Patient',
            email: 'recip.tier5.national@demo.local',
            dob: '1982-02-18', // Age 44
            blood: 'A+',
            region: 'Delhi',
            hospital: 'Demo Delhi Apex Transplant Centre', // Tier 5 National Match!
            organ: 'kidneys',
            urgency: 'normal',
            status: 'pending',
            waitDays: 90,
            hla: 'A*03, A*24; B*44, B*51; DR*07, DR*15',
            crossmatch: 'Negative',
            dialysis: 1,
            dialysisYears: 1.0,
            creatinine: 5.2,
            weightKg: 74,
        },
        {
            key: 'excluded_abo',
            name: 'Demo Excluded ABO Incompatible Patient',
            email: 'recip.excluded.abo@demo.local',
            dob: '1988-06-14',
            blood: 'B+', // Incompatible with Donor A+!
            region: 'Bengaluru',
            hospital: 'Demo Bengaluru Transplant Centre North',
            organ: 'kidneys',
            urgency: 'urgent',
            status: 'pending',
            waitDays: 120,
            hla: 'A*01, A*03; B*08, B*35; DR*01, DR*03',
            crossmatch: 'Negative',
            dialysis: 1,
            dialysisYears: 1.0,
            creatinine: 6.0,
            weightKg: 66,
        },
        {
            key: 'excluded_abo_o',
            name: 'Demo Excluded O+ Patient (Incompatible with Donor A+)',
            email: 'recip.excluded.o@demo.local',
            dob: '1995-03-20',
            blood: 'O+', // Incompatible with Donor A+! (O recipients can only receive from O donors)
            region: 'Bengaluru',
            hospital: 'Demo Bengaluru Retrieval Hospital',
            organ: 'kidneys',
            urgency: 'urgent',
            status: 'pending',
            waitDays: 250,
            hla: 'A*02, A*24; B*07, B*44; DR*04, DR*15',
            crossmatch: 'Negative',
            dialysis: 1,
            dialysisYears: 2.0,
            creatinine: 7.0,
            weightKg: 65,
        },
        {
            key: 'excluded_crossmatch',
            name: 'Demo Excluded Positive Crossmatch Patient',
            email: 'recip.excluded.xm@demo.local',
            dob: '1994-09-30',
            blood: 'A+',
            region: 'Bengaluru',
            hospital: 'Demo Bengaluru Retrieval Hospital',
            organ: 'kidneys',
            urgency: 'urgent',
            status: 'pending',
            waitDays: 200,
            hla: 'A*02, A*03; B*07, B*44; DR*04, DR*15',
            crossmatch: 'Positive', // Triggers POSITIVE_CROSSMATCH gate!
            dialysis: 1,
            dialysisYears: 2.5,
            creatinine: 8.1,
            weightKg: 64,
        },
        {
            key: 'liver_urgent',
            name: 'Demo Urgent Liver Patient (High MELD-Na)',
            email: 'recip.liver.urgent@demo.local',
            dob: '1976-12-08',
            blood: 'O+',
            region: 'Bengaluru',
            hospital: 'Demo Bengaluru Retrieval Hospital',
            organ: 'liver',
            urgency: 'critical',
            status: 'pending',
            waitDays: 210,
            crossmatch: 'Negative',
            weightKg: 65,
            bilirubin: 4.8,
            inr: 2.4,
            creatinine: 2.6,
            sodium: 129,
        },
    ];

    for (const r of recipientProfiles) {
        let [u] = await customQuery('SELECT id FROM users WHERE email = ?', [r.email]);
        if (!u) {
            const res = await customQuery(
                `INSERT INTO users (role, status, name, email, password_hash, blood_type, date_of_birth, region, address, verified)
                 VALUES ('recipient', 'approved', ?, ?, ?, ?, ?, ?, 'Fictional demo recipient', 1)`,
                [r.name, r.email, passwordHash, r.blood, r.dob, r.region]
            );
            u = { id: res.insertId };
            await recordDemoCredential(r.email, credential);
        }

        // Insert or update organ request with adjusted created_at for waiting time
        const [existingReq] = await customQuery(
            'SELECT id FROM organ_requests WHERE recipient_id = ? AND organ_type = ? LIMIT 1',
            [u.id, r.organ]
        );

        let reqId;
        if (existingReq) {
            reqId = existingReq.id;
            await customQuery(
                `UPDATE organ_requests SET hospital = ?, district = ?, blood_type = ?, urgency = ?, status = ?,
                 patient_name = ?, created_at = DATE_SUB(NOW(), INTERVAL ? DAY) WHERE id = ?`,
                [r.hospital, r.region, r.blood, r.urgency, r.status, r.name, r.waitDays, reqId]
            );
        } else {
            const res = await customQuery(
                `INSERT INTO organ_requests
                 (recipient_id, hospital, district, organ_type, blood_type, urgency, patient_name,
                  doctor_name, doctor_phone, doctor_reg_no, status, notes, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, 'Dr Demo Specialist', '08012345678', 'DEMO-REG-999', ?, 'Fictional organ waitlist candidate', DATE_SUB(NOW(), INTERVAL ? DAY))`,
                [u.id, r.hospital, r.region, r.organ, r.blood, r.urgency, r.name, r.status, r.waitDays]
            );
            reqId = res.insertId;
        }

        // Insert / Update Recipient Clinical Assessment
        const [existingAssessment] = await customQuery(
            'SELECT id FROM organ_recipient_clinical_assessments WHERE request_id = ? AND is_current_active = 1',
            [reqId]
        );

        let assessmentId;
        if (existingAssessment) {
            assessmentId = existingAssessment.id;
            await customQuery(
                `UPDATE organ_recipient_clinical_assessments
                 SET blood_type = ?, dialysis_history_confirmed = ?, crossmatch_verified = ?, assessment_status = 'VERIFIED'
                 WHERE id = ?`,
                [r.blood, r.dialysis ?? 0, r.crossmatch === 'Negative' ? 1 : 0, assessmentId]
            );
        } else {
            const res = await customQuery(
                `INSERT INTO organ_recipient_clinical_assessments
                 (request_id, sequence_number, is_current_active, blood_type, dialysis_history_confirmed,
                  crossmatch_verified, severity_variables_verified, assessment_status, assessed_by_clinician_id,
                  verified_by_user_id, verified_at, effective_from)
                 VALUES (?, 1, 1, ?, ?, ?, 1, 'VERIFIED', ?, ?, NOW(), NOW())`,
                [reqId, r.blood, r.dialysis ?? 0, r.crossmatch === 'Negative' ? 1 : 0, admin.id, admin.id]
            );
            assessmentId = res.insertId;
        }

        // Insert / replace verified lab results
        await customQuery('DELETE FROM organ_clinical_lab_results WHERE recipient_assessment_id = ?', [assessmentId]);

        const labRows = [
            [assessmentId, 'BIOCHEMISTRY', 'WEIGHT', r.weightKg ?? 70, String(r.weightKg ?? 70), 'kg'],
            [assessmentId, 'IMMUNOLOGY', 'CROSSMATCH', null, r.crossmatch, 'result'],
        ];

        if (r.hla) {
            labRows.push([assessmentId, 'IMMUNOLOGY', 'HLA_TYPING', null, r.hla, 'typing']);
        }
        if (r.creatinine) {
            labRows.push([assessmentId, 'BIOCHEMISTRY', 'SERUM_CREATININE', r.creatinine, String(r.creatinine), 'mg/dL']);
        }
        if (r.bilirubin) {
            labRows.push([assessmentId, 'BIOCHEMISTRY', 'SERUM_BILIRUBIN', r.bilirubin, String(r.bilirubin), 'mg/dL']);
        }
        if (r.inr) {
            labRows.push([assessmentId, 'BIOCHEMISTRY', 'INR', r.inr, String(r.inr), 'ratio']);
        }
        if (r.sodium) {
            labRows.push([assessmentId, 'BIOCHEMISTRY', 'SERUM_SODIUM', r.sodium, String(r.sodium), 'mEq/L']);
        }

        for (const [aId, panel, name, numVal, txtVal, unit] of labRows) {
            await customQuery(
                `INSERT INTO organ_clinical_lab_results
                 (recipient_assessment_id, test_panel, test_canonical_name, numeric_value, text_value, unit_of_measure,
                  sampled_at, performing_facility, verification_status)
                 VALUES (?, ?, ?, ?, ?, ?, NOW(), 'Demo Central Pathology', 'VERIFIED')`,
                [aId, panel, name, numVal, txtVal, unit]
            );
        }
    }

    return {
        centres: Object.keys(hospitalIds).length,
        events: 2,
        recipients: recipientProfiles.length,
        kidneyEventId: kidneyEvent.id,
        liverEventId: liverEvent.id,
    };
}

if (process.argv[1]?.endsWith('seed-organ-logistics.js')) {
    try {
        const result = await seedOrganLogisticsData();
        console.log(`Organ logistics & clinical waitlist demo seeded successfully: ${result.centres} centres, ${result.events} events, ${result.recipients} waitlist candidates.`);
        console.log('Kidney Event ID:', result.kidneyEventId);
        console.log('Liver Event ID:', result.liverEventId);
    } catch (err) {
        console.error(`Seeding failed: ${err.message}`);
        process.exitCode = 1;
    } finally {
        await pool.end();
    }
}
