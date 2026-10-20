import { useState, useEffect } from 'react';
import { api } from '../api.js';
import { Alert, Badge, Card, Empty, Field, Loading, TableWrap } from './ui.jsx';
import OrganTransportMap from './OrganTransportMap.jsx';
import { formatDateTime } from '../constants.js';
import { useAction, useApi } from '../hooks.js';
import { useI18n } from '../i18n.jsx';

export default function OrganTransportSection({ initialRequestId = null, onTransportUpdated = null }) {
    const { t } = useI18n();
    const transportsApi = useApi('/organs/transports');
    const requestsApi = useApi('/organs/requests');
    const centresApi = useApi('/organs/matching/centres');

    const authorizeAction = useAction();
    const statusAction = useAction();
    const routeAction = useAction();

    const [selectedTransportId, setSelectedTransportId] = useState(null);
    const [transportRouteData, setTransportRouteData] = useState(null);
    const [statusUpdate, setStatusUpdate] = useState({ status: 'in_transit', notes: '' });
    const [showAuthorizeForm, setShowAuthorizeForm] = useState(Boolean(initialRequestId));

    const [newAuth, setNewAuth] = useState({
        request_id: initialRequestId || '',
        origin_centre_id: '',
        destination_centre_id: '',
        notes: '',
    });

    const transports = transportsApi.data?.transports || [];
    const requests = requestsApi.data?.requests || [];
    const centres = centresApi.data?.centres || [];

    // Filter approved or matched requests eligible for transport authorization
    const eligibleRequests = requests.filter((r) => r.status === 'approved' || r.status === 'matched');
    const verifiedRetrievalCentres = centres.filter((c) => c.is_verified && c.retrieval_authorized && Number.isFinite(c.latitude) && Number.isFinite(c.longitude));
    const verifiedTransplantCentres = centres.filter((c) => c.is_verified && c.transplant_authorized && Number.isFinite(c.latitude) && Number.isFinite(c.longitude));

    const loadTransportRoute = async (transportId) => {
        setSelectedTransportId(transportId);
        setTransportRouteData(null);
        const res = await routeAction.run(() => api(`/organs/transports/${transportId}/route`));
        if (res) {
            setTransportRouteData(res);
        }
    };

    useEffect(() => {
        if (transports.length > 0 && !selectedTransportId) {
            loadTransportRoute(transports[0].id);
        }
    }, [transports]);

    const handleAuthorizeSubmit = async (e) => {
        e.preventDefault();
        const res = await authorizeAction.run(() =>
            api('/organs/transports', {
                method: 'POST',
                body: newAuth,
            })
        );
        if (res) {
            setNewAuth({ request_id: '', origin_centre_id: '', destination_centre_id: '', notes: '' });
            setShowAuthorizeForm(false);
            transportsApi.reload();
            if (onTransportUpdated) onTransportUpdated();
            if (res.transport_id) loadTransportRoute(res.transport_id);
        }
    };

    const handleStatusTransition = async (e) => {
        e.preventDefault();
        if (!selectedTransportId) return;
        const res = await statusAction.run(() =>
            api(`/organs/transports/${selectedTransportId}/status`, {
                method: 'PATCH',
                body: statusUpdate,
            })
        );
        if (res) {
            setStatusUpdate({ status: 'in_transit', notes: '' });
            transportsApi.reload();
            loadTransportRoute(selectedTransportId);
            if (onTransportUpdated) onTransportUpdated();
        }
    };

    const selectedTransport = transports.find((t) => t.id === selectedTransportId);

    const getStatusBadge = (status) => {
        switch (status) {
            case 'delivered':
                return <Badge value="approved">{t('Delivered')}</Badge>;
            case 'in_transit':
                return <Badge value="warn">{t('In Transit')}</Badge>;
            case 'cancelled':
                return <Badge value="bad">{t('Cancelled')}</Badge>;
            default:
                return <Badge value="pending">{t('Authorized')}</Badge>;
        }
    };

    return (
        <div className="stack" style={{ gap: '1.25rem' }}>
            <Card title={t('Organ Transport Routing & Road Transit')}>
                <p>
                    {t('Transport dispatch and route navigation between verified retrieval and transplant hospitals. Road route calculation is powered by Geoapify.')}
                </p>
                <p className="muted small">
                    {t('Clinical allocation and organ request approval remain separate from route computation. Fetching road routes never changes request status.')}
                </p>
            </Card>

            <Alert message={authorizeAction.message} onClose={() => authorizeAction.setMessage(null)} />
            <Alert message={statusAction.message} onClose={() => statusAction.setMessage(null)} />

            {/* Authorize Transport Form */}
            {eligibleRequests.length > 0 && (
                <Card title={t('Authorize Organ Transport')}>
                    {!showAuthorizeForm ? (
                        <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => setShowAuthorizeForm(true)}
                        >
                            + {t('Authorize Transport for Approved Organ')}
                        </button>
                    ) : (
                        <form onSubmit={handleAuthorizeSubmit} className="form-grid">
                            <Field label={t('Approved Organ Request')}>
                                <select
                                    required
                                    value={newAuth.request_id}
                                    onChange={(e) => setNewAuth({ ...newAuth, request_id: e.target.value })}
                                >
                                    <option value="">{t('Select approved request')}</option>
                                    {eligibleRequests.map((r) => (
                                        <option key={r.id} value={r.id}>
                                            #{r.id} · {t(r.organ_type)} ({r.blood_type}) · {r.hospital} · [{t(r.status)}]
                                        </option>
                                    ))}
                                </select>
                            </Field>

                            <Field label={t('Origin Hospital (Retrieval Centre)')}>
                                <select
                                    required
                                    value={newAuth.origin_centre_id}
                                    onChange={(e) => setNewAuth({ ...newAuth, origin_centre_id: e.target.value })}
                                >
                                    <option value="">{t('Select origin hospital')}</option>
                                    {verifiedRetrievalCentres.map((c) => (
                                        <option key={c.id} value={c.id}>
                                            {c.name} · #{c.id} ({c.latitude?.toFixed(4)}, {c.longitude?.toFixed(4)})
                                        </option>
                                    ))}
                                </select>
                            </Field>

                            <Field label={t('Destination Hospital (Transplant Centre)')}>
                                <select
                                    required
                                    value={newAuth.destination_centre_id}
                                    onChange={(e) => setNewAuth({ ...newAuth, destination_centre_id: e.target.value })}
                                >
                                    <option value="">{t('Select destination hospital')}</option>
                                    {verifiedTransplantCentres.map((c) => (
                                        <option key={c.id} value={c.id}>
                                            {c.name} · #{c.id} ({c.latitude?.toFixed(4)}, {c.longitude?.toFixed(4)})
                                        </option>
                                    ))}
                                </select>
                            </Field>

                            <Field label={t('Transport Authorization Notes')}>
                                <input
                                    maxLength="500"
                                    value={newAuth.notes}
                                    onChange={(e) => setNewAuth({ ...newAuth, notes: e.target.value })}
                                    placeholder={t('e.g. Clinical transport authorized, green corridor requested')}
                                />
                            </Field>

                            <div style={{ display: 'flex', gap: '0.5rem', gridColumn: '1 / -1' }}>
                                <button type="submit" className="btn btn-primary" disabled={authorizeAction.busy}>
                                    {authorizeAction.busy ? t('Authorizing…') : t('Confirm Transport Authorization')}
                                </button>
                                <button type="button" className="btn btn-ghost" onClick={() => setShowAuthorizeForm(false)}>
                                    {t('Cancel')}
                                </button>
                            </div>
                        </form>
                    )}
                </Card>
            )}

            {/* List of Authorized Transports */}
            <Card title={`${t('Authorized Organ Transports')} (${transports.length})`}>
                {transportsApi.loading ? (
                    <Loading />
                ) : !transports.length ? (
                    <Empty message={t('No organ transports authorized yet.')} />
                ) : (
                    <TableWrap>
                        <table>
                            <thead>
                                <tr>
                                    <th>{t('Transport ID')}</th>
                                    <th>{t('Organ')}</th>
                                    <th>{t('Origin Hospital')}</th>
                                    <th>{t('Destination Hospital')}</th>
                                    <th>{t('Status')}</th>
                                    <th>{t('Authorized At')}</th>
                                    <th>{t('Actions')}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {transports.map((tr) => (
                                    <tr
                                        key={tr.id}
                                        style={{
                                            backgroundColor: tr.id === selectedTransportId ? 'var(--surface-sunken, #f8f6f5)' : undefined,
                                        }}
                                    >
                                        <td><strong>#{tr.id}</strong></td>
                                        <td>
                                            <strong>{t(tr.organ_type)}</strong>
                                            <div className="muted small">{t('Request')} #{tr.request_id}</div>
                                        </td>
                                        <td>
                                            <div>{tr.origin_name}</div>
                                            <div className="muted small">#{tr.origin_centre_id}</div>
                                        </td>
                                        <td>
                                            <div>{tr.destination_name}</div>
                                            <div className="muted small">#{tr.destination_centre_id}</div>
                                        </td>
                                        <td>{getStatusBadge(tr.status)}</td>
                                        <td>{formatDateTime(tr.authorized_at)}</td>
                                        <td>
                                            <button
                                                type="button"
                                                className={`btn btn-xs ${tr.id === selectedTransportId ? 'btn-primary' : 'btn-secondary'}`}
                                                onClick={() => loadTransportRoute(tr.id)}
                                            >
                                                {t('View Route')}
                                            </button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </TableWrap>
                )}
            </Card>

            {/* Selected Transport Route & Transit Map */}
            {selectedTransport && (
                <Card title={`${t('Road Route & Transit Details')} - #${selectedTransport.id}`}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1rem' }}>
                        <div>
                            <span style={{ fontSize: '1.1rem', fontWeight: 600 }}>
                                {selectedTransport.origin_name} &rarr; {selectedTransport.destination_name}
                            </span>
                            <div className="muted small">
                                {t('Organ')}: {t(selectedTransport.organ_type)} · {t('Request')} #{selectedTransport.request_id} · {t('Authorized by')}: {selectedTransport.authorizer_name}
                            </div>
                        </div>
                        <div>
                            {getStatusBadge(selectedTransport.status)}
                        </div>
                    </div>

                    {routeAction.busy ? (
                        <Loading />
                    ) : (
                        <OrganTransportMap
                            origin={transportRouteData?.origin || {
                                name: selectedTransport.origin_name,
                                latitude: selectedTransport.origin_lat,
                                longitude: selectedTransport.origin_lng,
                            }}
                            destination={transportRouteData?.destination || {
                                name: selectedTransport.destination_name,
                                latitude: selectedTransport.destination_lat,
                                longitude: selectedTransport.destination_lng,
                            }}
                            route={transportRouteData?.route}
                            straightLineMeters={transportRouteData?.straight_line_meters}
                            externalMapUrl={transportRouteData?.external_map_url}
                        />
                    )}

                    {/* Status Transition Actions */}
                    {['authorized', 'in_transit'].includes(selectedTransport.status) && (
                        <div style={{ marginTop: '1.5rem', background: 'var(--surface-sunken, #f8f6f5)', padding: '1rem', borderRadius: '8px', border: '1px solid var(--border, #e5e0dc)' }}>
                            <h4>{t('Update Transport Status')}</h4>
                            <form onSubmit={handleStatusTransition} className="form-grid" style={{ marginTop: '0.5rem' }}>
                                <Field label={t('Next Status')}>
                                    <select
                                        value={statusUpdate.status}
                                        onChange={(e) => setStatusUpdate({ ...statusUpdate, status: e.target.value })}
                                    >
                                        {selectedTransport.status === 'authorized' && (
                                            <>
                                                <option value="in_transit">{t('In Transit (Ambulance Dispatched)')}</option>
                                                <option value="cancelled">{t('Cancelled')}</option>
                                            </>
                                        )}
                                        {selectedTransport.status === 'in_transit' && (
                                            <>
                                                <option value="delivered">{t('Delivered (Received at Transplant Hospital)')}</option>
                                                <option value="cancelled">{t('Cancelled')}</option>
                                            </>
                                        )}
                                    </select>
                                </Field>

                                <Field label={t('Transit Milestone Notes')}>
                                    <input
                                        maxLength="500"
                                        value={statusUpdate.notes}
                                        onChange={(e) => setStatusUpdate({ ...statusUpdate, notes: e.target.value })}
                                        placeholder={t('e.g. Dispatched with ice box; cold ischemia timer active')}
                                    />
                                </Field>

                                <div style={{ display: 'flex', alignItems: 'flex-end' }}>
                                    <button type="submit" className="btn btn-primary" disabled={statusAction.busy}>
                                        {statusAction.busy ? t('Updating…') : t('Update Transit Status')}
                                    </button>
                                </div>
                            </form>
                        </div>
                    )}

                    {/* Authorized Status History Timeline */}
                    <div style={{ marginTop: '1.5rem' }}>
                        <h4>{t('Authorized Status History')}</h4>
                        {!(selectedTransport.status_history?.length) ? (
                            <p className="muted small">{t('No status history recorded.')}</p>
                        ) : (
                            <TableWrap>
                                <table>
                                    <thead>
                                        <tr>
                                            <th>{t('Time')}</th>
                                            <th>{t('Status')}</th>
                                            <th>{t('Recorded By')}</th>
                                            <th>{t('Notes')}</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {selectedTransport.status_history.map((h, i) => (
                                            <tr key={i}>
                                                <td>{formatDateTime(h.changed_at)}</td>
                                                <td>{getStatusBadge(h.status)}</td>
                                                <td>{h.changed_by_name || `#${h.changed_by}`}</td>
                                                <td>{h.notes || '–'}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </TableWrap>
                        )}
                    </div>
                </Card>
            )}
        </div>
    );
}
