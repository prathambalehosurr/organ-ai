import { formatDate } from '../constants.js';
import { translate as t } from '../i18n.jsx';
import { getLang } from '../lang.js';

import { escape as escapeHtml } from 'html-escaper';
import FileSaver from 'file-saver';
const escape = (value) => escapeHtml(String(value ?? ''));

export function downloadOrganPledgeCard(pledge, user) {
    const cardId = `KOD-${(pledge.pledge_date || new Date().toISOString().slice(0, 10)).replaceAll('-', '')}-${String(pledge.id || 1).padStart(5, '0')}`;
    const organsList = Array.isArray(pledge.organs) ? pledge.organs : (typeof pledge.organs === 'string' ? JSON.parse(pledge.organs || '[]') : []);
    const organsDisplay = organsList.map((o) => escape(t(o.charAt(0).toUpperCase() + o.slice(1)))).join(', ');

    const html = `<!doctype html>
<html lang="${getLang()}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<title>${escape(t('Voluntary Organ Donor Pledge Card'))} - ${escape(user.name)}</title>
<style>
  @page { size: 90mm 60mm; margin: 0; }
  body { margin: 0; padding: 20px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background: #fdfbf7; color: #1c1917; }
  .card { box-sizing: border-box; width: 85.6mm; height: 53.98mm; margin: 0 auto; background: linear-gradient(135deg, #85131a 0%, #b3202a 50%, #750e14 100%);
          border-radius: 4.5mm; padding: 3mm 4mm; color: #ffffff; box-shadow: 0 4px 15px rgba(0,0,0,0.18); position: relative; overflow: hidden; display: flex; flex-direction: column; justify-content: space-between; }
  .card::after { content: ''; position: absolute; right: -15mm; top: -15mm; width: 45mm; height: 45mm; border-radius: 50%; background: rgba(255,255,255,0.06); pointer-events: none; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 0.3mm solid rgba(255,255,255,0.25); padding-bottom: 1.2mm; }
  .registry-title, .gov-title { font-size: 5pt; text-transform: uppercase; letter-spacing: 0.5px; color: #fde047; font-weight: 700; margin: 0; line-height: 1.25; }
  .card-title { font-size: 7pt; font-weight: 800; margin: 0.3mm 0 0; letter-spacing: 0.3px; }
  .kannada-sub { font-size: 4.8pt; opacity: 0.9; margin: 0; color: #fef08a; }
  .badge-group { background: #ffffff; color: #991b1b; padding: 0.8mm 2mm; border-radius: 2mm; font-weight: 800; font-size: 7.5pt; box-shadow: 0 1px 3px rgba(0,0,0,0.3); }
  .body { margin: 1mm 0; display: grid; grid-template-columns: 1fr 1fr; gap: 1.5mm; font-size: 5pt; }
  .field { margin-bottom: 0.5mm; }
  .field-label { opacity: 0.75; font-size: 4.2pt; text-transform: uppercase; letter-spacing: 0.3px; display: block; }
  .field-val { font-weight: 600; font-size: 6pt; line-height: 1.15; }
  .name-val { font-size: 7.5pt; font-weight: 800; color: #fff; }
  .organs-val { color: #fef08a; font-weight: 700; }
  .disclaimer { font-size: 3.8pt; opacity: 0.85; line-height: 1.15; grid-column: span 2; border-top: 0.2mm solid rgba(255,255,255,0.15); padding-top: 0.6mm; margin-top: 0.2mm; }
  .footer { display: flex; justify-content: space-between; align-items: flex-end; font-size: 4.2pt; opacity: 0.85; border-top: 0.3mm solid rgba(255,255,255,0.2); padding-top: 0.8mm; }
  .helpline { font-weight: 700; color: #fef08a; }
  @media print { body { background: none; padding: 0; } }
</style>
</head>
<body>
<div class="card">
  <div class="header">
    <div>
      <p class="registry-title">Hospital Donor Intent Registry Card — Informational Only; Not a Government Certificate</p>
      <h1 class="card-title">VOLUNTARY ORGAN DONOR PLEDGE CARD</h1>
      <p class="kannada-sub">ಆಸ್ಪತ್ರೆ ದಾನಿ ಇಚ್ಛೆ ನೋಂದಣಿ ಕಾರ್ಡ್ — ಮಾಹಿತಿಗಾಗಿ ಮಾತ್ರ; ಸರ್ಕಾರಿ ಪ್ರಮಾಣಪತ್ರವಲ್ಲ</p>
    </div>
    <div class="badge-group">${escape(user.blood_type || 'DONOR')}</div>
  </div>
  <div class="body">
    <div class="field" style="grid-column: span 2;">
      <span class="field-label">${escape(t('Name'))}</span>
      <span class="field-val name-val">${escape(user.name)}</span>
    </div>
    <div class="field">
      <span class="field-label">${escape(t('District / Region'))}</span>
      <span class="field-val">${escape(user.region || 'Karnataka')}</span>
    </div>
    <div class="field">
      <span class="field-label">${escape(t('Date of donation'))} / ${escape(t('Date'))}</span>
      <span class="field-val">${escape(formatDate(pledge.pledge_date))}</span>
    </div>
    <div class="field" style="grid-column: span 2;">
      <span class="field-label">${escape(t('Pledged Organs'))}</span>
      <span class="field-val organs-val">${organsDisplay || escape(t('All Organs & Tissues'))}</span>
    </div>
    <div class="field" style="grid-column: span 2;">
      <span class="field-label">${escape(t('Emergency Contact Name'))} (${escape(pledge.emergency_contact_relation)})</span>
      <span class="field-val">${escape(pledge.emergency_contact_name)} · ${escape(pledge.emergency_contact_phone)}</span>
    </div>
    <div class="disclaimer">
      Notice: Hospital Donor Intent Registry Card — Informational Only; Not a statutory government certificate. Voluntary pledge expressing donor intent under THOTA 1994 principles. Family consent required at time of donation. For official national registration, visit https://notto.abdm.gov.in.
    </div>
  </div>
  <div class="footer">
    <div>Pledge ID: <strong>${escape(cardId)}</strong></div>
    <div class="helpline">Official NOTTO: https://notto.abdm.gov.in · Emergency: 108 / 104</div>
  </div>
</div>
</body>
</html>`;

    const save = FileSaver?.saveAs || FileSaver;
    save(new Blob([html], { type: 'text/html;charset=utf-8' }), `karnataka-organ-donor-card-${encodeURIComponent(cardId)}.html`);
}
