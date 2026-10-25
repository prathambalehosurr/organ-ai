# Karnataka organ and tissue source acquisition checklist

**Status:** requests for research only. All seven policies remain `RESEARCH_REQUIRED`; no clinical/allocation rule is active. This checklist does not establish that any listed document exists or is current.

## Acquisition instructions

Request a complete, signed or officially published copy from the competent issuing authority. For every item, record the authority's exact document title and identifier, edition/version, approval and publication dates, effective date, amendments, corrigenda, withdrawal/supersession history, jurisdiction, donor pathway, applicable organ/subtype and intended use. Ask the authority to identify the current controlling document and any unpublished circulars or operational instructions. Do not resolve conflicts by choosing the newest-looking copy.

For each received file, preserve the original bytes read-only; record retrieval timestamp (Asia/Kolkata and UTC), retrieval channel, issuing office/contact role, filename, byte length, media type and SHA-256. Verify signatures, seals, Gazette issue/page, and document identifiers against the issuer's official repository or written confirmation. Keep a separate normalized/OCR copy, linked to the original hash. A hash proves byte identity after retrieval, not authenticity or legal effect.

Ask the Karnataka Health and Family Welfare Department and Jeevasarthakathe/SOTTO Karnataka to identify the competent state authority for each policy and provide the current allocation/networking directions. Ask NOTTO/DGHS/MoHFW for national primary materials and amendment/supersession history, but do not assume a national document overrides state-specific allocation. Ask the competent tissue authority to define tissue categories and use cases before treating `tissues` as evaluable.

## Independent policy requests

| Repository category | Exact documents to request (do not assume they exist) | Issuer / version and applicability questions | Required reviewers before any policy work | Current gate |
|---|---|---|---|---|
| `corneas` | Current Karnataka corneal allocation/listing/distribution policy; eye-bank registration and tissue suitability/handling standards; applicable national clinical/technical standards; all amendments and circulars. Request separate scenarios for donor source and intended corneal use if the authority distinguishes them. | Karnataka HFW and SOTTO/Jeevasarthakathe: identify issuing/approving authority, exact current revision/effective date, Karnataka scope, participating eye banks and superseded orders. NOTTO/MoHFW and competent eye-bank authority: provide source editions and amendment chain. Confirm whether older NOTTO cornea policy is superseded and its state scope. | Corneal transplant surgeon; registered eye-bank specialist; Karnataka allocation authority; health-law counsel; privacy reviewer. | `RESEARCH_REQUIRED` |
| `kidneys` | Current Karnataka deceased-donor kidney allocation/listing policy and all operational circulars; separately, governing living-donor pathway documents and rules; approved laboratory/compatibility standards and any paired or multiorgan policy. | SOTTO/Jeevasarthakathe and Karnataka HFW: identify current committee-approved policy, score/formula version, effective date, deceased/living donor scope, exceptions and supersession. NOTTO/DGHS: state whether each national guideline is current and whether Karnataka adopted or modified it. | Transplant nephrologist and surgeon; histocompatibility laboratory specialist; SOTTO kidney allocation authority; health-law counsel; privacy reviewer. | `RESEARCH_REQUIRED` |
| `liver` | Current Karnataka deceased-donor liver allocation/listing directions; living-donor pathway documents separately; pediatric and combined-organ directions, if issued; current clinical assessment standards referenced by the allocation authority. | Karnataka HFW/SOTTO: identify controlling authority, current versions/effective dates, donor pathway, age/scenario scope, regional rules, amendment/supersession chain. NOTTO/DGHS: provide national references and confirm whether any are advisory or adopted in Karnataka. Do not apply a Delhi/NCR policy to Karnataka absent written authority. | Transplant hepatologist; liver transplant surgeon; SOTTO liver allocation authority; health-law counsel; privacy reviewer. | `RESEARCH_REQUIRED` |
| `heart` | Current Karnataka heart allocation/listing policy; donor and recipient pathway standards; separately issued combined heart-lung or multiorgan policy, if applicable; current urgency/priority source documents referenced by the competent authority. | Karnataka HFW/SOTTO: identify exact approving body, operative version/effective date, donor type and geographic scope, combined-organ handling, and supersession. NOTTO/DGHS: verify current national source and Karnataka adoption; confirm status of older heart policy documents. | Cardiac transplant physician/surgeon; relevant laboratory specialist; SOTTO heart allocation authority; health-law counsel; privacy reviewer. | `RESEARCH_REQUIRED` |
| `lungs` | Current Karnataka lung allocation/listing policy; separate documents for single, bilateral, combined-organ and donor pathways where the authority treats them distinctly; current clinical priority/urgency and organ suitability source documents. | Karnataka HFW/SOTTO: identify current policy owner, version/effective dates, scenario scope and superseded directions. NOTTO/DGHS: provide current national documents and state applicability. Confirm status of older heart/lung policy material. | Pulmonary transplant physician; thoracic transplant surgeon; laboratory specialist; SOTTO lung allocation authority; health-law counsel; privacy reviewer. | `RESEARCH_REQUIRED` |
| `pancreas` | Current Karnataka pancreas allocation/listing policy; separate kidney-pancreas and other combined-organ policy documents; donor pathway and clinical standards formally referenced by the authority. | Karnataka HFW/SOTTO: confirm whether an operative state policy exists, approving body, version/effective date, pathway and supersession. NOTTO/DGHS: provide full current primary text and clarify the status of manual excerpts or provisional guidance. | Pancreas transplant surgeon; transplant endocrinologist; kidney/multiorgan allocation specialists; SOTTO authority; health-law counsel; privacy reviewer. | `RESEARCH_REQUIRED` |
| `tissues` | First request an authoritative Karnataka taxonomy of tissue subtypes, regulated products, intended uses, donor pathways and which uses fall within this application's scope. Then request separate current allocation/distribution, donor screening, procurement, processing, preservation, storage, traceability and recipient-use standards for each authority-confirmed subtype/use. | Karnataka HFW, SOTTO/Jeevasarthakathe and competent tissue-bank/eye-bank authorities: identify jurisdiction, statutory basis, subtype naming, intended-use distinctions, separate governing authorities, current versions/effective dates and supersession. Ask NOTTO/MoHFW for national taxonomy/standards and written Karnataka applicability. Corneas must be explicitly reconciled with any tissue taxonomy. | Tissue-bank/regulatory specialist; clinician for each confirmed subtype/use; SOTTO/competent allocation authority; health-law counsel; privacy reviewer. | `RESEARCH_REQUIRED`; non-evaluable until taxonomy and scope are authoritative |

## Common legal and governance sources

- Obtain an official consolidated current text of the Transplantation of Human Organs and Tissues Act and Rules, with every amendment, commencement/effective notice and applicable Karnataka adoption/extension instrument. India Code, Gazette of India and Karnataka Gazette/department orders are acquisition channels, not substitutes for a counsel-confirmed applicability opinion.
- Obtain the current notification/order establishing the competent state authorization, allocation, networking and appeal bodies, their delegated powers, current membership/terms and decision records approving each policy.
- For every national NOTTO/DGHS/MoHFW manual or organ policy already listed in the [source register](organ-match-source-register.md), ask the issuer for the signed/original edition, publication and effective dates, revision history, replacement status, territorial scope and any state adoption records.
- Ask for official errata, clarifications, circulars, meeting resolutions and transition provisions. Record “none identified” only when the issuer confirms it or the complete official publication record supports that conclusion.

## Intake and reviewer record

Create one acquisition record per document with these fields:

```text
source_id; exact_title; issuing_authority; document_number; edition/version;
approval_date; publication_date; effective_from/to; jurisdiction; donor_type;
organ_or_tissue_subtype; intended_use; supersedes; superseded_by; amendments;
official_locator; retrieved_at_utc; retrieved_at_ist; retrieval_method;
original_filename; byte_length; media_type; sha256; signature/gazette verification;
issuer confirmation reference; exact page/section/clause; OCR derivative hash;
clinical reviewer and decision; allocation authority and decision; legal reviewer and decision;
privacy reviewer and decision; status and unresolved questions
```

Required review is separate: (1) relevant qualified clinical specialist confirms clinical interpretation and limitations; (2) competent Karnataka allocation authority confirms allocation authority and policy; (3) health-law counsel confirms legal status, jurisdiction, delegation and supersession; (4) privacy/security reviewer approves the minimum permitted inputs and output/access model. Capture reviewer role, qualification/delegation reference, decision date, scope and dissent. A source document or hash alone does not approve executable rules.

## Current acquisition blockers

- The source register currently records that original PDF bytes were not retrieved in this environment, so no source SHA-256 values are available. Its indexed-text and metadata notes are leads only.
- No current Karnataka organ-specific policy, approval decision, or complete supersession chain is verified for any of the six solid-organ categories.
- No authoritative tissue subtype/use taxonomy is established. The `tissues` category must remain non-evaluable.
- Until acquisition and the separate reviews above are complete, all seven policy boundaries stay `RESEARCH_REQUIRED`, and the engine remains synthetic-only and disconnected.
