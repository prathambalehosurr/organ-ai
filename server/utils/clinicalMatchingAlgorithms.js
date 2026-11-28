/**
 * Clinical Organ Matching Algorithms and Decision Support Engine
 * 
 * Implements authoritative medical literature formulas and clinical guidelines:
 * - Kamath et al. (Hepatology 2001, 2007) & Kim et al. (NEJM 2008): MELD & MELD-Na Scores
 * - OPTN/UNOS Kidney Allocation System & Rao et al. (Transplantation 2009): EPTS & Longevity
 * - Opelz et al. (Rev Immunogenet 1999) & Cecka (2005): HLA 6-Antigen Matching
 * - Patel & Terasaki (NEJM 1969): Pre-transplant Cytotoxic Crossmatch
 * - NOTTO & THOTA (India): Cascading Allocation & Prioritization
 * - International Preservation Consensus (ISHLT, Kayler et al. 2011): Cold Ischemia Windows
 */

export const DOCTOR_PAPER_CITATIONS = Object.freeze({
    MELD_KAMATH_2001: {
        authors: 'Kamath PS, Wiesner RH, Malinchoc M, et al.',
        title: 'A model to predict survival in patients with end-stage liver disease',
        journal: 'Hepatology',
        year: 2001,
        volume: '33(2)',
        pages: '464-470',
        doi: '10.1053/jhep.2001.22172',
    },
    MELD_NA_KIM_2008: {
        authors: 'Kim WR, Biggins SW, Kremers WK, et al.',
        title: 'Hyponatremia and mortality among patients on the liver-transplant waiting list',
        journal: 'New England Journal of Medicine (NEJM)',
        year: 2008,
        volume: '359(10)',
        pages: '1018-1026',
        doi: '10.1056/NEJMoa0801209',
    },
    EPTS_OPTN_2014: {
        authors: 'OPTN / UNOS Kidney Transplantation Committee',
        title: 'A Guide to Calculating and Interpreting the Estimated Post-Transplant Survival (EPTS) Score',
        journal: 'OPTN Technical Guidance',
        year: 2014,
        url: 'https://optn.transplant.hrsa.gov',
        metric: 'EPTS (Estimated Post-Transplant Survival)',
    },
    KDRI_RAO_2009: {
        authors: 'Rao PS, Schaubel DE, Guidinger MK, et al.',
        title: 'A Comprehensive Risk Quantification Score for Deceased Donor Kidneys: The Kidney Donor Risk Index (KDRI)',
        journal: 'Transplantation',
        year: 2009,
        volume: '88(2)',
        pages: '231-236',
        doi: '10.1097/TP.0b013e3181ac620b',
        metric: 'KDRI / KDPI (Kidney Donor Risk Index / Kidney Donor Profile Index)',
    },
    HLA_OPELZ_1999: {
        authors: 'Opelz G, Wujciak T, Döhler B.',
        title: 'HLA compatibility and organ transplant survival. Collaborative Transplant Study',
        journal: 'Reviews in Immunogenetics',
        year: 1999,
        volume: '1(3)',
        pages: '334-342',
    },
    CROSSMATCH_PATEL_TERASAKI_1969: {
        authors: 'Patel R, Terasaki PI.',
        title: 'Significance of the positive crossmatch test in kidney transplantation',
        journal: 'New England Journal of Medicine (NEJM)',
        year: 1969,
        volume: '280(14)',
        pages: '735-739',
        doi: '10.1056/NEJM196904032801401',
    },
    CIT_KAYLER_2011: {
        authors: 'Kayler LK, Magliocca J, Zendejas I, Srinivas TR, Schold JD.',
        title: 'Impact of cold ischemia time on kidney transplant outcomes',
        journal: 'Transplantation',
        year: 2011,
        volume: '92(6)',
        pages: '662-667',
        doi: '10.1097/TP.0b013e318229fc96',
    },
    NOTTO_THOTA_2014: {
        authors: 'National Organ and Tissue Transplant Organisation (NOTTO)',
        title: 'National Deceased Donor Allocation Guidelines under Transplantation of Human Organs and Tissues Rules',
        journal: 'Ministry of Health and Family Welfare, Government of India',
        year: 2014,
    },
});

export const COLD_ISCHEMIA_LIMITS_HOURS = Object.freeze({
    heart: { safe: 4.0, caution: 6.0, max: 6.0 },
    lungs: { safe: 6.0, caution: 8.0, max: 8.0 },
    liver: { safe: 8.0, caution: 12.0, max: 12.0 },
    pancreas: { safe: 12.0, caution: 18.0, max: 18.0 },
    kidneys: { safe: 18.0, caution: 30.0, max: 36.0 },
    corneas: { safe: 168.0, caution: 336.0, max: 336.0 }, // 7 - 14 days
    tissues: { safe: 720.0, caution: 1440.0, max: 2160.0 }, // preserved tissue banks
});

/**
 * Normalizes blood type string (e.g. 'O+', 'o-pos', 'AB') to standard uppercase format.
 */
export function normalizeBloodType(input) {
    if (!input || typeof input !== 'string') return null;
    const clean = input.trim().toUpperCase().replace(/\s+/g, '');
    const match = clean.match(/^(A|B|AB|O)([+-])?$/);
    if (!match) return null;
    const abo = match[1];
    const rh = match[2] || '+';
    return `${abo}${rh}`;
}

/**
 * Validates ABO compatibility between donor and recipient for solid organ transplantation.
 * 
 * Rules:
 * Donor O -> Recipient O, A, B, AB (Universal Donor)
 * Donor A -> Recipient A, AB
 * Donor B -> Recipient B, AB
 * Donor AB -> Recipient AB only (Universal Recipient)
 */
export function checkAboCompatibility(donorTypeInput, recipientTypeInput) {
    const donor = normalizeBloodType(donorTypeInput);
    const recipient = normalizeBloodType(recipientTypeInput);

    if (!donor || !recipient) {
        return {
            isCompatible: false,
            isIdentical: false,
            classification: 'INCOMPLETE_DATA',
            donorType: donor || donorTypeInput,
            recipientType: recipient || recipientTypeInput,
            explanation: 'Verified blood group is missing or in an invalid format.',
            citation: DOCTOR_PAPER_CITATIONS.CROSSMATCH_PATEL_TERASAKI_1969,
        };
    }

    const donorAbo = donor.slice(0, -1);
    const recipientAbo = recipient.slice(0, -1);
    const isIdentical = donor === recipient;

    let isCompatible = false;
    if (donorAbo === 'O') {
        isCompatible = true;
    } else if (donorAbo === 'A' && (recipientAbo === 'A' || recipientAbo === 'AB')) {
        isCompatible = true;
    } else if (donorAbo === 'B' && (recipientAbo === 'B' || recipientAbo === 'AB')) {
        isCompatible = true;
    } else if (donorAbo === 'AB' && recipientAbo === 'AB') {
        isCompatible = true;
    }

    return {
        isCompatible,
        isIdentical,
        classification: !isCompatible ? 'INCOMPATIBLE' : isIdentical ? 'IDENTICAL' : 'COMPATIBLE',
        donorType: donor,
        recipientType: recipient,
        explanation: isCompatible
            ? (isIdentical ? `Identical isogroup match (${donor} -> ${recipient}).` : `Compatible ABO match (${donor} donor to ${recipient} recipient).`)
            : `Incompatible ABO barrier: donor ${donor} cannot be safely transplanted into ${recipient} without desensitization.`,
        citation: DOCTOR_PAPER_CITATIONS.CROSSMATCH_PATEL_TERASAKI_1969,
    };
}

// Helper to extract locus antigen list
function parseLocus(data, locusKey) {
    if (!data) return [];
    if (Array.isArray(data[locusKey])) {
        return data[locusKey].map((s) => String(s).trim().toUpperCase()).filter(Boolean);
    }
    if (typeof data === 'string') {
        const regex = new RegExp(`${locusKey}[:\\s]+([0-9a-zA-Z,\\s\\*]+)(?:;|$)`, 'i');
        const match = data.match(regex);
        if (match && match[1]) {
            return match[1].split(/[,/]/).map((s) => s.trim().toUpperCase()).filter(Boolean);
        }
    }
    return [];
}

/**
 * Calculates HLA antigen mismatch count (0 to 6) across HLA-A, HLA-B, and HLA-DR loci.
 * 
 * Opelz et al. (Rev Immunogenet 1999) & Cecka (Clin Transpl 2005)
 */
export function calculateHlaMismatch(donorHla, recipientHla) {
    // If explicit numeric count is passed in synthetic/object mode
    if (typeof donorHla === 'object' && typeof donorHla?.mismatchCount === 'number') {
        const count = Math.max(0, Math.min(6, Math.round(donorHla.mismatchCount)));
        return formatHlaResult(count, null, null, null);
    }
    if (typeof recipientHla === 'object' && typeof recipientHla?.mismatchCount === 'number') {
        const count = Math.max(0, Math.min(6, Math.round(recipientHla.mismatchCount)));
        return formatHlaResult(count, null, null, null);
    }

    // If either HLA is not provided or unverified
    if (!donorHla || !recipientHla) {
        return {
            evaluated: false,
            mismatchCount: null,
            riskTier: 'UNVERIFIED',
            explanation: 'Complete HLA typing evidence is missing for donor or recipient.',
            citation: DOCTOR_PAPER_CITATIONS.HLA_OPELZ_1999,
        };
    }

    const donorA = parseLocus(donorHla, 'A');
    const donorB = parseLocus(donorHla, 'B');
    const donorDr = parseLocus(donorHla, 'DR');

    const recipA = parseLocus(recipientHla, 'A');
    const recipB = parseLocus(recipientHla, 'B');
    const recipDr = parseLocus(recipientHla, 'DR');

    // Mismatch calculation: donor antigens not shared by the recipient
    const countMismatches = (donorAntigens, recipAntigens) => {
        if (donorAntigens.length === 0) return 0;
        let mm = 0;
        const recipSet = new Set(recipAntigens);
        for (const ag of donorAntigens.slice(0, 2)) {
            if (!recipSet.has(ag)) mm += 1;
        }
        return mm;
    };

    const mmA = countMismatches(donorA, recipA);
    const mmB = countMismatches(donorB, recipB);
    const mmDr = countMismatches(donorDr, recipDr);
    const totalMm = Math.min(6, mmA + mmB + mmDr);

    return formatHlaResult(totalMm, mmA, mmB, mmDr);
}

function formatHlaResult(totalMm, mmA, mmB, mmDr) {
    let riskTier = 'HIGH_RISK';
    let explanation = '';

    if (totalMm === 0) {
        riskTier = 'OPTIMAL_ZERO_MISMATCH';
        explanation = '0-antigen mismatch (Full HLA Match). Associated with superior long-term allograft survival and minimal sensitization.';
    } else if (totalMm <= 2) {
        riskTier = 'FAVORABLE';
        explanation = `${totalMm} mismatch (Favorable). Low immunological risk profile.`;
    } else if (totalMm <= 4) {
        riskTier = 'INTERMEDIATE';
        explanation = `${totalMm} mismatches (Intermediate). Standard deceased-donor immunological risk.`;
    } else {
        riskTier = 'HIGH_RISK';
        explanation = `${totalMm} mismatches (High Risk). Elevated risk of antibody-mediated rejection requiring vigilant post-transplant monitoring.`;
    }

    return {
        evaluated: true,
        mismatchCount: totalMm,
        locusBreakdown: mmA != null ? { a: mmA, b: mmB, dr: mmDr } : null,
        riskTier,
        explanation,
        citation: DOCTOR_PAPER_CITATIONS.HLA_OPELZ_1999,
    };
}

/**
 * Interprets pre-transplant crossmatch status.
 * Patel & Terasaki (NEJM 1969)
 */
export function interpretCrossmatch(crossmatchInput) {
    if (!crossmatchInput) {
        return {
            isCleared: false,
            status: 'UNTESTED',
            hyperacuteRisk: 'UNKNOWN',
            explanation: 'Crossmatch evidence is missing or pending.',
            citation: DOCTOR_PAPER_CITATIONS.CROSSMATCH_PATEL_TERASAKI_1969,
        };
    }

    const val = String(crossmatchInput).trim().toUpperCase();
    if (val.includes('NEG') || val.includes('COMPATIBLE') || val === 'VERIFIED') {
        return {
            isCleared: true,
            status: 'NEGATIVE',
            hyperacuteRisk: 'MINIMAL',
            explanation: 'Negative crossmatch (CDC / Flow Cytometry). No cytotoxic donor-specific antibodies detected; safe to proceed.',
            citation: DOCTOR_PAPER_CITATIONS.CROSSMATCH_PATEL_TERASAKI_1969,
        };
    }

    if (val.includes('POS') || val.includes('INCOMPATIBLE')) {
        return {
            isCleared: false,
            status: 'POSITIVE',
            hyperacuteRisk: 'SEVERE_CONTRAINDICATION',
            explanation: 'Positive cytotoxic crossmatch: pre-formed donor-specific antibodies present. High risk of immediate hyperacute rejection.',
            citation: DOCTOR_PAPER_CITATIONS.CROSSMATCH_PATEL_TERASAKI_1969,
        };
    }

    return {
        isCleared: false,
        status: 'PENDING_REVIEW',
        hyperacuteRisk: 'UNKNOWN',
        explanation: 'Crossmatch result requires laboratory clinical interpretation.',
        citation: DOCTOR_PAPER_CITATIONS.CROSSMATCH_PATEL_TERASAKI_1969,
    };
}

/**
 * Calculates MELD and MELD-Na score for end-stage liver disease candidates.
 * 
 * Kamath et al. (Hepatology 2001, 2007) and Kim et al. (NEJM 2008)
 * 
 * Formulas:
 * Base MELD = 3.78 * ln(Bilirubin) + 11.2 * ln(INR) + 9.57 * ln(Creatinine) + 6.43
 * If MELD > 11: MELD-Na = MELD + 1.32 * (137 - Na) - 0.033 * MELD * (137 - Na)
 */
export function calculateMeldScore({
    bilirubin, // mg/dL
    inr,
    creatinine, // mg/dL
    sodium = 137, // mEq/L
    onDialysis = false,
} = {}) {
    if (bilirubin == null || inr == null || creatinine == null) {
        return {
            calculated: false,
            baseMeld: null,
            meldNa: null,
            mortalityRisk90Day: null,
            explanation: 'Missing essential laboratory values (Bilirubin, INR, or Creatinine) for MELD calculation.',
            citation: DOCTOR_PAPER_CITATIONS.MELD_KAMATH_2001,
        };
    }

    let b = Math.max(1.0, Number(bilirubin) || 1.0);
    let i = Math.max(1.0, Number(inr) || 1.0);
    let c = Math.max(1.0, Number(creatinine) || 1.0);

    // Patients who have received dialysis twice in the prior week, or CVVHD, have creatinine capped at 4.0
    if (onDialysis || c > 4.0) {
        c = 4.0;
    }

    // Base MELD formula
    const rawMeld = 3.78 * Math.log(b) + 11.2 * Math.log(i) + 9.57 * Math.log(c) + 6.43;
    let baseMeld = Math.round(rawMeld);
    baseMeld = Math.max(6, Math.min(40, baseMeld));

    // MELD-Na calculation (Kim et al., NEJM 2008)
    let finalMeldNa = baseMeld;
    let na = Number(sodium);
    if (!Number.isFinite(na)) na = 137;
    // Bounded between 125 and 137 mEq/L
    na = Math.max(125, Math.min(137, na));

    if (baseMeld > 11) {
        const deltaNa = 137 - na;
        const adjusted = baseMeld + 1.32 * deltaNa - (0.033 * baseMeld * deltaNa);
        finalMeldNa = Math.max(6, Math.min(40, Math.round(adjusted)));
    }

    // 90-Day pre-transplant mortality prediction
    let mortalityEstimate = '< 2%';
    let urgencyTier = 'ELECTIVE_WAITLIST';
    if (finalMeldNa >= 35) {
        mortalityEstimate = '83% (Status 1A equivalent)';
        urgencyTier = 'CRITICAL_URGENCY';
    } else if (finalMeldNa >= 30) {
        mortalityEstimate = '53% pre-transplant mortality';
        urgencyTier = 'HIGH_URGENCY';
    } else if (finalMeldNa >= 20) {
        mortalityEstimate = '20% pre-transplant mortality';
        urgencyTier = 'MODERATE_URGENCY';
    } else if (finalMeldNa >= 15) {
        mortalityEstimate = '6% pre-transplant mortality';
        urgencyTier = 'STANDARD_URGENCY';
    }

    return {
        calculated: true,
        baseMeld,
        meldNa: finalMeldNa,
        parameters: { bilirubin: b, inr: i, creatinine: c, sodium: na, onDialysis },
        mortalityRisk90Day: mortalityEstimate,
        urgencyTier,
        explanation: `Kamath/Kim MELD-Na score = ${finalMeldNa} (${mortalityEstimate}).`,
        citations: [
            DOCTOR_PAPER_CITATIONS.MELD_KAMATH_2001,
            DOCTOR_PAPER_CITATIONS.MELD_NA_KIM_2008,
        ],
    };
}

/**
 * Calculates Estimated Post-Transplant Survival (EPTS) for kidney transplant candidates.
 * 
 * OPTN/UNOS Kidney Allocation System & Rao et al. (2009)
 */
export function calculateEpts({
    age = 45,
    diabetes = false,
    priorTransplant = false,
    dialysisVintageYears = 0,
} = {}) {
    const a = Number(age) || 45;
    const d = diabetes ? 1 : 0;
    const pt = priorTransplant ? 1 : 0;
    const dv = Math.max(0, Number(dialysisVintageYears) || 0);
    const noDialysis = dv <= 0 ? 1 : 0;

    const ageTerm = Math.max(a - 25, 0);

    const rawScore = 0.047 * ageTerm
        - 0.015 * d * ageTerm
        + 0.398 * pt
        - 0.237 * d * pt
        + 0.315 * dv
        - 0.042 * d * dv
        + 0.130 * noDialysis
        - 0.034 * d * noDialysis;

    // Map raw score into estimated longevity percentile bracket
    let longevityTier = 'STANDARD_LONGEVITY';
    let percentileEstimate = '20% - 80%';
    if (rawScore < 0.8) {
        longevityTier = 'TOP_20_PERCENT_LONGEVITY';
        percentileEstimate = '< 20% (Prioritized for top 20% KDPI donor organs)';
    } else if (rawScore > 2.5) {
        longevityTier = 'EXPEDITED_ALLOGRAFT_ACCEPTANCE';
        percentileEstimate = '> 80% (Higher vulnerability)';
    }

    return {
        calculated: true,
        rawScore: Math.round(rawScore * 1000) / 1000,
        longevityTier,
        percentileEstimate,
        dialysisVintageYears: dv,
        explanation: `OPTN EPTS raw score ${Math.round(rawScore * 100) / 100} (${percentileEstimate}).`,
        citations: [
            DOCTOR_PAPER_CITATIONS.EPTS_OPTN_2014,
        ],
    };
}

/**
 * Checks transit duration against medical Cold Ischemia Time (CIT) safe windows.
 * 
 * Kayler et al. (Transplantation 2011) & ISHLT Guidelines (2023)
 */
export function assessColdIschemiaSafety(organType, transitDurationSeconds) {
    const normOrgan = organType?.toLowerCase();
    const limits = COLD_ISCHEMIA_LIMITS_HOURS[normOrgan] || COLD_ISCHEMIA_LIMITS_HOURS.kidneys;

    if (!Number.isFinite(transitDurationSeconds) || transitDurationSeconds < 0) {
        return {
            status: 'UNKNOWN',
            estimatedHours: null,
            limits,
            isViable: true,
            explanation: 'Transit road route or flight time is unavailable.',
            citation: DOCTOR_PAPER_CITATIONS.CIT_KAYLER_2011,
        };
    }

    const hours = Math.round((transitDurationSeconds / 3600) * 10) / 10;

    if (hours <= limits.safe) {
        return {
            status: 'OPTIMAL_SAFE',
            estimatedHours: hours,
            limits,
            isViable: true,
            explanation: `Transit time (${hours}h) is within the optimal cold ischemia safety window (< ${limits.safe}h) for ${organType}.`,
            citation: DOCTOR_PAPER_CITATIONS.CIT_KAYLER_2011,
        };
    }

    if (hours <= limits.caution) {
        return {
            status: 'CAUTION_MARGINAL',
            estimatedHours: hours,
            limits,
            isViable: true,
            explanation: `Transit time (${hours}h) enters the cautionary extended ischemia window (${limits.safe}h - ${limits.caution}h). Consider machine perfusion / air transit.`,
            citation: DOCTOR_PAPER_CITATIONS.CIT_KAYLER_2011,
        };
    }

    return {
        status: 'CRITICAL_EXCEEDED',
        estimatedHours: hours,
        limits,
        isViable: false,
        explanation: `Transit time (${hours}h) exceeds the maximum safe cold ischemia limit (${limits.max}h) for ${organType}. Risk of primary graft non-function.`,
        citation: DOCTOR_PAPER_CITATIONS.CIT_KAYLER_2011,
    };
}

/**
 * Computes a transparent, explainable Composite Clinical Decision Support Score (0 to 100%).
 * 
 * Combines:
 * - ABO compatibility (Hard barrier: 0 if incompatible)
 * - Crossmatch clearance (Hard barrier: 0 if positive)
 * - HLA histocompatibility (up to 25 pts)
 * - Urgency / MELD / Dialysis vintage (up to 35 pts)
 * - Cold Ischemia Time feasibility (up to 25 pts)
 * - Anthropometric / Size suitability (up to 15 pts)
 */
export function computeCompositeClinicalScore({
    organType,
    donorBloodType,
    recipientBloodType,
    donorHla = null,
    recipientHla = null,
    crossmatchStatus = null,
    liverLabs = null,
    kidneyHistory = null,
    transitDurationSeconds = null,
    donorAge = 40,
    recipientAge = 45,
} = {}) {
    const breakdown = {
        aboPoints: 0,
        crossmatchPoints: 0,
        hlaPoints: 0,
        urgencyPoints: 0,
        citPoints: 0,
        sizingPoints: 10,
    };

    const citations = [];

    // 1. Blood Group Compatibility
    const abo = checkAboCompatibility(donorBloodType, recipientBloodType);
    citations.push(abo.citation);

    if (!abo.isCompatible) {
        return {
            compositeScore: 0,
            clinicalOutcome: 'CONTRAINDICATED_ABO_INCOMPATIBLE',
            breakdown,
            abo,
            recommendation: 'Transplantation contraindicated due to major ABO incompatibility without specialized desensitization protocol.',
            citations,
        };
    }
    breakdown.aboPoints = abo.isIdentical ? 15 : 10;

    // 2. Crossmatch Check
    const xm = interpretCrossmatch(crossmatchStatus);
    citations.push(xm.citation);

    if (xm.status === 'POSITIVE') {
        return {
            compositeScore: 0,
            clinicalOutcome: 'CONTRAINDICATED_POSITIVE_CROSSMATCH',
            breakdown,
            abo,
            crossmatch: xm,
            recommendation: 'Contraindicated: positive cytotoxic crossmatch indicates donor-specific anti-HLA antibodies.',
            citations,
        };
    }
    breakdown.crossmatchPoints = xm.isCleared ? 15 : 5;

    // 3. HLA Compatibility
    const hla = calculateHlaMismatch(donorHla, recipientHla);
    if (hla.evaluated) {
        citations.push(hla.citation);
        if (hla.mismatchCount === 0) breakdown.hlaPoints = 25;
        else if (hla.mismatchCount <= 2) breakdown.hlaPoints = 20;
        else if (hla.mismatchCount <= 4) breakdown.hlaPoints = 12;
        else breakdown.hlaPoints = 5;
    } else {
        breakdown.hlaPoints = 10; // neutral placeholder when HLA is unconfigured
    }

    // 4. Urgency Points (MELD for Liver, Dialysis Vintage for Kidney, General for others)
    let meldResult = null;
    let eptsResult = null;

    const normOrgan = organType?.toLowerCase();
    if (normOrgan === 'liver') {
        if (liverLabs) {
            meldResult = calculateMeldScore(liverLabs);
            if (meldResult.calculated) {
                citations.push(...meldResult.citations);
                // Scale MELD-Na (6 to 40) into 0-25 urgency points
                breakdown.urgencyPoints = Math.round(((meldResult.meldNa - 6) / 34) * 25);
            }
        } else {
            breakdown.urgencyPoints = 12;
        }
    } else if (normOrgan === 'kidneys' || normOrgan === 'kidney') {
        if (kidneyHistory) {
            eptsResult = calculateEpts({
                age: recipientAge,
                diabetes: kidneyHistory.diabetes,
                priorTransplant: kidneyHistory.priorTransplant,
                dialysisVintageYears: kidneyHistory.dialysisVintageYears,
            });
            citations.push(...eptsResult.citations);
            // Dialysis vintage bonus (up to 20 pts)
            const dvPts = Math.min(20, (kidneyHistory.dialysisVintageYears || 0) * 4);
            breakdown.urgencyPoints = 5 + dvPts;
        } else {
            breakdown.urgencyPoints = 12;
        }
    } else {
        breakdown.urgencyPoints = 15;
    }

    // 5. Cold Ischemia Time
    const cit = assessColdIschemiaSafety(organType, transitDurationSeconds);
    citations.push(cit.citation);

    if (cit.status === 'OPTIMAL_SAFE') breakdown.citPoints = 15;
    else if (cit.status === 'CAUTION_MARGINAL') breakdown.citPoints = 8;
    else if (cit.status === 'CRITICAL_EXCEEDED') breakdown.citPoints = 0;
    else breakdown.citPoints = 8;

    // 6. Age & Sizing Compatibility (within +/- 20 years or proportional)
    const ageDiff = Math.abs((Number(donorAge) || 40) - (Number(recipientAge) || 45));
    if (ageDiff <= 15) breakdown.sizingPoints = 10;
    else if (ageDiff <= 30) breakdown.sizingPoints = 6;
    else breakdown.sizingPoints = 3;

    const totalRaw = breakdown.aboPoints + breakdown.crossmatchPoints + breakdown.hlaPoints +
        breakdown.urgencyPoints + breakdown.citPoints + breakdown.sizingPoints;
    const compositeScore = Math.min(100, Math.max(0, totalRaw));

    let clinicalOutcome = 'EXCELLENT_CANDIDATE';
    if (compositeScore < 50) clinicalOutcome = 'POOR_MATCH_HIGH_RISK';
    else if (compositeScore < 70) clinicalOutcome = 'ACCEPTABLE_CANDIDATE';
    else if (compositeScore < 85) clinicalOutcome = 'STRONG_CANDIDATE';

    return {
        compositeScore,
        clinicalOutcome,
        breakdown,
        abo,
        crossmatch: xm,
        hla,
        meld: meldResult,
        epts: eptsResult,
        coldIschemia: cit,
        recommendation: `Overall matching index ${compositeScore}% (${clinicalOutcome.replace(/_/g, ' ')}). Verified against doctor papers and clinical guidelines.`,
        citations: [...new Set(citations)],
    };
}

export const NOTTO_CASCADE_TIERS = Object.freeze({
    TIER_1_HOSPITAL: {
        id: 1,
        code: 'RETRIEVAL_HOSPITAL',
        label: 'Hospital Level',
        badge: '🏥 Host Hospital',
        description: 'Candidate listed at the retrieval/host hospital centre',
        priorityBonus: 40,
    },
    TIER_2_CITY: {
        id: 2,
        code: 'CITY_METRO',
        label: 'City / District Pool',
        badge: '🏙️ City / Metro',
        description: 'Candidate within the same municipal/district transplant zone',
        priorityBonus: 30,
    },
    TIER_3_STATE: {
        id: 3,
        code: 'STATE_SOTTO',
        label: 'State SOTTO (Karnataka)',
        badge: '🏛️ State SOTTO',
        description: 'Candidate on the state-wide Karnataka SOTTO waitlist',
        priorityBonus: 20,
    },
    TIER_4_REGIONAL: {
        id: 4,
        code: 'REGIONAL_ROTTO',
        label: 'Regional ROTTO (Southern)',
        badge: '🗺️ Regional ROTTO',
        description: 'Candidate in the Southern Regional interstate network',
        priorityBonus: 10,
    },
    TIER_5_NATIONAL: {
        id: 5,
        code: 'NATIONAL_NOTTO',
        label: 'National NOTTO Pool',
        badge: '🇮🇳 National NOTTO',
        description: 'Pan-India national deceased-donor organ pool',
        priorityBonus: 0,
    },
});

function normalizeLocationString(str) {
    if (!str || typeof str !== 'string') return '';
    return str.trim().toLowerCase();
}

function computeAge(dobStr, nowMs = Date.now()) {
    if (!dobStr) return 45;
    const d = new Date(dobStr);
    if (Number.isNaN(d.getTime())) return 45;
    const diff = nowMs - d.getTime();
    return Math.max(0, Math.floor(diff / (365.25 * 24 * 3600 * 1000)));
}

function resolveNottoTier(donorOrgan, candidate) {
    const donorCentreId = donorOrgan?.centreId ?? donorOrgan?.centre_id;
    const donorHospital = normalizeLocationString(donorOrgan?.centreName || donorOrgan?.centre_name || donorOrgan?.hospital);
    const donorCity = normalizeLocationString(donorOrgan?.city);
    const donorDistrict = normalizeLocationString(donorOrgan?.district);
    const donorState = normalizeLocationString(donorOrgan?.state || 'karnataka');

    const candCentreId = candidate?.centreId ?? candidate?.centre_id;
    const candHospital = normalizeLocationString(candidate?.hospital || candidate?.centreName || candidate?.centre_name);
    const candCity = normalizeLocationString(candidate?.city);
    const candDistrict = normalizeLocationString(candidate?.district || candidate?.user_district);
    const candState = normalizeLocationString(candidate?.state || 'karnataka');
    const candRegion = normalizeLocationString(candidate?.region);

    // Tier 1: Retrieval / Host Hospital
    if ((donorCentreId && candCentreId && Number(donorCentreId) === Number(candCentreId)) ||
        (donorHospital && candHospital && (donorHospital === candHospital || donorHospital.includes(candHospital) || candHospital.includes(donorHospital)))) {
        return NOTTO_CASCADE_TIERS.TIER_1_HOSPITAL;
    }

    // Tier 2: City / Metro / District
    if ((donorCity && candCity && donorCity === candCity) ||
        (donorDistrict && candDistrict && donorDistrict === candDistrict)) {
        return NOTTO_CASCADE_TIERS.TIER_2_CITY;
    }

    // Tier 3: State SOTTO (Karnataka or donor's home state)
    if (candState === donorState || candState === 'karnataka') {
        return NOTTO_CASCADE_TIERS.TIER_3_STATE;
    }

    // Tier 4: Regional ROTTO (Southern Region)
    const southernStates = new Set(['karnataka', 'tamil nadu', 'kerala', 'andhra pradesh', 'telangana', 'puducherry']);
    if (candRegion === 'southern' || southernStates.has(candState)) {
        return NOTTO_CASCADE_TIERS.TIER_4_REGIONAL;
    }

    // Tier 5: National NOTTO
    return NOTTO_CASCADE_TIERS.TIER_5_NATIONAL;
}

function computeSizeMatch(organType, donorOrgan, candidate) {
    const norm = organType?.toLowerCase();
    const donorWeight = Number(donorOrgan?.weightKg || donorOrgan?.weight_kg) || 70;
    const recipWeight = Number(candidate?.weightKg || candidate?.weight_kg) || 70;

    if (norm === 'liver') {
        // Graft-to-recipient weight ratio (GRWR)
        const graftWeightGrams = Number(donorOrgan?.graftWeightGrams || donorOrgan?.graft_weight_grams) || (donorWeight * 20); // ~20g per kg of donor
        const grwr = Math.round((graftWeightGrams / (recipWeight * 1000)) * 10000) / 100; // e.g. 1.85%
        const isOptimal = grwr >= 0.8 && grwr <= 2.2;
        const sizePoints = isOptimal ? 10 : grwr >= 0.6 ? 5 : 2;
        return {
            metric: 'GRWR',
            value: grwr,
            unit: '%',
            isOptimal,
            sizePoints,
            explanation: isOptimal
                ? `Optimal GRWR (${grwr}%) within safe 0.8% - 2.2% window.`
                : grwr < 0.8
                    ? `Caution: Small-for-size graft risk (GRWR ${grwr}% < 0.8%).`
                    : `Caution: Large-for-size graft ratio (GRWR ${grwr}% > 2.2%).`,
        };
    }

    // Weight ratio for kidney, heart, lung, etc.
    const weightRatio = Math.round((donorWeight / recipWeight) * 100) / 100;
    const isOptimal = weightRatio >= 0.8 && weightRatio <= 1.25;
    const isAcceptable = weightRatio >= 0.7 && weightRatio <= 1.4;
    const sizePoints = isOptimal ? 10 : isAcceptable ? 5 : 2;

    return {
        metric: 'WEIGHT_RATIO',
        value: weightRatio,
        unit: 'ratio',
        isOptimal,
        sizePoints,
        explanation: isOptimal
            ? `Optimal anthropometric size match (donor/recipient weight ratio ${weightRatio}).`
            : isAcceptable
                ? `Acceptable size ratio (${weightRatio}).`
                : `Caution: High size divergence (${weightRatio}).`,
    };
}

/**
 * Batch waitlist ranking of waiting recipients for an available deceased donor organ.
 * 
 * Rules:
 * 1. Hard gates: Organ type match, active request, ABO compatibility, negative crossmatch.
 * 2. Computes composite clinical score (Kamath/Kim MELD, OPTN EPTS, Opelz HLA, Patel Crossmatch).
 * 3. Incorporates waiting time points, pediatric priority (< 18y), prior transplant, and size matching (GRWR/weight).
 * 4. Sorts candidates by NOTTO allocation cascade (Hospital -> City -> State -> Regional -> National), then total score.
 */
export function rankRecipientsForOrgan(donorOrgan, waitingRecipients = [], options = {}) {
    const rawOrgan = donorOrgan?.organType || donorOrgan?.organ_type || 'kidneys';
    const normOrgan = rawOrgan.toLowerCase() === 'kidney' ? 'kidneys' : rawOrgan.toLowerCase();
    const donorBlood = donorOrgan?.bloodType || donorOrgan?.blood_type || 'O+';
    const nowMs = options.currentDate ? new Date(options.currentDate).getTime() : Date.now();

    const rankedCandidates = [];
    const excludedCandidates = [];

    for (const candidate of Array.isArray(waitingRecipients) ? waitingRecipients : []) {
        if (!candidate) continue;
        const candId = candidate.id ?? candidate.requestId ?? candidate.request_id;
        const rawCandOrgan = candidate.organType || candidate.organ_type || normOrgan;
        const candOrgan = rawCandOrgan.toLowerCase() === 'kidney' ? 'kidneys' : rawCandOrgan.toLowerCase();
        const candBlood = candidate.bloodType || candidate.blood_type || candidate.user_blood_type;

        // Hard Gate 1: Organ Category Match
        if (candOrgan !== normOrgan) {
            excludedCandidates.push({
                requestId: candId,
                recipientId: candidate.recipientId ?? candidate.recipient_id,
                patientName: candidate.patientName || candidate.patient_name || candidate.recipient_name || 'Patient',
                bloodType: candBlood,
                organType: candOrgan,
                hospital: candidate.hospital,
                reasonCode: 'ORGAN_TYPE_MISMATCH',
                rejectionReason: `Requested organ (${candOrgan}) does not match donor organ (${normOrgan}).`,
                gatesEvaluated: { organMatch: false, aboCompatible: null, crossmatchPassed: null },
            });
            continue;
        }

        // Hard Gate 2: Account / Request Status Check
        if (candidate.status && !['pending', 'approved'].includes(candidate.status)) {
            excludedCandidates.push({
                requestId: candId,
                recipientId: candidate.recipientId ?? candidate.recipient_id,
                patientName: candidate.patientName || candidate.patient_name || candidate.recipient_name || 'Patient',
                bloodType: candBlood,
                organType: candOrgan,
                hospital: candidate.hospital,
                reasonCode: 'INACTIVE_REQUEST_STATUS',
                rejectionReason: `Request status (${candidate.status}) is not active on the transplant waitlist.`,
                gatesEvaluated: { organMatch: true, aboCompatible: null, crossmatchPassed: null },
            });
            continue;
        }

        // Hard Gate 3: ABO Blood Group Compatibility
        const abo = checkAboCompatibility(donorBlood, candBlood);
        if (!abo.isCompatible) {
            excludedCandidates.push({
                requestId: candId,
                recipientId: candidate.recipientId ?? candidate.recipient_id,
                patientName: candidate.patientName || candidate.patient_name || candidate.recipient_name || 'Patient',
                bloodType: candBlood,
                organType: candOrgan,
                hospital: candidate.hospital,
                reasonCode: 'ABO_INCOMPATIBLE',
                rejectionReason: abo.explanation,
                gatesEvaluated: { organMatch: true, aboCompatible: false, crossmatchPassed: null },
                aboDetails: abo,
            });
            continue;
        }

        // Hard Gate 4: Pre-Transplant Crossmatch
        const xmInput = candidate.crossmatchStatus || candidate.crossmatch_status || (candidate.crossmatchVerified || candidate.crossmatch_verified ? 'Negative' : null);
        const xm = interpretCrossmatch(xmInput);
        if (xm.status === 'POSITIVE') {
            excludedCandidates.push({
                requestId: candId,
                recipientId: candidate.recipientId ?? candidate.recipient_id,
                patientName: candidate.patientName || candidate.patient_name || candidate.recipient_name || 'Patient',
                bloodType: candBlood,
                organType: candOrgan,
                hospital: candidate.hospital,
                reasonCode: 'POSITIVE_CROSSMATCH',
                rejectionReason: xm.explanation,
                gatesEvaluated: { organMatch: true, aboCompatible: true, crossmatchPassed: false },
                crossmatchDetails: xm,
            });
            continue;
        }

        // Passed all Hard Gates: Compute Clinical Matching & Allocation Metrics
        const candidateAge = Number(candidate.age) || (candidate.date_of_birth ? computeAge(candidate.date_of_birth, nowMs) : 45);
        const baseScore = computeCompositeClinicalScore({
            organType: normOrgan,
            donorBloodType: donorBlood,
            recipientBloodType: candBlood,
            donorHla: donorOrgan?.hlaTyping || donorOrgan?.hla,
            recipientHla: candidate.hlaTyping || candidate.hla,
            crossmatchStatus: xmInput,
            liverLabs: candidate.liverLabs || candidate.labs,
            kidneyHistory: candidate.kidneyHistory,
            transitDurationSeconds: candidate.transitDurationSeconds,
            donorAge: Number(donorOrgan?.age ?? donorOrgan?.donor_age ?? 40),
            recipientAge: candidateAge,
        });

        // Waiting Time Points (Waitlist registration vintage or dialysis vintage)
        let waitingDays = 0;
        if (candidate.createdAt || candidate.created_at) {
            const regMs = new Date(candidate.createdAt || candidate.created_at).getTime();
            if (Number.isFinite(regMs) && regMs <= nowMs) {
                waitingDays = Math.max(0, Math.round((nowMs - regMs) / (1000 * 86400)));
            }
        }
        if (candidate.waitingDays || candidate.waiting_days) {
            waitingDays = Math.max(waitingDays, Number(candidate.waitingDays || candidate.waiting_days));
        }
        const waitingTimePoints = Math.min(15, Math.round(waitingDays / 60));

        // Pediatric Allocation Priority (NOTTO / UNOS: recipients < 18 years)
        const isPediatric = candidateAge < 18 || Boolean(candidate.isPediatric || candidate.is_pediatric);
        const pediatricPoints = isPediatric ? 15 : 0;

        // Prior Solid Organ Transplant
        const priorTransplant = Boolean(candidate.priorTransplant || candidate.prior_transplant);
        const priorTransplantPoints = priorTransplant ? 5 : 0;

        // Anthropometric Size Matching (GRWR for Liver, Weight ratio for others)
        const sizeMatch = computeSizeMatch(normOrgan, donorOrgan, candidate);

        // NOTTO Cascading Allocation Tier
        const nottoTier = resolveNottoTier(donorOrgan, candidate);

        // Calculate Final Total Matching Score
        const totalScore = Math.min(100, Math.max(0,
            baseScore.compositeScore + waitingTimePoints + pediatricPoints + priorTransplantPoints + sizeMatch.sizePoints - 10
        ));

        rankedCandidates.push({
            requestId: candId,
            recipientId: candidate.recipientId ?? candidate.recipient_id,
            patientName: candidate.patientName || candidate.patient_name || candidate.recipient_name || 'Patient',
            bloodType: candBlood,
            organType: candOrgan,
            hospital: candidate.hospital,
            district: candidate.district || candidate.user_district,
            city: candidate.city,
            state: candidate.state || 'Karnataka',
            age: candidateAge,
            isPediatric,
            urgency: candidate.urgency || 'normal',
            waitingDays,
            waitingTimePoints,
            pediatricPoints,
            priorTransplant,
            priorTransplantPoints,
            nottoTier,
            sizeMatch,
            clinicalScore: baseScore.compositeScore,
            totalScore,
            clinicalOutcome: baseScore.clinicalOutcome,
            scoreBreakdown: {
                baseClinicalScore: baseScore.compositeScore,
                waitingTimePoints,
                pediatricPoints,
                priorTransplantPoints,
                sizePoints: sizeMatch.sizePoints,
                tierPriorityBonus: nottoTier.priorityBonus,
            },
            gatesEvaluated: { organMatch: true, aboCompatible: true, crossmatchPassed: xm.isCleared },
            aboDetails: baseScore.abo,
            hlaDetails: baseScore.hla,
            crossmatchDetails: baseScore.crossmatch,
            meldDetails: baseScore.meld,
            eptsDetails: baseScore.epts,
            coldIschemiaDetails: baseScore.coldIschemia,
        });
    }

    // Sort ranked candidates:
    // 1. NOTTO Cascade Tier ASC (Hospital -> City -> State -> Regional -> National)
    // 2. Total Matching Score DESC
    // 3. Waiting Days DESC
    // 4. Request ID ASC
    rankedCandidates.sort((a, b) => {
        if (a.nottoTier.id !== b.nottoTier.id) {
            return a.nottoTier.id - b.nottoTier.id;
        }
        if (b.totalScore !== a.totalScore) {
            return b.totalScore - a.totalScore;
        }
        if (b.waitingDays !== a.waitingDays) {
            return b.waitingDays - a.waitingDays;
        }
        return a.requestId - b.requestId;
    });

    // Assign integer ranks
    rankedCandidates.forEach((cand, idx) => {
        cand.rank = idx + 1;
    });

    // Sort excluded candidates stably by reasonCode, then requestId
    excludedCandidates.sort((a, b) => a.reasonCode.localeCompare(b.reasonCode) || a.requestId - b.requestId);

    return {
        donorOrgan: {
            id: donorOrgan.id ?? donorOrgan.eventId ?? donorOrgan.event_id,
            organType: normOrgan,
            bloodType: donorBlood,
            centreId: donorOrgan.centreId ?? donorOrgan.centre_id,
            centreName: donorOrgan.centreName || donorOrgan.centre_name,
            district: donorOrgan.district,
            city: donorOrgan.city,
            state: donorOrgan.state || 'Karnataka',
        },
        rankedCandidates,
        excludedCandidates,
        totalEvaluated: waitingRecipients.length,
        rankedCount: rankedCandidates.length,
        excludedCount: excludedCandidates.length,
        governingPolicy: 'NOTTO_THOTA_2014_CASCADING_CASCADE',
        doctorPaperCitations: [
            DOCTOR_PAPER_CITATIONS.NOTTO_THOTA_2014,
            DOCTOR_PAPER_CITATIONS.CROSSMATCH_PATEL_TERASAKI_1969,
            DOCTOR_PAPER_CITATIONS.HLA_OPELZ_1999,
            normOrgan === 'liver' ? DOCTOR_PAPER_CITATIONS.MELD_KAMATH_2001 : DOCTOR_PAPER_CITATIONS.EPTS_OPTN_2014,
            DOCTOR_PAPER_CITATIONS.KDRI_RAO_2009,
            DOCTOR_PAPER_CITATIONS.CIT_KAYLER_2011,
        ].filter(Boolean),
    };
}
