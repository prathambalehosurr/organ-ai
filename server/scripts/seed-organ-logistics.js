import bcrypt from 'bcryptjs';
import { pool, query, withTransaction } from '../db.js';
import { demoCredential, recordDemoCredential } from '../utils/development.js';

const credential = demoCredential();
const hospitals = [
    { name: 'Demo Bengaluru Retrieval Hospital', email: 'retrieval-hospital@demo.local', latitude: 12.9716, longitude: 77.5946,
        retrieval: true, services: [] },
    { name: 'Demo Bengaluru Transplant Centre North', email: 'transplant-north@demo.local', latitude: 13.0358, longitude: 77.5970,
        retrieval: false, services: ['kidneys', 'liver', 'heart'] },
    { name: 'Demo Bengaluru Transplant Centre South', email: 'transplant-south@demo.local', latitude: 12.9166, longitude: 77.6101,
        retrieval: false, services: ['kidneys', 'corneas', 'lungs'] },
];

try {
    const [admin] = await query("SELECT id FROM users WHERE role = 'admin' AND status = 'approved' ORDER BY id LIMIT 1");
    if (!admin) throw new Error('Create an approved manager account before seeding organ logistics demos.');

    const ids = [];
    for (const hospital of hospitals) {
        let [account] = await query('SELECT id FROM users WHERE email = ?', [hospital.email]);
        if (!account) {
            const passwordHash = await bcrypt.hash(credential, 10);
            const result = await query(
                `INSERT INTO users (role, status, name, email, password_hash, region, address, verified)
                 VALUES ('bloodbank', 'approved', ?, ?, ?, 'Bengaluru', ?, 1)`,
                [hospital.name, hospital.email, passwordHash, 'Fictional demo profile; not a real hospital']
            );
            account = { id: result.insertId };
            await recordDemoCredential(hospital.email, credential);
        }
        ids.push(account.id);
    }

    const [recipient] = await query("SELECT id FROM users WHERE email = 'organ-recipient@demo.local'");
    let recipientId = recipient?.id;
    if (!recipientId) {
        const passwordHash = await bcrypt.hash(credential, 10);
        const result = await query(
            `INSERT INTO users (role, status, name, email, password_hash, region, address)
             VALUES ('recipient', 'approved', 'Demo Organ Recipient', 'organ-recipient@demo.local', ?, 'Bengaluru', 'Fictional demo profile')`,
            [passwordHash]
        );
        recipientId = result.insertId;
        await recordDemoCredential('organ-recipient@demo.local', credential);
    }

    await withTransaction(async (q) => {
        for (let i = 0; i < hospitals.length; i += 1) {
            const hospital = hospitals[i];
            await q(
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
                [ids[i], hospital.latitude, hospital.longitude, JSON.stringify(hospital.services), JSON.stringify(hospital.services),
                    hospital.services.length > 0, hospital.retrieval, `DEMO-VERIFY-${i + 1}`, `DEMO-AUTH-${i + 1}`, admin.id]
            );
        }
        const [origin] = await q('SELECT id FROM organ_transplant_centres WHERE user_id = ?', [ids[0]]);
        const [existingEvent] = await q("SELECT id FROM organ_retrieval_events WHERE event_reference = 'DEMO-KIDNEY-RETRIEVAL-001'");
        if (existingEvent) await q('UPDATE organ_retrieval_events SET centre_id = ?, is_active = 1 WHERE id = ?', [origin.id, existingEvent.id]);
        else await q(
            "INSERT INTO organ_retrieval_events (centre_id, organ_type, event_reference, created_by) VALUES (?, 'kidneys', 'DEMO-KIDNEY-RETRIEVAL-001', ?)",
            [origin.id, admin.id]
        );
        const [existingRequest] = await q("SELECT id FROM organ_requests WHERE notes = 'Fictional organ logistics demo request.' LIMIT 1");
        if (!existingRequest) await q(
            `INSERT INTO organ_requests (recipient_id, hospital, district, organ_type, blood_type, urgency,
             patient_name, doctor_name, doctor_phone, doctor_reg_no, status, notes)
             VALUES (?, 'Demo Bengaluru Transplant Centre', 'Bengaluru', 'kidneys', 'O+', 'urgent',
             'Demo Patient', 'Dr Demo', '08000000000', 'DEMO-REG-001', 'pending', 'Fictional organ logistics demo request.')`,
            [recipientId]
        );
    });

    console.log('Fictional organ logistics demo data is ready. Demo credentials are stored in .local/demo-credentials.json.');
    console.log(hospitals.map(({ email }) => email).join(', '), ', organ-recipient@demo.local');
} catch (error) {
    console.error(`Organ logistics demo seeding failed: ${error.message}`);
    process.exitCode = 1;
} finally {
    await pool.end();
}
