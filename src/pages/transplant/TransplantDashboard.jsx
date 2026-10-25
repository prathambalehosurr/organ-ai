import { Fragment, useState } from 'react';
import { api } from '../../api.js';
import { useAuth } from '../../auth.jsx';
import { Alert, Badge, Card, Empty, Field, Loading, TableWrap } from '../../components/ui.jsx';
import { BLOOD_TYPES } from '../../constants.js';
import { useAction, useApi } from '../../hooks.js';
import { useI18n } from '../../i18n.jsx';

const ORGANS = ['corneas', 'kidneys', 'liver', 'heart', 'lungs', 'pancreas', 'tissues'];

export default function TransplantDashboard() {
    const { user } = useAuth();
    const { t } = useI18n();
    const action = useAction();
    const organization = useApi('/transplant/organization');
    const hospital = user.role === 'hospital';
    const records = useApi(hospital ? '/transplant/requests' : '/transplant/inventory');
    const auditLog = useApi('/transplant/audit');
    const [form, setForm] = useState({ organ_type: 'kidneys', blood_type: 'O+', urgency: 'normal', patient_name: '', doctor_name: '', doctor_phone: '', notes: '', inventory_reference: '', preserved_at: '', expires_at: '' });
    const [recommendations, setRecommendations] = useState({});
    const [loadingRecommendation, setLoadingRecommendation] = useState(null);
    const [detail, setDetail] = useState({ id: null, request: null, loading: false, error: '' });
    const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

    async function submit(event) {
        event.preventDefault();
        const path = hospital ? '/transplant/requests' : '/transplant/inventory';
        const body = hospital ? { ...form, submission_key: crypto.randomUUID() } : form;
        const result = await action.run(() => api(path, { method: 'POST', body }));
        if (result) {
            setForm((current) => ({ ...current, patient_name: '', doctor_name: '', doctor_phone: '', notes: '', inventory_reference: '', preserved_at: '', expires_at: '' }));
            records.reload();
            auditLog.reload();
        }
    }

    async function loadMatches(id) {
        setLoadingRecommendation(id);
        try {
            const result = await action.run(() => api(`/transplant/requests/${id}/recommendations`));
            if (result) setRecommendations((current) => ({ ...current, [id]: result }));
        } finally {
            setLoadingRecommendation(null);
        }
    }

    async function loadDetail(id) {
        if (detail.id === id && detail.request) {
            setDetail({ id: null, request: null, loading: false, error: '' });
            return;
        }
        setDetail({ id, request: null, loading: true, error: '' });
        try {
            const result = await api(`/transplant/requests/${id}`);
            setDetail({ id, request: result.request, loading: false, error: '' });
        } catch (error) {
            const message = error.status === 403 ? t('Your organization is not authorized to view this request.')
                : error.status === 404 ? t('Request not found or unavailable to this organization.')
                    : error.message || t('Unable to load request details');
            setDetail({ id, request: null, loading: false, error: message });
        }
    }

    async function changeInventory(id) {
        if (!window.confirm(t('Withdraw this inventory record from availability?'))) return;
        const result = await action.run(() => api(`/transplant/inventory/${id}/withdraw`, { method: 'POST', body: {} }));
        if (result) { records.reload(); auditLog.reload(); }
    }

    return <div className="page-stack">
        <div className="page-head"><h1>{hospital ? t('Hospital transplant workspace') : t('Organ bank inventory')}</h1>
            <p className="muted">{organization.data?.organization?.name || t('Organization access')}</p></div>
        {organization.loading && <Loading />}
        {organization.error && <Alert message={{ type: 'error', text: organization.error }} />}
        {organization.data && <>
            <Card title={hospital ? t('Submit a transplant request') : t('Record organ inventory')}>
                <Alert message={action.message} onClose={() => action.setMessage(null)} />
                <form className="form-grid" onSubmit={submit}>
                    {hospital ? <>
                        <Field label={t('Patient name')}><input required maxLength="120" value={form.patient_name} onChange={set('patient_name')} /></Field>
                        <Field label={t('Organ type')}><select value={form.organ_type} onChange={set('organ_type')}>{ORGANS.map((organ) => <option key={organ}>{organ}</option>)}</select></Field>
                        <Field label={t('Patient blood type')}><select value={form.blood_type} onChange={set('blood_type')}>{BLOOD_TYPES.map((type) => <option key={type}>{type}</option>)}</select></Field>
                        <Field label={t('Urgency')}><select value={form.urgency} onChange={set('urgency')}>{['normal', 'urgent', 'critical'].map((value) => <option key={value}>{value}</option>)}</select></Field>
                        <Field label={t('Doctor name')}><input required maxLength="120" value={form.doctor_name} onChange={set('doctor_name')} /></Field>
                        <Field label={t('Doctor phone')}><input required maxLength="30" value={form.doctor_phone} onChange={set('doctor_phone')} /></Field>
                        <Field label={t('Notes')}><input maxLength="255" value={form.notes} onChange={set('notes')} /></Field>
                    </> : <>
                        <Field label={t('Inventory reference')}><input required maxLength="80" value={form.inventory_reference} onChange={set('inventory_reference')} /></Field>
                        <Field label={t('Organ type')}><select value={form.organ_type} onChange={set('organ_type')}>{ORGANS.map((organ) => <option key={organ}>{organ}</option>)}</select></Field>
                        <Field label={t('Preserved at')}><input type="datetime-local" value={form.preserved_at} onChange={set('preserved_at')} /></Field>
                        <Field label={t('Expires at')}><input type="datetime-local" min={form.preserved_at || undefined} value={form.expires_at} onChange={set('expires_at')} /></Field>
                    </>}
                    <div><button className="btn btn-primary" disabled={action.busy} aria-busy={action.busy}>{action.busy ? t('Saving…') : hospital ? t('Submit request') : t('Record inventory')}</button></div>
                </form>
                {!hospital && <p className="muted">{t('Inventory is unverified and unavailable for clinical allocation. No offer or release action is enabled.')}</p>}
            </Card>
            <Card title={hospital ? t('Your hospital requests') : t('Your bank inventory')}>
                {records.loading && !records.data && <Loading />}
                {records.loading && records.data && <Loading />}
                {records.error && <Alert message={{ type: 'error', text: records.error }} />}
                {records.data?.length === 0 && <Empty>{t('No records yet.')}</Empty>}
                {records.data?.length > 0 && <TableWrap><thead><tr>
                    <th>{hospital ? t('Request') : t('Inventory reference')}</th>{hospital && <th>{t('Patient')}</th>}<th>{t('Organ type')}</th><th>{hospital ? t('Urgency') : t('Preservation window')}</th><th>{t('Status')}</th><th>{t('Submitted')}</th><th>{t('Actions')}</th>
                </tr></thead><tbody>{records.data.map((row) => <Fragment key={row.id}><tr>
                    <td>{hospital ? `#${row.id}` : row.inventory_reference}{hospital && <div className="muted small">{row.blood_type}</div>}</td>{hospital && <td>{row.patient_name}</td>}<td>{row.organ_type}</td>
                    <td>{hospital ? t(row.urgency) : [row.preserved_at, row.expires_at].filter(Boolean).join(' → ') || '—'}</td>
                    <td><Badge value={row.status || row.availability} />{!hospital && <div className="muted small">{t('Unverified')}</div>}</td>
                    <td>{row.created_at}</td><td className="actions">
                        {hospital && <><button type="button" className="btn btn-sm btn-ghost" disabled={detail.loading} aria-expanded={detail.id === row.id} onClick={() => loadDetail(row.id)}>{detail.loading && detail.id === row.id ? t('Loading…') : t('Request details')}</button><button type="button" className="btn btn-sm btn-ghost" disabled={action.busy} onClick={() => loadMatches(row.id)}>{loadingRecommendation === row.id ? t('Loading…') : t('Explain candidates')}</button>
                            {row.status === 'pending' && <button type="button" className="btn btn-sm btn-ghost" disabled={action.busy} onClick={async () => { if (!window.confirm(t('Cancel this transplant request?'))) return; const ok = await action.run(() => api(`/transplant/requests/${row.id}/cancel`, { method: 'POST', body: {} })); if (ok) { records.reload(); auditLog.reload(); } }}>{action.busy ? t('Updating…') : t('Cancel request')}</button>}</>}
                        {!hospital && row.availability === 'available' && <button type="button" className="btn btn-sm btn-ghost" disabled={action.busy} onClick={() => changeInventory(row.id)}>{action.busy ? t('Updating…') : t('Withdraw availability')}</button>}
                    </td>
                </tr>{hospital && detail.id === row.id && <tr><td colSpan={7}>
                    {detail.loading && <Loading />}
                    {detail.error && <Alert message={{ type: 'error', text: detail.error }} />}
                    {!detail.loading && !detail.error && !detail.request && <Empty>{t('No request details available.')}</Empty>}
                    {detail.request && <dl className="detail-grid">
                        <div><dt>{t('Patient')}</dt><dd>{detail.request.patient_name || '—'}</dd></div>
                        <div><dt>{t('Doctor name')}</dt><dd>{detail.request.doctor_name}</dd></div>
                        <div><dt>{t('Doctor phone')}</dt><dd>{detail.request.doctor_phone}</dd></div>
                        <div><dt>{t('Hospital')}</dt><dd>{detail.request.hospital}</dd></div>
                        <div><dt>{t('District')}</dt><dd>{detail.request.district}</dd></div>
                        <div><dt>{t('Notes')}</dt><dd>{detail.request.notes || '—'}</dd></div>
                        <div><dt>{t('Last updated')}</dt><dd>{detail.request.updated_at}</dd></div>
                    </dl>}
                </td></tr>}{hospital && recommendations[row.id] && <tr><td colSpan={7}><strong>{recommendations[row.id].message}</strong>
                    <p><Badge value={recommendations[row.id].evaluation_state} /> · {t('Clinical rules')}: {t(recommendations[row.id].clinical_rules_enabled ? 'enabled' : 'disabled')} · {t('Allocation policy')}: {t(recommendations[row.id].allocation_policy)}</p>
                    <strong>{t('Missing information')}</strong><ul>{recommendations[row.id].missing_information.map((item) => <li key={item}>{item}</li>)}</ul>
                    <strong>{t('Required human checks')}</strong><ul>{recommendations[row.id].required_human_checks.map((item) => <li key={item}>{item}</li>)}</ul>
                </td></tr>}</Fragment>)}</tbody></TableWrap>}
            </Card>
            <Card title={t('Organization activity')}>
                {auditLog.loading && !auditLog.data && <Loading />}
                {auditLog.error && <Alert message={{ type: 'error', text: auditLog.error }} />}
                {auditLog.data?.entries?.length === 0 && <Empty>{t('No organization activity yet.')}</Empty>}
                {auditLog.data?.entries?.length > 0 && <TableWrap><thead><tr><th>{t('When')}</th><th>{t('Action')}</th><th>{t('Record')}</th><th>{t('Actor')}</th></tr></thead>
                    <tbody>{auditLog.data.entries.map((entry) => <tr key={entry.id}><td>{entry.created_at}</td><td>{entry.summary}</td><td>{entry.entity_type} #{entry.entity_id}</td><td>{entry.actor_name || '—'}</td></tr>)}</tbody></TableWrap>}
            </Card>
        </>}
    </div>;
}
