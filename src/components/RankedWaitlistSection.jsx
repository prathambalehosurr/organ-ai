import { useState } from 'react';
import { api } from '../api.js';
import { useAction, useApi } from '../hooks.js';
import { useI18n } from '../i18n.jsx';
import { Alert, Badge, Card, Empty, Field, Loading, Stat } from './ui.jsx';
import Icon from './Icon.jsx';

export default function RankedWaitlistSection() {
    const { t } = useI18n();
    const eventsApi = useApi('/organs/matching/events');
    const [selectedEventId, setSelectedEventId] = useState('');
    const [rankingData, setRankingData] = useState(null);
    const rankAction = useAction();

    const eventList = eventsApi.data?.events || [];
    const selectedEvent = eventList.find((ev) => Number(ev.id) === Number(selectedEventId));

    const handleRank = async (e) => {
        if (e) e.preventDefault();
        if (!selectedEventId) return;

        setRankingData(null);
        const result = await rankAction.run(() => api(`/organs/matching/events/${selectedEventId}/rank-recipients`, {
            method: 'POST',
        }));

        if (result) {
            setRankingData(result);
        }
    };

    const tierBadgeStyle = (tierId) => {
        switch (tierId) {
            case 1:
                return { background: '#dcfce7', color: '#15803d', border: '1px solid #86efac' }; // Green (Host Hospital)
            case 2:
                return { background: '#e0f2fe', color: '#0369a1', border: '1px solid #7dd3fc' }; // Blue (City / Metro)
            case 3:
                return { background: '#f3e8ff', color: '#6b21a8', border: '1px solid #d8b4fe' }; // Purple (State SOTTO)
            case 4:
                return { background: '#fef3c7', color: '#b45309', border: '1px solid #fde68a' }; // Amber (Regional ROTTO)
            default:
                return { background: '#f1f5f9', color: '#475569', border: '1px solid #cbd5e1' }; // Slate (National NOTTO)
        }
    };

    return (
        <div className="stack" style={{ gap: '1.25rem' }}>
            {/* Header banner */}
            <div className="matching-safety-banner" style={{ background: '#f8fafc', borderColor: '#2563eb' }}>
                <div className="matching-safety-content">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.35rem' }}>
                        <span style={{ fontSize: '1.3rem' }}>⚖️</span>
                        <strong style={{ fontSize: '1.05rem', color: '#1e3a8a' }}>
                            {t('NOTTO Statutory Cascading Allocation & Recipient Waitlist Ranking')}
                        </strong>
                        <Badge value="statutory_policy">{t('THOTA / NOTTO 2014')}</Badge>
                    </div>
                    <p style={{ margin: 0, fontSize: '0.88rem', color: '#334155', lineHeight: '1.45' }}>
                        {t('Ranks active waiting recipients for an available retrieval donor organ according to National Organ & Tissue Transplant Organisation (NOTTO) cascading hierarchy (Hospital → City → State SOTTO → Regional ROTTO → National NOTTO), biological gates (ABO compatibility & cytotoxic crossmatch), and clinical urgency (Kamath/Kim MELD-Na, OPTN EPTS, Opelz HLA, and waitlist duration).')}
                    </p>
                </div>
            </div>

            {/* Event Selector & Rank Action Card */}
            <Card title={t('Select Available Donor Organ')}>
                <Alert message={rankAction.message} />
                <form className="form-grid" onSubmit={handleRank}>
                    <Field label={t('Verified Retrieval Event / Donor Organ')}>
                        <select
                            value={selectedEventId}
                            onChange={(e) => {
                                setSelectedEventId(e.target.value);
                                setRankingData(null);
                            }}
                        >
                            <option value="">{t('Choose an available donor retrieval event…')}</option>
                            {eventList.map((ev) => (
                                <option key={ev.id} value={ev.id}>
                                    #{ev.id} · {ev.centre_name} · {t(ev.organ_type)}
                                </option>
                            ))}
                        </select>
                    </Field>

                    <div style={{ alignSelf: 'end' }}>
                        <button
                            type="submit"
                            className="btn btn-primary"
                            disabled={rankAction.busy || !selectedEventId}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}
                        >
                            <Icon name="activity" size={16} />
                            <span>{rankAction.busy ? t('Ranking Waitlist Candidates…') : t('Rank Waiting Recipients')}</span>
                        </button>
                    </div>
                </form>

                {selectedEvent && (
                    <div style={{ marginTop: '0.85rem', padding: '0.75rem', background: '#f1f5f9', borderRadius: '8px', fontSize: '0.86rem', display: 'flex', gap: '1.25rem', flexWrap: 'wrap' }}>
                        <div><strong>{t('Donor Organ')}:</strong> <Badge value={selectedEvent.organ_type}>{t(selectedEvent.organ_type)}</Badge></div>
                        <div><strong>{t('Host Retrieval Centre')}:</strong> {selectedEvent.centre_name} (#{selectedEvent.centre_id})</div>
                        <div><strong>{t('Status')}:</strong> <span style={{ color: '#16a34a', fontWeight: '600' }}>{t('Active Recovery')}</span></div>
                    </div>
                )}
            </Card>

            {eventsApi.loading && <Loading />}

            {/* Ranking Results View */}
            {rankingData && (
                <div className="stack" style={{ gap: '1.25rem' }}>
                    {/* Operational Summary Stats */}
                    <div className="matching-metric-grid">
                        <Stat
                            label={t('Total Waitlist Evaluated')}
                            value={rankingData.totalEvaluated}
                            hint={t('Active requests considered')}
                        />
                        <Stat
                            label={t('Eligible Ranked Recipients')}
                            value={rankingData.rankedCount}
                            hint={t('Passed ABO & crossmatch gates')}
                            tone={rankingData.rankedCount > 0 ? 'good' : 'warn'}
                        />
                        <Stat
                            label={t('Excluded by Hard Gates')}
                            value={rankingData.excludedCount}
                            hint={t('ABO/crossmatch contraindications')}
                            tone={rankingData.excludedCount > 0 ? 'warn' : 'neutral'}
                        />
                        <Stat
                            label={t('Top Match Tier')}
                            value={rankingData.rankedCandidates[0]?.nottoTier?.label || t('None')}
                            hint={rankingData.rankedCandidates[0]?.nottoTier?.badge || t('No eligible candidates')}
                            tone="good"
                        />
                    </div>

                    {/* Ranked Recipients Pool */}
                    <Card title={t('Ranked Candidates ({count})', { count: rankingData.rankedCount })}>
                        {rankingData.rankedCandidates.length === 0 ? (
                            <Empty>{t('No waiting recipients satisfied the hard ABO compatibility and cytotoxic crossmatch gates for this donor organ.')}</Empty>
                        ) : (
                            <div className="stack" style={{ gap: '1rem' }}>
                                {rankingData.rankedCandidates.map((cand) => (
                                    <div
                                        key={cand.requestId}
                                        style={{
                                            padding: '1.1rem',
                                            borderRadius: '10px',
                                            border: cand.rank === 1 ? '2px solid #2563eb' : '1px solid #cbd5e1',
                                            background: cand.rank === 1 ? '#f8fafc' : '#ffffff',
                                            boxShadow: cand.rank === 1 ? '0 4px 6px -1px rgba(37,99,235,0.1)' : 'none',
                                        }}
                                    >
                                        {/* Candidate Header */}
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.75rem' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                                                <div style={{
                                                    fontSize: '1.2rem',
                                                    fontWeight: '800',
                                                    background: cand.rank === 1 ? '#2563eb' : '#64748b',
                                                    color: '#fff',
                                                    width: '36px',
                                                    height: '36px',
                                                    borderRadius: '50%',
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center',
                                                }}>
                                                    #{cand.rank}
                                                </div>
                                                <div>
                                                    <span style={{ fontWeight: '700', fontSize: '1.05rem', color: '#0f172a' }}>
                                                        {cand.patientName}
                                                    </span>
                                                    <span className="muted small" style={{ marginLeft: '0.5rem' }}>
                                                        (Request #{cand.requestId} · {cand.hospital})
                                                    </span>
                                                </div>
                                                <span
                                                    style={{
                                                        padding: '0.2rem 0.55rem',
                                                        borderRadius: '6px',
                                                        fontSize: '0.8rem',
                                                        fontWeight: '600',
                                                        ...tierBadgeStyle(cand.nottoTier.id),
                                                    }}
                                                >
                                                    {cand.nottoTier.badge}
                                                </span>
                                                {cand.isPediatric && (
                                                    <Badge value="pediatric">🧒 {t('Pediatric Priority')}</Badge>
                                                )}
                                            </div>

                                            {/* Total Match Score */}
                                            <div style={{ textAlign: 'right' }}>
                                                <span style={{ fontSize: '1.6rem', fontWeight: '800', color: cand.totalScore >= 75 ? '#16a34a' : '#d97706' }}>
                                                    {cand.totalScore}%
                                                </span>
                                                <div className="small muted">
                                                    {t('Matching Index')}
                                                </div>
                                            </div>
                                        </div>

                                        {/* Match Score Progress Bar */}
                                        <div style={{ width: '100%', height: '6px', background: '#e2e8f0', borderRadius: '3px', overflow: 'hidden', marginBottom: '0.85rem' }}>
                                            <div style={{
                                                width: `${cand.totalScore}%`,
                                                height: '100%',
                                                background: cand.totalScore >= 75 ? '#16a34a' : '#f59e0b',
                                                transition: 'width 0.4s ease',
                                            }} />
                                        </div>

                                        {/* Clinical Variables and Biological Gates */}
                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.65rem', fontSize: '0.85rem', marginBottom: '0.75rem' }}>
                                            <div style={{ padding: '0.55rem', background: '#f8fafc', borderRadius: '6px', border: '1px solid #e2e8f0' }}>
                                                <strong style={{ color: '#475569' }}>🩸 {t('ABO Compatibility')}</strong>
                                                <div style={{ fontWeight: '600', marginTop: '0.15rem' }}>{cand.aboDetails?.classification}</div>
                                                <div className="muted small">{cand.bloodType} ({cand.aboDetails?.isIdentical ? t('Identical') : t('Compatible')})</div>
                                            </div>

                                            <div style={{ padding: '0.55rem', background: '#f8fafc', borderRadius: '6px', border: '1px solid #e2e8f0' }}>
                                                <strong style={{ color: '#475569' }}>🧬 {t('HLA Mismatch (Opelz 1999)')}</strong>
                                                <div style={{ fontWeight: '600', marginTop: '0.15rem' }}>{cand.hlaDetails?.mismatchCount != null ? `${cand.hlaDetails.mismatchCount} Mismatches` : t('Unverified')}</div>
                                                <div className="muted small">{cand.hlaDetails?.riskTier?.replace(/_/g, ' ')}</div>
                                            </div>

                                            <div style={{ padding: '0.55rem', background: '#f8fafc', borderRadius: '6px', border: '1px solid #e2e8f0' }}>
                                                <strong style={{ color: '#475569' }}>🔬 {t('Crossmatch (Patel 1969)')}</strong>
                                                <div style={{ fontWeight: '600', color: '#16a34a', marginTop: '0.15rem' }}>{cand.crossmatchDetails?.status || t('Negative (Cleared)')}</div>
                                                <div className="muted small">{t('No cytotoxic antibodies')}</div>
                                            </div>

                                            <div style={{ padding: '0.55rem', background: '#f8fafc', borderRadius: '6px', border: '1px solid #e2e8f0' }}>
                                                <strong style={{ color: '#475569' }}>⏱️ {t('Waitlist Vintage')}</strong>
                                                <div style={{ fontWeight: '600', marginTop: '0.15rem' }}>{cand.waitingDays} {t('days active')}</div>
                                                <div className="muted small">+{cand.waitingTimePoints} {t('pts accrued')}</div>
                                            </div>

                                            <div style={{ padding: '0.55rem', background: '#f8fafc', borderRadius: '6px', border: '1px solid #e2e8f0' }}>
                                                <strong style={{ color: '#475569' }}>📏 {t('Size Compatibility')}</strong>
                                                <div style={{ fontWeight: '600', marginTop: '0.15rem' }}>{cand.sizeMatch?.isOptimal ? t('Optimal Match') : t('Acceptable')}</div>
                                                <div className="muted small">{cand.sizeMatch?.explanation}</div>
                                            </div>
                                        </div>

                                        {/* Score Points Breakdown */}
                                        <div style={{ fontSize: '0.8rem', color: '#64748b', display: 'flex', gap: '1rem', flexWrap: 'wrap', borderTop: '1px solid #f1f5f9', paddingTop: '0.5rem' }}>
                                            <span><strong>{t('Score Breakdown')}:</strong></span>
                                            <span>Base Clinical: <strong>{cand.scoreBreakdown.baseClinicalScore}</strong></span>
                                            <span>Waiting Time: <strong>+{cand.scoreBreakdown.waitingTimePoints}</strong></span>
                                            {cand.scoreBreakdown.pediatricPoints > 0 && <span>Pediatric: <strong>+{cand.scoreBreakdown.pediatricPoints}</strong></span>}
                                            {cand.scoreBreakdown.priorTransplantPoints > 0 && <span>Prior Transplant: <strong>+{cand.scoreBreakdown.priorTransplantPoints}</strong></span>}
                                            <span>Size: <strong>+{cand.scoreBreakdown.sizePoints}</strong></span>
                                            <span>NOTTO Tier: <strong>{cand.nottoTier.label}</strong></span>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </Card>

                    {/* Excluded Candidates Section */}
                    {rankingData.excludedCandidates.length > 0 && (
                        <Card title={t('Excluded Waitlist Candidates ({count})', { count: rankingData.excludedCount })}>
                            <p className="muted small" style={{ marginBottom: '0.85rem' }}>
                                {t('These candidates were screened out by absolute clinical barriers under statutory NOTTO guidelines (major ABO incompatibility, cytotoxic crossmatch positivity, or inactive request).')}
                            </p>
                            <div className="stack" style={{ gap: '0.65rem' }}>
                                {rankingData.excludedCandidates.map((cand) => (
                                    <div
                                        key={cand.requestId}
                                        style={{
                                            padding: '0.75rem 1rem',
                                            borderRadius: '8px',
                                            background: '#fef2f2',
                                            border: '1px solid #fecaca',
                                            display: 'flex',
                                            justifyContent: 'space-between',
                                            alignItems: 'center',
                                            flexWrap: 'wrap',
                                            gap: '0.5rem',
                                            fontSize: '0.86rem',
                                        }}
                                    >
                                        <div>
                                            <strong>{cand.patientName}</strong> · #{cand.requestId} · {cand.hospital} ({cand.bloodType})
                                            <div style={{ color: '#b91c1c', marginTop: '0.2rem' }}>
                                                ❌ <strong>{cand.reasonCode}</strong>: {cand.rejectionReason}
                                            </div>
                                        </div>
                                        <Badge value="ineligible">{t('Contraindicated')}</Badge>
                                    </div>
                                ))}
                            </div>
                        </Card>
                    )}
                </div>
            )}
        </div>
    );
}
