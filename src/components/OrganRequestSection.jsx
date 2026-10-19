import { useState } from 'react';
import { api } from '../api.js';
import { Alert, Badge, Card, Empty, Field, Loading, TableWrap } from './ui.jsx';
import PhoneInput from './PhoneInput.jsx';
import { BLOOD_TYPES, formatDate, REGIONS } from '../constants.js';
import { useAction, useApi } from '../hooks.js';
import { useI18n } from '../i18n.jsx';

const ORGAN_OPTIONS = [
    { id: 'corneas', label: 'Corneas (Eyes)', kn: 'ಕಣ್ಣುಗಳು / ಕಾರ್ನಿಯಾ' },
    { id: 'kidneys', label: 'Kidneys', kn: 'ಮೂತ್ರಪಿಂಡಗಳು (ಕಿಡ್ನಿ)' },
    { id: 'liver', label: 'Liver', kn: 'ಯಕೃತ್ತು (ಲಿವರ್)' },
    { id: 'heart', label: 'Heart', kn: 'ಹೃದಯ' },
    { id: 'lungs', label: 'Lungs', kn: 'ಶ್ವಾಸಕೋಶಗಳು' },
    { id: 'pancreas', label: 'Pancreas', kn: 'ಮೇದೋಜೀರಕ ಗ್ರಂಥಿ' },
    { id: 'tissues', label: 'Tissues', kn: 'ಅಂಗಾಂಶಗಳು' },
];

export default function OrganRequestSection() {
    const { t, lang } = useI18n();
    const requestsApi = useApi('/organs/requests');
    const { data, loading, reload } = requestsApi;
    const requests = data?.requests || [];

    const [formOpen, setFormOpen] = useState(false);
    const [hospital, setHospital] = useState('');
    const [district, setDistrict] = useState(REGIONS[4]); // Bengaluru Urban default
    const [organType, setOrganType] = useState('kidneys');
    const [bloodType, setBloodType] = useState('O+');
    const [urgency, setUrgency] = useState('normal');
    const [patientName, setPatientName] = useState('');
    const [doctorName, setDoctorName] = useState('');
    const [doctorPhone, setDoctorPhone] = useState('');
    const [doctorRegNo, setDoctorRegNo] = useState('');
    const [notes, setNotes] = useState('');

    const createRequest = useAction();

    const handleSubmit = async (e) => {
        e.preventDefault();
        const res = await createRequest.run(() =>
            api('/organs/requests', {
                method: 'POST',
                body: {
                    hospital,
                    district,
                    organ_type: organType,
                    blood_type: bloodType,
                    urgency,
                    patient_name: patientName,
                    doctor_name: doctorName,
                    doctor_phone: doctorPhone,
                    doctor_reg_no: doctorRegNo,
                    notes,
                },
            })
        );

        if (res) {
            setFormOpen(false);
            setHospital('');
            setPatientName('');
            setDoctorName('');
            setDoctorPhone('');
            setDoctorRegNo('');
            setNotes('');
            try {
                const refreshed = await reload();
                if (!refreshed) {
                    createRequest.setMessage({
                        type: 'warn',
                        text: t('Organ request submitted successfully, but the list could not be refreshed. Please reload the page.'),
                    });
                }
            } catch {
                createRequest.setMessage({
                    type: 'warn',
                    text: t('Organ request submitted successfully, but the list could not be refreshed. Please reload the page.'),
                });
            }
        }
    };

    return (
        <div className="stack">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
                <div>
                    <h2>{t('Organ & Tissue Matching Requests')}</h2>
                    <p className="muted">{t('Internal hospital coordination registry for organ matching requests. Clinical allocation and legal authorization occur via NOTTO/SOTTO (Jeevasarthakathe) in accordance with the Transplantation of Human Organs Act (THOA).')}</p>
                </div>
                <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => setFormOpen((v) => !v)}
                >
                    {formOpen ? t('Close') : `+ ${t('Request Organ Match')}`}
                </button>
            </div>

            <Alert message={createRequest.message} onClose={() => createRequest.setMessage(null)} />

            {formOpen && (
                <Card title={t('Request Organ Match')}>
                    <form onSubmit={handleSubmit} className="stack">
                        <div className="form-grid">
                            <Field label={t('Organ Type')}>
                                <select value={organType} onChange={(e) => setOrganType(e.target.value)}>
                                    {ORGAN_OPTIONS.map((o) => (
                                        <option key={o.id} value={o.id}>
                                            {lang === 'kn' ? o.kn : t(o.label)}
                                        </option>
                                    ))}
                                </select>
                            </Field>
                            <Field label={t('Blood group')}>
                                <select value={bloodType} onChange={(e) => setBloodType(e.target.value)}>
                                    {BLOOD_TYPES.map((bt) => (
                                        <option key={bt} value={bt}>
                                            {bt}
                                        </option>
                                    ))}
                                </select>
                            </Field>
                            <Field label={t('Urgency')}>
                                <select value={urgency} onChange={(e) => setUrgency(e.target.value)}>
                                    <option value="normal">{t('Normal')}</option>
                                    <option value="urgent">{t('Urgent')}</option>
                                    <option value="critical">{t('Critical')}</option>
                                </select>
                            </Field>
                            <Field label={t('District / Region')}>
                                <select value={district} onChange={(e) => setDistrict(e.target.value)}>
                                    {REGIONS.map((r) => (
                                        <option key={r} value={r}>
                                            {r}
                                        </option>
                                    ))}
                                </select>
                            </Field>
                            <Field label={t('Hospital name')}>
                                <input
                                    required
                                    value={hospital}
                                    onChange={(e) => setHospital(e.target.value)}
                                    placeholder="e.g. Victoria Hospital / Manipal Hospital"
                                />
                            </Field>
                            <Field label={t('Patient name')}>
                                <input
                                    required
                                    value={patientName}
                                    onChange={(e) => setPatientName(e.target.value)}
                                    placeholder={t('Patient full name')}
                                />
                            </Field>
                            <Field label={t("Doctor's name")}>
                                <input
                                    required
                                    value={doctorName}
                                    onChange={(e) => setDoctorName(e.target.value)}
                                    placeholder="Dr."
                                />
                            </Field>
                            <Field label={t("Doctor's phone")}>
                                <PhoneInput required value={doctorPhone} onChange={(e) => setDoctorPhone(e?.target ? e.target.value : (typeof e === 'string' ? e : ''))} />
                            </Field>
                            <Field
                                label={t('KMC / NMC registration number (optional)')}
                                hint={t("As written on the doctor's blood request form.")}
                            >
                                <input
                                    maxLength={40}
                                    value={doctorRegNo}
                                    onChange={(e) => setDoctorRegNo(e.target.value)}
                                    placeholder="e.g. KMC-12345"
                                />
                            </Field>
                            <Field label={t('Notes (optional)')}>
                                <input
                                    value={notes}
                                    onChange={(e) => setNotes(e.target.value)}
                                    placeholder={t('Clinical indication / notes')}
                                />
                            </Field>
                        </div>
                        <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.5rem' }}>
                            <button type="submit" className="btn btn-primary" disabled={createRequest.busy}>
                                {createRequest.busy ? t('Saving…') : t('Submit Organ Request')}
                            </button>
                            <button type="button" className="btn btn-ghost" onClick={() => setFormOpen(false)}>
                                {t('Cancel')}
                            </button>
                        </div>
                    </form>
                </Card>
            )}

            <Card title={t('My Organ Requests')}>
                {requestsApi.error ? (
                    <Alert message={{ type: 'error', text: requestsApi.error }} />
                ) : loading ? (
                    <Loading />
                ) : !requests.length ? (
                    <Empty message={t('No organ requests submitted yet.')} />
                ) : (
                    <TableWrap>
                        <table>
                            <thead>
                                <tr>
                                    <th>{t('Date')}</th>
                                    <th>{t('Organ Type')}</th>
                                    <th>{t('Group')}</th>
                                    <th>{t('Hospital')}</th>
                                    <th>{t('District')}</th>
                                    <th>{t('Urgency')}</th>
                                    <th>{t('Status')}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {requests.map((r) => (
                                    <tr key={r.id}>
                                        <td>{formatDate(r.created_at)}</td>
                                        <td>
                                            <strong>
                                                {lang === 'kn'
                                                    ? ORGAN_OPTIONS.find((o) => o.id === r.organ_type)?.kn || r.organ_type
                                                    : t(r.organ_type.charAt(0).toUpperCase() + r.organ_type.slice(1))}
                                            </strong>
                                        </td>
                                        <td>
                                            <Badge value="blood">{r.blood_type}</Badge>
                                        </td>
                                        <td>{r.hospital}</td>
                                        <td>{r.district}</td>
                                        <td>
                                            <Badge value={r.urgency === 'critical' ? 'critical' : r.urgency === 'urgent' ? 'warn' : 'normal'}>
                                                {t(r.urgency.charAt(0).toUpperCase() + r.urgency.slice(1))}
                                            </Badge>
                                        </td>
                                        <td>
                                            <Badge value={r.status === 'matched' || r.status === 'transplanted' ? 'approved' : r.status === 'rejected' ? 'bad' : 'pending'}>
                                                {t(r.status.charAt(0).toUpperCase() + r.status.slice(1))}
                                            </Badge>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </TableWrap>
                )}
            </Card>
        </div>
    );
}
