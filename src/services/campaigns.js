import { apiRequest, API_BASE_URL, ApiError } from './api';
import { getStoredToken } from './auth';

const endpoint = (id) => `/campaigns/${encodeURIComponent(id)}`;
const request = (path, options) => apiRequest(path, { ...options, token: getStoredToken() });

export function listCampaigns({ search = '', page = 1, limit = 20 } = {}) {
  const params = new URLSearchParams({ page, limit });
  const term = search?.trim();
  if (term) params.set('search', term);
  return request(`/campaigns?${params}`);
}
export const getCampaign = async (id) => (await request(endpoint(id))).data;
export const createCampaign = async (body) => (await request('/campaigns', { method: 'POST', body })).data;
export const updateCampaign = async (id, body) => (await request(endpoint(id), { method: 'PATCH', body })).data;
export const deleteCampaign = (id) => request(endpoint(id), { method: 'DELETE' });

export function campaignErrorMessage(error) {
  if (error.status === 409) return 'This link is already in use. Try another title or a custom link.';
  if (error.status === 403) return 'You do not have permission to change campaigns. Only admins can do this.';
  if (error.status === 404) return 'This campaign was deleted or could not be found.';
  return error.message || 'The campaign could not be loaded. Please try again.';
}

export const suggestedSlug = (title) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80).replace(/-$/, '');
export const expiryDay = (value) => value?.slice(0, 10) || '';
export const expiryUtc = (day) => `${day}T23:59:59.000Z`;

export function campaignPayload({ title, slug, expiresAt }, original, now = Date.now()) {
  const values = { title: title.trim(), slug: slug.trim(), expiresAt };
  const errors = {};
  if (values.title.length < 2 || values.title.length > 120) errors.title = 'Use a title between 2 and 120 characters.';
  const slugChanged = !original || values.slug !== original.slug;
  if (values.slug && slugChanged && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(values.slug)) errors.slug = 'Use lowercase letters, numbers and single hyphens.';
  if (values.slug && (values.slug.length < 2 || values.slug.length > 80)) errors.slug = 'Use a link between 2 and 80 characters.';
  if (!original && !values.slug && suggestedSlug(values.title).length < 2) errors.slug = 'Enter a custom link with at least two letters or numbers.';
  if (original && !values.slug) errors.slug = 'The campaign link cannot be empty.';
  const dateChanged = !original || expiresAt !== expiryDay(original.expiresAt);
  const iso = expiryUtc(expiresAt);
  if (dateChanged && (!/^\d{4}-\d{2}-\d{2}$/.test(expiresAt) || !Number.isFinite(Date.parse(iso)) || expiryDay(new Date(iso).toISOString()) !== expiresAt || Date.parse(iso) <= now)) {
    errors.expiresAt = 'Choose an expiration date in the future (end of day, UTC).';
  }
  const body = {};
  if (!original || values.title !== original.title) body.title = values.title;
  if (dateChanged) body.expiresAt = iso;
  if (values.slug && slugChanged) body.slug = values.slug;
  return { body, errors };
}

export async function copyCampaignLink(url) {
  try {
    if (!url) return false;
    await navigator.clipboard.writeText(url);
    return true;
  } catch { return false; }
}

export async function fetchCampaignQr(campaign, disposition = 'inline') {
  if (!campaign.qrUrl) throw new ApiError('This campaign has no QR image. Refresh the campaign and try again.');
  const url = new URL(campaign.qrUrl, `${API_BASE_URL}/`);
  url.searchParams.set('disposition', disposition);
  return request(url.href, { responseType: 'blob' });
}

export async function downloadCampaignQr(campaign) {
  const blob = await fetchCampaignQr(campaign, 'attachment');
  const href = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = `campaign-${campaign.slug}-qr.png`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

// Text nodes keep campaign titles and URLs out of executable HTML.
export async function printCampaignQr(campaign) {
  const blob = await fetchCampaignQr(campaign);
  const src = URL.createObjectURL(blob);
  const frame = document.createElement('iframe');
  frame.title = 'Print campaign QR code';
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
  document.body.append(frame);
  let timer;
  const cleanup = () => { clearTimeout(timer); frame.remove(); URL.revokeObjectURL(src); };
  try {
    const doc = frame.contentDocument;
    doc.open();
    doc.write('<!doctype html><html><head><title>Campaign QR code</title></head><body style="margin:0;display:flex;flex-direction:column;align-items:center;font-family:sans-serif;text-align:center;overflow-wrap:anywhere"></body></html>');
    doc.close();
    const image = doc.createElement('img');
    image.alt = `QR code for ${campaign.title}`;
    image.style.cssText = 'width:3in;height:3in;margin-top:1in';
    const title = doc.createElement('p');
    title.textContent = campaign.title;
    const caption = doc.createElement('p');
    caption.textContent = campaign.url;
    doc.body.append(image, title, caption);
    await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('The QR image took too long to load. Please try again.')), 15000);
      image.onload = resolve;
      image.onerror = () => reject(new Error('The QR image could not be printed. Please try again.'));
      image.src = src;
    });
    clearTimeout(timer);
    frame.contentWindow.onafterprint = cleanup;
    timer = setTimeout(cleanup, 300000);
    frame.contentWindow.focus();
    frame.contentWindow.print();
  } catch (error) {
    cleanup();
    throw error;
  }
}
