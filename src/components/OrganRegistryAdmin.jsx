import { useState } from 'react';
import { api } from '../api.js';
import { Alert, Badge, Card, Empty, Field, Loading, TableWrap } from './ui.jsx';
import { formatDate } from '../constants.js';
import { useAction, useApi } from '../hooks.js';
import { useI18n } from '../i18n.jsx';
import OrganTransportSection from './OrganTransportSection.jsx';

export default function OrganRegistryAdmin() {
    const { t } = useI18n();
    const [subTab, setSubTab] = useState('pledges');
    const [selectedTransportReqId, setSelectedTransportReqId] = useState(null);

    const pledgesApi = useApi('/organs/pledges');
    const requestsApi = useApi('/organs/requests');

    const updateStatus = useAction();
    const [selectedReq, setSelectedReq] = useState(null);
    const [newStatus, setNewStatus] = useState('approved');
    const [rejectionReason, setRejectionReason] = useState('');

    const pledges = pledgesApi.data?.pledges || [];
    const requests = requestsApi.data?.requests || [];

    const handleStatusUpdate = async (e) => {
        e.preventDefault();
        if (!selectedReq) return;
        const res = await updateStatus.run(() =>
            api(`/organs/requests/${selectedReq.id}/status`, {
                method: 'PUT',
                body: { status: newStatus, rejection_reason: rejectionReason },
            })
        );
        if (res) {
            setSelectedReq(null);
            requestsApi.reload();
        }
    };

    return (
        <div className="stack">
            <div style={{ display: 'flex', gap: '0.5rem', borderBottom: '1px solid var(--border, #e5e0dc)', paddingBottom: '0.75rem' }}>
                <button
                    type="button"
                    className={`btn btn-sm ${subTab === 'pledges' ? 'btn-primary' : 'btn-ghost'}`}
                    onClick={() => setSubTab('pledges')}
                >
                    {t('Organ Donor Registry')} ({pledges.length})
                </button>
                <button
                    type="button"
                    className={`btn btn-sm ${subTab === 'requests' ? 'btn-primary' : 'btn-ghost'}`}
                    onClick={() => setSubTab('requests')}
                >
                    {t('Hospital Match Requests')} ({requests.length})
                </button>
                <button
                    type="button"
                    className={`btn btn-sm ${subTab === 'transports' ? 'btn-primary' : 'btn-ghost'}`}
                    onClick={() => setSubTab('transports')}
                >
                    {t('Organ Transports & Routing')}
                </button>
            </div>

            <Alert message={updateStatus.message} onClose={() => updateStatus.setMessage(null)} />

            {subTab === 'pledges' ? (
                <Card title={t('Karnataka Organ & Tissue Donor Pledges')}>
                    {pledgesApi.loading ? (
                        <Loading />
                    ) : !pledges.length ? (
                        <Empty message={t('No organ pledges registered yet.')} />
                    ) : (
                        <TableWrap>
                            <table>
                                <thead>
                                    <tr>
                                        <th>{t('Date')}</th>
                                        <th>{t('Name')}</th>
                                        <th>{t('District')}</th>
                                        <th>{t('Group')}</th>
                                        <th>{t('Pledged Organs')}</th>
                                        <th>{t('Emergency Contact')}</th>
                                        <th>{t('Status')}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {pledges.map((p) => {
                                        const orgs = Array.isArray(p.organs) ? p.organs : JSON.parse(p.organs || '[]');
                                        return (
                                            <tr key={p.id}>
                                                <td>{formatDate(p.pledge_date)}</td>
                                                <td>
                                                    <strong>{p.name}</strong>
                                                    <div className="muted small">{p.email} · {p.phone}</div>
                                                </td>
                                                <td>{p.region || 'Karnataka'}</td>
                                                <td>
                                                    <Badge value="blood">{p.blood_type || '-'}</Badge>
                                                </td>
                                                <td>
                                                    <span style={{ fontSize: '0.85rem' }}>
                                                        {orgs.map((o) => t(o.charAt(0).toUpperCase() + o.slice(1))).join(', ')}
                                                    </span>
                                                </td>
                                                <td>
                                                    <div>{p.emergency_contact_name} ({p.emergency_contact_relation})</div>
                                                    <div className="muted small">{p.emergency_contact_phone}</div>
                                                </td>
                                                <td>
                                                    <Badge value={p.status === 'active' ? 'approved' : 'bad'}>
                                                        {t(p.status.charAt(0).toUpperCase() + p.status.slice(1))}
                                                    </Badge>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </TableWrap>
                    )}
                </Card>
            ) : subTab === 'requests' ? (
                <Card title={t('Hospital Organ Match Requests')}>
                    {selectedReq && (
                        <div style={{ background: 'var(--surface-sunken, #f8f6f5)', padding: '1rem', borderRadius: '8px', marginBottom: '1.5rem', border: '1px solid var(--border, #e5e0dc)' }}>
                            <h3>{t('Update Request Status')} - #{selectedReq.id} ({selectedReq.organ_type})</h3>
                            <form onSubmit={handleStatusUpdate} className="stack" style={{ marginTop: '0.75rem' }}>
                                <div className="form-grid">
                                    <Field label={t('Status')}>
                                        <select value={newStatus} onChange={(e) => setNewStatus(e.target.value)}>
                                            <option value="pending">{t('Pending')}</option>
                                            <option value="approved">{t('Approved')}</option>
                                            <option value="matched">{t('Matched')}</option>
                                            <option value="transplanted">{t('Transplanted')}</option>
                                            <option value="rejected">{t('Rejected')}</option>
                                        </select>
                                    </Field>
                                    {newStatus === 'rejected' && (
                                        <Field label={t('Rejection reason')}>
                                            <input
                                                required
                                                value={rejectionReason}
                                                onChange={(e) => setRejectionReason(e.target.value)}
                                                placeholder={t('Reason')}
                                            />
                                        </Field>
                                    )}
                                </div>
                                <div style={{ display: 'flex', gap: '0.5rem' }}>
                                    <button type="submit" className="btn btn-primary" disabled={updateStatus.busy}>
                                        {updateStatus.busy ? t('Saving…') : t('Save changes')}
                                    </button>
                                    <button type="button" className="btn btn-ghost" onClick={() => setSelectedReq(null)}>
                                        {t('Cancel')}
                                    </button>
                                </div>
                            </form>
                        </div>
                    )}

                    {requestsApi.loading ? (
                        <Loading />
                    ) : !requests.length ? (
                        <Empty message={t('No organ requests registered.')} />
                    ) : (
                        <TableWrap>
                            <table>
                                <thead>
                                    <tr>
                                        <th>{t('Date')}</th>
                                        <th>{t('Organ Type')}</th>
                                        <th>{t('Group')}</th>
                                        <th>{t('Hospital')}</th>
                                        <th>{t('Patient')}</th>
                                        <th>{t('Doctor')}</th>
                                        <th>{t('Status')}</th>
                                        <th>{t('Actions')}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {requests.map((r) => (
                                        <tr key={r.id}>
                                            <td>{formatDate(r.created_at)}</td>
                                            <td>
                                                <strong>{t(r.organ_type.charAt(0).toUpperCase() + r.organ_type.slice(1))}</strong>
                                            </td>
                                            <td>
                                                <Badge value="blood">{r.blood_type}</Badge>
                                            </td>
                                            <td>
                                                <div>{r.hospital}</div>
                                                <div className="muted small">{r.district}</div>
                                            </td>
                                            <td>{r.patient_name || r.recipient_name}</td>
                                            <td>
                                                <div>{r.doctor_name}</div>
                                                <div className="muted small">{r.doctor_phone} {r.doctor_reg_no ? `(${r.doctor_reg_no})` : ''}</div>
                                            </td>
                                            <td>
                                                <Badge value={r.status === 'matched' || r.status === 'transplanted' ? 'approved' : r.status === 'rejected' ? 'bad' : 'pending'}>
                                                    {t(r.status.charAt(0).toUpperCase() + r.status.slice(1))}
                                                </Badge>
                                            </td>
                                            <td>
                                                <div style={{ display: 'flex', gap: '0.35rem' }}>
                                                    <button
                                                        type="button"
                                                        className="btn btn-xs btn-secondary"
                                                        onClick={() => {
                                                            setSelectedReq(r);
                                                            setNewStatus(r.status);
                                                            setRejectionReason(r.rejection_reason || '');
                                                        }}
                                                    >
                                                        {t('Update')}
                                                    </button>
                                                    {['approved', 'matched'].includes(r.status) && (
                                                        <button
                                                            type="button"
                                                            className="btn btn-xs btn-primary"
                                                            onClick={() => {
                                                                setSelectedTransportReqId(r.id);
                                                                setSubTab('transports');
                                                            }}
                                                        >
                                                            {t('Transport')}
                                                        </button>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </TableWrap>
                    )}
                </Card>
            ) : (
                <OrganTransportSection
                    initialRequestId={selectedTransportReqId}
                    onTransportUpdated={() => { requestsApi.reload(); }}
                />
            )}
        </div>
    );
}
