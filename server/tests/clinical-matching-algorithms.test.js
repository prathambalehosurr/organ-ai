import assert from 'node:assert/strict';
import test from 'node:test';
import {
    checkAboCompatibility,
    calculateHlaMismatch,
    interpretCrossmatch,
    calculateMeldScore,
    calculateEpts,
    assessColdIschemiaSafety,
    computeCompositeClinicalScore,
    normalizeBloodType,
} from '../utils/clinicalMatchingAlgorithms.js';

test('normalizeBloodType handles various text formats', () => {
    assert.equal(normalizeBloodType('O+'), 'O+');
    assert.equal(normalizeBloodType('o-'), 'O-');
    assert.equal(normalizeBloodType('ab+'), 'AB+');
    assert.equal(normalizeBloodType('A'), 'A+'); // defaults to Rh+
    assert.equal(normalizeBloodType('invalid'), null);
});

test('ABO compatibility follows clinical solid organ rules', () => {
    // Universal donor O
    assert.equal(checkAboCompatibility('O+', 'O+').isCompatible, true);
    assert.equal(checkAboCompatibility('O+', 'O+').isIdentical, true);
    assert.equal(checkAboCompatibility('O+', 'A+').isCompatible, true);
    assert.equal(checkAboCompatibility('O+', 'B+').isCompatible, true);
    assert.equal(checkAboCompatibility('O+', 'AB+').isCompatible, true);

    // Donor A
    assert.equal(checkAboCompatibility('A+', 'A+').isCompatible, true);
    assert.equal(checkAboCompatibility('A+', 'AB+').isCompatible, true);
    assert.equal(checkAboCompatibility('A+', 'B+').isCompatible, false);
    assert.equal(checkAboCompatibility('A+', 'O+').isCompatible, false);

    // Donor B
    assert.equal(checkAboCompatibility('B+', 'B+').isCompatible, true);
    assert.equal(checkAboCompatibility('B+', 'AB+').isCompatible, true);
    assert.equal(checkAboCompatibility('B+', 'A+').isCompatible, false);
    assert.equal(checkAboCompatibility('B+', 'O+').isCompatible, false);

    // Universal recipient AB
    assert.equal(checkAboCompatibility('AB+', 'AB+').isCompatible, true);
    assert.equal(checkAboCompatibility('AB+', 'A+').isCompatible, false);
    assert.equal(checkAboCompatibility('AB+', 'B+').isCompatible, false);
    assert.equal(checkAboCompatibility('AB+', 'O+').isCompatible, false);

    // Missing data
    assert.equal(checkAboCompatibility(null, 'O+').isCompatible, false);
    assert.equal(checkAboCompatibility(null, 'O+').classification, 'INCOMPLETE_DATA');
});

test('HLA mismatch correctly evaluates 0 to 6 antigen mismatches', () => {
    // 0 mismatch
    const zeroMm = calculateHlaMismatch(
        'A: 02, 24; B: 07, 44; DR: 04, 15',
        'A: 02, 24; B: 07, 44; DR: 04, 15'
    );
    assert.equal(zeroMm.evaluated, true);
    assert.equal(zeroMm.mismatchCount, 0);
    assert.equal(zeroMm.riskTier, 'OPTIMAL_ZERO_MISMATCH');

    // 1-2 mismatches (Favorable)
    const favorableMm = calculateHlaMismatch(
        'A: 02, 03; B: 07, 44; DR: 04, 15',
        'A: 02, 24; B: 07, 44; DR: 04, 15'
    );
    assert.equal(favorableMm.mismatchCount, 1);
    assert.equal(favorableMm.riskTier, 'FAVORABLE');

    // High risk (5-6 mismatches)
    const highRiskMm = calculateHlaMismatch(
        'A: 01, 03; B: 08, 35; DR: 01, 07',
        'A: 02, 24; B: 07, 44; DR: 04, 15'
    );
    assert.equal(highRiskMm.mismatchCount, 6);
    assert.equal(highRiskMm.riskTier, 'HIGH_RISK');

    // Object mismatchCount support
    const directMm = calculateHlaMismatch({ mismatchCount: 2 }, null);
    assert.equal(directMm.mismatchCount, 2);
    assert.equal(directMm.riskTier, 'FAVORABLE');
});

test('Crossmatch interpretation follows Patel & Terasaki (NEJM 1969)', () => {
    const neg = interpretCrossmatch('Negative CDC Crossmatch');
    assert.equal(neg.isCleared, true);
    assert.equal(neg.status, 'NEGATIVE');
    assert.equal(neg.hyperacuteRisk, 'MINIMAL');

    const pos = interpretCrossmatch('Positive Flow Cytometric Crossmatch');
    assert.equal(pos.isCleared, false);
    assert.equal(pos.status, 'POSITIVE');
    assert.equal(pos.hyperacuteRisk, 'SEVERE_CONTRAINDICATION');

    const empty = interpretCrossmatch(null);
    assert.equal(empty.isCleared, false);
    assert.equal(empty.status, 'UNTESTED');
});

test('MELD and MELD-Na calculation matches Kamath & Kim peer-reviewed formulas', () => {
    // Normal / baseline cirrhotic patient
    const baseline = calculateMeldScore({
        bilirubin: 2.5,
        inr: 1.5,
        creatinine: 1.8,
        sodium: 137,
    });
    assert.equal(baseline.calculated, true);
    assert.ok(baseline.baseMeld >= 6 && baseline.baseMeld <= 40);
    // At sodium = 137, deltaNa = 0, so MELD-Na equals base MELD
    assert.equal(baseline.meldNa, baseline.baseMeld);

    // Hyponatremic patient (sodium = 126) should have increased MELD-Na
    const hyponatremic = calculateMeldScore({
        bilirubin: 3.0,
        inr: 2.0,
        creatinine: 2.5,
        sodium: 126,
    });
    assert.ok(hyponatremic.meldNa >= hyponatremic.baseMeld);
    assert.ok(hyponatremic.citations.length >= 2);

    // Creatinine capped at 4.0 or clamped when on dialysis
    const dialyzed = calculateMeldScore({
        bilirubin: 4.0,
        inr: 2.5,
        creatinine: 6.5,
        sodium: 130,
        onDialysis: true,
    });
    assert.equal(dialyzed.parameters.creatinine, 4.0);
    assert.ok(dialyzed.meldNa >= 30);
    assert.ok(dialyzed.mortalityRisk90Day.includes('%'));
});

test('EPTS longevity score follows OPTN/UNOS formula', () => {
    const youngCandidate = calculateEpts({
        age: 24,
        diabetes: false,
        priorTransplant: false,
        dialysisVintageYears: 0.5,
    });
    assert.equal(youngCandidate.calculated, true);
    assert.ok(youngCandidate.rawScore < 0.8);
    assert.equal(youngCandidate.longevityTier, 'TOP_20_PERCENT_LONGEVITY');

    const olderDialysis = calculateEpts({
        age: 65,
        diabetes: true,
        priorTransplant: true,
        dialysisVintageYears: 6,
    });
    assert.ok(olderDialysis.rawScore > 2.0);
});

test('Cold ischemia assessment evaluates against international safe windows', () => {
    // Heart: 2 hours is optimal safe (< 4h)
    const heartSafe = assessColdIschemiaSafety('heart', 7200);
    assert.equal(heartSafe.status, 'OPTIMAL_SAFE');
    assert.equal(heartSafe.isViable, true);

    // Heart: 5 hours is cautionary (4 - 6h)
    const heartCaution = assessColdIschemiaSafety('heart', 18000);
    assert.equal(heartCaution.status, 'CAUTION_MARGINAL');
    assert.equal(heartCaution.isViable, true);

    // Heart: 8 hours exceeds maximum limit (> 6h)
    const heartExceeded = assessColdIschemiaSafety('heart', 28800);
    assert.equal(heartExceeded.status, 'CRITICAL_EXCEEDED');
    assert.equal(heartExceeded.isViable, false);

    // Kidneys: 12 hours is well within 18h safe window
    const kidneySafe = assessColdIschemiaSafety('kidneys', 43200);
    assert.equal(kidneySafe.status, 'OPTIMAL_SAFE');
    assert.equal(kidneySafe.isViable, true);
});

test('Composite clinical score combines biological gates, urgency, and logistics', () => {
    // Incompatible blood type gives composite 0
    const incomp = computeCompositeClinicalScore({
        organType: 'kidneys',
        donorBloodType: 'A+',
        recipientBloodType: 'B+',
    });
    assert.equal(incomp.compositeScore, 0);
    assert.equal(incomp.clinicalOutcome, 'CONTRAINDICATED_ABO_INCOMPATIBLE');

    // Positive crossmatch gives composite 0
    const posCross = computeCompositeClinicalScore({
        organType: 'kidneys',
        donorBloodType: 'O+',
        recipientBloodType: 'O+',
        crossmatchStatus: 'Positive Crossmatch',
    });
    assert.equal(posCross.compositeScore, 0);
    assert.equal(posCross.clinicalOutcome, 'CONTRAINDICATED_POSITIVE_CROSSMATCH');

    // Favorable matching profile gives high composite score
    const match = computeCompositeClinicalScore({
        organType: 'liver',
        donorBloodType: 'O+',
        recipientBloodType: 'O+',
        crossmatchStatus: 'Negative Crossmatch',
        donorHla: 'A: 02, 24; B: 07, 44; DR: 04, 15',
        recipientHla: 'A: 02, 24; B: 07, 44; DR: 04, 15',
        liverLabs: { bilirubin: 3.2, inr: 1.8, creatinine: 1.9, sodium: 132 },
        transitDurationSeconds: 7200, // 2h (optimal for liver < 8h)
        donorAge: 42,
        recipientAge: 46,
    });

    assert.ok(match.compositeScore >= 75);
    assert.equal(match.abo.isIdentical, true);
    assert.equal(match.crossmatch.isCleared, true);
    assert.equal(match.hla.mismatchCount, 0);
    assert.ok(match.meld.calculated);
    assert.equal(match.coldIschemia.status, 'OPTIMAL_SAFE');
    assert.ok(match.citations.length >= 4);
});
