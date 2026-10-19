// Current interface language ('en' or 'kn'), remembered in this browser.
const preferenceName = 'obbs_lang';

function initialLanguage() {
    try {
        const saved = localStorage.getItem(preferenceName);
        if (saved === 'en' || saved === 'kn') return saved;
        if (saved === 'sw') return 'en'; // safely map legacy Swahili to English
    } catch { /* storage unavailable */ }
    return (navigator.language || '').toLowerCase().startsWith('kn') ? 'kn' : 'en';
}

let current = initialLanguage();

export function getLang() {
    return current;
}

export function setLang(lang) {
    if (!['en', 'kn'].includes(lang)) throw new Error('Unsupported language');
    current = lang;
    try { localStorage.setItem(preferenceName, lang); } catch { /* storage unavailable */ }
}

export function getLocale() {
    return current === 'kn' ? 'kn-IN' : 'en-IN';
}
