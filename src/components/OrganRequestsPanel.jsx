import { useMemo, useState } from 'react';
import { Badge, Card, Empty, Field, Loading, TableWrap, Alert } from './ui.jsx';
import { formatDate } from '../constants.js';
import { useApi } from '../hooks.js';
import { useI18n } from '../i18n.jsx';

const STATUSES = ['pending', 'approved', 'matched', 'transplanted', 'rejected', 'cancelled'];

export default function OrganRequestsPanel() {
    const { t } = useI18n();
    const [status, setStatus] = useState('all');
    const { data, error, loading } = useApi('/organs/requests');
    const requests = useMemo(() => (data?.requests || []).filter((request) => status === 'all' || request.status === status), [data, status]);

    return (
        <div className="stack">
            <div className="page-head">
                <h2>{t('Organ Requests')}</h2>
                <p className="muted">{t('Request records are informational only. They do not establish clinical compatibility, allocation priority, or authorization.')}</p>
            </div>
            <Card title={t('Organ Requests')} actions={(
                <Field label={t('Filter by status')}>
                    <select value={status} onChange={(event) => setStatus(event.target.value)}>
                        <option value="all">{t('All statuses')}</option>
                        {STATUSES.map((value) => <option key={value} value={value}>{t(value.charAt(0).toUpperCase() + value.slice(1))}</option>)}
                    </select>
                </Field>
            )}>
                {loading ? <Loading /> : error ? <Alert message={{ type: 'error', text: error }} /> : !requests.length ? (
                    <Empty>{t(status === 'all' ? 'No organ requests are available.' : 'No organ requests match this status.')}</Empty>
                ) : (
                    <TableWrap>
                        <thead><tr>
                            <th>{t('Date')}</th><th>{t('Organ Type')}</th><th>{t('Group')}</th>
                            <th>{t('Hospital')}</th><th>{t('District')}</th><th>{t('Urgency')}</th><th>{t('Status')}</th>
                        </tr></thead>
                        <tbody>{requests.map((request) => (
                            <tr key={request.id}>
                                <td>{formatDate(request.created_at)}</td>
                                <td>{t(request.organ_type.charAt(0).toUpperCase() + request.organ_type.slice(1))}</td>
                                <td><Badge value="blood">{request.blood_type}</Badge></td>
                                <td>{request.hospital}</td><td>{request.district}</td>
                                <td><Badge value={request.urgency === 'critical' ? 'critical' : request.urgency === 'urgent' ? 'warn' : 'normal'}>{t(request.urgency.charAt(0).toUpperCase() + request.urgency.slice(1))}</Badge></td>
                                <td><Badge value={request.status === 'matched' || request.status === 'transplanted' ? 'approved' : request.status === 'rejected' ? 'bad' : 'pending'}>{t(request.status.charAt(0).toUpperCase() + request.status.slice(1))}</Badge></td>
                            </tr>
                        ))}</tbody>
                    </TableWrap>
                )}
            </Card>
        </div>
    );
}
