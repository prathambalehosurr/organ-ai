import assert from 'node:assert/strict';
import test from 'node:test';
import serverKn from '../locales/kn.js';
import clientKn from '../../src/locales/kn.js';

function extractPlaceholders(text) {
    const matches = text.match(/\{(\w+)\}/g);
    return matches ? matches.map((m) => m.slice(1, -1)).sort() : [];
}

test('Translation: server Kannada translations preserve all placeholders', () => {
    for (const [key, val] of Object.entries(serverKn)) {
        assert.ok(typeof val === 'string' && val.length > 0, `Empty translation for server key: ${key}`);
        const keyPlaceholders = extractPlaceholders(key);
        const valPlaceholders = extractPlaceholders(val);
        assert.deepEqual(
            valPlaceholders,
            keyPlaceholders,
            `Placeholder mismatch in server translation for key: "${key}" (got [${valPlaceholders}], expected [${keyPlaceholders}])`
        );
    }
});

test('Translation: frontend Kannada translations preserve all placeholders', () => {
    for (const [key, val] of Object.entries(clientKn)) {
        assert.ok(typeof val === 'string' && val.length > 0, `Empty translation for client key: ${key}`);
        const keyPlaceholders = extractPlaceholders(key);
        const valPlaceholders = extractPlaceholders(val);
        assert.deepEqual(
            valPlaceholders,
            keyPlaceholders,
            `Placeholder mismatch in client translation for key: "${key}" (got [${valPlaceholders}], expected [${keyPlaceholders}])`
        );
    }
});

test('Translation: critical terms render accurately in Kannada', () => {
    assert.equal(serverKn.donor, 'ದಾನಿ');
    assert.equal(serverKn.recipient, 'ಸ್ವೀಕರ್ತ');
    assert.equal(serverKn.bloodbank, 'ರಕ್ತ ನಿಧಿ');
    assert.equal(serverKn.pending, 'ಬಾಕಿ ಇದೆ');
    assert.equal(serverKn.approved, 'ಅನುಮೋದಿಸಲಾಗಿದೆ');
    assert.equal(clientKn['Online Blood Bank'], 'ಕರ್ನಾಟಕ ರಕ್ತ ಮತ್ತು ಅಂಗಾಂಗ ಬ್ಯಾಂಕ್');
    assert.equal(clientKn['Bengaluru Urban'], 'ಬೆಂಗಳೂರು ನಗರ');
    assert.equal(clientKn['Mysuru'], 'ಮೈಸೂರು');
});
