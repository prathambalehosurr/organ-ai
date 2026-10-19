import { useEffect, useRef } from 'react';
import { normalizePhone, PHONE_RULE } from '../../shared/phone.js';
import { useI18n } from '../i18n.jsx';

export default function PhoneInput({ value = '', onChange, required = false, ...props }) {
    const { t } = useI18n();
    const input = useRef(null);
    const message = t(PHONE_RULE);
    const strValue = typeof value === 'string'
        ? value
        : (value && typeof value === 'object' && 'target' in value
            ? (typeof value.target?.value === 'string' ? value.target.value : '')
            : (value != null && typeof value !== 'object' ? String(value) : ''));

    useEffect(() => {
        if (input.current) {
            input.current.setCustomValidity((required || strValue.trim()) && !normalizePhone(strValue) ? message : '');
        }
    }, [strValue, message, required]);

    function change(event) {
        const next = event.target.value;
        event.target.setCustomValidity((required || next.trim()) && !normalizePhone(next) ? message : '');
        if (typeof onChange === 'function') {
            onChange(event);
        }
    }

    return (
        <input
            {...props}
            ref={input}
            required={required}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            maxLength={30}
            placeholder="+91 98XXX XXXXX"
            value={strValue}
            onChange={change}
            title={message}
        />
    );
}

