import { useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Alert, Badge, Card, Field } from './ui.jsx';
import PhoneInput from './PhoneInput.jsx';
import { useAction, useApi } from '../hooks.js';
import { useI18n } from '../i18n.jsx';
import { downloadOrganPledgeCard } from '../utils/organPledgeCard.js';

const ALL_ORGANS = [
    { id: 'corneas', label: 'Corneas (Eyes)', kn: 'ಕಣ್ಣುಗಳು / ಕಾರ್ನಿಯಾ' },
    { id: 'kidneys', label: 'Kidneys', kn: 'ಮೂತ್ರಪಿಂಡಗಳು (ಕಿಡ್ನಿ)' },
    { id: 'liver', label: 'Liver', kn: 'ಯಕೃತ್ತು (ಲಿವರ್)' },
    { id: 'heart', label: 'Heart', kn: 'ಹೃದಯ' },
    { id: 'lungs', label: 'Lungs', kn: 'ಶ್ವಾಸಕೋಶಗಳು' },
    { id: 'pancreas', label: 'Pancreas', kn: 'ಮೇದೋಜೀರಕ ಗ್ರಂಥಿ' },
    { id: 'tissues', label: 'Tissues', kn: 'ಅಂಗಾಂಶಗಳು (ಚರ್ಮ, ಮೂಳೆ, ಕವಾಟಗಳು)' },
];

export default function OrganPledgeSection() {
    const { user } = useAuth();
    const { t, lang } = useI18n();
    const pledgeApi = useApi('/organs/my-pledge');
    const { reload } = pledgeApi;
    const pledge = pledgeApi.data?.pledge;

    const [isEditing, setIsEditing] = useState(false);
    const [selectedOrgans, setSelectedOrgans] = useState(['corneas', 'kidneys', 'liver', 'heart', 'lungs', 'pancreas', 'tissues']);
    const [emergencyName, setEmergencyName] = useState('');
    const [emergencyPhone, setEmergencyPhone] = useState('');
    const [emergencyRelation, setEmergencyRelation] = useState('Parent');
    const [solemnConsent, setSolemnConsent] = useState(false);

    const submitPledge = useAction();
    const revokePledge = useAction();

    const handleSelectAll = (e) => {
        if (e.target.checked) {
            setSelectedOrgans(ALL_ORGANS.map((o) => o.id));
        } else {
            setSelectedOrgans([]);
        }
    };

    const toggleOrgan = (id) => {
        setSelectedOrgans((prev) => (prev.includes(id) ? prev.filter((o) => o !== id) : [...prev, id]));
    };

    const startEdit = () => {
        if (pledge) {
            const orgs = Array.isArray(pledge.organs) ? pledge.organs : JSON.parse(pledge.organs || '[]');
            setSelectedOrgans(orgs);
            setEmergencyName(pledge.emergency_contact_name || '');
            setEmergencyPhone(pledge.emergency_contact_phone || '');
            setEmergencyRelation(pledge.emergency_contact_relation || 'Parent');
        }
        setIsEditing(true);
    };

    const handlePledgeSubmit = async (e) => {
        e.preventDefault();
        if (!selectedOrgans.length) {
            submitPledge.setMessage({ type: 'error', text: t('Please select at least one organ or tissue to pledge') });
            return;
        }
        if (!solemnConsent) {
            submitPledge.setMessage({ type: 'error', text: t('Please confirm your solemn pledge') });
            return;
        }

        const res = await submitPledge.run(() =>
            api('/organs/pledge', {
                method: 'POST',
                body: {
                    organs: selectedOrgans,
                    emergency_contact_name: emergencyName,
                    emergency_contact_phone: emergencyPhone,
                    emergency_contact_relation: emergencyRelation,
                },
            })
        );

        if (res) {
            setIsEditing(false);
            reload();
        }
    };

    const handleRevoke = async () => {
        if (!window.confirm(t('Are you sure you want to revoke your organ donation pledge?'))) return;
        await revokePledge.run(() => api('/organs/pledge', { method: 'DELETE' }));
        reload();
    };

    const hasActivePledge = pledge && pledge.status === 'active';

    return (
        <div className="stack">
            <Card title={t('Karnataka Voluntary Organ & Tissue Donor Registry')}>
                <p className="muted">
                    {t('One organ donor can save up to eight lives and improve over seventy-five more.')}{' '}
                    {t('SOTTO / Jeevasarthakathe Karnataka Guidelines')}
                </p>

                <div
                    style={{
                        background: 'var(--surface-sunken, #f8f6f5)',
                        border: '1px solid var(--border, #e5e0dc)',
                        borderLeft: '4px solid #0284c7',
                        borderRadius: '8px',
                        padding: '1rem',
                        margin: '1rem 0',
                    }}
                >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
                        <div style={{ flex: '1 1 320px' }}>
                            <strong style={{ display: 'block', marginBottom: '0.25rem', color: 'var(--text-heading, #1c1917)' }}>
                                {t('Official National Organ Pledge (NOTTO / ABDM)')}
                            </strong>
                            <p className="muted small" style={{ margin: 0, lineHeight: 1.45 }}>
                                {t('To register an official, statutory organ donation pledge under the Government of India, complete your registration on the National Organ and Tissue Transplant Organisation (NOTTO) portal. This link opens an external government website. Local hospital registry pledges express personal intent but do not substitute for or verify official NOTTO registration.')}
                            </p>
                        </div>
                        <div>
                            <a
                                href="https://notto.abdm.gov.in"
                                target="_blank"
                                rel="noopener noreferrer"
                                className="btn btn-secondary"
                                style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '0.5rem', whiteSpace: 'nowrap' }}
                            >
                                <span>{t('Register on Official NOTTO Portal')}</span>
                                <span aria-hidden="true">↗</span>
                            </a>
                        </div>
                    </div>
                </div>

                <Alert message={submitPledge.message} onClose={() => submitPledge.setMessage(null)} />
                <Alert message={revokePledge.message} onClose={() => revokePledge.setMessage(null)} />

                {hasActivePledge && !isEditing ? (
                    <div className="stack" style={{ marginTop: '1rem' }}>
                        <div
                            style={{
                                background: 'linear-gradient(135deg, #85131a 0%, #b3202a 60%, #750e14 100%)',
                                color: '#fff',
                                padding: '1.5rem',
                                borderRadius: '12px',
                                boxShadow: '0 4px 15px rgba(0,0,0,0.15)',
                            }}
                        >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                                <div>
                                    <span style={{ fontSize: '0.75rem', color: '#fde047', fontWeight: 'bold', textTransform: 'uppercase', letterSpacing: '0.3px', display: 'block', lineHeight: 1.3 }}>
                                        {t('Hospital Donor Intent Registry Card — Informational Only; Not a Government Certificate')}
                                    </span>
                                    <h2 style={{ margin: '0.2rem 0', color: '#fff', fontSize: '1.4rem' }}>{t('Voluntary Organ Donor Pledge Card')}</h2>
                                    <p style={{ margin: 0, opacity: 0.9, fontSize: '0.85rem' }}>{t('Karnataka Voluntary Organ & Tissue Donor Registry')}</p>
                                </div>
                                <Badge value="approved">{user.blood_type || t('Pledged')}</Badge>
                            </div>

                            <div className="two-col" style={{ fontSize: '0.9rem', marginBottom: '1rem' }}>
                                <div>
                                    <span style={{ opacity: 0.8, fontSize: '0.8rem' }}>{t('Donor')}</span>
                                    <div style={{ fontWeight: 'bold', fontSize: '1.1rem' }}>{user.name}</div>
                                    <div style={{ opacity: 0.9 }}>{user.region || 'Karnataka'}</div>
                                </div>
                                <div>
                                    <span style={{ opacity: 0.8, fontSize: '0.8rem' }}>{t('Emergency Contact Name')}</span>
                                    <div style={{ fontWeight: 'bold' }}>{pledge.emergency_contact_name} ({pledge.emergency_contact_relation})</div>
                                    <div style={{ opacity: 0.9 }}>{pledge.emergency_contact_phone}</div>
                                </div>
                            </div>

                            <div style={{ borderTop: '1px solid rgba(255,255,255,0.2)', paddingTop: '0.75rem', fontSize: '0.85rem' }}>
                                <span style={{ opacity: 0.8 }}>{t('Pledged Organs')}: </span>
                                <strong style={{ color: '#fef08a' }}>
                                    {(Array.isArray(pledge.organs) ? pledge.organs : JSON.parse(pledge.organs || '[]'))
                                        .map((o) => (lang === 'kn' ? ALL_ORGANS.find((x) => x.id === o)?.kn || o : t(o.charAt(0).toUpperCase() + o.slice(1))))
                                        .join(', ')}
                                </strong>
                            </div>

                            <div style={{ borderTop: '1px solid rgba(255,255,255,0.15)', paddingTop: '0.5rem', marginTop: '0.5rem', fontSize: '0.8rem', opacity: 0.9 }}>
                                <span>{t('Official National Registration')}: </span>
                                <a
                                    href="https://notto.abdm.gov.in"
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    style={{ color: '#fef08a', textDecoration: 'underline' }}
                                >
                                    https://notto.abdm.gov.in
                                </a>
                            </div>
                        </div>

                        <p className="muted small" style={{ margin: '0.25rem 0', lineHeight: 1.4 }}>
                            {t('Disclaimer: This voluntary pledge card reflects personal donation intent in alignment with Jeevasarthakathe guidelines. It is not an official government-issued ID or statutory NOTTO registration. Legal consent must be reaffirmed by legal next of kin.')}{' '}
                            {t('For official national registration, please visit the')} <a href="https://notto.abdm.gov.in" target="_blank" rel="noopener noreferrer">https://notto.abdm.gov.in</a>.
                        </p>

                        <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.5rem', flexWrap: 'wrap' }}>
                            <button
                                type="button"
                                className="btn btn-primary"
                                onClick={() => downloadOrganPledgeCard(pledge, user)}
                            >
                                {t('Download Organ Donor Card')}
                            </button>
                            <button type="button" className="btn btn-secondary" onClick={startEdit}>
                                {t('Save changes')}
                            </button>
                            <button
                                type="button"
                                className="btn btn-ghost"
                                style={{ color: '#b3202a' }}
                                onClick={handleRevoke}
                                disabled={revokePledge.busy}
                            >
                                {t('Cancel')}
                            </button>
                        </div>
                    </div>
                ) : (
                    <form onSubmit={handlePledgeSubmit} className="stack" style={{ marginTop: '1rem' }}>
                        <fieldset>
                            <legend style={{ fontWeight: 'bold', marginBottom: '0.5rem' }}>{t('Select Organs & Tissues to Pledge')}</legend>
                            <div style={{ marginBottom: '0.75rem' }}>
                                <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 'bold', cursor: 'pointer' }}>
                                    <input
                                        type="checkbox"
                                        checked={selectedOrgans.length === ALL_ORGANS.length}
                                        onChange={handleSelectAll}
                                    />
                                    {t('All Organs & Tissues')}
                                </label>
                            </div>

                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '0.5rem' }}>
                                {ALL_ORGANS.map((organ) => (
                                    <label
                                        key={organ.id}
                                        style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '0.5rem',
                                            padding: '0.5rem 0.75rem',
                                            background: 'var(--surface-sunken, #f8f6f5)',
                                            borderRadius: '6px',
                                            cursor: 'pointer',
                                            border: selectedOrgans.includes(organ.id) ? '1px solid #b3202a' : '1px solid transparent',
                                        }}
                                    >
                                        <input
                                            type="checkbox"
                                            checked={selectedOrgans.includes(organ.id)}
                                            onChange={() => toggleOrgan(organ.id)}
                                        />
                                        <span>{lang === 'kn' ? organ.kn : t(organ.label)}</span>
                                    </label>
                                ))}
                            </div>
                        </fieldset>

                        <div className="form-grid">
                            <Field label={t('Emergency Contact Name')}>
                                <input
                                    required
                                    value={emergencyName}
                                    onChange={(e) => setEmergencyName(e.target.value)}
                                    placeholder={t('Name of family member / nominee')}
                                />
                            </Field>
                            <Field label={t('Relationship')}>
                                <select value={emergencyRelation} onChange={(e) => setEmergencyRelation(e.target.value)}>
                                    <option value="Parent">{t('Parent')}</option>
                                    <option value="Spouse">{t('Spouse')}</option>
                                    <option value="Sibling">{t('Sibling')}</option>
                                    <option value="Child">{t('Child')}</option>
                                    <option value="Friend / Relative">{t('Friend / Relative')}</option>
                                </select>
                            </Field>
                            <Field label={t('Emergency Contact Phone')}>
                                <PhoneInput required value={emergencyPhone} onChange={(e) => setEmergencyPhone(e?.target ? e.target.value : (typeof e === 'string' ? e : ''))} />
                            </Field>
                        </div>

                        <div style={{ background: 'var(--surface-sunken, #f8f6f5)', padding: '1rem', borderRadius: '8px', borderLeft: '4px solid #b3202a' }}>
                            <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', cursor: 'pointer' }}>
                                <input
                                    type="checkbox"
                                    required
                                    checked={solemnConsent}
                                    onChange={(e) => setSolemnConsent(e.target.checked)}
                                    style={{ marginTop: '0.2rem' }}
                                />
                                <span style={{ fontSize: '0.9rem', lineHeight: 1.4 }}>
                                    {t('I solemnly pledge to donate my organs and tissues after my death to save and enhance human lives.')}
                                </span>
                            </label>
                        </div>

                        <div style={{ display: 'flex', gap: '0.75rem' }}>
                            <button type="submit" className="btn btn-primary" disabled={submitPledge.busy}>
                                {submitPledge.busy ? t('Saving…') : t('Pledge Your Organs')}
                            </button>
                            {hasActivePledge && (
                                <button type="button" className="btn btn-ghost" onClick={() => setIsEditing(false)}>
                                    {t('Cancel')}
                                </button>
                            )}
                        </div>
                    </form>
                )}
            </Card>
        </div>
    );
}
