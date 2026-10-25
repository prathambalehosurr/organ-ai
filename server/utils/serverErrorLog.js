const redact = (value) => String(value ?? '')
    .replace(/https?:\/\/\S+/gi, '[url]')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[email]')
    .replace(/\b(?:\+?\d[\d ()-]{7,}\d)\b/g, '[phone]')
    .replace(/\b(password|token|api[_-]?key|authorization|cookie)(\s*[:=]\s*)[^\s,;]+/gi, '$1$2[redacted]')
    .replace(/'[^']*'/g, "'[redacted]'");

function safeIdentifier(value) {
    const parts = String(value ?? '').replaceAll('`', '').split('.');
    return parts.length <= 2 && parts.every((part) => /^[A-Za-z_][A-Za-z0-9_$]*$/.test(part))
        ? parts.join('.') : undefined;
}

function sqlErrorIdentifier(message, kind) {
    const pattern = kind === 'column'
        ? /unknown column\s+['`"]([^'`"]+)['`"]?/i
        : /table\s+['`"]([^'`"]+)['`"]?\s+doesn't exist/i;
    const match = pattern.exec(message || '');
    if (!match) return undefined;
    const identifier = kind === 'table' ? match[1].split('.').at(-1) : match[1];
    return safeIdentifier(identifier);
}

export function serverErrorLogDetails(error) {
    const stack = typeof error?.stack === 'string' ? error.stack.split('\n').slice(1).join('\n') : '';
    const message = String(error?.message || error?.sqlMessage || 'Unknown server error');
    return {
        name: redact(error?.name || 'Error'),
        code: /^[A-Z0-9_]{1,40}$/.test(error?.code || '') ? error.code : undefined,
        sqlState: /^[0-9A-Z]{5}$/.test(error?.sqlState || error?.sqlstate || '') ? (error.sqlState || error.sqlstate) : undefined,
        errno: Number.isSafeInteger(error?.errno) ? error.errno : undefined,
        missingColumn: sqlErrorIdentifier(message, 'column'),
        missingTable: sqlErrorIdentifier(message, 'table'),
        message: redact(message),
        stack: redact(stack),
    };
}
