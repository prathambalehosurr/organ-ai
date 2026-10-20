import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Alert, Badge, Card, Empty, Field, Loading } from './ui.jsx';
import { formatDateTime } from '../constants.js';
import { useAction, useApi } from '../hooks.js';
import { useI18n } from '../i18n.jsx';
import OrganTransportSection from './OrganTransportSection.jsx';

const ORGANS = ['corneas', 'kidneys', 'liver', 'heart', 'lungs', 'pancreas', 'tissues'];
const parseList = (value) => {
    if (Array.isArray(value)) return value;
    try { return JSON.parse(value || '[]'); } catch { return []; }
};

export default function OrganMatching() {
    const { user } = useAuth();
    const { t } = useI18n();
    const isManager = user.role === 'admin';
    const [subTab, setSubTab] = useState('evaluation');
    const centres = useApi('/organs/matching/centres');
    const events = useApi('/organs/matching/events');
    const requests = useApi('/organs/requests');
    const history = useApi('/organs/matching/evaluations');
    const rules = useApi('/organs/matching/rules');
    const profileAction = useAction();
    const eventAction = useAction();
    const evaluationAction = useAction();
    const decisionAction = useAction();
    const [coordinates, setCoordinates] = useState({ latitude: '', longitude: '' });
    const [requestedServices, setRequestedServices] = useState([]);
    const [requestId, setRequestId] = useState('');
    const [eventId, setEventId] = useState('');
    const [newEvent, setNewEvent] = useState({ centre_id: '', organ_type: 'kidneys', event_reference: '' });
    const [evaluation, setEvaluation] = useState(null);
    const [evaluationId, setEvaluationId] = useState(null);
    const [decision, setDecision] = useState({ centre_id: '', decision: 'accept_for_review', reason: '' });

    useEffect(() => {
        const mine = centres.data?.centres?.[0];
        if (!mine) return;
        setCoordinates({ latitude: mine.latitude ?? '', longitude: mine.longitude ?? '' });
        setRequestedServices(parseList(mine.requested_services));
    }, [centres.data]);

    const submitProfile = async (event) => {
        event.preventDefault();
        const result = await profileAction.run(() => api('/organs/matching/centre-profile', {
            method: 'PUT', body: { ...coordinates, requested_services: requestedServices },
        }));
        if (result) centres.reload();
    };

    const submitEvent = async (event) => {
        event.preventDefault();
        const result = await eventAction.run(() => api('/organs/matching/events', { method: 'POST', body: newEvent }));
        if (result) { setNewEvent({ ...newEvent, event_reference: '' }); events.reload(); }
    };

    const runEvaluation = async (event) => {
        event.preventDefault();
        const result = await evaluationAction.run(() => api(`/organs/matching/requests/${requestId}/evaluate`, {
            method: 'POST', body: { event_id: eventId },
        }));
        if (result) { setEvaluation(result.result); setEvaluationId(result.evaluation_id); history.reload(); }
    };

    const loadEvaluation = async (id) => {
        const result = await evaluationAction.run(() => api(`/organs/matching/evaluations/${id}`));
        if (result) { setEvaluation(result.result); setEvaluationId(result.id); }
    };

    const recordDecision = async (event) => {
        event.preventDefault();
        const result = await decisionAction.run(() => api(`/organs/matching/evaluations/${evaluationId}/decisions`, {
            method: 'POST', body: decision,
        }));
        if (result) setDecision({ ...decision, reason: '' });
    };

    const requestRows = requests.data?.requests || [];
    const eventRows = events.data?.events || [];
    const centreRows = centres.data?.centres || [];
    const matchingCandidates = [...(evaluation?.logistics_candidates || []), ...(evaluation?.routing_pending || [])];

    return (
        <div className="stack">
            <div style={{ display: 'flex', gap: '0.5rem', borderBottom: '1px solid var(--border, #e5e0dc)', paddingBottom: '0.75rem' }}>
                <button
                    type="button"
                    className={`btn btn-sm ${subTab === 'evaluation' ? 'btn-primary' : 'btn-ghost'}`}
                    onClick={() => setSubTab('evaluation')}
                >
                    {t('Logistics Evaluation & Centres')}
                </button>
                <button
                    type="button"
                    className={`btn btn-sm ${subTab === 'transports' ? 'btn-primary' : 'btn-ghost'}`}
                    onClick={() => setSubTab('transports')}
                >
                    {t('Authorized Transports & Route Maps')}
                </button>
            </div>

            {subTab === 'transports' ? (
                <OrganTransportSection />
            ) : (
                <>
            <Card title={t('Organ matching and hospital logistics')}>
                <p>{t('Decision support only. This is not a transplant allocation decision and never changes an organ request status.')}</p>
                <p className="muted">{t('Local organ pledges are statements of intent and do not establish a verified donor, retrieval event, or recipient match.')}</p>
            </Card>


            {!isManager && (
                <Card title={t('Your hospital profile')}>
                    <Alert message={profileAction.message} />
                    <form className="form-grid" onSubmit={submitProfile}>
                        <Field label={t('Latitude')}><input type="number" min="-90" max="90" step="any" value={coordinates.latitude} onChange={(e) => setCoordinates({ ...coordinates, latitude: e.target.value })} /></Field>
                        <Field label={t('Longitude')}><input type="number" min="-180" max="180" step="any" value={coordinates.longitude} onChange={(e) => setCoordinates({ ...coordinates, longitude: e.target.value })} /></Field>
                        <fieldset className="field" style={{ gridColumn: '1 / -1' }}>
                            <legend className="field-label">{t('Requested transplant services')}</legend>
                            {ORGANS.map((organ) => <label key={organ} style={{ marginRight: '1rem' }}>
                                <input type="checkbox" checked={requestedServices.includes(organ)} onChange={(e) => setRequestedServices(e.target.checked
                                    ? [...requestedServices, organ] : requestedServices.filter((item) => item !== organ))} /> {t(organ)}
                            </label>)}
                        </fieldset>
                        <button className="btn btn-primary" disabled={profileAction.busy}>{t('Submit for verification')}</button>
                    </form>
                    {centreRows[0] && <p><Badge value={centreRows[0].is_verified ? 'Verified' : 'Unverified'} /> {t('Centre status')}: {centreRows[0].is_verified ? t('Verified') : t('Pending manager verification')}</p>}
                </Card>
            )}

            {isManager && (
                <Card title={t('Registered hospital centres')}>
                    {centres.loading ? <Loading /> : !centreRows.length ? <Empty>{t('No hospital profiles have been submitted.')}</Empty> : centreRows.map((centre) => (
                        <CentreReview key={centre.id} centre={centre} onSaved={centres.reload} />
                    ))}
                </Card>
            )}

            {isManager && (
                <Card title={t('Record a verified retrieval event')}>
                    <p className="muted">{t('Use a staff-verified event reference. Do not use a donor pledge as proof of an available organ.')}</p>
                    <Alert message={eventAction.message} />
                    <form className="form-grid" onSubmit={submitEvent}>
                        <Field label={t('Retrieval centre')}><select required value={newEvent.centre_id} onChange={(e) => setNewEvent({ ...newEvent, centre_id: e.target.value })}>
                            <option value="">{t('Select centre')}</option>
                            {centreRows.filter((centre) => centre.is_verified && centre.retrieval_authorized).map((centre) => <option key={centre.id} value={centre.id}>{centre.name} · #{centre.id}</option>)}
                        </select></Field>
                        <Field label={t('Organ')}><select value={newEvent.organ_type} onChange={(e) => setNewEvent({ ...newEvent, organ_type: e.target.value })}>{ORGANS.map((organ) => <option key={organ} value={organ}>{t(organ)}</option>)}</select></Field>
                        <Field label={t('Verified event reference')}><input required maxLength="160" value={newEvent.event_reference} onChange={(e) => setNewEvent({ ...newEvent, event_reference: e.target.value })} /></Field>
                        <button className="btn btn-primary" disabled={eventAction.busy}>{t('Record event')}</button>
                    </form>
                    {eventRows.length > 0 && <div className="stack" style={{ marginTop: '1rem' }}>
                        {eventRows.map((item) => <div key={item.id}>
                            #{item.id} · {item.centre_name} · {t(item.organ_type)}
                            <button className="btn btn-ghost btn-sm" type="button" onClick={() => eventAction.run(() => api(`/organs/matching/events/${item.id}/close`, { method: 'POST' })).then((result) => result && events.reload())}>
                                {t('Close event')}
                            </button>
                        </div>)}
                    </div>}
                </Card>
            )}

            <Card title={t('Evaluate a request for logistics review')}>
                <Alert message={evaluationAction.message} />
                <form className="form-grid" onSubmit={runEvaluation}>
                    <Field label={t('Organ request')}><select required value={requestId} onChange={(e) => setRequestId(e.target.value)}>
                        <option value="">{t('Select request')}</option>
                        {requestRows.map((request) => <option key={request.id} value={request.id}>#{request.id} · {t(request.organ_type)} · {t(request.status)}</option>)}
                    </select></Field>
                    <Field label={t('Verified retrieval event')}><select required value={eventId} onChange={(e) => setEventId(e.target.value)}>
                        <option value="">{t('Select event')}</option>
                        {eventRows.map((item) => <option key={item.id} value={item.id}>#{item.id} · {item.centre_name} · {t(item.organ_type)}</option>)}
                    </select></Field>
                    <button className="btn btn-primary" disabled={evaluationAction.busy || !requestId || !eventId}>{t('Run logistics evaluation')}</button>
                </form>
                <p className="muted">{t('No approved organ-specific clinical rules are enabled. Clinical eligibility remains unverified; routing only compares verified centres with the requested service.')}</p>
            </Card>

            {history.data?.evaluations?.length > 0 && (
                <Card title={t('Saved evaluations')}>
                    {history.data.evaluations.map((item) => <button className="btn btn-ghost btn-sm" type="button" key={item.id} onClick={() => loadEvaluation(item.id)}>
                        #{item.id} · {t('Request')} #{item.request_id} · {formatDateTime(item.created_at)}
                    </button>)}
                </Card>
            )}

            {evaluation && <>
                <Card title={t('Evaluation #{id}', { id: evaluationId })}>
                    <p>{t(evaluation.notice)}</p>
                    <p>{t('Rule set')}: {evaluation.rule_set?.rule_version} · {t('Approval')}: {t(evaluation.rule_set?.approval_status || 'disabled')}</p>
                    <p className="muted">{t('Routing order uses successful road ETA first, road distance second, and centre ID as the deterministic tie-breaker. Unknown routes are not ranked.')}</p>
                    <h3>{t('Logistics candidates')}</h3>
                    {[...(evaluation.logistics_candidates || []), ...(evaluation.routing_pending || [])].length === 0
                        ? <Empty>{t('No centres passed verification and service checks.')}</Empty>
                        : [...(evaluation.logistics_candidates || []), ...(evaluation.routing_pending || [])].map((candidate) => <div className="card" key={candidate.centre_id}>
                            <h4>{candidate.logistics_rank ? `#${candidate.logistics_rank} · ` : ''}{candidate.centre_name} <Badge value={candidate.status} /></h4>
                            <p>{t('Verified centre and organ service checks passed. Clinical status: unverified.')}</p>
                            {candidate.route.status === 'available'
                                ? <p>{(candidate.route.distance_meters / 1000).toFixed(1)} km road · {Math.ceil(candidate.route.duration_seconds / 60)} min estimated · {candidate.route.provider || 'Geoapify'} · {formatDateTime(candidate.route.calculated_at)}</p>
                                : candidate.straight_line_meters
                                    ? <p className="muted small">{t('Road routing unavailable. Approximate straight-line distance: {km} km (approximate straight-line only; not a road route; no road ETA available).', { km: (candidate.straight_line_meters / 1000).toFixed(1) })}</p>
                                    : <p>{t('Routing unavailable; no road ETA or ETA-based rank is shown.')}</p>}
                            {candidate.map_url && <a href={candidate.map_url} target="_blank" rel="noreferrer">{t('Open route map')}</a>}
                        </div>)}
                    <h3>{t('Excluded or pending verification')}</h3>
                    {[...(evaluation.excluded || [])].length === 0 ? <Empty>{t('No centres were excluded.')}</Empty> : evaluation.excluded.map((candidate) => <p key={candidate.centre_id}>
                        {candidate.centre_name} · <Badge value={candidate.status} /> · {t(candidate.reason)}
                    </p>)}
                </Card>
                {matchingCandidates.length > 0 && <Card title={t('Record authorized staff review')}>
                    <Alert message={decisionAction.message} />
                    <form className="form-grid" onSubmit={recordDecision}>
                        <Field label={t('Centre')}><select required value={decision.centre_id} onChange={(e) => setDecision({ ...decision, centre_id: e.target.value })}>
                            <option value="">{t('Select centre')}</option>
                            {matchingCandidates.map((candidate) => <option key={candidate.centre_id} value={candidate.centre_id}>{candidate.centre_name}</option>)}
                        </select></Field>
                        <Field label={t('Staff decision')}><select value={decision.decision} onChange={(e) => setDecision({ ...decision, decision: e.target.value })}>
                            <option value="accept_for_review">{t('Accept for further review')}</option>
                            <option value="reject_for_review">{t('Reject for logistics review')}</option>
                            <option value="request_information">{t('Request more information')}</option>
                        </select></Field>
                        <Field label={t('Reason')}><input required maxLength="500" value={decision.reason} onChange={(e) => setDecision({ ...decision, reason: e.target.value })} /></Field>
                        <button className="btn btn-primary" disabled={decisionAction.busy}>{t('Record review decision')}</button>
                    </form>
                    <p className="muted">{t('This records a review note only; it does not approve, allocate, or dispatch an organ.')}</p>
                </Card>}
            </>}

            <Card title={t('Rule governance')}>
                {rules.data?.rules?.map((rule) => <p key={rule.rule_version}>{rule.rule_version} · {t(rule.approval_status)} · {rule.source_reference}</p>)}
                <p>{t('Clinical thresholds, compatibility rules, and allocation priorities remain disabled until approved by transplant specialists and the applicable authority.')}</p>
            </Card>
            </>
            )}
        </div>
    );
}

function CentreReview({ centre, onSaved }) {
    const { t } = useI18n();
    const action = useAction();
    const [form, setForm] = useState({ is_verified: Boolean(centre.is_verified), transplant_authorized: Boolean(centre.transplant_authorized),
        retrieval_authorized: Boolean(centre.retrieval_authorized), organ_services: [], verification_reference: centre.verification_reference || '',
        authorization_reference: centre.authorization_reference || '', authorization_expires_on: centre.authorization_expires_on || '' });
    useEffect(() => {
        setForm((current) => ({ ...current, organ_services: parseList(centre.organ_services) }));
    }, [centre.organ_services]);
    const save = async (event) => {
        event.preventDefault();
        const result = await action.run(() => api(`/organs/matching/centres/${centre.id}`, { method: 'PATCH', body: form }));
        if (result) onSaved();
    };
    const toggle = (organ) => setForm({ ...form, organ_services: form.organ_services.includes(organ)
        ? form.organ_services.filter((item) => item !== organ) : [...form.organ_services, organ] });
    return <form className="card" onSubmit={save}>
        <h3>{centre.name} · #{centre.id} <Badge value={centre.is_verified ? 'Verified' : 'Unverified'} /></h3>
        <p>{t('Coordinates')}: {centre.latitude ?? '–'}, {centre.longitude ?? '–'} · {t('Requested services')}: {centre.requested_services}</p>
        <Alert message={action.message} />
        <label><input type="checkbox" checked={form.is_verified} onChange={(e) => setForm({ ...form, is_verified: e.target.checked })} /> {t('Evidence reviewed and centre verified')}</label>
        <label><input type="checkbox" checked={form.transplant_authorized} onChange={(e) => setForm({ ...form, transplant_authorized: e.target.checked })} /> {t('Authorized transplant centre')}</label>
        <label><input type="checkbox" checked={form.retrieval_authorized} onChange={(e) => setForm({ ...form, retrieval_authorized: e.target.checked })} /> {t('Authorized retrieval centre')}</label>
        <Field label={t('Verification evidence reference')}><input maxLength="160" value={form.verification_reference} onChange={(e) => setForm({ ...form, verification_reference: e.target.value })} /></Field>
        <Field label={t('Authorization reference')}><input maxLength="160" value={form.authorization_reference} onChange={(e) => setForm({ ...form, authorization_reference: e.target.value })} /></Field>
        <Field label={t('Authorization expiry')}><input type="date" value={form.authorization_expires_on} onChange={(e) => setForm({ ...form, authorization_expires_on: e.target.value })} /></Field>
        <fieldset className="field"><legend className="field-label">{t('Approved organ services')}</legend>
            {ORGANS.map((organ) => <label key={organ} style={{ marginRight: '1rem' }}><input type="checkbox" checked={form.organ_services.includes(organ)} onChange={() => toggle(organ)} /> {t(organ)}</label>)}
        </fieldset>
        <button className="btn btn-secondary" disabled={action.busy}>{t('Save centre verification')}</button>
    </form>;
}
