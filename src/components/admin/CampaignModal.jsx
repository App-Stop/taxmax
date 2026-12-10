import { useState, useRef, useEffect } from 'react';
import { Modal, ModalHeader, ListState, FieldLabel, fieldBoxClass, primaryButton, secondaryButton } from './ui';
import useApiQuery from '../../hooks/useApiQuery';
import { getCampaign, createCampaign, updateCampaign, deleteCampaign, campaignPayload, campaignErrorMessage, expiryDay, suggestedSlug,
  copyCampaignLink, fetchCampaignQr, downloadCampaignQr, printCampaignQr } from '../../services/campaigns';

const longDate = (value) => value && Number.isFinite(Date.parse(value))
  ? new Date(value).toLocaleString('en-US', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC' : 'Unavailable';

function FormField({ name, label, error, children }) {
  return <div className="flex flex-col gap-[8px] w-full"><FieldLabel htmlFor={`campaign-field-${name}`}>{label}</FieldLabel>{children}
    {error && <p id={`campaign-${name}-error`} role="alert" className="text-[13px] text-[#b42318]">{error}</p>}</div>;
}

function CampaignForm({ campaign, onSaved, onCancel, onBusy, onMissing }) {
  const [values, setValues] = useState({ title: campaign?.title || '', slug: campaign?.slug || '', expiresAt: expiryDay(campaign?.expiresAt) });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const change = (name, value) => { setValues((prev) => ({ ...prev, [name]: value })); setErrors((prev) => ({ ...prev, [name]: undefined })); setError(''); };
  const submit = async (event) => {
    event.preventDefault();
    if (lock.current) return;
    const checked = campaignPayload(values, campaign);
    setErrors(checked.errors);
    setError('');
    if (Object.keys(checked.errors).length) return;
    if (!Object.keys(checked.body).length) { setError('Change at least one field before saving.'); return; }
    lock.current = true;
    setBusy(true);
    onBusy(true);
    try {
      const saved = campaign ? await updateCampaign(campaign._id, checked.body) : await createCampaign(checked.body);
      if (!saved?._id || !saved.url) throw new Error('The server did not return the saved campaign. Refresh the list before trying again.');
      onSaved(saved);
    } catch (failure) {
      if (failure.status === 404) { onMissing(); return; }
      setError(campaignErrorMessage(failure));
      const fields = {};
      for (const field of Array.isArray(failure.fieldErrors) ? failure.fieldErrors : []) {
        const name = field.path?.replace(/^body\./, '');
        if (['title', 'slug', 'expiresAt'].includes(name)) fields[name] = field.message;
      }
      if (failure.status === 409) fields.slug = campaignErrorMessage(failure);
      setErrors(fields);
    } finally { lock.current = false; setBusy(false); onBusy(false); }
  };
  const input = (name, options = {}) => <input id={`campaign-field-${name}`} value={values[name]} onChange={(event) => change(name, event.target.value)}
    aria-invalid={!!errors[name]} aria-describedby={errors[name] ? `campaign-${name}-error` : undefined}
    className={`${fieldBoxClass} outline-none focus:border-[#0094c5]`} {...options} />;
  const slugChanged = campaign && values.slug.trim() !== campaign.slug;
  return <form onSubmit={submit} noValidate className="flex flex-col gap-[20px] w-full">
    <ModalHeader id="campaign-title" title={campaign ? 'Edit Campaign' : 'Create Campaign'} />
    <fieldset disabled={busy} className="flex flex-col gap-[20px] px-[16px] w-full min-w-0">
      <FormField name="title" label="Title" error={errors.title}>{input('title', { maxLength: 120, placeholder: 'e.g. Spring Promo 2027', autoFocus: true })}</FormField>
      <FormField name="expiresAt" label="Expiration date (end of day, UTC)" error={errors.expiresAt}>{input('expiresAt', { type: 'date', min: new Date().toISOString().slice(0, 10) })}</FormField>
      <FormField name="slug" label={campaign ? 'Campaign link slug' : 'Custom link slug (optional)'} error={errors.slug}>
        {input('slug', { maxLength: 80, placeholder: suggestedSlug(values.title) || 'spring-promo-2027', autoCapitalize: 'none', spellCheck: false })}
      </FormField>
      {!campaign && <p className="text-[13px] text-[#6a6a6a] break-words">Suggested link path: /campaign/{values.slug || suggestedSlug(values.title) || 'your-campaign'}. Leave the custom link blank to generate it from the title. The final link and QR code appear after creation.</p>}
      {campaign && <p className="text-[13px] text-[#6a6a6a] break-words">Current link: {campaign.url}. Changing the title keeps this link.</p>}
      {slugChanged && <p role="status" className="text-[13px] text-[#9a6700]">New QR codes will use the new link. Old printed codes still work.</p>}
      {error && <p role="alert" className="text-[14px] text-[#b42318]">{error}</p>}
    </fieldset>
    <div className="flex flex-wrap justify-end gap-[10px] p-[16px]">
      <button type="button" disabled={busy} onClick={onCancel} className={secondaryButton}>Cancel</button>
      <button type="submit" disabled={busy} className={primaryButton}>{busy ? 'Saving…' : campaign ? 'Save Changes' : 'Create Campaign'}</button>
    </div>
  </form>;
}

function QrBlock({ campaign, onMissing }) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const [action, setAction] = useState('');
  const [actionError, setActionError] = useState('');
  const lock = useRef(false);
  const key = `${campaign._id}:${campaign.qrUrl}:${campaign.updatedAt}:${attempt}`;
  useEffect(() => {
    let active = true;
    let href;
    fetchCampaignQr(campaign).then((blob) => {
      if (!active) return;
      href = URL.createObjectURL(blob);
      setResult({ key, href });
    }, (error) => {
      if (active) setResult({ key, error });
    });
    return () => { active = false; if (href) URL.revokeObjectURL(href); };
    // The key captures the saved QR URL and version; title/metrics don't affect the image.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const qr = result?.key === key ? result : null;
  useEffect(() => { if (qr?.error?.status === 404) onMissing(); }, [qr?.error, onMissing]);
  const run = async (name, operation) => {
    if (lock.current) return;
    lock.current = true;
    setAction(name);
    setActionError('');
    try { await operation(campaign); }
    catch (error) { if (error.status === 404) onMissing(); else setActionError(campaignErrorMessage(error)); }
    finally { lock.current = false; setAction(''); }
  };
  return <div className="flex flex-col gap-[12px]">
    <h3 className="font-semibold">Campaign QR code</h3>
    {qr?.href ? <img src={qr.href} alt={`QR code for ${campaign.title}`} onError={() => setResult({ key, error: new Error('The QR image could not be displayed. Please try again.') })} className="size-[196px] self-center" />
      : <ListState loading={!qr} error={qr?.error ? { message: campaignErrorMessage(qr.error) } : null} onRetry={() => setAttempt((prev) => prev + 1)} className="min-h-[140px]" />}
    <div className="flex flex-wrap gap-[10px]">
      <button type="button" disabled={!qr?.href || !!action} onClick={() => run('download', downloadCampaignQr)} className={secondaryButton}>{action === 'download' ? 'Downloading…' : 'Download PNG'}</button>
      <button type="button" disabled={!qr?.href || !!action} onClick={() => run('print', printCampaignQr)} className={secondaryButton}>{action === 'print' ? 'Preparing…' : 'Print'}</button>
    </div>
    {actionError && <p role="alert" className="text-[14px] text-[#b42318]">{actionError}</p>}
  </div>;
}

function CampaignDetails({ campaign, isAdmin, onEdit, onClose, onDeleted, onMissing, onBusy, onRefresh, onNotify }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const remove = async () => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    onBusy(true);
    setError('');
    try { await deleteCampaign(campaign._id); onDeleted(); }
    catch (failure) { if (failure.status === 404) onMissing(); else setError(campaignErrorMessage(failure)); }
    finally { lock.current = false; setBusy(false); onBusy(false); }
  };
  const copy = async () => onNotify(await copyCampaignLink(campaign.url) ? 'Link copied to clipboard' : 'Could not copy the link. Please copy the displayed URL manually.');
  return <>
    <ModalHeader id="campaign-title" title={<span className="break-all">{campaign.title}</span>} subtitle={`Expires: ${longDate(campaign.expiresAt)}`} />
    <div className="flex flex-col gap-[20px] px-[16px] w-full">
      {campaign.isExpired && <p role="status" className="text-[#b42318] text-[14px]">Expired — an admin can extend the expiration date to make this campaign live again.</p>}
      <div className="grid grid-cols-3 gap-[10px] text-[13px]">{[['Visits', campaign.visits], ['Conversions', campaign.conversions], ['Conversion rate', `${campaign.conversionRate ?? 0}%`]].map(([label, value]) => <div key={label} className="bg-[#f5f5f5] p-[12px] rounded-[10px]"><p className="font-bold text-[20px]">{value ?? 0}</p><p>{label}</p></div>)}</div>
      <div className="flex flex-col gap-[10px]"><p className="text-[14px] font-medium">Campaign link</p><p className="break-all select-all text-[14px]">{campaign.url || 'Link unavailable'}</p>
        <button type="button" disabled={!campaign.url} onClick={copy} className={`${secondaryButton} self-start`}>Copy Link</button></div>
      <QrBlock campaign={campaign} onMissing={onMissing} />
      {confirm && isAdmin && <div className="flex flex-col gap-[12px] bg-red-50 p-[16px] rounded-[10px]">
        <p className="text-[14px]">Delete this campaign? Its link and QR codes will stop attributing visits and sign-ups, and this link cannot be used again. Visitors can still sign up.</p>
        <div className="flex flex-wrap gap-[12px]"><button type="button" disabled={busy} onClick={() => setConfirm(false)} className={secondaryButton}>Keep campaign</button>
          <button type="button" disabled={busy} onClick={remove} className={`${primaryButton} !bg-[#b42318]`}>{busy ? 'Deleting…' : 'Confirm delete'}</button></div>
      </div>}
      {error && <p role="alert" className="text-[14px] text-[#b42318]">{error}</p>}
    </div>
    <div className="flex flex-wrap gap-[10px] justify-end p-[16px] w-full">
      {isAdmin && <button type="button" disabled={busy} onClick={() => setConfirm(true)} className={`${secondaryButton} !text-[#b42318]`}>Delete</button>}
      {isAdmin && <button type="button" disabled={busy} onClick={onEdit} className={secondaryButton}>Edit</button>}
      <button type="button" disabled={busy} onClick={onRefresh} className={secondaryButton}>Refresh</button>
      <button type="button" disabled={busy} onClick={onClose} className={primaryButton}>Done</button>
    </div>
  </>;
}

export default function CampaignModal({ mode: initialMode, campaignId, isAdmin, onClose, onSaved, onDeleted, onMissing, onNotify }) {
  const [mode, setMode] = useState(initialMode);
  const [activeId, setActiveId] = useState(campaignId);
  const [saved, setSaved] = useState(null);
  const [busy, setBusy] = useState(false);
  const detail = useApiQuery(`campaign:${activeId || 'new'}`, () => activeId ? getCampaign(activeId) : Promise.resolve(null));
  const campaign = saved || detail.data;
  const close = () => { if (!busy) onClose(); };
  const missing = detail.error?.status === 404;
  useEffect(() => { if (missing) onMissing(); }, [missing, onMissing]);
  // The save response can leave out the QR link (an update does), so then show the campaign as
  // the server returns it instead; otherwise the QR code disappears after saving.
  const save = (value) => {
    setSaved(value.qrUrl ? value : null);
    if (!value.qrUrl && value._id === activeId) detail.reload();
    setActiveId(value._id);
    setMode('view');
    onSaved();
    onNotify(activeId ? 'Campaign updated' : 'Campaign created');
  };
  const form = isAdmin && (mode === 'create' || mode === 'edit');
  const ready = saved || !activeId || (!detail.loading && !detail.error && campaign);
  return <Modal width={660} onClose={close} labelledBy="campaign-title">
    {!ready ? <><ModalHeader id="campaign-title" title="Campaign" /><ListState loading={detail.loading} error={detail.error ? { message: campaignErrorMessage(detail.error) } : null} onRetry={detail.reload} />
      <button type="button" onClick={close} className={`${secondaryButton} m-[16px] self-end`}>Close</button></>
      : form ? <CampaignForm key={`${campaign?._id || 'new'}:${campaign?.updatedAt || ''}`} campaign={campaign} onSaved={save} onCancel={close} onBusy={setBusy} onMissing={onMissing} />
        : campaign ? <CampaignDetails campaign={campaign} isAdmin={isAdmin} onEdit={() => setMode('edit')} onClose={close} onDeleted={onDeleted} onMissing={onMissing} onBusy={setBusy}
          onRefresh={() => { setSaved(null); detail.reload(); }} onNotify={onNotify} />
          : <><ModalHeader id="campaign-title" title="Campaign" /><p role="alert" className="px-[16px]">The campaign could not be loaded.</p><button type="button" onClick={close} className={`${secondaryButton} m-[16px]`}>Close</button></>}
  </Modal>;
}
