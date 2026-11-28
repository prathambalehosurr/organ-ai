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
    rankRecipientsForOrgan,
    NOTTO_CASCADE_TIERS,
    DOCTOR_PAPER_CITATIONS,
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
    // Ground truth matrix for all 16 solid organ ABO donor -> recipient combinations
    // Rules:
    // Donor O: can give to O, A, B, AB (Universal Donor)
    // Donor A: can give to A, AB only
    // Donor B: can give to B, AB only
    // Donor AB: can give to AB only (Universal Recipient)
    const expected16Pairs = [
        // Donor O
        { donor: 'O+', recipient: 'O+', compatible: true, identical: true, class: 'IDENTICAL' },
        { donor: 'O+', recipient: 'A+', compatible: true, identical: false, class: 'COMPATIBLE' },
        { donor: 'O+', recipient: 'B+', compatible: true, identical: false, class: 'COMPATIBLE' },
        { donor: 'O+', recipient: 'AB+', compatible: true, identical: false, class: 'COMPATIBLE' },

        // Donor A
        { donor: 'A+', recipient: 'O+', compatible: false, identical: false, class: 'INCOMPATIBLE' },
        { donor: 'A+', recipient: 'A+', compatible: true, identical: true, class: 'IDENTICAL' },
        { donor: 'A+', recipient: 'B+', compatible: false, identical: false, class: 'INCOMPATIBLE' },
        { donor: 'A+', recipient: 'AB+', compatible: true, identical: false, class: 'COMPATIBLE' },

        // Donor B
        { donor: 'B+', recipient: 'O+', compatible: false, identical: false, class: 'INCOMPATIBLE' },
        { donor: 'B+', recipient: 'A+', compatible: false, identical: false, class: 'INCOMPATIBLE' },
        { donor: 'B+', recipient: 'B+', compatible: true, identical: true, class: 'IDENTICAL' },
        { donor: 'B+', recipient: 'AB+', compatible: true, identical: false, class: 'COMPATIBLE' },

        // Donor AB
        { donor: 'AB+', recipient: 'O+', compatible: false, identical: false, class: 'INCOMPATIBLE' },
        { donor: 'AB+', recipient: 'A+', compatible: false, identical: false, class: 'INCOMPATIBLE' },
        { donor: 'AB+', recipient: 'B+', compatible: false, identical: false, class: 'INCOMPATIBLE' },
        { donor: 'AB+', recipient: 'AB+', compatible: true, identical: true, class: 'IDENTICAL' },
    ];

    assert.equal(expected16Pairs.length, 16, 'Must test exactly 16 donor-recipient combinations');

    for (const pair of expected16Pairs) {
        const result = checkAboCompatibility(pair.donor, pair.recipient);
        assert.equal(
            result.isCompatible,
            pair.compatible,
            `ABO compatibility failure for ${pair.donor} -> ${pair.recipient}: expected isCompatible=${pair.compatible}`
        );
        assert.equal(
            result.classification,
            pair.class,
            `ABO classification failure for ${pair.donor} -> ${pair.recipient}: expected ${pair.class}`
        );
        if (pair.identical) {
            assert.equal(result.isIdentical, true, `Expected ${pair.donor} -> ${pair.recipient} to be identical isogroup`);
        }
    }

    // Explicit clinical invariants requested by clinical review:
    // 1. Donor A+ -> Recipient O+ MUST be clinically INCOMPATIBLE (O recipients cannot receive A grafts due to anti-A isohemagglutinins)
    const donorAtoRecipO = checkAboCompatibility('A+', 'O+');
    assert.equal(donorAtoRecipO.isCompatible, false, 'Donor A+ -> Recipient O+ MUST be clinically INCOMPATIBLE');
    assert.equal(donorAtoRecipO.classification, 'INCOMPATIBLE');
    assert.ok(donorAtoRecipO.explanation.includes('Incompatible ABO barrier'));

    // 2. Donor O+ -> Recipient A+ MUST be clinically COMPATIBLE (O is universal donor to A recipient)
    const donorOtoRecipA = checkAboCompatibility('O+', 'A+');
    assert.equal(donorOtoRecipA.isCompatible, true, 'Donor O+ -> Recipient A+ MUST be clinically COMPATIBLE');
    assert.equal(donorOtoRecipA.classification, 'COMPATIBLE');
    assert.ok(donorOtoRecipA.explanation.includes('Compatible ABO match'));

    // 3. Rh factor combinations: Rh negative donor to Rh positive recipient and vice versa
    assert.equal(checkAboCompatibility('O-', 'A+').isCompatible, true);
    assert.equal(checkAboCompatibility('A-', 'O+').isCompatible, false);
    assert.equal(checkAboCompatibility('A+', 'O-').isCompatible, false);

    // 4. Missing or invalid data
    assert.equal(checkAboCompatibility(null, 'O+').isCompatible, false);
    assert.equal(checkAboCompatibility(null, 'O+').classification, 'INCOMPLETE_DATA');
    assert.equal(checkAboCompatibility('A+', null).isCompatible, false);
    assert.equal(checkAboCompatibility('A+', null).classification, 'INCOMPLETE_DATA');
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

test('Rao PS et al. (2009) is labeled KDRI/KDPI and EPTS is attributed to OPTN/UNOS', () => {
    assert.equal(DOCTOR_PAPER_CITATIONS.KDRI_RAO_2009.journal, 'Transplantation');
    assert.ok(DOCTOR_PAPER_CITATIONS.KDRI_RAO_2009.title.includes('Kidney Donor Risk Index'));
    assert.equal(DOCTOR_PAPER_CITATIONS.KDRI_RAO_2009.metric, 'KDRI / KDPI (Kidney Donor Risk Index / Kidney Donor Profile Index)');

    assert.ok(DOCTOR_PAPER_CITATIONS.EPTS_OPTN_2014.title.includes('Estimated Post-Transplant Survival (EPTS)'));
    assert.equal(DOCTOR_PAPER_CITATIONS.EPTS_OPTN_2014.authors, 'OPTN / UNOS Kidney Transplantation Committee');

    const epts = calculateEpts({ age: 30, diabetes: false, priorTransplant: false, dialysisVintageYears: 1 });
    assert.equal(epts.citations.length, 1);
    assert.equal(epts.citations[0].title, DOCTOR_PAPER_CITATIONS.EPTS_OPTN_2014.title);
});

test('rankRecipientsForOrgan performs NOTTO cascade ordering (Hospital -> City -> State -> Regional -> National)', () => {
    const donorKidney = {
        id: 501,
        organType: 'kidneys',
        bloodType: 'O+',
        centreId: 10,
        centreName: 'Victoria Hospital Bengaluru',
        city: 'Bengaluru',
        district: 'Bengaluru Urban',
        state: 'Karnataka',
        age: 38,
        weightKg: 72,
    };

    const candidates = [
        // Candidate A: State SOTTO level (Mysuru, Karnataka)
        {
            id: 101,
            recipientId: 1,
            patientName: 'State Patient A',
            organType: 'kidneys',
            bloodType: 'O+',
            centreId: 20,
            hospital: 'Mysuru Medical College',
            district: 'Mysuru',
            city: 'Mysuru',
            state: 'Karnataka',
            age: 45,
            waitingDays: 500,
            status: 'approved',
        },
        // Candidate B: Host Hospital level (Victoria Hospital, centreId 10)
        {
            id: 102,
            recipientId: 2,
            patientName: 'Host Hospital Patient B',
            organType: 'kidneys',
            bloodType: 'O+',
            centreId: 10,
            hospital: 'Victoria Hospital Bengaluru',
            district: 'Bengaluru Urban',
            city: 'Bengaluru',
            state: 'Karnataka',
            age: 42,
            waitingDays: 100,
            status: 'approved',
        },
        // Candidate C: Regional ROTTO level (Chennai, Tamil Nadu)
        {
            id: 103,
            recipientId: 3,
            patientName: 'Regional Patient C',
            organType: 'kidneys',
            bloodType: 'O+',
            centreId: 30,
            hospital: 'Apollo Chennai',
            district: 'Chennai',
            city: 'Chennai',
            state: 'Tamil Nadu',
            region: 'Southern',
            age: 48,
            waitingDays: 700,
            status: 'approved',
        },
        // Candidate D: City / Metro pool level (Bengaluru Urban, Manipal Hospital)
        {
            id: 104,
            recipientId: 4,
            patientName: 'City Patient D',
            organType: 'kidneys',
            bloodType: 'O+',
            centreId: 11,
            hospital: 'Manipal Hospital HAL',
            district: 'Bengaluru Urban',
            city: 'Bengaluru',
            state: 'Karnataka',
            age: 39,
            waitingDays: 250,
            status: 'approved',
        },
        // Candidate E: National NOTTO level (Delhi)
        {
            id: 105,
            recipientId: 5,
            patientName: 'National Patient E',
            organType: 'kidneys',
            bloodType: 'O+',
            centreId: 40,
            hospital: 'AIIMS Delhi',
            district: 'New Delhi',
            city: 'New Delhi',
            state: 'Delhi',
            age: 50,
            waitingDays: 900,
            status: 'approved',
        },
    ];

    const result = rankRecipientsForOrgan(donorKidney, candidates);

    assert.equal(result.rankedCount, 5);
    assert.equal(result.excludedCount, 0);

    // Rank 1 MUST be Host Hospital (Tier 1)
    assert.equal(result.rankedCandidates[0].requestId, 102);
    assert.equal(result.rankedCandidates[0].nottoTier.id, NOTTO_CASCADE_TIERS.TIER_1_HOSPITAL.id);
    assert.equal(result.rankedCandidates[0].rank, 1);

    // Rank 2 MUST be City / Metro (Tier 2)
    assert.equal(result.rankedCandidates[1].requestId, 104);
    assert.equal(result.rankedCandidates[1].nottoTier.id, NOTTO_CASCADE_TIERS.TIER_2_CITY.id);
    assert.equal(result.rankedCandidates[1].rank, 2);

    // Rank 3 MUST be State SOTTO (Tier 3)
    assert.equal(result.rankedCandidates[2].requestId, 101);
    assert.equal(result.rankedCandidates[2].nottoTier.id, NOTTO_CASCADE_TIERS.TIER_3_STATE.id);
    assert.equal(result.rankedCandidates[2].rank, 3);

    // Rank 4 MUST be Regional ROTTO (Tier 4)
    assert.equal(result.rankedCandidates[3].requestId, 103);
    assert.equal(result.rankedCandidates[3].nottoTier.id, NOTTO_CASCADE_TIERS.TIER_4_REGIONAL.id);
    assert.equal(result.rankedCandidates[3].rank, 4);

    // Rank 5 MUST be National NOTTO (Tier 5)
    assert.equal(result.rankedCandidates[4].requestId, 105);
    assert.equal(result.rankedCandidates[4].nottoTier.id, NOTTO_CASCADE_TIERS.TIER_5_NATIONAL.id);
    assert.equal(result.rankedCandidates[4].rank, 5);
});

test('rankRecipientsForOrgan excludes ABO-incompatible, positive-crossmatch, and mismatched organ candidates', () => {
    const donorLiver = {
        id: 601,
        organType: 'liver',
        bloodType: 'A+',
        centreId: 10,
        centreName: 'Manipal Hospital',
        district: 'Bengaluru Urban',
        state: 'Karnataka',
        age: 44,
        weightKg: 75,
        graftWeightGrams: 1500,
    };

    const candidates = [
        // Candidate 1: Compatible A+ recipient (should pass)
        {
            id: 201,
            patientName: 'Eligible Recipient',
            organType: 'liver',
            bloodType: 'A+',
            status: 'approved',
            district: 'Bengaluru Urban',
            age: 46,
            weightKg: 72,
            crossmatchStatus: 'Negative Crossmatch',
        },
        // Candidate 2: Incompatible blood type (Donor A+ to Recipient B-)
        {
            id: 202,
            patientName: 'Incompatible ABO Recipient',
            organType: 'liver',
            bloodType: 'B-',
            status: 'approved',
            district: 'Bengaluru Urban',
            crossmatchStatus: 'Negative Crossmatch',
        },
        // Candidate 3: Positive Crossmatch
        {
            id: 203,
            patientName: 'Positive Crossmatch Recipient',
            organType: 'liver',
            bloodType: 'A+',
            status: 'approved',
            district: 'Bengaluru Urban',
            crossmatchStatus: 'Positive Flow Cytometry Crossmatch',
        },
        // Candidate 4: Organ mismatch (Requested kidneys for donor liver)
        {
            id: 204,
            patientName: 'Kidney Requester',
            organType: 'kidneys',
            bloodType: 'A+',
            status: 'approved',
            district: 'Bengaluru Urban',
        },
        // Candidate 5: Inactive request status
        {
            id: 205,
            patientName: 'Inactive Requester',
            organType: 'liver',
            bloodType: 'A+',
            status: 'rejected',
            district: 'Bengaluru Urban',
        },
        // Candidate 6: Clinically Incompatible blood type (Donor A+ to Recipient O+)
        {
            id: 206,
            patientName: 'O+ Recipient with A+ Donor',
            organType: 'liver',
            bloodType: 'O+',
            status: 'approved',
            district: 'Bengaluru Urban',
            crossmatchStatus: 'Negative Crossmatch',
        },
    ];

    const result = rankRecipientsForOrgan(donorLiver, candidates);

    assert.equal(result.rankedCount, 1);
    assert.equal(result.rankedCandidates[0].requestId, 201);
    assert.equal(result.rankedCandidates[0].sizeMatch.metric, 'GRWR');
    assert.equal(result.rankedCandidates[0].sizeMatch.isOptimal, true);

    assert.equal(result.excludedCount, 5);
    const codes = result.excludedCandidates.map((c) => c.reasonCode);
    assert.ok(codes.includes('ABO_INCOMPATIBLE'));
    assert.ok(codes.includes('POSITIVE_CROSSMATCH'));
    assert.ok(codes.includes('ORGAN_TYPE_MISMATCH'));
    assert.ok(codes.includes('INACTIVE_REQUEST_STATUS'));

    // Specifically verify Candidate 6 (O+ recipient) is excluded due to ABO barrier with A+ donor
    const oCandidate = result.excludedCandidates.find((c) => c.requestId === 206);
    assert.ok(oCandidate, 'O+ recipient evaluated against A+ donor must be in excludedCandidates');
    assert.equal(oCandidate.reasonCode, 'ABO_INCOMPATIBLE');
    assert.equal(oCandidate.gatesEvaluated.aboCompatible, false);
    assert.ok(oCandidate.rejectionReason.includes('Incompatible ABO barrier'));
    assert.ok(codes.includes('INACTIVE_REQUEST_STATUS'));
});

test('rankRecipientsForOrgan awards pediatric priority to candidates under 18', () => {
    const donorKidney = {
        id: 701,
        organType: 'kidneys',
        bloodType: 'A+',
        centreId: 10,
        district: 'Bengaluru Urban',
    };

    const candidates = [
        {
            id: 301,
            patientName: 'Adult Recipient',
            organType: 'kidneys',
            bloodType: 'A+',
            centreId: 10,
            age: 45,
            waitingDays: 100,
            status: 'approved',
        },
        {
            id: 302,
            patientName: 'Pediatric Recipient',
            organType: 'kidneys',
            bloodType: 'A+',
            centreId: 10,
            age: 12,
            waitingDays: 100,
            status: 'approved',
        },
    ];

    const result = rankRecipientsForOrgan(donorKidney, candidates);
    assert.equal(result.rankedCount, 2);

    const pediaCand = result.rankedCandidates.find((c) => c.requestId === 302);
    const adultCand = result.rankedCandidates.find((c) => c.requestId === 301);

    assert.equal(pediaCand.isPediatric, true);
    assert.equal(pediaCand.pediatricPoints, 15);
    assert.equal(adultCand.isPediatric, false);
    assert.equal(adultCand.pediatricPoints, 0);

    // Pediatric candidate ranks #1 due to pediatric points bonus
    assert.equal(result.rankedCandidates[0].requestId, 302);
});
