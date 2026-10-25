import { useState, useEffect } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useAction, useApi } from '../hooks.js';
import { useI18n } from '../i18n.jsx';
import { Alert, Badge, Card, Empty, Field, Loading } from './ui.jsx';
import Icon from './Icon.jsx';
import { formatDateTime } from '../constants.js';

const BLOOD_TYPES = ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+'];
const PANELS = ['BIOCHEMISTRY', 'HEMATOLOGY', 'IMMUNOLOGY', 'SEROLOGY', 'HISTOPATHOLOGY'];

export default function ClinicalAssessmentSection() {
    const { user } = useAuth();
    const { t } = useI18n();
    const isManager = user?.role === 'admin';

    const requests = useApi('/organs/requests');
    const events = useApi('/organs/matching/events');

    const [assessmentType, setAssessmentType] = useState('recipient'); // 'recipient' | 'donor'

    // Selected parent IDs
    const [selectedRequestId, setSelectedRequestId] = useState('');
    const [selectedEventId, setSelectedEventId] = useState('');

    // Clinical Assessment Data
    const [recipientData, setRecipientData] = useState(null);
    const [donorData, setDonorData] = useState(null);
    const [loadingData, setLoadingData] = useState(false);

    // Form states for Recipient Assessment
    const [recipientForm, setRecipientForm] = useState({
        blood_type: 'O+',
        dialysis_history_confirmed: false,
        dialysis_first_date: '',
        severity_variables_verified: false,
        crossmatch_verified: false,
    });

    // Form states for Donor Assessment
    const [donorForm, setDonorForm] = useState({
        donor_type: 'DBD',
        chronological_age: '45',
        biological_sex: 'MALE',
        blood_type: 'O+',
        graft_assessment_verified: false,
        graft_inspection_notes: '',
    });

    // Lab result form
    const [labForm, setLabForm] = useState({
        test_panel: 'IMMUNOLOGY',
        test_canonical_name: 'HLA-A/B/DR Crossmatch',
        test_code_loinc: '',
        numeric_value: '',
        text_value: 'Negative (Compatible)',
        unit_of_measure: '',
        performing_facility: 'Regional Histocompatibility Lab',
    });

    const createRecipientAction = useAction();
    const verifyRecipientAction = useAction();
    const createDonorAction = useAction();
    const verifyDonorAction = useAction();
    const createLabAction = useAction();
    const verifyLabAction = useAction();

    // Fetch recipient assessment and history
    const loadRecipientAssessments = async (reqId) => {
        if (!reqId) { setRecipientData(null); return; }
        setLoadingData(true);
        try {
            const data = await api(`/organs/clinical/requests/${reqId}/assessments`);
            setRecipientData(data);
            if (data.active) {
                setRecipientForm({
                    blood_type: data.active.blood_type || 'O+',
                    dialysis_history_confirmed: Boolean(data.active.dialysis_history_confirmed),
                    dialysis_first_date: data.active.dialysis_first_date ? data.active.dialysis_first_date.slice(0, 10) : '',
                    severity_variables_verified: Boolean(data.active.severity_variables_verified),
                    crossmatch_verified: Boolean(data.active.crossmatch_verified),
                });
            }
        } catch {
            setRecipientData(null);
        } finally {
            setLoadingData(false);
        }
    };

    // Fetch donor assessment
    const loadDonorAssessment = async (evId) => {
        if (!evId) { setDonorData(null); return; }
        setLoadingData(true);
        try {
            const data = await api(`/organs/clinical/events/${evId}/assessment`);
            setDonorData(data);
            if (data.assessment) {
                setDonorForm({
                    donor_type: data.assessment.donor_type || 'DBD',
                    chronological_age: String(data.assessment.chronological_age || '45'),
                    biological_sex: data.assessment.biological_sex || 'MALE',
                    blood_type: data.assessment.blood_type || 'O+',
                    graft_assessment_verified: Boolean(data.assessment.graft_assessment_verified),
                    graft_inspection_notes: data.assessment.graft_inspection_notes || '',
                });
            }
        } catch {
            setDonorData(null);
        } finally {
            setLoadingData(false);
        }
    };

    const handleCreateRecipient = async (e) => {
        e.preventDefault();
        const result = await createRecipientAction.run(() => api(`/organs/clinical/requests/${selectedRequestId}/assessments`, {
            method: 'POST',
            body: recipientForm,
        }));
        if (result) loadRecipientAssessments(selectedRequestId);
    };

    const handleVerifyRecipient = async (assessmentId) => {
        const result = await verifyRecipientAction.run(() => api(`/organs/clinical/recipient-assessments/${assessmentId}/verify`, {
            method: 'POST',
        }));
        if (result) loadRecipientAssessments(selectedRequestId);
    };

    const handleCreateDonor = async (e) => {
        e.preventDefault();
        const result = await createDonorAction.run(() => api(`/organs/clinical/events/${selectedEventId}/assessment`, {
            method: 'POST',
            body: donorForm,
        }));
        if (result) loadDonorAssessment(selectedEventId);
    };

    const handleVerifyDonor = async (assessmentId) => {
        const result = await verifyDonorAction.run(() => api(`/organs/clinical/donor-assessments/${assessmentId}/verify`, {
            method: 'POST',
        }));
        if (result) loadDonorAssessment(selectedEventId);
    };

    const handleAddLab = async (e) => {
        e.preventDefault();
        const payload = {
            ...labForm,
            donor_assessment_id: assessmentType === 'donor' ? donorData?.assessment?.id : null,
            recipient_assessment_id: assessmentType === 'recipient' ? recipientData?.active?.id : null,
        };
        const result = await createLabAction.run(() => api('/organs/clinical/lab-results', {
            method: 'POST',
            body: payload,
        }));
        if (result) {
            if (assessmentType === 'recipient') loadRecipientAssessments(selectedRequestId);
            else loadDonorAssessment(selectedEventId);
            setLabForm({ ...labForm, test_code_loinc: '', numeric_value: '', text_value: '' });
        }
    };

    const handleVerifyLab = async (labId) => {
        const result = await verifyLabAction.run(() => api(`/organs/clinical/lab-results/${labId}/verify`, {
            method: 'POST',
        }));
        if (result) {
            if (assessmentType === 'recipient') loadRecipientAssessments(selectedRequestId);
            else loadDonorAssessment(selectedEventId);
        }
    };

    const requestList = requests.data?.requests || [];
    const eventList = events.data?.events || [];
    const selectedRequest = requestList.find((r) => Number(r.id) === Number(selectedRequestId));
    const selectedEvent = eventList.find((ev) => Number(ev.id) === Number(selectedEventId));

    return (
        <div className="stack" style={{ marginTop: '0.5rem' }}>
            {/* Header and selector */}
            <div className="card" style={{ padding: '1rem' }}>
                <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1rem', flexWrap: 'wrap' }}>
                    <button
                        type="button"
                        className={`btn ${assessmentType === 'recipient' ? 'btn-primary' : 'btn-outline'}`}
                        onClick={() => { setAssessmentType('recipient'); }}
                    >
                        <Icon name="heart" size={16} />
                        <span>{t('Recipient Clinical Assessments')}</span>
                    </button>
                    <button
                        type="button"
                        className={`btn ${assessmentType === 'donor' ? 'btn-primary' : 'btn-outline'}`}
                        onClick={() => { setAssessmentType('donor'); }}
                    >
                        <Icon name="activity" size={16} />
                        <span>{t('Donor Retrieval Clinical Assessments')}</span>
                    </button>
                </div>

                {assessmentType === 'recipient' ? (
                    <div>
                        <Field label={t('Select Organ Request for Clinical Assessment')}>
                            <select
                                value={selectedRequestId}
                                onChange={(e) => {
                                    setSelectedRequestId(e.target.value);
                                    loadRecipientAssessments(e.target.value);
                                }}
                            >
                                <option value="">{t('Choose an organ request…')}</option>
                                {requestList.map((r) => (
                                    <option key={r.id} value={r.id}>
                                        #{r.id} · {t(r.organ_type)} · {r.patient_name || t('Recipient')} ({r.blood_type})
                                    </option>
                                ))}
                            </select>
                        </Field>
                        {selectedRequest && (
                            <div className="muted small" style={{ marginTop: '0.4rem' }}>
                                <strong>{t('Organ type')}:</strong> {t(selectedRequest.organ_type)} · <strong>{t('Hospital')}:</strong> {selectedRequest.hospital} · <strong>{t('Urgency')}:</strong> {selectedRequest.urgency}
                            </div>
                        )}
                    </div>
                ) : (
                    <div>
                        <Field label={t('Select Retrieval Event for Donor Assessment')}>
                            <select
                                value={selectedEventId}
                                onChange={(e) => {
                                    setSelectedEventId(e.target.value);
                                    loadDonorAssessment(e.target.value);
                                }}
                            >
                                <option value="">{t('Choose a retrieval event…')}</option>
                                {eventList.map((ev) => (
                                    <option key={ev.id} value={ev.id}>
                                        #{ev.id} · {ev.centre_name} · {t(ev.organ_type)} ({ev.event_reference})
                                    </option>
                                ))}
                            </select>
                        </Field>
                        {selectedEvent && (
                            <div className="muted small" style={{ marginTop: '0.4rem' }}>
                                <strong>{t('Organ type')}:</strong> {t(selectedEvent.organ_type)} · <strong>{t('Centre')}:</strong> {selectedEvent.centre_name}
                            </div>
                        )}
                    </div>
                )}
            </div>

            {loadingData && <Loading />}

            {/* RECIPIENT ASSESSMENT WORKFLOW */}
            {assessmentType === 'recipient' && selectedRequestId && (
                <div className="stack">
                    <Card title={t('Recipient Clinical Workup & Evidence')}>
                        <Alert message={createRecipientAction.message || verifyRecipientAction.message} />

                        {recipientData?.active && (
                            <div style={{ marginBottom: '1.25rem', padding: '0.85rem', background: 'var(--panel-alt, rgba(0,0,0,0.02))', borderRadius: '8px', border: '1px solid var(--line)' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                                    <div>
                                        <div style={{ fontWeight: '600' }}>
                                            {t('Active Assessment Sequence')} #{recipientData.active.sequence_number}
                                        </div>
                                        <div className="muted small">
                                            {t('Status')}: <Badge value={recipientData.active.assessment_status.toLowerCase()}>{t(recipientData.active.assessment_status)}</Badge> · 
                                            {t(' Recorded by')}: {recipientData.active.clinician_name}
                                        </div>
                                    </div>
                                    {recipientData.active.assessment_status !== 'VERIFIED' && (
                                        <button
                                            type="button"
                                            className="btn btn-primary btn-sm"
                                            disabled={verifyRecipientAction.busy}
                                            onClick={() => handleVerifyRecipient(recipientData.active.id)}
                                        >
                                            {t('Clinician Sign-off & Verify')}
                                        </button>
                                    )}
                                </div>
                            </div>
                        )}

                        <form className="form-grid" onSubmit={handleCreateRecipient}>
                            <Field label={t('Confirmed Blood Group')}>
                                <select
                                    value={recipientForm.blood_type}
                                    onChange={(e) => setRecipientForm({ ...recipientForm, blood_type: e.target.value })}
                                >
                                    {BLOOD_TYPES.map((bg) => (
                                        <option key={bg} value={bg}>{bg}</option>
                                    ))}
                                </select>
                            </Field>

                            <Field label={t('First Dialysis Date (Kidney recipients)')}>
                                <input
                                    type="date"
                                    value={recipientForm.dialysis_first_date}
                                    onChange={(e) => setRecipientForm({ ...recipientForm, dialysis_first_date: e.target.value })}
                                />
                            </Field>

                            <div style={{ gridColumn: '1 / -1', display: 'flex', flexDirection: 'column', gap: '0.5rem', marginTop: '0.5rem' }}>
                                <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                                    <input
                                        type="checkbox"
                                        checked={recipientForm.dialysis_history_confirmed}
                                        onChange={(e) => setRecipientForm({ ...recipientForm, dialysis_history_confirmed: e.target.checked })}
                                    />
                                    <span>{t('Confirm dialysis vintage and chronic dialysis clinical history')}</span>
                                </label>

                                <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                                    <input
                                        type="checkbox"
                                        checked={recipientForm.crossmatch_verified}
                                        onChange={(e) => setRecipientForm({ ...recipientForm, crossmatch_verified: e.target.checked })}
                                    />
                                    <span>{t('Laboratory crossmatch assay confirmed and non-reactive / permissible')}</span>
                                </label>

                                <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                                    <input
                                        type="checkbox"
                                        checked={recipientForm.severity_variables_verified}
                                        onChange={(e) => setRecipientForm({ ...recipientForm, severity_variables_verified: e.target.checked })}
                                    />
                                    <span>{t('Clinical disease severity laboratory variables verified (MELD/PELD biochemistry)')}</span>
                                </label>
                            </div>

                            <div style={{ gridColumn: '1 / -1', marginTop: '0.75rem' }}>
                                <button className="btn btn-primary" disabled={createRecipientAction.busy}>
                                    {recipientData?.active ? t('Submit Amended Assessment (Supersedes Current)') : t('Record Recipient Assessment')}
                                </button>
                            </div>
                        </form>
                    </Card>

                    {/* Historical Sequence Log */}
                    {recipientData?.assessments && recipientData.assessments.length > 0 && (
                        <Card title={t('Recipient Assessment Version History')}>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                {recipientData.assessments.map((a) => (
                                    <div key={a.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.6rem 0.8rem', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: '6px' }}>
                                        <div>
                                            <strong>{t('Sequence')} #{a.sequence_number}</strong> ({a.blood_type}) · 
                                            <span className="muted small"> {t('Recorded')}: {formatDateTime(a.created_at)}</span>
                                        </div>
                                        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                                            {a.is_current_active === 1 && <Badge value="active">{t('Current Active')}</Badge>}
                                            <Badge value={a.assessment_status.toLowerCase()}>{t(a.assessment_status)}</Badge>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </Card>
                    )}

                    {/* Laboratory Results */}
                    {recipientData?.active && (
                        <Card title={t('Laboratory Diagnostic Results & Assays')}>
                            <Alert message={createLabAction.message || verifyLabAction.message} />

                            {recipientData.labs?.length > 0 ? (
                                <div style={{ marginBottom: '1.25rem', overflowX: 'auto' }}>
                                    <table className="table" style={{ width: '100%' }}>
                                        <thead>
                                            <tr>
                                                <th>{t('Panel')}</th>
                                                <th>{t('Test')}</th>
                                                <th>{t('Result')}</th>
                                                <th>{t('Facility')}</th>
                                                <th>{t('Status')}</th>
                                                <th>{t('Action')}</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {recipientData.labs.map((lab) => (
                                                <tr key={lab.id}>
                                                    <td><Badge value={lab.test_panel.toLowerCase()}>{lab.test_panel}</Badge></td>
                                                    <td><strong>{lab.test_canonical_name}</strong></td>
                                                    <td>{lab.numeric_value != null ? `${lab.numeric_value} ${lab.unit_of_measure || ''}` : lab.text_value}</td>
                                                    <td>{lab.performing_facility}</td>
                                                    <td><Badge value={lab.verification_status.toLowerCase()}>{lab.verification_status}</Badge></td>
                                                    <td>
                                                        {lab.verification_status !== 'VERIFIED' && (
                                                            <button
                                                                type="button"
                                                                className="btn btn-outline btn-xs"
                                                                disabled={verifyLabAction.busy}
                                                                onClick={() => handleVerifyLab(lab.id)}
                                                            >
                                                                {t('Verify')}
                                                            </button>
                                                        )}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            ) : (
                                <Empty>{t('No laboratory results recorded for this assessment.')}</Empty>
                            )}

                            <h4 style={{ marginTop: '1rem', marginBottom: '0.5rem' }}>{t('Add Diagnostic / Histocompatibility Test Result')}</h4>
                            <form className="form-grid" onSubmit={handleAddLab}>
                                <Field label={t('Test Panel')}>
                                    <select
                                        value={labForm.test_panel}
                                        onChange={(e) => setLabForm({ ...labForm, test_panel: e.target.value })}
                                    >
                                        {PANELS.map((p) => <option key={p} value={p}>{p}</option>)}
                                    </select>
                                </Field>
                                <Field label={t('Canonical Test Name')}>
                                    <input
                                        required
                                        value={labForm.test_canonical_name}
                                        onChange={(e) => setLabForm({ ...labForm, test_canonical_name: e.target.value })}
                                        placeholder="e.g. HLA-A/B/DR typing"
                                    />
                                </Field>
                                <Field label={t('Numeric Value (if applicable)')}>
                                    <input
                                        type="number"
                                        step="any"
                                        value={labForm.numeric_value}
                                        onChange={(e) => setLabForm({ ...labForm, numeric_value: e.target.value })}
                                    />
                                </Field>
                                <Field label={t('Text Result / Interpretation')}>
                                    <input
                                        value={labForm.text_value}
                                        onChange={(e) => setLabForm({ ...labForm, text_value: e.target.value })}
                                        placeholder="e.g. A*02:01, B*07:02"
                                    />
                                </Field>
                                <Field label={t('Performing Diagnostic Facility')}>
                                    <input
                                        value={labForm.performing_facility}
                                        onChange={(e) => setLabForm({ ...labForm, performing_facility: e.target.value })}
                                    />
                                </Field>
                                <div style={{ gridColumn: '1 / -1', marginTop: '0.5rem' }}>
                                    <button className="btn btn-outline" disabled={createLabAction.busy}>
                                        {t('Record Lab Result')}
                                    </button>
                                </div>
                            </form>
                        </Card>
                    )}
                </div>
            )}

            {/* DONOR ASSESSMENT WORKFLOW */}
            {assessmentType === 'donor' && selectedEventId && (
                <div className="stack">
                    <Card title={t('Donor Retrieval Clinical Assessment')}>
                        <Alert message={createDonorAction.message || verifyDonorAction.message} />

                        {donorData?.assessment && (
                            <div style={{ marginBottom: '1.25rem', padding: '0.85rem', background: 'var(--panel-alt, rgba(0,0,0,0.02))', borderRadius: '8px', border: '1px solid var(--line)' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                                    <div>
                                        <div style={{ fontWeight: '600' }}>
                                            {t('Donor Assessment')} #{donorData.assessment.id} ({donorData.assessment.donor_type})
                                        </div>
                                        <div className="muted small">
                                            {t('Status')}: <Badge value={donorData.assessment.assessment_status.toLowerCase()}>{t(donorData.assessment.assessment_status)}</Badge> · 
                                            {donorData.assessment.verifier_name ? ` ${t('Verified by')}: ${donorData.assessment.verifier_name}` : ` ${t('Pending verification')}`}
                                        </div>
                                    </div>
                                    {donorData.assessment.assessment_status !== 'VERIFIED' && (
                                        <button
                                            type="button"
                                            className="btn btn-primary btn-sm"
                                            disabled={verifyDonorAction.busy}
                                            onClick={() => handleVerifyDonor(donorData.assessment.id)}
                                        >
                                            {t('Clinician Sign-off & Verify')}
                                        </button>
                                    )}
                                </div>
                            </div>
                        )}

                        {!donorData?.assessment ? (
                            <form className="form-grid" onSubmit={handleCreateDonor}>
                                <Field label={t('Donor Type')}>
                                    <select
                                        value={donorForm.donor_type}
                                        onChange={(e) => setDonorForm({ ...donorForm, donor_type: e.target.value })}
                                    >
                                        <option value="DBD">{t('DBD (Donation after Brain Death)')}</option>
                                        <option value="DCD">{t('DCD (Donation after Circulatory Death)')}</option>
                                        <option value="LIVING">{t('LIVING (Living Donor)')}</option>
                                    </select>
                                </Field>

                                <Field label={t('Chronological Age')}>
                                    <input
                                        type="number"
                                        min="0"
                                        max="120"
                                        step="0.1"
                                        required
                                        value={donorForm.chronological_age}
                                        onChange={(e) => setDonorForm({ ...donorForm, chronological_age: e.target.value })}
                                    />
                                </Field>

                                <Field label={t('Biological Sex')}>
                                    <select
                                        value={donorForm.biological_sex}
                                        onChange={(e) => setDonorForm({ ...donorForm, biological_sex: e.target.value })}
                                    >
                                        <option value="MALE">{t('Male')}</option>
                                        <option value="FEMALE">{t('Female')}</option>
                                        <option value="OTHER">{t('Other')}</option>
                                        <option value="UNKNOWN">{t('Unknown')}</option>
                                    </select>
                                </Field>

                                <Field label={t('Confirmed Blood Group')}>
                                    <select
                                        value={donorForm.blood_type}
                                        onChange={(e) => setDonorForm({ ...donorForm, blood_type: e.target.value })}
                                    >
                                        {BLOOD_TYPES.map((bg) => (
                                            <option key={bg} value={bg}>{bg}</option>
                                        ))}
                                    </select>
                                </Field>

                                <div style={{ gridColumn: '1 / -1', marginTop: '0.5rem' }}>
                                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                                        <input
                                            type="checkbox"
                                            checked={donorForm.graft_assessment_verified}
                                            onChange={(e) => setDonorForm({ ...donorForm, graft_assessment_verified: e.target.checked })}
                                        />
                                        <span>{t('Graft direct surgical inspection verified (macroscopic/microscopic suitability)')}</span>
                                    </label>
                                </div>

                                <Field label={t('Inspection & Biopsy Notes')} style={{ gridColumn: '1 / -1' }}>
                                    <textarea
                                        rows="3"
                                        value={donorForm.graft_inspection_notes}
                                        onChange={(e) => setDonorForm({ ...donorForm, graft_inspection_notes: e.target.value })}
                                        placeholder={t('Enter ischemic times, steatosis score, perfusion quality…')}
                                    />
                                </Field>

                                <div style={{ gridColumn: '1 / -1', marginTop: '0.75rem' }}>
                                    <button className="btn btn-primary" disabled={createDonorAction.busy}>
                                        {t('Record Donor Assessment')}
                                    </button>
                                </div>
                            </form>
                        ) : (
                            <div>
                                <p className="muted small">
                                    {t('Donor assessment has been recorded for this event. To preserve audit integrity, donor baseline records cannot be modified without clinical amendment.')}
                                </p>
                            </div>
                        )}
                    </Card>

                    {/* Donor Lab Results */}
                    {donorData?.assessment && (
                        <Card title={t('Donor Laboratory & HLA Testing')}>
                            <Alert message={createLabAction.message || verifyLabAction.message} />

                            {donorData.labs?.length > 0 ? (
                                <div style={{ marginBottom: '1.25rem', overflowX: 'auto' }}>
                                    <table className="table" style={{ width: '100%' }}>
                                        <thead>
                                            <tr>
                                                <th>{t('Panel')}</th>
                                                <th>{t('Test')}</th>
                                                <th>{t('Result')}</th>
                                                <th>{t('Facility')}</th>
                                                <th>{t('Status')}</th>
                                                <th>{t('Action')}</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {donorData.labs.map((lab) => (
                                                <tr key={lab.id}>
                                                    <td><Badge value={lab.test_panel.toLowerCase()}>{lab.test_panel}</Badge></td>
                                                    <td><strong>{lab.test_canonical_name}</strong></td>
                                                    <td>{lab.numeric_value != null ? `${lab.numeric_value} ${lab.unit_of_measure || ''}` : lab.text_value}</td>
                                                    <td>{lab.performing_facility}</td>
                                                    <td><Badge value={lab.verification_status.toLowerCase()}>{lab.verification_status}</Badge></td>
                                                    <td>
                                                        {lab.verification_status !== 'VERIFIED' && (
                                                            <button
                                                                type="button"
                                                                className="btn btn-outline btn-xs"
                                                                disabled={verifyLabAction.busy}
                                                                onClick={() => handleVerifyLab(lab.id)}
                                                            >
                                                                {t('Verify')}
                                                            </button>
                                                        )}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            ) : (
                                <Empty>{t('No laboratory results recorded for this donor assessment.')}</Empty>
                            )}

                            <h4 style={{ marginTop: '1rem', marginBottom: '0.5rem' }}>{t('Add Donor Diagnostic Test')}</h4>
                            <form className="form-grid" onSubmit={handleAddLab}>
                                <Field label={t('Test Panel')}>
                                    <select
                                        value={labForm.test_panel}
                                        onChange={(e) => setLabForm({ ...labForm, test_panel: e.target.value })}
                                    >
                                        {PANELS.map((p) => <option key={p} value={p}>{p}</option>)}
                                    </select>
                                </Field>
                                <Field label={t('Canonical Test Name')}>
                                    <input
                                        required
                                        value={labForm.test_canonical_name}
                                        onChange={(e) => setLabForm({ ...labForm, test_canonical_name: e.target.value })}
                                        placeholder="e.g. Donor HLA Genotype"
                                    />
                                </Field>
                                <Field label={t('Text Result / HLA Typing')}>
                                    <input
                                        value={labForm.text_value}
                                        onChange={(e) => setLabForm({ ...labForm, text_value: e.target.value })}
                                        placeholder="e.g. A*01:01, B*08:01"
                                    />
                                </Field>
                                <Field label={t('Performing Diagnostic Facility')}>
                                    <input
                                        value={labForm.performing_facility}
                                        onChange={(e) => setLabForm({ ...labForm, performing_facility: e.target.value })}
                                    />
                                </Field>
                                <div style={{ gridColumn: '1 / -1', marginTop: '0.5rem' }}>
                                    <button className="btn btn-outline" disabled={createLabAction.busy}>
                                        {t('Record Donor Lab')}
                                    </button>
                                </div>
                            </form>
                        </Card>
                    )}
                </div>
            )}
        </div>
    );
}
