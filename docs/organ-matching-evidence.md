# Organ matching rule evidence and governance

**Reviewed:** 23 October 2026. This document records evidence reviewed for a hospital-level prototype. It does not declare any source to be a current production rule.

## Research reviewed for the matching explanation slice

| Source | Publication details / jurisdiction | Design implication and limitation |
|---|---|---|
| Kargar et al., [Organ transportation and allocation problem under medical uncertainty](https://doi.org/10.1016/j.tre.2020.101841) | *Transportation Research Part E*, 134 (2020), 101841. Liver allocation/transport case study; not Indian allocation policy. | Treat clinical objectives and transport measures as distinct, and make uncertainty visible. Its optimization model and parameters are not imported as clinical rules. |
| Firuzpour et al., [AI-driven kidney organ allocation systematic review](https://doi.org/10.1186/s12882-025-04576-4) | *BMC Nephrology*, 26, article 639 (published 14 Nov 2025). International literature review. | The review reports limited actionable policy integration, real-world validation, and consistent fairness implementation. This supports retaining a transparent non-clinical decision-support state; its reported model metrics are not validation for this app. |
| Pruinelli et al., [Transforming liver transplant allocation with AI/ML](https://pubmed.ncbi.nlm.nih.gov/39994720/) | *BMC Medical Informatics and Decision Making*, 25, 98 (published 24 Feb 2025), DOI 10.1186/s12911-025-02890-3. Review search covered studies through June 2023; largely US/international evidence. | Identifies interpretability, generalizability, and missing benefit-model limitations. Publication in 2025 does not mean its evidence base includes later work or establishes Indian policy. |
| Ding et al., [FairAlloc](https://pubmed.ncbi.nlm.nih.gov/41230243/) | *Journal of Healthcare Informatics Research*, 9(4), 703–719 (2025), DOI 10.1007/s41666-025-00206-8. Evaluated using US OPTN data. | A learned fairness-aware liver ranking research framework is not transferable to Indian governance or validated for this application; no learned score is used here. |
| Melehy et al., [Liver transplant donor-recipient matching with offline reinforcement learning](https://doi.org/10.1038/s41746-026-02529-1) | *npj Digital Medicine*, 9, article 351 (published 16 Mar 2026). Retrospective US SRTR data. | Results are retrospective research, not prospective clinical validation or Indian allocation authority. No reinforcement learning is used. |

The verified kidney allocation PDF and NOTTO manual remain source references below, but the publicly linked copies did not expose reliable version/effective-date text in this review. The linked NOTTO overview describes the national network; it does not make one national ordering applicable to every organ and state. Accordingly, no Indian clinical compatibility or priority rule was activated by this work.

Engineering choices in this slice: keep the existing configured rule version disabled; report centre verification and organ-service checks as explicit evidence; expose missing clinical inputs and human checks; label routes as logistical feasibility only; order available routes by ETA, then distance, then stable centre ID; and attach a request/event/correlation identifier and creation timestamp to each candidate explanation. These are auditability choices, not clinical findings or allocation policy.

## Sources and relevant findings

| Source | Date / status | Relevant finding and limitation |
|---|---|---|
| [NOTTO deceased-donor kidney allocation policy](https://www.notto.mohfw.gov.in/WriteReadData/Portal/News/807_1_807_1_UpdatedKidneyAllocationPolicyPublish__1__edited.pdf) | Policy document published by NOTTO; its official current effective status was not independently confirmed on 19 October 2026. | Describes national waiting-list and allocation factors for deceased-donor kidney transplantation. It is not a generic compatibility function and cannot be implemented as a proximity-only centre ranking. |
| [NOTTO Transplant Manual](https://notto.mohfw.gov.in/WriteReadData/Portal/News/848_1_NOTTO_TRANSPLANT_MANUAL-final_version.pdf) | Official manual; publication/effective date is not clear in the accessible copy. | Provides operational and clinical context. A manual is not, by itself, proof that each described criterion remains current or is applicable to every Karnataka centre. |
| [Liver Transplantation Society of India, National Liver Allocation Policy consensus](https://pmc.ncbi.nlm.nih.gov/articles/PMC10025588/) | Published 2023 (received 8 September 2022; accepted 1 December 2022; issue March–April 2023). | A clinician consensus document covers listing and deceased-donor liver allocation. The authors describe it as a step toward national consistency; it is not evidence that this prototype may apply those rules or replace current state/national allocation processes. |
| [NOTTO heart, lung and heart-lung allocation criteria](https://www.notto.mohfw.gov.in/WriteReadData/Portal/News/418_1_29082016FinalHeartAllocationPolicy.pdf) | File name dates it to 2016; the PDF describes the criteria as subject to modification. Current applicability was not verified. | Describes organ-specific matching, geography, and recognized-centre considerations. Its age and stated changeability make it unsuitable for activation without current NOTTO/SOTTO confirmation. |
| [Transplantation of Human Organs and Tissues Rules, 2014](https://www.mohfw.gov.in/sites/default/files/THOA-Rules-2014%20%281%29.pdf) | 2014 rules; the linked Ministry copy was unavailable during this review. | The rules provide a statutory registration and authorization framework for transplant centres. The application records only an administrator's evidence reference and expiry; it does not verify an authorization with the Appropriate Authority. |
| [WHO Guiding Principles on human cell, tissue and organ transplantation](https://www.who.int/publications/i/item/WHO-HTP-EHT-CPR-2010.01) | Endorsed by the Sixty-third World Health Assembly in May 2010. | Ethical principles provide safeguards for transparency, consent, and equitable practice; they do not supply executable Karnataka eligibility thresholds. |
| [HRSA/OPTN: How Organ Allocation Works](https://www.hrsa.gov/optn/patients/organ-transplants/how-organ-allocation-works) | U.S. explainer; last reviewed December 2025. | Explains that organ-specific factors and distance can matter in the U.S. system. It is included only as a general comparison and is **not Indian law or an active project rule**. |
| [Distance-based kidney allocation review](https://pmc.ncbi.nlm.nih.gov/articles/PMC9558035/) | 2022 review of the U.S. kidney allocation system. | Discusses effects of geographic distance in a U.S. policy setting. It does not justify importing U.S. distance bands or allocation priorities into India. |

The Ministry of Health's [NOTTO overview](https://www.dghs.mohfw.gov.in/notto.php) identifies NOTTO as the national program organization and describes a national network of NOTTO, ROTTOs, SOTTOs, and registered hospitals. It also distinguishes the official citizen pledge portal from a local pledge record. This platform's existing pledges are therefore never treated as proof of an available organ or official transplant registration.

## What the prototype enables

The organization-scoped transplant workspace adds hospital-owned requests and organ-bank-owned
inventory records. Its recommendation endpoint passes available inventory through the shared
explanation helper, then withholds candidate details from the hospital response. Candidates remain
unverified; no compatibility rules, allocation ordering, offers, or release decisions are enabled.
This foundation does not alter the legacy logistics review flow described below.

- A blood-bank account may submit a centre profile. Its hospital name comes from the existing account; the user cannot enter a different name as proof.
- A manager must record verification and authorization evidence references, dates, and approved organ services. These are staff assertions pending external verification, not a live NOTTO registry check.
- A manager-recorded retrieval event is kept separate from citizen pledges and recipient requests and contains no donor identity.
- The engine checks verified account/centre status, authorization expiry, organ service, and valid coordinates before it presents a centre for logistics comparison.
- When a configured road provider returns a valid result, logistics ordering is ETA, then road distance, then stable centre ID. A failed or missing route has no invented ETA and receives no logistics rank.
- Every candidate's clinical status remains `UNVERIFIED`. There are no enabled organ-specific medical rules, candidate compatibility inputs, or official allocation ordering in this release. The output cannot approve, allocate, dispatch, or guarantee organ viability.

## Rule registry and approval gate

Database version `prototype-disabled-v1` is seeded with approval status `disabled`, no effective date, and an initial change-history entry. Its source reference points to this evidence register. It is governance metadata, not a clinical ruleset. No kidney, liver, heart, lung, blood-group, HLA, urgency-score, waiting-list, or organ-preservation threshold is implemented or enabled.

Before a rule can be active, the responsible transplant specialist and applicable Karnataka/national authority must identify the exact source and version, confirm jurisdiction and current effective date, document organ-specific inputs and missing-data handling, approve change history, and validate it against authorized clinical workflows. This prototype has no interface to approve rules. Until that governance work is complete, evaluations remain unverified and logistics-only.
