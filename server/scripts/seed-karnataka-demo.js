import { readFile } from 'node:fs/promises';
import mysql from 'mysql2/promise';
import bcrypt from 'bcryptjs';
import { config } from '../config.js';
import { addDays, BLOOD_TYPES, expiryDate, today } from '../utils/rules.js';
import { selectAppealTargets } from '../utils/appeals.js';
import { demoCredential, recordDemoCredential } from '../utils/development.js';

// This seeder is intentionally pinned to one new, isolated database. Never make this configurable.
const TARGET = 'obbs_demo';
const DATASET_KEY = 'karnataka-platform-demo-v1';
const MARKER_TABLE = 'demo_seed_metadata';
const SUMMARY = {
    users: 20, blood_stock_rows: 24, blood_units: 55, opening_bags: 51, donation_bags: 2, available_bags: 49,
    issued_bags: 4, transferred_bags: 2, expired_bags: 1, discarded_bags: 1,
    appointments: 7, donations: 2, deferrals: 1, blood_requests: 6, inter_bank_requests: 3,
    campaigns: 3, donor_appeals: 2, appeal_recipients: 2, notifications: 12, audit_log: 72, demo_seed_metadata: 1,
    organ_pledges: 4, organ_requests: 3, organ_transplant_centres: 3,
    organ_retrieval_events: 0, organ_matching_evaluations: 0, organ_route_cache: 0, organ_transports: 0,
};

const banks = [
    { key: 'bank_bengaluru', name: 'DEMO — Bengaluru Blood Centre', email: 'bank.bengaluru@demo.local', status: 'approved', district: 'Bengaluru Urban', stock: [2, 6, 1, 4, 2, 5, 1, 2] },
    { key: 'bank_mysuru', name: 'DEMO — Mysuru Blood Centre', email: 'bank.mysuru@demo.local', status: 'approved', district: 'Mysuru', stock: [1, 4, 0, 3, 1, 2, 0, 1] },
    { key: 'bank_dharwad', name: 'DEMO — Hubballi-Dharwad Blood Centre', email: 'bank.dharwad@demo.local', status: 'approved', district: 'Dharwad', stock: [2, 5, 2, 2, 0, 3, 1, 1] },
    { key: 'bank_pending', name: 'DEMO — Pending Vijayanagara Blood Centre', email: 'bank.pending@demo.local', status: 'pending', district: 'Vijayanagara' },
    { key: 'bank_rejected', name: 'DEMO — Rejected Udupi Blood Centre', email: 'bank.rejected@demo.local', status: 'rejected', district: 'Udupi' },
];

const donors = [
    { key: 'donor_o_neg', type: 'O-', district: 'Bengaluru Urban' },
    { key: 'donor_o_pos', type: 'O+', district: 'Mysuru' },
    { key: 'donor_o_pos_2', type: 'O+', district: 'Dharwad' },
    { key: 'donor_a_neg', type: 'A-', district: 'Ballari' },
    { key: 'donor_a_pos', type: 'A+', district: 'Bengaluru Urban' },
    { key: 'donor_b_neg', type: 'B-', district: 'Belagavi' },
    { key: 'donor_b_pos', type: 'B+', district: 'Mysuru' },
    { key: 'donor_ab_neg', type: 'AB-', district: 'Shivamogga' },
    { key: 'donor_ab_pos', type: 'AB+', district: 'Kalaburagi' },
];

const recipients = [
    { key: 'recipient_one', type: 'O+', district: 'Bengaluru Urban' },
    { key: 'recipient_two', type: 'A+', district: 'Mysuru' },
    { key: 'recipient_three', type: 'B+', district: 'Dharwad' },
    { key: 'recipient_four', type: 'AB-', district: 'Udupi' },
];

const plannedUsers = [
    { key: 'manager', role: 'admin', status: 'approved', name: 'DEMO — Karnataka Manager', email: 'manager@demo.local', district: 'Karnataka' },
    ...banks.map((b) => ({ ...b, role: 'bloodbank', name: b.name, district: b.district })),
    ...donors.map((d, i) => ({ ...d, role: 'donor', status: 'approved', bloodType: d.type, name: `DEMO — Donor ${String(i + 1).padStart(2, '0')}`, email: `${d.key.replaceAll('_', '.')}@demo.local` })),
    ...recipients.map((r, i) => ({ ...r, role: 'recipient', status: 'approved', bloodType: r.type, name: `DEMO — Recipient ${String(i + 1).padStart(2, '0')}`, email: `${r.key.replaceAll('_', '.')}@demo.local` })),
    { key: 'organ_recipient', role: 'recipient', status: 'approved', name: 'DEMO — Organ Recipient', email: 'organ-recipient@demo.local', bloodType: 'O+', district: 'Bengaluru Urban' },
];

const plannedTables = ['users', 'appointments', 'donations', 'blood_stock', 'blood_units', 'blood_requests',
    'inter_bank_requests', 'campaigns', 'donor_appeals', 'appeal_recipients', 'notifications', 'audit_log',
    'deferrals', 'organ_pledges', 'organ_requests', 'organ_transplant_centres', 'organ_retrieval_events',
    'organ_matching_rule_sets', 'organ_matching_evaluations', 'organ_matching_decisions', 'organ_route_cache', 'organ_transports'];

function argsOf(argv) {
    const args = { target: null, apply: false };
    for (let i = 0; i < argv.length; i += 1) {
        if (argv[i] === '--target') args.target = argv[++i];
        else if (argv[i] === '--apply') args.apply = true;
        else if (argv[i] === '--dry-run') args.apply = false;
        else throw new Error(`Unknown argument: ${argv[i]}`);
    }
    if (args.target !== TARGET) throw new Error(`Pass --target ${TARGET}; no other database target is allowed.`);
    if (config.db.database === TARGET || TARGET === 'obbs') throw new Error('Configured database conflicts with the isolated demo target.');
    return args;
}

async function markerExists(admin) {
    const [rows] = await admin.query('SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?', [TARGET, MARKER_TABLE]);
    return rows.length > 0;
}

async function getCounts(db) {
    const counts = {};
    for (const table of [...plannedTables, MARKER_TABLE]) {
        const [[row]] = await db.query(`SELECT COUNT(*) AS count FROM \`${table}\``);
        counts[table] = Number(row.count);
    }
    return counts;
}

async function verify(db) {
    const [[marker]] = await db.query(`SELECT dataset_key, schema_version FROM ${MARKER_TABLE} WHERE dataset_key = ?`, [DATASET_KEY]);
    if (!marker) throw new Error('The demo database marker is missing or belongs to another dataset.');
    const [[stockMismatch]] = await db.query(
        `SELECT COUNT(*) AS count FROM blood_stock s
         LEFT JOIN (SELECT blood_bank_id, blood_type, COUNT(*) AS units FROM blood_units
                    WHERE status = 'available' AND expiry_date >= CURRENT_DATE() GROUP BY blood_bank_id, blood_type) u
           ON u.blood_bank_id = s.blood_bank_id AND u.blood_type = s.blood_type
         WHERE s.units <> COALESCE(u.units, 0)`);
    const [[completedMismatch]] = await db.query(
        `SELECT COUNT(*) AS count FROM appointments a LEFT JOIN donations d ON d.appointment_id = a.id
         WHERE (a.status = 'completed' AND d.id IS NULL) OR (a.status <> 'completed' AND d.id IS NOT NULL)`);
    const [[orphans]] = await db.query(
        `SELECT
          (SELECT COUNT(*) FROM appointments a LEFT JOIN users u ON u.id=a.donor_id LEFT JOIN users b ON b.id=a.blood_bank_id WHERE u.id IS NULL OR b.id IS NULL) +
          (SELECT COUNT(*) FROM donations d LEFT JOIN appointments a ON a.id=d.appointment_id WHERE a.id IS NULL) +
          (SELECT COUNT(*) FROM blood_units u LEFT JOIN users b ON b.id=u.blood_bank_id WHERE b.id IS NULL) AS count`);
    const [[unsafeOrgan]] = await db.query(
        `SELECT
          (SELECT COUNT(*) FROM organ_matching_rule_sets WHERE approval_status = 'approved') +
          (SELECT COUNT(*) FROM organ_matching_evaluations) + (SELECT COUNT(*) FROM organ_retrieval_events) +
          (SELECT COUNT(*) FROM organ_route_cache) + (SELECT COUNT(*) FROM organ_transports) AS count`);
    const [abPlusDonors] = await db.query(
        `SELECT u.id, u.date_of_birth,
                (SELECT MAX(d.donation_date) FROM donations d WHERE d.donor_id = u.id) AS last_donation,
                EXISTS(SELECT 1 FROM deferrals df WHERE df.donor_id = u.id AND (df.deferred_until IS NULL OR df.deferred_until > CURRENT_DATE())) AS deferred,
                EXISTS(SELECT 1 FROM appointments a WHERE a.donor_id = u.id AND a.status IN ('pending', 'approved')) AS has_open
         FROM users u WHERE u.email = 'donor.ab.pos@demo.local' AND u.role = 'donor' AND u.status = 'approved' AND u.blood_type = 'AB+'`);
    const noEligibleAppealTargets = selectAppealTargets(
        abPlusDonors.map((donor) => ({ ...donor, deferred: Boolean(donor.deferred), has_open: Boolean(donor.has_open) })), today());
    const [[noTargetSideEffects]] = await db.query(
        `SELECT
          (SELECT COUNT(*) FROM donor_appeals WHERE blood_type = 'AB+') +
          (SELECT COUNT(*) FROM notifications n JOIN users u ON u.id = n.recipient_id WHERE u.email = 'donor.ab.pos@demo.local' AND n.category = 'appeal') AS count`);
    const counts = await getCounts(db);
    if (stockMismatch.count || completedMismatch.count || orphans.count || unsafeOrgan.count || abPlusDonors.length !== 1 || noEligibleAppealTargets.length || noTargetSideEffects.count) {
        throw new Error(`Demo verification failed (stock mismatches=${stockMismatch.count}, completed appointment mismatches=${completedMismatch.count}, orphan references=${orphans.count}, clinical/logistics rows=${unsafeOrgan.count}, no-target appeal eligible=${noEligibleAppealTargets.length}, no-target appeal side effects=${noTargetSideEffects.count}).`);
    }
    return { counts, stock_mismatches: Number(stockMismatch.count), completed_appointment_mismatches: Number(completedMismatch.count), orphan_references: Number(orphans.count), approved_rules_evaluations_or_logistics: Number(unsafeOrgan.count), no_target_appeal_eligible_donors: noEligibleAppealTargets.length, no_target_appeal_side_effects: Number(noTargetSideEffects.count) };
}

async function seed(db) {
    const credential = demoCredential();
    const passwordHash = await bcrypt.hash(credential, 10);
    const ids = {};
    const day = today();
    const healthyAnswers = { feeling_well: true, weight_ok: true, recent_illness: false, medication: false, pregnancy: false, procedure: false };
    const passingScreen = { weight_kg: 65, hemoglobin_g_dl: 13.8, bp_systolic: 120, bp_diastolic: 80, pulse_bpm: 72, temperature_c: 36.7 };
    const demoReason = 'DEMO ONLY — fictional scenario; no real patient, donation, transfer or delivery.';
    const auditEntries = [];

    for (let i = 0; i < plannedUsers.length; i += 1) {
        const user = plannedUsers[i];
        const birth = user.role === 'donor' ? addDays(day, -(25 + i) * 365) : null;
        const [result] = await db.query(
            `INSERT INTO users (role, status, name, email, password_hash, blood_type, date_of_birth, region, address, verified, email_notifications)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`,
            [user.role, user.status, user.name, user.email, passwordHash, user.bloodType ?? null, birth, user.district, 'FICTIONAL DEMO PROFILE — not a real person or facility']);
        ids[user.key] = result.insertId;
        auditEntries.push(['user', result.insertId, ids[user.key], { role: user.role, status: user.status }]);
    }

    const stockProfiles = banks.filter((b) => b.stock);
    const stockIds = {};
    const addBag = async ({ bank, type, source = 'opening', collected = day, donationId = null, status = 'available', discard = null }) => {
        const [result] = await db.query(
            `INSERT INTO blood_units (blood_bank_id, blood_type, source, donation_id, classification, collected_on, expiry_date, status, discard_reason, discard_notes, status_changed_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, IF(? = 'available', NULL, NOW()))`,
            [bank, type, source, donationId, source === 'donation' ? 'standard' : null, collected, expiryDate(collected), status, discard, discard ? 'DEMO ONLY — synthetic stock state.' : null, status]);
        return result.insertId;
    };

    for (const bank of stockProfiles) {
        const bankId = ids[bank.key];
        stockIds[bank.key] = {};
        for (let i = 0; i < BLOOD_TYPES.length; i += 1) {
            const type = BLOOD_TYPES[i];
            stockIds[bank.key][type] = [];
            await db.query('INSERT INTO blood_stock (blood_bank_id, blood_type, units) VALUES (?, ?, 0)', [bankId, type]);
            for (let n = 0; n < bank.stock[i]; n += 1) {
                const collected = addDays(day, -(n % 20));
                stockIds[bank.key][type].push(await addBag({ bank: bankId, type, collected }));
            }
        }
    }

    const [expiredBag] = await db.query(
        `INSERT INTO blood_units (blood_bank_id, blood_type, source, collected_on, expiry_date, status, status_changed_at)
         VALUES (?, 'O-', 'opening', ?, ?, 'expired', NOW())`,
        [ids.bank_dharwad, addDays(day, -50), expiryDate(addDays(day, -50))]);
    const [discardedBag] = await db.query(
        `INSERT INTO blood_units (blood_bank_id, blood_type, source, collected_on, expiry_date, status, discard_reason, discard_notes, status_changed_at)
         VALUES (?, 'O-', 'opening', ?, ?, 'discarded', 'damaged', 'DEMO ONLY — synthetic discard example.', NOW())`,
        [ids.bank_dharwad, addDays(day, -1), expiryDate(addDays(day, -1))]);
    auditEntries.push(['blood_unit', expiredBag.insertId, ids.bank_dharwad, { status: 'expired', demo_only: true }]);
    auditEntries.push(['blood_unit', discardedBag.insertId, ids.bank_dharwad, { status: 'discarded', demo_only: true }]);

    const campaignRows = [
        { key: 'campaign_upcoming', bank: 'bank_bengaluru', title: 'DEMO — Bengaluru Community Blood Drive', region: 'Bengaluru Urban', date: addDays(day, 10), status: 'scheduled' },
        { key: 'campaign_finished', bank: 'bank_mysuru', title: 'DEMO — Mysuru Community Blood Drive', region: 'Mysuru', date: addDays(day, -12), status: 'scheduled' },
        { key: 'campaign_cancelled', bank: 'bank_dharwad', title: 'DEMO — Dharwad Community Blood Drive', region: 'Dharwad', date: addDays(day, 20), status: 'cancelled' },
    ];
    for (const c of campaignRows) {
        const [result] = await db.query(
            'INSERT INTO campaigns (blood_bank_id, title, venue, region, campaign_date, start_time, end_time, target_units, description, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [ids[c.bank], c.title, `FICTIONAL DEMO VENUE — ${c.region}`, c.region, c.date, '09:00', '14:00', 25, demoReason, c.status]);
        ids[c.key] = result.insertId;
        auditEntries.push(['campaign', result.insertId, ids[c.bank], { status: c.status, demo_only: true }]);
    }

    const appealRows = [
        { key: 'appeal_active', bank: 'bank_bengaluru', type: 'A-', expires: addDays(day, 5), status: 'active', donor: 'donor_a_neg' },
        { key: 'appeal_closed', bank: 'bank_mysuru', type: 'B-', expires: addDays(day, -2), status: 'closed', donor: 'donor_b_neg' },
    ];
    for (const a of appealRows) {
        const [result] = await db.query(
            'INSERT INTO donor_appeals (blood_bank_id, blood_type, include_compatible, all_regions, message, status, expires_at) VALUES (?, ?, 0, 1, ?, ?, ?)',
            [ids[a.bank], a.type, 'DEMO ONLY — fictional donor appeal.', a.status, a.expires]);
        ids[a.key] = result.insertId;
        await db.query('INSERT INTO appeal_recipients (appeal_id, donor_id) VALUES (?, ?)', [result.insertId, ids[a.donor]]);
        auditEntries.push(['donor_appeal', result.insertId, ids[a.bank], { status: a.status, demo_only: true }]);
        auditEntries.push(['appeal_recipient', result.insertId, ids[a.donor], { target: 'fictional donor' }]);
    }

    const appointmentRows = [
        { key: 'appointment_pending', donor: 'donor_o_neg', bank: 'bank_bengaluru', type: 'O-', date: addDays(day, 4), status: 'pending' },
        { key: 'appointment_campaign', donor: 'donor_a_pos', bank: 'bank_bengaluru', type: 'A+', date: campaignRows[0].date, status: 'approved', campaign: 'campaign_upcoming' },
        { key: 'appointment_campaign_done', donor: 'donor_o_pos', bank: 'bank_mysuru', type: 'O+', date: campaignRows[1].date, status: 'completed', campaign: 'campaign_finished' },
        { key: 'appointment_done', donor: 'donor_b_pos', bank: 'bank_bengaluru', type: 'B+', date: addDays(day, -20), status: 'completed' },
        { key: 'appointment_rejected', donor: 'donor_ab_neg', bank: 'bank_dharwad', type: 'AB-', date: addDays(day, 5), status: 'rejected', rejection: 'DEMO ONLY — fictional declined booking.' },
        { key: 'appointment_deferred', donor: 'donor_ab_pos', bank: 'bank_dharwad', type: 'AB+', date: day, status: 'deferred', deferred: true },
        { key: 'appointment_appeal', donor: 'donor_a_neg', bank: 'bank_bengaluru', type: 'A-', date: addDays(day, 6), status: 'approved', appeal: 'appeal_active' },
    ];
    for (const a of appointmentRows) {
        const screen = a.deferred ? { ...passingScreen, hemoglobin_g_dl: 10.5 } : a.status === 'completed' ? passingScreen : null;
        const notes = a.status === 'completed' || a.deferred ? demoReason : 'DEMO ONLY — fictional booking state.';
        const [result] = await db.query(
            `INSERT INTO appointments (donor_id, blood_bank_id, blood_type, units, appointment_date, status, collected_volume_ml, notes, questionnaire, screening, appeal_id, campaign_id, rejection_reason)
             VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [ids[a.donor], ids[a.bank], a.type, a.date, a.status, a.status === 'completed' ? 450 : null, notes,
                JSON.stringify(healthyAnswers), screen ? JSON.stringify(screen) : null, a.appeal ? ids[a.appeal] : null,
                a.campaign ? ids[a.campaign] : null, a.rejection ?? null]);
        ids[a.key] = result.insertId;
        auditEntries.push(['appointment', result.insertId, ids[a.donor], { status: a.status, demo_only: true }]);
        if (a.deferred) {
            await db.query(
                'INSERT INTO deferrals (donor_id, blood_bank_id, appointment_id, reason, notes, deferred_until) VALUES (?, ?, ?, ?, ?, ?)',
                [ids[a.donor], ids[a.bank], result.insertId, 'low_hemoglobin', demoReason, addDays(day, 14)]);
            auditEntries.push(['deferral', result.insertId, ids[a.donor], { reason: 'low_hemoglobin', demo_only: true }]);
        }
    }

    const donationRows = [
        { appointment: 'appointment_campaign_done', donor: 'donor_o_pos', bank: 'bank_mysuru', type: 'O+', date: campaignRows[1].date },
        { appointment: 'appointment_done', donor: 'donor_b_pos', bank: 'bank_bengaluru', type: 'B+', date: addDays(day, -20) },
    ];
    for (const d of donationRows) {
        const [result] = await db.query(
            `INSERT INTO donations (appointment_id, donor_id, blood_bank_id, blood_type, units, volume_ml, classification, donation_date, expiry_date)
             VALUES (?, ?, ?, ?, 1, 450, 'standard', ?, ?)`,
            [ids[d.appointment], ids[d.donor], ids[d.bank], d.type, d.date, expiryDate(d.date)]);
        await addBag({ bank: ids[d.bank], type: d.type, source: 'donation', donationId: result.insertId, collected: d.date });
        await db.query('UPDATE users SET verified = 1, blood_type_confirmed_at = NOW(), blood_type_confirmed_by = ? WHERE id = ?',
            [ids[d.bank], ids[d.donor]]);
        auditEntries.push(['donation', result.insertId, ids[d.donor], { volume_ml: 450, demo_only: true }]);
    }

    const transferRows = [
        { key: 'transfer_approved', from: 'bank_dharwad', to: 'bank_mysuru', type: 'O+', units: 2, status: 'approved' },
        { key: 'transfer_pending', from: 'bank_bengaluru', to: 'bank_dharwad', type: 'O-', units: 1, status: 'pending' },
        { key: 'transfer_rejected', from: 'bank_mysuru', to: 'bank_bengaluru', type: 'A-', units: 1, status: 'rejected' },
    ];
    for (const t of transferRows) {
        const [result] = await db.query(
            'INSERT INTO inter_bank_requests (from_bank_id, to_bank_id, blood_type, units, urgency, notes, status, rejection_reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [ids[t.from], ids[t.to], t.type, t.units, 'urgent', demoReason, t.status, t.status === 'rejected' ? 'DEMO ONLY — fictional rejection.' : null]);
        ids[t.key] = result.insertId;
        if (t.status === 'approved') {
            const [bags] = await db.query(
                `SELECT id FROM blood_units WHERE blood_bank_id = ? AND blood_type = ? AND status = 'available' AND expiry_date >= ? ORDER BY expiry_date, id LIMIT ?`,
                [ids[t.to], t.type, day, t.units]);
            if (bags.length !== t.units) throw new Error(`Insufficient synthetic ${t.type} bags for approved transfer.`);
            const bagIds = bags.map((b) => b.id);
            await db.query('UPDATE blood_units SET blood_bank_id = ?, transfer_id = ? WHERE id IN (?)', [ids[t.from], result.insertId, bagIds]);
        }
        auditEntries.push(['inter_bank_request', result.insertId, ids[t.from], { status: t.status, units: t.units, demo_only: true }]);
    }

    const requestRows = [
        { key: 'request_pending', recipient: 'recipient_four', bank: 'bank_dharwad', type: 'AB-', status: 'pending', units: 1 },
        { key: 'request_preparing', recipient: 'recipient_one', bank: 'bank_bengaluru', type: 'O+', status: 'approved', delivery: 'preparing', units: 1 },
        { key: 'request_ready', recipient: 'recipient_two', bank: 'bank_bengaluru', type: 'A+', status: 'approved', delivery: 'ready', units: 1 },
        { key: 'request_dispatched', recipient: 'recipient_three', bank: 'bank_mysuru', type: 'B+', status: 'approved', delivery: 'dispatched', units: 1 },
        { key: 'request_received', recipient: 'recipient_four', bank: 'bank_mysuru', type: 'O-', status: 'approved', delivery: 'received', units: 1 },
        { key: 'request_rejected', recipient: 'recipient_one', bank: 'bank_bengaluru', type: 'B-', status: 'rejected', units: 1 },
    ];
    for (const r of requestRows) {
        const approved = r.status === 'approved';
        const ready = ['ready', 'dispatched', 'received'].includes(r.delivery);
        const dispatched = ['dispatched', 'received'].includes(r.delivery);
        const received = r.delivery === 'received';
        const [result] = await db.query(
            `INSERT INTO blood_requests (recipient_id, blood_bank_id, blood_type, units, urgency, reason, patient_name, hospital, ward, indication,
             doctor_name, doctor_reg_no, doctor_phone, status, rejection_reason, confirmed_with, confirmed_at, decided_at, delivery_status,
             courier_name, courier_phone, ready_at, dispatched_at, received_at, received_confirmed_by)
             VALUES (?, ?, ?, ?, 'urgent', ?, ?, ?, 'DEMO Ward', 'surgery', 'DEMO Clinician (fictional)', 'DEMO-NOT-A-REGISTRATION', '0000000000', ?, ?, ?, IF(?=1,NOW(),NULL), IF(?=1,NOW(),NULL), ?, ?, ?, IF(?=1,NOW(),NULL), IF(?=1,NOW(),NULL), IF(?=1,NOW(),NULL), ?)` ,
            [ids[r.recipient], ids[r.bank], r.type, r.units, demoReason, 'DEMO Patient (fictional)', `DEMO Fictional Hospital — ${banks.find((b) => b.key === r.bank).district}`,
                r.status, r.status === 'rejected' ? 'DEMO ONLY — fictional refusal.' : null, approved ? 'DEMO only; no real hospital was contacted' : null,
                approved, approved, r.delivery ?? null, dispatched ? 'DEMO Courier (fictional)' : null, dispatched ? '0000000000' : null,
                ready, dispatched, received, received ? 'recipient' : null]);
        ids[r.key] = result.insertId;
        if (approved) {
            const [bags] = await db.query(
                `SELECT id FROM blood_units WHERE blood_bank_id = ? AND blood_type = ? AND status = 'available' AND expiry_date >= ? ORDER BY expiry_date, id LIMIT ?`,
                [ids[r.bank], r.type, day, r.units]);
            if (bags.length !== r.units) throw new Error(`Insufficient synthetic ${r.type} bags for approved request.`);
            await db.query("UPDATE blood_units SET status = 'issued', blood_request_id = ?, status_changed_at = NOW() WHERE id IN (?)", [result.insertId, bags.map((b) => b.id)]);
        }
        auditEntries.push(['blood_request', result.insertId, ids[r.recipient], { status: r.status, delivery_status: r.delivery ?? null, demo_only: true }]);
    }

    for (const bank of stockProfiles) {
        for (const type of BLOOD_TYPES) {
            await db.query(
                `UPDATE blood_stock SET units = (SELECT COUNT(*) FROM blood_units WHERE blood_bank_id = ? AND blood_type = ? AND status = 'available' AND expiry_date >= CURRENT_DATE())
                 WHERE blood_bank_id = ? AND blood_type = ?`, [ids[bank.key], type, ids[bank.key], type]);
        }
        auditEntries.push(['blood_stock', ids[bank.key], ids[bank.key], { groups: BLOOD_TYPES.length, demo_only: true }]);
    }

    const pledgeRows = [
        ['donor_o_neg', ['kidneys'], 'active'], ['donor_a_pos', ['corneas', 'tissues'], 'active'],
        ['donor_b_neg', ['liver'], 'active'], ['donor_ab_neg', ['kidneys'], 'revoked'],
    ];
    for (const [donor, organs, status] of pledgeRows) {
        const [result] = await db.query(
            'INSERT INTO organ_pledges (user_id, organs, emergency_contact_name, emergency_contact_phone, emergency_contact_relation, pledge_date, status, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [ids[donor], JSON.stringify(organs), 'DEMO Contact — not for use', '0000000000', 'Fictional demo only', day, status, demoReason]);
        auditEntries.push(['organ_pledge', result.insertId, ids[donor], { status, demo_only: true }]);
    }

    const organRequestRows = [
        { recipient: 'recipient_one', organ: 'kidneys', blood: 'O+', urgency: 'urgent', status: 'pending' },
        { recipient: 'recipient_two', organ: 'liver', blood: 'A+', urgency: 'normal', status: 'pending' },
        { recipient: 'recipient_three', organ: 'corneas', blood: 'B+', urgency: 'urgent', status: 'rejected' },
    ];
    for (const [i, r] of organRequestRows.entries()) {
        const [result] = await db.query(
            `INSERT INTO organ_requests (recipient_id, hospital, district, organ_type, blood_type, urgency, patient_name, doctor_name, doctor_phone, doctor_reg_no, status, rejection_reason, notes)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, '0000000000', 'DEMO-NOT-A-REGISTRATION', ?, ?, ?)`,
            [ids[r.recipient], `DEMO Fictional Transplant Hospital ${i + 1}`, recipients[i].district, r.organ, r.blood, r.urgency,
                `DEMO Patient ${i + 1} (fictional)`, `DEMO Clinician ${i + 1} (fictional)`, r.status,
                r.status === 'rejected' ? 'DEMO ONLY — fictional review outcome.' : null, demoReason]);
        ids[r.recipient + '_organ_req'] = result.insertId;
        auditEntries.push(['organ_request', result.insertId, ids[r.recipient], { status: r.status, demo_only: true }]);
    }

    // Ensure clinical assessment extension tables exist for decision support
    await db.query(`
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

    await db.query(`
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

    // Seed verified clinical baselines for kidney & liver requests
    if (ids['recipient_one_organ_req']) {
        const [a1] = await db.query(
            `INSERT INTO organ_recipient_clinical_assessments
             (request_id, sequence_number, is_current_active, blood_type, dialysis_history_confirmed,
              crossmatch_verified, severity_variables_verified, assessment_status, assessed_by_clinician_id, verified_by_user_id, verified_at, effective_from)
             VALUES (?, 1, 1, 'O+', 1, 1, 1, 'VERIFIED', ?, ?, NOW(), NOW())`,
            [ids['recipient_one_organ_req'], ids.manager, ids.manager]
        );
        await db.query(
            `INSERT INTO organ_clinical_lab_results
             (recipient_assessment_id, test_panel, test_canonical_name, numeric_value, text_value, sampled_at, performing_facility, verification_status)
             VALUES
             (?, 'IMMUNOLOGY', 'HLA_TYPING', NULL, 'A*01, A*02; B*08, B*44; DR*03, DR*04', NOW(), 'DEMO Lab', 'VERIFIED'),
             (?, 'IMMUNOLOGY', 'CROSSMATCH', NULL, 'Negative', NOW(), 'DEMO Lab', 'VERIFIED'),
             (?, 'BIOCHEMISTRY', 'SERUM_CREATININE', 5.5, '5.5', NOW(), 'DEMO Lab', 'VERIFIED')`,
            [a1.insertId, a1.insertId, a1.insertId]
        );
    }
    if (ids['recipient_two_organ_req']) {
        const [a2] = await db.query(
            `INSERT INTO organ_recipient_clinical_assessments
             (request_id, sequence_number, is_current_active, blood_type, dialysis_history_confirmed,
              crossmatch_verified, severity_variables_verified, assessment_status, assessed_by_clinician_id, verified_by_user_id, verified_at, effective_from)
             VALUES (?, 1, 1, 'A+', 0, 1, 1, 'VERIFIED', ?, ?, NOW(), NOW())`,
            [ids['recipient_two_organ_req'], ids.manager, ids.manager]
        );
        await db.query(
            `INSERT INTO organ_clinical_lab_results
             (recipient_assessment_id, test_panel, test_canonical_name, numeric_value, text_value, sampled_at, performing_facility, verification_status)
             VALUES
             (?, 'IMMUNOLOGY', 'CROSSMATCH', NULL, 'Negative', NOW(), 'DEMO Lab', 'VERIFIED'),
             (?, 'BIOCHEMISTRY', 'SERUM_BILIRUBIN', 3.8, '3.8', NOW(), 'DEMO Lab', 'VERIFIED'),
             (?, 'BIOCHEMISTRY', 'INR', 2.1, '2.1', NOW(), 'DEMO Lab', 'VERIFIED'),
             (?, 'BIOCHEMISTRY', 'SERUM_CREATININE', 2.0, '2.0', NOW(), 'DEMO Lab', 'VERIFIED'),
             (?, 'BIOCHEMISTRY', 'SERUM_SODIUM', 131.0, '131.0', NOW(), 'DEMO Lab', 'VERIFIED')`,
            [a2.insertId, a2.insertId, a2.insertId, a2.insertId, a2.insertId]
        );
    }

    for (const bank of stockProfiles) {
        await db.query(
            `INSERT INTO organ_transplant_centres (user_id, latitude, longitude, requested_services, organ_services, is_verified,
             transplant_authorized, retrieval_authorized, verification_reference, authorization_reference)
             VALUES (?, NULL, NULL, ?, JSON_ARRAY(), 0, 0, 0, NULL, NULL)`,
            [ids[bank.key], JSON.stringify(['kidneys', 'liver'])]);
        auditEntries.push(['organ_transplant_centre', ids[bank.key], ids[bank.key], { verified: false, authorized: false, demo_only: true }]);
    }

    const notificationRows = [
        ['manager', 'registration', 'DEMO — Bank registration awaiting review', 0],
        ['bank_bengaluru', 'appointment', 'DEMO — New donor booking', 0],
        ['bank_bengaluru', 'urgent_request', 'DEMO — Fictional urgent request received', 1],
        ['bank_mysuru', 'transfer', 'DEMO — Synthetic inter-bank request', 0],
        ['donor_o_neg', 'campaign', 'DEMO — Fictional community drive invitation', 0],
        ['donor_a_neg', 'appeal', 'DEMO — Fictional A- donor appeal', 0],
        ['donor_b_neg', 'appeal', 'DEMO — Closed fictional B- appeal', 1],
        ['donor_ab_pos', 'appointment', 'DEMO — Appointment deferred in synthetic data', 0],
        ['recipient_one', 'request', 'DEMO — Fictional request is being prepared', 0],
        ['recipient_two', 'request', 'DEMO — Fictional request ready', 1],
        ['recipient_three', 'request', 'DEMO — Fictional request dispatched', 0],
        ['recipient_four', 'request', 'DEMO — Fictional receipt record', 1],
    ];
    for (const [recipient, category, title, isRead] of notificationRows) {
        const [result] = await db.query(
            `INSERT INTO notifications (recipient_id, sender_id, category, title, message, params, method, is_read, email_status)
             VALUES (?, ?, ?, ?, ?, ?, 'in_app', ?, NULL)`,
            [ids[recipient], ids.manager, category, title, demoReason, JSON.stringify({ demo_only: true }), isRead]);
        auditEntries.push(['notification', result.insertId, ids[recipient], { read: Boolean(isRead), demo_only: true }]);
    }

    for (const [entity, entityId, subjectId, details] of auditEntries) {
        await db.query(
            `INSERT INTO audit_log (actor_id, actor_name, actor_role, action, entity_type, entity_id, subject_id, subject_name, details)
             VALUES (NULL, 'DEMO DATA SEEDER', 'system', 'demo.seeded', ?, ?, ?, ?, ?)`,
            [entity, entityId, subjectId, 'DEMO ONLY — synthetic record', JSON.stringify({ dataset: DATASET_KEY, ...details })]);
    }

    // No AB+ appeal is stored: its only matching donor is deferred, so the real workflow must create no appeal or notice.
    const [[ineligibleAppealTargets]] = await db.query(
        `SELECT COUNT(*) AS count FROM users WHERE role = 'donor' AND status = 'approved' AND blood_type = 'AB+' AND region IS NOT NULL`);
    if (Number(ineligibleAppealTargets.count) !== 1) throw new Error('Unexpected synthetic AB+ donor setup for the no-eligible appeal example.');

    await db.query(`INSERT INTO ${MARKER_TABLE} (dataset_key, schema_version, record_summary) VALUES (?, 1, ?)`,
        [DATASET_KEY, JSON.stringify(SUMMARY)]);

    // Credentials are generated locally, never logged, and retained by the existing ignored-file mechanism.
    for (const user of plannedUsers) await recordDemoCredential(user.email, credential);
}

async function main() {
    if (config.production) throw new Error('Demo seeding is disabled in production.');
    const args = argsOf(process.argv.slice(2));
    const admin = await mysql.createConnection({ ...config.db, database: undefined, multipleStatements: true });
    let db;
    try {
        const [[schema]] = await admin.query('SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?', [TARGET]);
        if (!schema && !args.apply) {
            console.log(JSON.stringify({ mode: 'dry-run', target: `localhost:${config.db.port}/${TARGET}`, target_exists: false,
                configured_database: config.db.database, planned: SUMMARY, note: 'No database or records were created.' }, null, 2));
            return;
        }
        if (schema && !(await markerExists(admin))) throw new Error(`${TARGET} already exists without this seeder's marker; refusing to reuse it.`);
        if (!schema && args.apply) {
            await admin.query(`CREATE DATABASE ${mysql.escapeId(TARGET)} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
            await admin.query(`USE ${mysql.escapeId(TARGET)}`);
            await admin.query(await readFile(new URL('../schema.sql', import.meta.url), 'utf8'));
            await admin.query(`CREATE TABLE ${MARKER_TABLE} (dataset_key VARCHAR(80) PRIMARY KEY, schema_version INT UNSIGNED NOT NULL, record_summary JSON NOT NULL, seeded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
        }
        if (schema && !(await args.apply)) {
            db = await mysql.createConnection({ ...config.db, database: TARGET });
            const report = await verify(db);
            console.log(JSON.stringify({ mode: 'dry-run', target: `localhost:${config.db.port}/${TARGET}`, already_seeded: true,
                planned_new_records: 0, existing_counts: report.counts, checks: report, note: 'No records were changed.' }, null, 2));
            return;
        }
        db = await mysql.createConnection({ ...config.db, database: TARGET, multipleStatements: true });
        const [[existingMarker]] = await db.query(`SELECT dataset_key FROM ${MARKER_TABLE} WHERE dataset_key = ?`, [DATASET_KEY]);
        if (existingMarker) {
            const report = await verify(db);
            console.log(JSON.stringify({ mode: 'apply', target: `localhost:${config.db.port}/${TARGET}`, already_seeded: true,
                planned_new_records: 0, existing_counts: report.counts, checks: report, note: 'Idempotent no-op; no records were changed.' }, null, 2));
            return;
        }
        const [[otherMarker]] = await db.query(`SELECT COUNT(*) AS count FROM ${MARKER_TABLE}`);
        if (Number(otherMarker.count) !== 0) throw new Error(`${TARGET} has a different demo marker; refusing to reuse it.`);
        const [[existingRows]] = await db.query(`SELECT COUNT(*) AS count FROM users`);
        if (Number(existingRows.count) !== 0) throw new Error(`${TARGET} has users but no dataset marker; refusing to write into an unrecognized database.`);
        await db.beginTransaction();
        try {
            await seed(db);
            await db.commit();
        } catch (error) {
            await db.rollback();
            throw error;
        }
        const report = await verify(db);
        console.log(JSON.stringify({ mode: 'apply', target: `localhost:${config.db.port}/${TARGET}`, created: SUMMARY, checks: report,
            credential_file: '.local/demo-credentials.json', note: 'Credentials were not printed. All records are synthetic demo data.' }, null, 2));
    } finally {
        await db?.end();
        await admin.end();
    }
}

main().catch((error) => {
    console.error(`Karnataka demo seeding stopped: ${error.message}`);
    process.exitCode = 1;
});
