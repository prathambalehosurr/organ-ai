import { useState } from 'react';
import { api } from '../api.js';
import { useAction, useApi } from '../hooks.js';
import { useI18n } from '../i18n.jsx';
import { Alert, Badge, Card, Field } from './ui.jsx';
import Icon from './Icon.jsx';

const BLOOD_TYPES = ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+'];
const ORGANS = ['kidneys', 'liver', 'heart', 'lungs', 'pancreas', 'corneas', 'tissues'];

export default function DoctorPapersMatchingSection() {
    const { t } = useI18n();
    const _papersApi = useApi('/organs/matching/doctor-papers');
    const calculateAction = useAction();

    const [form, setForm] = useState({
        organType: 'kidneys',
        donorBloodType: 'O+',
        recipientBloodType: 'O+',
        donorAge: '38',
        recipientAge: '44',
        donorHla: 'A: 02, 24; B: 07, 44; DR: 04, 15',
        recipientHla: 'A: 02, 24; B: 07, 44; DR: 04, 15',
        crossmatchStatus: 'Negative Crossmatch',
        transitHours: '2.5',
        // Liver specific
        bilirubin: '2.4',
        inr: '1.5',
        creatinine: '1.8',
        sodium: '133',
        onDialysis: false,
        // Kidney specific
        dialysisVintageYears: '3.0',
        diabetes: false,
        priorTransplant: false,
    });

    const [scoreResult, setScoreResult] = useState(null);

    const handleCalculate = async (e) => {
        e.preventDefault();
        const payload = {
            organType: form.organType,
            donorBloodType: form.donorBloodType,
            recipientBloodType: form.recipientBloodType,
            donorAge: Number(form.donorAge) || 40,
            recipientAge: Number(form.recipientAge) || 45,
            donorHla: form.donorHla,
            recipientHla: form.recipientHla,
            crossmatchStatus: form.crossmatchStatus,
            transitDurationSeconds: Math.round((Number(form.transitHours) || 2) * 3600),
            liverLabs: form.organType === 'liver' ? {
                bilirubin: Number(form.bilirubin) || 1.5,
                inr: Number(form.inr) || 1.2,
                creatinine: Number(form.creatinine) || 1.4,
                sodium: Number(form.sodium) || 135,
                onDialysis: form.onDialysis,
            } : null,
            kidneyHistory: (form.organType === 'kidneys' || form.organType === 'kidney') ? {
                dialysisVintageYears: Number(form.dialysisVintageYears) || 0,
                diabetes: form.diabetes,
                priorTransplant: form.priorTransplant,
            } : null,
        };

        const res = await calculateAction.run(() => api('/organs/matching/clinical-score', {
            method: 'POST',
            body: payload,
        }));

        if (res?.score) {
            setScoreResult(res.score);
        }
    };

    const papers = [
        {
            category: 'Liver Allocation & Urgency',
            title: 'MELD & MELD-Na Mathematical Urgency Model',
            papers: [
                {
                    authors: 'Kamath PS, Wiesner RH, Malinchoc M, et al.',
                    title: 'A model to predict survival in patients with end-stage liver disease',
                    journal: 'Hepatology',
                    year: '2001',
                    volume: '33(2):464-470',
                    doi: '10.1053/jhep.2001.22172',
                    summary: 'Established the base MELD formula combining Bilirubin, INR, and Creatinine to prioritize cirrhotic patients by 90-day pre-transplant mortality risk.',
                },
                {
                    authors: 'Kim WR, Biggins SW, Kremers WK, et al.',
                    title: 'Hyponatremia and mortality among patients on the liver-transplant waiting list',
                    journal: 'New England Journal of Medicine (NEJM)',
                    year: '2008',
                    volume: '359(10):1018-1026',
                    doi: '10.1056/NEJMoa0801209',
                    summary: 'Integrated serum sodium into MELD (MELD-Na) to improve mortality prediction for hyponatremic liver transplant candidates.',
                },
            ],
        },
        {
            category: 'Kidney Allocation & Longevity Matching',
            title: 'EPTS & KDPI Longevity Matching System',
            papers: [
                {
                    authors: 'Rao PS, Schaubel DE, Guidinger MK, et al.',
                    title: 'A Comprehensive Risk Quantification Score for Deceased Donor Kidneys: The Kidney Donor Risk Index (KDRI)',
                    journal: 'Transplantation',
                    year: '2009',
                    volume: '88(2):231-236',
                    doi: '10.1097/TP.0b013e3181ac620b',
                    summary: 'Formulated multivariable donor risk parameters to quantify deceased donor kidney longevity.',
                },
                {
                    authors: 'OPTN / UNOS Kidney Transplantation Committee',
                    title: 'A Guide to Calculating and Interpreting the Estimated Post-Transplant Survival (EPTS) Score',
                    journal: 'OPTN/HRSA Technical Guidance',
                    year: '2014 (revised 2024)',
                    url: 'https://optn.transplant.hrsa.gov',
                    summary: 'Establishes candidate survival prediction from age, diabetes status, prior transplant, and time on chronic dialysis to achieve longevity matching.',
                },
            ],
        },
        {
            category: 'Immunological Histocompatibility & Rejection Prevention',
            title: 'HLA 6-Antigen Matching & Cytotoxic Crossmatch',
            papers: [
                {
                    authors: 'Patel R, Terasaki PI.',
                    title: 'Significance of the positive crossmatch test in kidney transplantation',
                    journal: 'New England Journal of Medicine (NEJM)',
                    year: '1969',
                    volume: '280(14):735-739',
                    doi: '10.1056/NEJM196904032801401',
                    summary: 'Landmark study demonstrating that preformed cytotoxic donor-specific antibodies cause hyperacute graft rejection, establishing the mandatory negative crossmatch requirement.',
                },
                {
                    authors: 'Opelz G, Wujciak T, Döhler B.',
                    title: 'HLA compatibility and organ transplant survival. Collaborative Transplant Study',
                    journal: 'Reviews in Immunogenetics',
                    year: '1999',
                    volume: '1(3):334-342',
                    summary: 'International multi-center proof that zero-HLA mismatch yields a ~20% higher 10-year graft survival rate compared to 5-6 mismatches.',
                },
            ],
        },
        {
            category: 'Organ Preservation & Cold Ischemia Limits',
            title: 'Cold Ischemia Time (CIT) & Graft Viability',
            papers: [
                {
                    authors: 'Kayler LK, Magliocca J, Zendejas I, Srinivas TR, Schold JD.',
                    title: 'Impact of cold ischemia time on kidney transplant outcomes',
                    journal: 'Transplantation',
                    year: '2011',
                    volume: '92(6):662-667',
                    doi: '10.1097/TP.0b013e318229fc96',
                    summary: 'Analyzed delayed graft function and graft loss inflection points beyond safe preservation windows.',
                },
                {
                    authors: 'International Society for Heart and Lung Transplantation (ISHLT)',
                    title: 'Guidelines for the Care of Heart and Lung Transplant Recipients',
                    journal: 'J Heart Lung Transplant',
                    year: '2023',
                    summary: 'Defines strict cold ischemia time thresholds (heart < 4h safe, lung < 6h safe) to avoid primary graft failure.',
                },
            ],
        },
        {
            category: 'National Statutory Guidelines (India)',
            title: 'NOTTO & THOTA Allocation Framework',
            papers: [
                {
                    authors: 'National Organ and Tissue Transplant Organisation (NOTTO)',
                    title: 'National Deceased Donor Allocation Guidelines under Transplantation of Human Organs and Tissues Rules (THOTA 1994, Rules 2014)',
                    journal: 'Ministry of Health and Family Welfare, Government of India',
                    year: '2014',
                    summary: 'Mandates cascading allocation hierarchy: Hospital -> City -> State (SOTTO) -> Regional (ROTTO) -> National (NOTTO).',
                },
            ],
        },
    ];

    return (
        <div className="stack" style={{ gap: '1.25rem' }}>
            {/* Header info */}
            <div className="matching-safety-banner" style={{ background: '#f8fafc', borderColor: '#3b82f6' }}>
                <div className="matching-safety-content">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.35rem' }}>
                        <span style={{ fontSize: '1.25rem' }}>📚</span>
                        <strong style={{ fontSize: '1rem', color: '#1e3a8a' }}>
                            {t('Doctor Research Papers & Clinical Matching System')}
                        </strong>
                        <Badge value="clinical_evidence">{t('Peer-Reviewed Algorithms')}</Badge>
                    </div>
                    <p style={{ margin: 0, fontSize: '0.88rem', color: '#334155', lineHeight: '1.45' }}>
                        {t('This module models clinical organ matching based on international peer-reviewed medical publications, including Kamath & Kim (MELD/MELD-Na), OPTN/UNOS (EPTS/KDPI), Opelz & Cecka (HLA typing), Patel & Terasaki (Crossmatch), and NOTTO (India Allocation Policy).')}
                    </p>
                </div>
            </div>

            {/* Interactive Matching Simulator */}
            <Card title={t('Clinical Organ Matching Simulator')}>
                <Alert message={calculateAction.message} />
                <form className="form-grid" onSubmit={handleCalculate}>
                    <Field label={t('Organ Type')}>
                        <select
                            value={form.organType}
                            onChange={(e) => setForm({ ...form, organType: e.target.value })}
                        >
                            {ORGANS.map((org) => (
                                <option key={org} value={org}>{t(org)}</option>
                            ))}
                        </select>
                    </Field>

                    <Field label={t('Donor Blood Group')}>
                        <select
                            value={form.donorBloodType}
                            onChange={(e) => setForm({ ...form, donorBloodType: e.target.value })}
                        >
                            {BLOOD_TYPES.map((bg) => (
                                <option key={bg} value={bg}>{bg}</option>
                            ))}
                        </select>
                    </Field>

                    <Field label={t('Recipient Blood Group')}>
                        <select
                            value={form.recipientBloodType}
                            onChange={(e) => setForm({ ...form, recipientBloodType: e.target.value })}
                        >
                            {BLOOD_TYPES.map((bg) => (
                                <option key={bg} value={bg}>{bg}</option>
                            ))}
                        </select>
                    </Field>

                    <Field label={t('Crossmatch Status (Patel & Terasaki 1969)')}>
                        <select
                            value={form.crossmatchStatus}
                            onChange={(e) => setForm({ ...form, crossmatchStatus: e.target.value })}
                        >
                            <option value="Negative Crossmatch">{t('Negative CDC / Flow Crossmatch (Compatible)')}</option>
                            <option value="Positive Crossmatch">{t('Positive Crossmatch (Contraindicated)')}</option>
                            <option value="Pending">{t('Pending Laboratory Assessment')}</option>
                        </select>
                    </Field>

                    <Field label={t('Donor Age (Years)')}>
                        <input
                            type="number"
                            min="1"
                            max="85"
                            value={form.donorAge}
                            onChange={(e) => setForm({ ...form, donorAge: e.target.value })}
                        />
                    </Field>

                    <Field label={t('Recipient Age (Years)')}>
                        <input
                            type="number"
                            min="1"
                            max="85"
                            value={form.recipientAge}
                            onChange={(e) => setForm({ ...form, recipientAge: e.target.value })}
                        />
                    </Field>

                    <Field label={t('Donor HLA Typing (Opelz et al. 1999)')}>
                        <input
                            value={form.donorHla}
                            onChange={(e) => setForm({ ...form, donorHla: e.target.value })}
                            placeholder="e.g. A: 02, 24; B: 07, 44; DR: 04, 15"
                        />
                    </Field>

                    <Field label={t('Recipient HLA Typing (Opelz et al. 1999)')}>
                        <input
                            value={form.recipientHla}
                            onChange={(e) => setForm({ ...form, recipientHla: e.target.value })}
                            placeholder="e.g. A: 02, 24; B: 07, 44; DR: 04, 15"
                        />
                    </Field>

                    <Field label={t('Estimated Transit Time (Hours)')}>
                        <input
                            type="number"
                            step="0.5"
                            min="0.1"
                            max="48"
                            value={form.transitHours}
                            onChange={(e) => setForm({ ...form, transitHours: e.target.value })}
                        />
                    </Field>

                    {/* Liver-Specific Fields */}
                    {form.organType === 'liver' && (
                        <div style={{ gridColumn: '1 / -1', padding: '0.85rem', background: '#eff6ff', borderRadius: '8px', border: '1px solid #bfdbfe' }}>
                            <strong style={{ display: 'block', marginBottom: '0.5rem', color: '#1d4ed8' }}>
                                🩺 {t('Liver Urgency Labs (Kamath et al. 2001 & Kim et al. 2008 MELD-Na)')}
                            </strong>
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '0.75rem' }}>
                                <Field label={t('Bilirubin (mg/dL)')}>
                                    <input
                                        type="number"
                                        step="0.1"
                                        min="0.1"
                                        value={form.bilirubin}
                                        onChange={(e) => setForm({ ...form, bilirubin: e.target.value })}
                                    />
                                </Field>
                                <Field label={t('INR')}>
                                    <input
                                        type="number"
                                        step="0.1"
                                        min="0.5"
                                        value={form.inr}
                                        onChange={(e) => setForm({ ...form, inr: e.target.value })}
                                    />
                                </Field>
                                <Field label={t('Creatinine (mg/dL)')}>
                                    <input
                                        type="number"
                                        step="0.1"
                                        min="0.1"
                                        value={form.creatinine}
                                        onChange={(e) => setForm({ ...form, creatinine: e.target.value })}
                                    />
                                </Field>
                                <Field label={t('Serum Sodium (mEq/L)')}>
                                    <input
                                        type="number"
                                        min="115"
                                        max="155"
                                        value={form.sodium}
                                        onChange={(e) => setForm({ ...form, sodium: e.target.value })}
                                    />
                                </Field>
                            </div>
                        </div>
                    )}

                    {/* Kidney-Specific Fields */}
                    {(form.organType === 'kidneys' || form.organType === 'kidney') && (
                        <div style={{ gridColumn: '1 / -1', padding: '0.85rem', background: '#f0fdf4', borderRadius: '8px', border: '1px solid #bbf7d0' }}>
                            <strong style={{ display: 'block', marginBottom: '0.5rem', color: '#15803d' }}>
                                🩺 {t('Kidney Longevity & Dialysis Variables (OPTN/UNOS EPTS & Rao et al.)')}
                            </strong>
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.75rem' }}>
                                <Field label={t('Time on Chronic Dialysis (Years)')}>
                                    <input
                                        type="number"
                                        step="0.5"
                                        min="0"
                                        max="25"
                                        value={form.dialysisVintageYears}
                                        onChange={(e) => setForm({ ...form, dialysisVintageYears: e.target.value })}
                                    />
                                </Field>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '1.25rem' }}>
                                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer' }}>
                                        <input
                                            type="checkbox"
                                            checked={form.diabetes}
                                            onChange={(e) => setForm({ ...form, diabetes: e.target.checked })}
                                        />
                                        <span>{t('Diagnosis of Diabetes')}</span>
                                    </label>
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '1.25rem' }}>
                                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer' }}>
                                        <input
                                            type="checkbox"
                                            checked={form.priorTransplant}
                                            onChange={(e) => setForm({ ...form, priorTransplant: e.target.checked })}
                                        />
                                        <span>{t('Prior Solid Organ Transplant')}</span>
                                    </label>
                                </div>
                            </div>
                        </div>
                    )}

                    <div style={{ gridColumn: '1 / -1', marginTop: '0.5rem' }}>
                        <button
                            type="submit"
                            onClick={handleCalculate}
                            className="btn btn-primary"
                            disabled={calculateAction.busy}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}
                        >
                            <Icon name="activity" size={16} />
                            <span>{calculateAction.busy ? t('Calculating Clinical Score…') : t('Compute Clinical Matching Score & Citations')}</span>
                        </button>
                    </div>
                </form>

                {/* Score Calculation Results */}
                {scoreResult && (
                    <div style={{ marginTop: '1.5rem', padding: '1.25rem', borderRadius: '10px', background: '#f8fafc', border: '1px solid #cbd5e1' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1rem' }}>
                            <div>
                                <span style={{ fontSize: '0.85rem', color: '#64748b', textTransform: 'uppercase', fontWeight: '700' }}>
                                    {t('Overall Clinical Compatibility Score')}
                                </span>
                                <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.5rem' }}>
                                    <span style={{ fontSize: '2.2rem', fontWeight: '800', color: scoreResult.compositeScore >= 70 ? '#16a34a' : scoreResult.compositeScore >= 50 ? '#d97706' : '#dc2626' }}>
                                        {scoreResult.compositeScore}%
                                    </span>
                                    <Badge value={scoreResult.clinicalOutcome.toLowerCase()}>
                                        {t(scoreResult.clinicalOutcome.replace(/_/g, ' '))}
                                    </Badge>
                                </div>
                            </div>

                            <div style={{ textAlign: 'right' }}>
                                <span className="small muted">{t('Decision Support Classification')}:</span>
                                <div style={{ fontWeight: '600', color: '#1e293b' }}>
                                    {scoreResult.recommendation}
                                </div>
                            </div>
                        </div>

                        {/* Progress Bar */}
                        <div style={{ width: '100%', height: '10px', background: '#e2e8f0', borderRadius: '5px', overflow: 'hidden', marginBottom: '1.25rem' }}>
                            <div style={{
                                width: `${scoreResult.compositeScore}%`,
                                height: '100%',
                                background: scoreResult.compositeScore >= 70 ? '#16a34a' : scoreResult.compositeScore >= 50 ? '#f59e0b' : '#ef4444',
                                transition: 'width 0.4s ease',
                            }} />
                        </div>

                        {/* Factor Breakdown Grid */}
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.85rem' }}>
                            {/* ABO */}
                            <div style={{ padding: '0.75rem', background: '#fff', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                                <div style={{ fontSize: '0.8rem', fontWeight: '700', color: '#64748b' }}>
                                    🩸 {t('ABO Blood Group Matching')}
                                </div>
                                <div style={{ marginTop: '0.25rem', fontWeight: '600' }}>
                                    {scoreResult.abo?.classification}
                                </div>
                                <div className="small muted" style={{ marginTop: '0.2rem' }}>
                                    {scoreResult.abo?.explanation}
                                </div>
                            </div>

                            {/* HLA */}
                            <div style={{ padding: '0.75rem', background: '#fff', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                                <div style={{ fontSize: '0.8rem', fontWeight: '700', color: '#64748b' }}>
                                    🧬 {t('HLA Histocompatibility (Opelz 1999)')}
                                </div>
                                <div style={{ marginTop: '0.25rem', fontWeight: '600' }}>
                                    {scoreResult.hla?.mismatchCount != null ? `${scoreResult.hla.mismatchCount} Mismatches` : t('Unverified')}
                                </div>
                                <div className="small muted" style={{ marginTop: '0.2rem' }}>
                                    {scoreResult.hla?.explanation}
                                </div>
                            </div>

                            {/* Crossmatch */}
                            <div style={{ padding: '0.75rem', background: '#fff', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                                <div style={{ fontSize: '0.8rem', fontWeight: '700', color: '#64748b' }}>
                                    🔬 {t('Crossmatch (Patel & Terasaki 1969)')}
                                </div>
                                <div style={{ marginTop: '0.25rem', fontWeight: '600', color: scoreResult.crossmatch?.isCleared ? '#16a34a' : '#dc2626' }}>
                                    {scoreResult.crossmatch?.status}
                                </div>
                                <div className="small muted" style={{ marginTop: '0.2rem' }}>
                                    {scoreResult.crossmatch?.explanation}
                                </div>
                            </div>

                            {/* MELD (Liver) or EPTS (Kidney) */}
                            {scoreResult.meld?.calculated && (
                                <div style={{ padding: '0.75rem', background: '#fff', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                                    <div style={{ fontSize: '0.8rem', fontWeight: '700', color: '#64748b' }}>
                                        🩺 {t('MELD-Na Score (Kamath & Kim)')}
                                    </div>
                                    <div style={{ marginTop: '0.25rem', fontWeight: '700', fontSize: '1.1rem', color: '#1d4ed8' }}>
                                        {scoreResult.meld.meldNa}
                                    </div>
                                    <div className="small muted" style={{ marginTop: '0.2rem' }}>
                                        90-Day Mortality: <strong>{scoreResult.meld.mortalityRisk90Day}</strong>
                                    </div>
                                </div>
                            )}

                            {scoreResult.epts?.calculated && (
                                <div style={{ padding: '0.75rem', background: '#fff', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                                    <div style={{ fontSize: '0.8rem', fontWeight: '700', color: '#64748b' }}>
                                        🩺 {t('EPTS Longevity Score (OPTN/UNOS)')}
                                    </div>
                                    <div style={{ marginTop: '0.25rem', fontWeight: '600' }}>
                                        {scoreResult.epts.longevityTier.replace(/_/g, ' ')}
                                    </div>
                                    <div className="small muted" style={{ marginTop: '0.2rem' }}>
                                        {scoreResult.epts.percentileEstimate}
                                    </div>
                                </div>
                            )}

                            {/* Cold Ischemia */}
                            <div style={{ padding: '0.75rem', background: '#fff', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                                <div style={{ fontSize: '0.8rem', fontWeight: '700', color: '#64748b' }}>
                                    ⏱️ {t('Cold Ischemia Safety (ISHLT / Kayler 2011)')}
                                </div>
                                <div style={{ marginTop: '0.25rem', fontWeight: '600', color: scoreResult.coldIschemia?.isViable ? '#16a34a' : '#dc2626' }}>
                                    {scoreResult.coldIschemia?.status}
                                </div>
                                <div className="small muted" style={{ marginTop: '0.2rem' }}>
                                    {scoreResult.coldIschemia?.explanation}
                                </div>
                            </div>
                        </div>
                    </div>
                )}
            </Card>

            {/* Doctor Research Papers Library */}
            <Card title={t('Peer-Reviewed Doctor Papers & Allocation Literature')}>
                <div className="stack" style={{ gap: '1rem' }}>
                    {papers.map((group, gIdx) => (
                        <div key={gIdx} style={{ padding: '1rem', background: '#fff', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                            <div style={{ fontSize: '0.82rem', fontWeight: '700', color: '#2563eb', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '0.25rem' }}>
                                {group.category}
                            </div>
                            <h4 style={{ margin: '0 0 0.75rem 0', fontSize: '1.05rem', color: '#0f172a' }}>
                                {group.title}
                            </h4>
                            <div className="stack" style={{ gap: '0.65rem' }}>
                                {group.papers.map((paper, pIdx) => (
                                    <div key={pIdx} style={{ padding: '0.75rem', background: '#f8fafc', borderRadius: '6px', border: '1px solid #e2e8f0' }}>
                                        <div style={{ fontWeight: '600', fontSize: '0.92rem', color: '#1e293b' }}>
                                            {paper.title}
                                        </div>
                                        <div className="muted small" style={{ marginTop: '0.15rem' }}>
                                            <strong>{paper.authors}</strong> · <em>{paper.journal}</em> ({paper.year}) {paper.volume && `· ${paper.volume}`}
                                        </div>
                                        <p style={{ margin: '0.4rem 0 0.35rem 0', fontSize: '0.84rem', color: '#475569' }}>
                                            {paper.summary}
                                        </p>
                                        {paper.doi && (
                                            <a
                                                href={`https://doi.org/${paper.doi}`}
                                                target="_blank"
                                                rel="noreferrer"
                                                className="small"
                                                style={{ color: '#2563eb', textDecoration: 'none', fontWeight: '500' }}
                                            >
                                                🔗 DOI: {paper.doi} ↗
                                            </a>
                                        )}
                                        {paper.url && (
                                            <a
                                                href={paper.url}
                                                target="_blank"
                                                rel="noreferrer"
                                                className="small"
                                                style={{ color: '#2563eb', textDecoration: 'none', fontWeight: '500' }}
                                            >
                                                🔗 {paper.url} ↗
                                            </a>
                                        )}
                                    </div>
                                ))}
                            </div>
                        </div>
                    ))}
                </div>
            </Card>
        </div>
    );
}
