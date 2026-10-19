export const PHONE_RULE = 'Enter a valid 10-digit Indian mobile number: 9XXXXXXXXX, +919XXXXXXXXX or 09XXXXXXXXX';

export function normalizePhone(value) {
    if (typeof value !== 'string') return null;
    const text = value.trim();
    if (!/^\+?[0-9 -]+$/.test(text)) return null;
    const compact = text.replace(/[ -]/g, '');
    if (/^[6-9]\d{9}$/.test(compact)) return `+91${compact}`;
    if (/^0[6-9]\d{9}$/.test(compact)) return `+91${compact.slice(1)}`;
    if (/^\+91[6-9]\d{9}$/.test(compact)) return compact;
    return null;
}
