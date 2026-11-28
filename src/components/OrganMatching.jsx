import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Alert, Badge, Card, Empty, Field, Loading, Stat } from './ui.jsx';
import Icon from './Icon.jsx';
import { formatDateTime } from '../constants.js';
import { useAction, useApi } from '../hooks.js';
import { useI18n } from '../i18n.jsx';
import OrganTransportSection from './OrganTransportSection.jsx';
import OrganTransportMap from './OrganTransportMap.jsx';
import ClinicalAssessmentSection from './ClinicalAssessmentSection.jsx';
import DoctorPapersMatchingSection from './DoctorPapersMatchingSection.jsx';
import RankedWaitlistSection from './RankedWaitlistSection.jsx';
import '../organ-matching.css';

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
    const routeAction = useAction();
    const [coordinates, setCoordinates] = useState({ latitude: '', longitude: '' });
    const [requestedServices, setRequestedServices] = useState([]);
    const [requestId, setRequestId] = useState('');
    const [eventId, setEventId] = useState('');
    const [newEvent, setNewEvent] = useState({ centre_id: '', organ_type: 'kidneys', event_reference: '' });
    const [evaluation, setEvaluation] = useState(null);
    const [evaluationId, setEvaluationId] = useState(null);
    const [decision, setDecision] = useState({ centre_id: '', decision: 'accept_for_review', reason: '' });
    const [selectedCandidate, setSelectedCandidate] = useState(null);
    const [selectedRoute, setSelectedRoute] = useState(null);
    const routeRequestVersion = useRef(0);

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
        clearCandidateRoute();
        setEvaluation(null);
        setEvaluationId(null);
        const result = await evaluationAction.run(() => api(`/organs/matching/requests/${requestId}/evaluate`, {
            method: 'POST', body: { event_id: eventId },
        }));
        if (result) { setEvaluation(result.result); setEvaluationId(result.evaluation_id); history.reload(); }
    };

    const loadEvaluation = async (id) => {
        clearCandidateRoute();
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
    const savedEvaluations = history.data?.evaluations || [];
    const matchingCandidates = [...(evaluation?.logistics_candidates || []), ...(evaluation?.routing_pending || [])];

    const clearCandidateRoute = () => {
        routeRequestVersion.current += 1;
        setSelectedCandidate(null);
        setSelectedRoute(null);
        routeAction.setMessage(null);
    };

    const showCandidateRoute = async (candidate) => {
        const version = ++routeRequestVersion.current;
        setSelectedCandidate(candidate);
        setSelectedRoute(null);
        const event = eventRows.find((item) => Number(item.id) === Number(evaluation?.event_id));
        const result = await routeAction.run(() => {
            if (!event) throw new Error(t('The selected retrieval event is unavailable. Run the logistics evaluation again.'));
            return api('/organs/matching/route', { method: 'POST', body: {
                origin_centre_id: event.centre_id,
                destination_centre_id: candidate.centre_id,
            } });
        });
        if (version === routeRequestVersion.current && result) setSelectedRoute(result);
    };

    return (
        <div className="stack">
            {/* Navigation sub-tabs */}
            <div className="matching-subtabs">
                <button
                    type="button"
                    className={`matching-subtab-btn ${subTab === 'evaluation' ? 'active' : ''}`}
                    onClick={() => setSubTab('evaluation')}
                >
                    <Icon name="heart" size={17} />
                    <span>{t('Logistics Evaluation & Centres')}</span>
                </button>
                <button
                    type="button"
                    className={`matching-subtab-btn ${subTab === 'clinical' ? 'active' : ''}`}
                    onClick={() => setSubTab('clinical')}
                >
                    <Icon name="clipboard" size={17} />
                    <span>{t('Clinical Assessments')}</span>
                </button>
                <button
                    type="button"
                    className={`matching-subtab-btn ${subTab === 'papers' ? 'active' : ''}`}
                    onClick={() => setSubTab('papers')}
                >
                    <Icon name="activity" size={17} />
                    <span>{t('Doctor Papers & Clinical Matching')}</span>
                </button>
                <button
                    type="button"
                    className={`matching-subtab-btn ${subTab === 'waitlist' ? 'active' : ''}`}
                    onClick={() => setSubTab('waitlist')}
                >
                    <Icon name="users" size={17} />
                    <span>{t('Ranked Waitlist')}</span>
                </button>
                <button
                    type="button"
                    className={`matching-subtab-btn ${subTab === 'transports' ? 'active' : ''}`}
                    onClick={() => setSubTab('transports')}
                >
                    <Icon name="swap" size={17} />
                    <span>{t('Authorized Transports & Route Maps')}</span>
                </button>
            </div>

            {subTab === 'transports' ? (
                <OrganTransportSection />
            ) : subTab === 'clinical' ? (
                <ClinicalAssessmentSection />
            ) : subTab === 'papers' ? (
                <DoctorPapersMatchingSection />
            ) : subTab === 'waitlist' ? (
                <RankedWaitlistSection />
            ) : (
                <>
                {/* Clinical Safety Banner */}
                <div className="matching-safety-banner" role="region" aria-label={t('Clinical Safety Protocol')}>
                    <div className="matching-safety-icon" aria-hidden="true">
                        <Icon name="clipboard" size={20} />
                    </div>
                    <div className="matching-safety-content">
                        <div className="matching-safety-title">
                            <span>{t('Clinical Decision Support — Logistics Routing Prototype')}</span>
                            <Badge value="prototype">{t('Demo Protocol')}</Badge>
                        </div>
                        <p className="matching-safety-text">
                            {t('Decision support only. This is not a transplant allocation decision and never changes an organ request status.')}
                        </p>
                        <p className="matching-safety-subtext">
                            {t('Local organ pledges are statements of intent and do not establish a verified donor, retrieval event, or recipient match.')}
                        </p>
                    </div>
                </div>

                {/* Real API Operational Metrics */}
                <div className="matching-metric-grid">
                    <Stat
                        label={t('Organ Requests')}
                        value={requests.loading ? '…' : requestRows.length}
                        hint={t('Approved & pending donor requests')}
                        tone="good"
                    />
                    <Stat
                        label={t('Active Retrieval Events')}
                        value={events.loading ? '…' : eventRows.length}
                        hint={t('Staff-verified recovery events')}
                        tone={eventRows.length > 0 ? 'good' : 'warn'}
                    />
                    <Stat
                        label={t('Hospital Centres')}
                        value={centres.loading ? '…' : centreRows.length}
                        hint={t('Registered facilities')}
                    />
                    <Stat
                        label={t('Saved Evaluations')}
                        value={history.loading ? '…' : savedEvaluations.length}
                        hint={t('Audited logistics reviews')}
                    />
                </div>

                {/* Hospital Profile Configuration (Non-Manager Staff) */}
                {!isManager && (
                    <Card title={t('Your hospital profile')}>
                        <Alert message={profileAction.message} />
                        <form className="form-grid" onSubmit={submitProfile}>
                            <Field label={t('Latitude')}>
                                <input
                                    type="number"
                                    min="-90"
                                    max="90"
                                    step="any"
                                    value={coordinates.latitude}
                                    onChange={(e) => setCoordinates({ ...coordinates, latitude: e.target.value })}
                                />
                            </Field>
                            <Field label={t('Longitude')}>
                                <input
                                    type="number"
                                    min="-180"
                                    max="180"
                                    step="any"
                                    value={coordinates.longitude}
                                    onChange={(e) => setCoordinates({ ...coordinates, longitude: e.target.value })}
                                />
                            </Field>
                            <fieldset className="field" style={{ gridColumn: '1 / -1' }}>
                                <legend className="field-label">{t('Requested transplant services')}</legend>
                                <div className="centre-organ-checkboxes">
                                    {ORGANS.map((organ) => (
                                        <label key={organ}>
                                            <input
                                                type="checkbox"
                                                checked={requestedServices.includes(organ)}
                                                onChange={(e) => setRequestedServices(e.target.checked
                                                    ? [...requestedServices, organ]
                                                    : requestedServices.filter((item) => item !== organ))}
                                            />
                                            <span>{t(organ)}</span>
                                        </label>
                                    ))}
                                </div>
                            </fieldset>
                            <button className="btn btn-primary" disabled={profileAction.busy}>
                                {t('Submit for verification')}
                            </button>
                        </form>
                        {centreRows[0] && (
                            <p style={{ marginTop: '0.85rem' }}>
                                <Badge value={centreRows[0].is_verified ? 'Verified' : 'Unverified'} />{' '}
                                <span className="muted">{t('Centre status')}:</span>{' '}
                                <strong>{centreRows[0].is_verified ? t('Verified') : t('Pending manager verification')}</strong>
                            </p>
                        )}
                    </Card>
                )}

                {/* Registered Hospital Centres (Manager Review Admin) */}
                {isManager && (
                    <Card title={t('Registered hospital centres')}>
                        {centres.loading ? (
                            <Loading />
                        ) : !centreRows.length ? (
                            <Empty>{t('No hospital profiles have been submitted.')}</Empty>
                        ) : (
                            centreRows.map((centre) => (
                                <CentreReview key={centre.id} centre={centre} onSaved={centres.reload} />
                            ))
                        )}
                    </Card>
                )}

                {/* Retrieval Event Recording (Manager Admin) */}
                {isManager && (
                    <Card title={t('Record a verified retrieval event')}>
                        <p className="muted" style={{ marginBottom: '1rem' }}>
                            {t('Use a staff-verified event reference. Do not use a donor pledge as proof of an available organ.')}
                        </p>
                        <Alert message={eventAction.message} />
                        <form className="form-grid" onSubmit={submitEvent}>
                            <Field label={t('Retrieval centre')}>
                                <select
                                    required
                                    value={newEvent.centre_id}
                                    onChange={(e) => setNewEvent({ ...newEvent, centre_id: e.target.value })}
                                >
                                    <option value="">{t('Select centre')}</option>
                                    {centreRows
                                        .filter((centre) => centre.is_verified && centre.retrieval_authorized)
                                        .map((centre) => (
                                            <option key={centre.id} value={centre.id}>
                                                {centre.name} · #{centre.id}
                                            </option>
                                        ))}
                                </select>
                            </Field>
                            <Field label={t('Organ')}>
                                <select
                                    value={newEvent.organ_type}
                                    onChange={(e) => setNewEvent({ ...newEvent, organ_type: e.target.value })}
                                >
                                    {ORGANS.map((organ) => (
                                        <option key={organ} value={organ}>{t(organ)}</option>
                                    ))}
                                </select>
                            </Field>
                            <Field label={t('Verified event reference')}>
                                <input
                                    required
                                    maxLength="160"
                                    value={newEvent.event_reference}
                                    onChange={(e) => setNewEvent({ ...newEvent, event_reference: e.target.value })}
                                    placeholder={t('e.g. HOSP-BLR-REC-2026-004')}
                                />
                            </Field>
                            <div style={{ alignSelf: 'end' }}>
                                <button className="btn btn-primary" disabled={eventAction.busy}>
                                    {t('Record event')}
                                </button>
                            </div>
                        </form>

                        {eventRows.length > 0 && (
                            <div style={{ marginTop: '1.25rem', paddingTop: '1rem', borderTop: '1px solid var(--line)' }}>
                                <div style={{ fontSize: '0.85rem', fontWeight: '700', marginBottom: '0.6rem', color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                                    {t('Active Retrieval Events')}
                                </div>
                                <div className="stack" style={{ gap: '0.5rem' }}>
                                    {eventRows.map((item) => (
                                        <div
                                            key={item.id}
                                            style={{
                                                display: 'flex',
                                                justifyContent: 'space-between',
                                                alignItems: 'center',
                                                padding: '0.55rem 0.85rem',
                                                borderRadius: '8px',
                                                background: '#faf7f6',
                                                border: '1px solid var(--line)',
                                                fontSize: '0.88rem',
                                                flexWrap: 'wrap',
                                                gap: '0.5rem',
                                            }}
                                        >
                                            <div>
                                                <strong>#{item.id}</strong> · {item.centre_name} · <Badge value={item.organ_type}>{t(item.organ_type)}</Badge>
                                                {item.event_reference && <span className="muted small" style={{ marginLeft: '0.5rem' }}>({item.event_reference})</span>}
                                            </div>
                                            <button
                                                className="btn btn-ghost btn-sm"
                                                type="button"
                                                onClick={() => eventAction.run(() => api(`/organs/matching/events/${item.id}/close`, { method: 'POST' })).then((res) => res && events.reload())}
                                            >
                                                {t('Close event')}
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}
                    </Card>
                )}

                {/* Evaluation Runner */}
                <Card title={t('Evaluate a request for logistics review')}>
                    <Alert message={evaluationAction.message} />
                    <form className="eval-runner-grid" onSubmit={runEvaluation}>
                        <Field label={t('Organ request')}>
                            <select
                                required
                                value={requestId}
                                onChange={(e) => {
                                    clearCandidateRoute();
                                    setEvaluation(null);
                                    setEvaluationId(null);
                                    setRequestId(e.target.value);
                                }}
                            >
                                <option value="">{t('Select request')}</option>
                                {requestRows.map((request) => (
                                    <option key={request.id} value={request.id}>
                                        #{request.id} · {t(request.organ_type)} · {t(request.status)}
                                    </option>
                                ))}
                            </select>
                        </Field>
                        <Field label={t('Verified retrieval event')}>
                            <select
                                required
                                value={eventId}
                                onChange={(e) => {
                                    clearCandidateRoute();
                                    setEvaluation(null);
                                    setEvaluationId(null);
                                    setEventId(e.target.value);
                                }}
                            >
                                <option value="">{t('Select event')}</option>
                                {eventRows.map((item) => (
                                    <option key={item.id} value={item.id}>
                                        #{item.id} · {item.centre_name} · {t(item.organ_type)}
                                    </option>
                                ))}
                            </select>
                        </Field>
                        <div>
                            <button
                                className="btn btn-primary"
                                disabled={evaluationAction.busy || !requestId || !eventId}
                                style={{ width: '100%' }}
                            >
                                {evaluationAction.busy ? t('Evaluating routes…') : t('Run logistics evaluation')}
                            </button>
                        </div>
                    </form>
                    <p className="muted small" style={{ marginTop: '0.85rem' }}>
                        {t('No approved organ-specific clinical rules are enabled. Clinical eligibility remains unverified; routing only compares verified centres with the requested service.')}
                    </p>
                </Card>

                {/* Saved Evaluations History */}
                {savedEvaluations.length > 0 && (
                    <Card title={t('Saved evaluations')}>
                        <div className="saved-eval-list">
                            {savedEvaluations.map((item) => (
                                <button
                                    className={`saved-eval-chip ${Number(evaluationId) === Number(item.id) ? 'active' : ''}`}
                                    type="button"
                                    key={item.id}
                                    onClick={() => loadEvaluation(item.id)}
                                >
                                    <Icon name="clipboard" size={14} />
                                    <span>#{item.id} · {t('Request')} #{item.request_id} · {formatDateTime(item.created_at)}</span>
                                </button>
                            ))}
                        </div>
                    </Card>
                )}

                {/* Evaluation Results & Candidates */}
                {evaluation && (
                    <>
                    <Card title={t('Evaluation #{id}', { id: evaluationId })}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1rem', paddingBottom: '0.75rem', borderBottom: '1px solid var(--line)' }}>
                            <div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.35rem', flexWrap: 'wrap' }}>
                                    <span style={{ fontWeight: '700', fontSize: '1.05rem' }}>
                                        {t('Request')} #{evaluation.request_id} · {t(evaluation.organ_type)}
                                    </span>
                                    {evaluation.clinical_outcome ? (
                                        <Badge value={evaluation.clinical_outcome.toLowerCase()}>
                                            {t(evaluation.clinical_outcome.replace(/_/g, ' '))}
                                        </Badge>
                                    ) : (
                                        <Badge value="needs_review">{t('Clinical review required')}</Badge>
                                    )}
                                    <Badge value="logistics_only">{t('Logistics only')}</Badge>
                                </div>
                                <div className="muted small">
                                    {t('Notice')}: <strong>{t(evaluation.notice)}</strong>
                                </div>
                                <div className="muted small" style={{ marginTop: '0.2rem' }}>
                                    {t('Rule set')}: <code>{evaluation.rule_set?.rule_version}</code> · {t('Approval')}: <Badge value={evaluation.rule_set?.approval_status || 'disabled'}>{t(evaluation.rule_set?.approval_status || 'disabled')}</Badge>
                                </div>
                            </div>
                        </div>

                        {/* Clinical Review Reasons & Evidence Gates */}
                        {evaluation.clinical_explanations && evaluation.clinical_explanations.length > 0 && (
                            <div className="matching-safety-banner" style={{ marginBottom: '1rem', padding: '0.75rem 1rem', borderColor: 'var(--amber, #f59e0b)' }}>
                                <div className="matching-safety-content">
                                    <div style={{ fontWeight: '600', fontSize: '0.88rem', color: 'var(--text)' }}>
                                        🩺 {t('Clinical review requirements & missing evidence')}:
                                    </div>
                                    <ul style={{ margin: '0.35rem 0 0 1.25rem', padding: 0, fontSize: '0.84rem' }}>
                                        {evaluation.clinical_explanations.map((issue, idx) => (
                                            <li key={idx} style={{ marginTop: '0.2rem' }}>
                                                <strong>{issue.code}</strong>: {t(issue.message)}
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                            </div>
                        )}

                        {/* Clinical Evidence & Doctor Papers Compatibility Score */}
                        {evaluation.clinical_evidence_score && (
                            <div style={{ marginBottom: '1.25rem', padding: '1rem', background: '#f8fafc', borderRadius: '8px', border: '1px solid #bfdbfe' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.75rem' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                        <span style={{ fontSize: '1.2rem' }}>🩺</span>
                                        <strong>{t('Clinical Matching Analysis & Doctor Papers Verification')}</strong>
                                        <Badge value={evaluation.clinical_evidence_score.clinicalOutcome.toLowerCase()}>
                                            {t(evaluation.clinical_evidence_score.clinicalOutcome.replace(/_/g, ' '))}
                                        </Badge>
                                    </div>
                                    <div style={{ fontSize: '1.4rem', fontWeight: '800', color: evaluation.clinical_evidence_score.compositeScore >= 70 ? '#16a34a' : '#d97706' }}>
                                        {evaluation.clinical_evidence_score.compositeScore}% Match
                                    </div>
                                </div>

                                <div style={{ width: '100%', height: '8px', background: '#e2e8f0', borderRadius: '4px', overflow: 'hidden', marginBottom: '0.85rem' }}>
                                    <div style={{
                                        width: `${evaluation.clinical_evidence_score.compositeScore}%`,
                                        height: '100%',
                                        background: evaluation.clinical_evidence_score.compositeScore >= 70 ? '#16a34a' : '#f59e0b',
                                    }} />
                                </div>

                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.65rem', fontSize: '0.84rem' }}>
                                    <div style={{ padding: '0.5rem', background: '#fff', borderRadius: '6px', border: '1px solid #e2e8f0' }}>
                                        <strong>🩸 {t('ABO Compatibility')}</strong>: {evaluation.clinical_evidence_score.abo?.classification}
                                        <div className="muted small">{evaluation.clinical_evidence_score.abo?.explanation}</div>
                                    </div>
                                    <div style={{ padding: '0.5rem', background: '#fff', borderRadius: '6px', border: '1px solid #e2e8f0' }}>
                                        <strong>🧬 {t('HLA Risk')}</strong>: {evaluation.clinical_evidence_score.hla?.riskTier?.replace(/_/g, ' ')}
                                        <div className="muted small">{evaluation.clinical_evidence_score.hla?.explanation}</div>
                                    </div>
                                    <div style={{ padding: '0.5rem', background: '#fff', borderRadius: '6px', border: '1px solid #e2e8f0' }}>
                                        <strong>🔬 {t('Crossmatch')}</strong>: {evaluation.clinical_evidence_score.crossmatch?.status}
                                        <div className="muted small">{evaluation.clinical_evidence_score.crossmatch?.explanation}</div>
                                    </div>
                                    <div style={{ padding: '0.5rem', background: '#fff', borderRadius: '6px', border: '1px solid #e2e8f0' }}>
                                        <strong>⏱️ {t('Preservation (CIT)')}</strong>: {evaluation.clinical_evidence_score.coldIschemia?.status}
                                        <div className="muted small">{evaluation.clinical_evidence_score.coldIschemia?.explanation}</div>
                                    </div>
                                </div>

                                <div style={{ marginTop: '0.75rem', fontSize: '0.8rem', color: '#64748b' }}>
                                    📖 <strong>{t('Verified Against Doctor Literature')}:</strong> Kamath et al. (Hepatology 2001, 2007) · Kim et al. (NEJM 2008) · OPTN/UNOS KAS Guidance · Patel & Terasaki (NEJM 1969) · NOTTO (India).
                                </div>
                            </div>
                        )}

                        <div className="matching-safety-banner" style={{ marginBottom: '1rem', padding: '0.75rem 1rem' }}>
                            <div className="matching-safety-content">
                                <div style={{ fontWeight: '600', fontSize: '0.88rem', color: 'var(--text)' }}>
                                    ⚠️ {t('Route ranking is not clinical matching')}
                                </div>
                                <div className="muted small" style={{ marginTop: '0.2rem' }}>
                                    {t('Hospital candidates below are ranked solely by driving distance and estimated road transit time. Clinical compatibility (blood typing, crossmatching, HLA compatibility, and medical urgency) remains unverified and requires multidisciplinary medical review.')}
                                </div>
                            </div>
                        </div>

                        {/* Candidates List */}
                        <div style={{ marginTop: '1.25rem' }}>
                            <h3 style={{ fontSize: '1.1rem', marginBottom: '0.25rem' }}>{t('Logistics candidates')}</h3>
                            <p className="muted small" style={{ marginBottom: '0.75rem' }}>
                                {t('Select a candidate to preview a demo road route from the selected retrieval-event centre. This does not create a transport record.')}
                            </p>

                            {matchingCandidates.length === 0 ? (
                                <Empty>{t('No centres passed verification and service checks.')}</Empty>
                            ) : (
                                <div className="candidate-card-list">
                                    {matchingCandidates.map((candidate) => {
                                        const isSelected = selectedCandidate?.centre_id === candidate.centre_id;
                                        return (
                                            <div
                                                className={`candidate-card ${isSelected ? 'is-selected' : ''}`}
                                                key={candidate.centre_id}
                                            >
                                                <div className="candidate-card-head">
                                                    <div className="candidate-identity">
                                                        {candidate.logistics_rank ? (
                                                            <div className="candidate-rank-badge" title={t('Nearest authorized centre by road')}>
                                                                #{candidate.logistics_rank}
                                                            </div>
                                                        ) : (
                                                            <div className="candidate-rank-badge" style={{ background: 'var(--muted)' }} title={t('Unranked')}>
                                                                –
                                                            </div>
                                                        )}
                                                        <div>
                                                            <div className="candidate-name">{candidate.centre_name}</div>
                                                            <div className="muted small" style={{ marginTop: '0.15rem' }}>
                                                                {candidate.logistics_rank === 1 ? t('Nearest authorized centre (road travel time)') : t('Authorized transplant centre')} · {t('Clinical status: unverified')}
                                                            </div>
                                                        </div>
                                                    </div>
                                                    <div style={{ display: 'flex', gap: '0.35rem', alignItems: 'center' }}>
                                                        <Badge value="needs_review">{t('Clinical review required')}</Badge>
                                                        <Badge value="logistics_only">{t('Logistics only')}</Badge>
                                                    </div>
                                                </div>

                                                <div className="candidate-metrics">
                                                    {candidate.route?.status === 'available' ? (
                                                        <>
                                                            <div className="candidate-metric-item highlight">
                                                                <Icon name="activity" size={15} />
                                                                <span>{Math.ceil(candidate.route.duration_seconds / 60)} {t('min estimated')}</span>
                                                            </div>
                                                            <div className="candidate-metric-item">
                                                                <Icon name="swap" size={15} />
                                                                <span>{(candidate.route.distance_meters / 1000).toFixed(1)} km road</span>
                                                            </div>
                                                            <div className="candidate-metric-item info">
                                                                <span>{candidate.route.provider || 'Geoapify'}</span>
                                                            </div>
                                                            <div className="candidate-metric-item">
                                                                <span className="muted small">{formatDateTime(candidate.route.calculated_at)}</span>
                                                            </div>
                                                        </>
                                                    ) : candidate.straight_line_meters ? (
                                                        <div className="candidate-metric-item warning">
                                                            <span>{t('Approx. straight-line: {km} km (no road ETA)', { km: (candidate.straight_line_meters / 1000).toFixed(1) })}</span>
                                                        </div>
                                                    ) : (
                                                        <div className="candidate-metric-item">
                                                            <span className="muted small">{t('Routing unavailable; no road ETA or ETA-based rank is shown.')}</span>
                                                        </div>
                                                    )}
                                                </div>

                                                <div className="candidate-actions">
                                                    <button
                                                        type="button"
                                                        className={`btn btn-sm ${isSelected ? 'btn-primary' : 'btn-ghost'}`}
                                                        disabled={routeAction.busy}
                                                        aria-pressed={isSelected}
                                                        onClick={() => showCandidateRoute(candidate)}
                                                    >
                                                        <Icon name="search" size={14} />
                                                        <span>{t(isSelected ? 'Refresh demo route' : 'Show demo route')}</span>
                                                    </button>
                                                    {candidate.map_url && (
                                                        <a
                                                            href={candidate.map_url}
                                                            target="_blank"
                                                            rel="noreferrer"
                                                            className="link small"
                                                            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                                                        >
                                                            <span>{t('Open route map')}</span>
                                                            <span aria-hidden="true">↗</span>
                                                        </a>
                                                    )}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>

                        {/* Excluded Centres */}
                        <div style={{ marginTop: '1.75rem', paddingTop: '1.25rem', borderTop: '1px solid var(--line)' }}>
                            <h3 style={{ fontSize: '1rem', color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                                {t('Excluded or pending verification')}
                            </h3>
                            {[...(evaluation.excluded || [])].length === 0 ? (
                                <p className="muted small" style={{ marginTop: '0.4rem' }}>{t('No centres were excluded.')}</p>
                            ) : (
                                <div className="excluded-centres-grid">
                                    {evaluation.excluded.map((candidate) => (
                                        <div className="excluded-item" key={candidate.centre_id}>
                                            <div className="excluded-name">
                                                <span>{candidate.centre_name}</span>
                                                <Badge value={candidate.status} />
                                            </div>
                                            <p className="excluded-reason">{t(candidate.reason)}</p>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    </Card>

                    {/* Selected Candidate Route Preview Map */}
                    {selectedCandidate && (
                        <Card title={t('Demo road route to {hospital}', { hospital: selectedCandidate.centre_name })}>
                            <p role="note" className="muted small" style={{ marginBottom: '0.85rem' }}>
                                {t('This route is a software demonstration only. It does not confirm clinical suitability, allocate an organ, or book or dispatch transport.')}
                            </p>
                            <Alert message={routeAction.message} />
                            {routeAction.busy ? <Loading /> : selectedRoute ? (
                                <OrganTransportMap origin={selectedRoute.origin} destination={selectedRoute.destination}
                                    route={selectedRoute.route} straightLineMeters={selectedRoute.straight_line_meters}
                                    externalMapUrl={selectedRoute.external_map_url} />
                            ) : (
                                <button
                                    type="button"
                                    className="btn btn-secondary btn-sm"
                                    onClick={() => showCandidateRoute(selectedCandidate)}
                                >
                                    {t('Retry demo route')}
                                </button>
                            )}
                        </Card>
                    )}

                    {/* Staff Review Decision Panel */}
                    {matchingCandidates.length > 0 && (
                        <Card title={t('Record authorized staff review')}>
                            <Alert message={decisionAction.message} />
                            <form className="form-grid" onSubmit={recordDecision}>
                                <Field label={t('Centre')}>
                                    <select
                                        required
                                        value={decision.centre_id}
                                        onChange={(e) => setDecision({ ...decision, centre_id: e.target.value })}
                                    >
                                        <option value="">{t('Select centre')}</option>
                                        {matchingCandidates.map((candidate) => (
                                            <option key={candidate.centre_id} value={candidate.centre_id}>
                                                {candidate.centre_name}
                                            </option>
                                        ))}
                                    </select>
                                </Field>
                                <Field label={t('Staff decision')}>
                                    <select
                                        value={decision.decision}
                                        onChange={(e) => setDecision({ ...decision, decision: e.target.value })}
                                    >
                                        <option value="accept_for_review">{t('Accept for further review')}</option>
                                        <option value="reject_for_review">{t('Reject for logistics review')}</option>
                                        <option value="request_information">{t('Request more information')}</option>
                                    </select>
                                </Field>
                                <Field label={t('Reason')}>
                                    <input
                                        required
                                        maxLength="500"
                                        value={decision.reason}
                                        onChange={(e) => setDecision({ ...decision, reason: e.target.value })}
                                        placeholder={t('Clinical rationale or logistics consideration')}
                                    />
                                </Field>
                                <div style={{ alignSelf: 'end' }}>
                                    <button className="btn btn-primary" disabled={decisionAction.busy}>
                                        {decisionAction.busy ? t('Recording…') : t('Record review decision')}
                                    </button>
                                </div>
                            </form>
                            <p className="muted small" style={{ marginTop: '0.85rem' }}>
                                {t('This records a review note only; it does not approve, allocate, or dispatch an organ.')}
                            </p>
                        </Card>
                    )}
                    </>
                )}

                {/* Rule Governance */}
                <Card title={t('Rule governance')}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                        {rules.data?.rules?.map((rule) => (
                            <div key={rule.rule_version} style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                                <code>{rule.rule_version}</code>
                                <Badge value={rule.approval_status}>{t(rule.approval_status)}</Badge>
                                <span className="muted small">{rule.source_reference}</span>
                            </div>
                        ))}
                    </div>
                    <p className="muted small" style={{ marginTop: '0.85rem' }}>
                        {t('Clinical thresholds, compatibility rules, and allocation priorities remain disabled until approved by transplant specialists and the applicable authority.')}
                    </p>
                </Card>
                </>
            )}
        </div>
    );
}

function CentreReview({ centre, onSaved }) {
    const { t } = useI18n();
    const action = useAction();
    const [form, setForm] = useState({
        is_verified: Boolean(centre.is_verified),
        transplant_authorized: Boolean(centre.transplant_authorized),
        retrieval_authorized: Boolean(centre.retrieval_authorized),
        organ_services: [],
        verification_reference: centre.verification_reference || '',
        authorization_reference: centre.authorization_reference || '',
        authorization_expires_on: centre.authorization_expires_on || '',
    });

    useEffect(() => {
        setForm((current) => ({ ...current, organ_services: parseList(centre.organ_services) }));
    }, [centre.organ_services]);

    const save = async (event) => {
        event.preventDefault();
        const result = await action.run(() => api(`/organs/matching/centres/${centre.id}`, { method: 'PATCH', body: form }));
        if (result) onSaved();
    };

    const toggle = (organ) => setForm({
        ...form,
        organ_services: form.organ_services.includes(organ)
            ? form.organ_services.filter((item) => item !== organ)
            : [...form.organ_services, organ],
    });

    return (
        <form className="centre-admin-card" onSubmit={save}>
            <div className="centre-admin-head">
                <div>
                    <h3 style={{ fontSize: '1.05rem', margin: 0 }}>
                        {centre.name} · #{centre.id}{' '}
                        <Badge value={centre.is_verified ? 'Verified' : 'Unverified'} />
                    </h3>
                    <div className="muted small" style={{ marginTop: '0.2rem' }}>
                        {t('Coordinates')}: {centre.latitude ?? '–'}, {centre.longitude ?? '–'} · {t('Requested services')}: {centre.requested_services || t('None')}
                    </div>
                </div>
            </div>

            <Alert message={action.message} />

            <div className="centre-toggles">
                <label>
                    <input
                        type="checkbox"
                        checked={form.is_verified}
                        onChange={(e) => setForm({ ...form, is_verified: e.target.checked })}
                    />
                    <span>{t('Evidence reviewed and centre verified')}</span>
                </label>
                <label>
                    <input
                        type="checkbox"
                        checked={form.transplant_authorized}
                        onChange={(e) => setForm({ ...form, transplant_authorized: e.target.checked })}
                    />
                    <span>{t('Authorized transplant centre')}</span>
                </label>
                <label>
                    <input
                        type="checkbox"
                        checked={form.retrieval_authorized}
                        onChange={(e) => setForm({ ...form, retrieval_authorized: e.target.checked })}
                    />
                    <span>{t('Authorized retrieval centre')}</span>
                </label>
            </div>

            <div className="form-grid" style={{ marginBottom: '0.85rem' }}>
                <Field label={t('Verification evidence reference')}>
                    <input
                        maxLength="160"
                        value={form.verification_reference}
                        onChange={(e) => setForm({ ...form, verification_reference: e.target.value })}
                        placeholder={t('e.g. DOC-NOTTO-2026-001')}
                    />
                </Field>
                <Field label={t('Authorization reference')}>
                    <input
                        maxLength="160"
                        value={form.authorization_reference}
                        onChange={(e) => setForm({ ...form, authorization_reference: e.target.value })}
                        placeholder={t('e.g. AUTH-REG-9821')}
                    />
                </Field>
                <Field label={t('Authorization expiry')}>
                    <input
                        type="date"
                        value={form.authorization_expires_on}
                        onChange={(e) => setForm({ ...form, authorization_expires_on: e.target.value })}
                    />
                </Field>
            </div>

            <fieldset className="field" style={{ marginBottom: '1rem' }}>
                <legend className="field-label">{t('Approved organ services')}</legend>
                <div className="centre-organ-checkboxes">
                    {ORGANS.map((organ) => (
                        <label key={organ}>
                            <input
                                type="checkbox"
                                checked={form.organ_services.includes(organ)}
                                onChange={() => toggle(organ)}
                            />
                            <span>{t(organ)}</span>
                        </label>
                    ))}
                </div>
            </fieldset>

            <button className="btn btn-secondary btn-sm" disabled={action.busy}>
                {action.busy ? t('Saving…') : t('Save centre verification')}
            </button>
        </form>
    );
}
