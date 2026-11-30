// Thin fetch wrapper for the TaxMax API. Every success body is
// { success, message, data?, pagination? }; failures are thrown as ApiError.

export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:5002').replace(/\/+$/, '');
const TIMEOUT_MS = 15000;

const NETWORK_MESSAGE = 'We couldn’t reach the server. Check your connection and try again.';
const TIMEOUT_MESSAGE = 'The server took too long to respond. Please try again.';
const SERVER_MESSAGE = 'Something went wrong on our side. Please try again in a moment.';

export class ApiError extends Error {
  constructor(message, { status = 0, fieldErrors = [] } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    // 422 only: [{ path: 'body.identifier', message }]
    this.fieldErrors = fieldErrors;
  }
}

// Called when an authenticated request comes back 401 (expired or revoked session).
let onUnauthorized = null;
export const setUnauthorizedHandler = (handler) => {
  onUnauthorized = handler;
};

const messageFor = (status, body) => {
  if (status >= 500) return SERVER_MESSAGE;
  if (status === 429) return 'Too many requests. Please wait a moment and try again.';
  // Validation: the first field message is written for end users; the top-level one is not.
  if (status === 422 && body?.error?.length) return body.error[0].message;
  return body?.message || SERVER_MESSAGE;
};

// `sessionToken: false` marks a token that is not the signed-in session (the onboarding
// token), so its 401s are left to the caller instead of ending the session.
export async function apiRequest(path, { method = 'GET', body, token, sessionToken = true, responseType = 'json' } = {}) {
  const url = /^https?:\/\//i.test(path) ? new URL(path) : new URL(`${API_BASE_URL}${path}`);
  if (url.origin !== new URL(API_BASE_URL).origin) throw new ApiError('The server returned an invalid resource URL.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  let response;
  try {
    response = await fetch(url.href, {
      method,
      headers: {
        Accept: responseType === 'blob' ? 'image/png' : 'application/json',
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    if (responseType === 'blob' && response.ok) {
      const blob = await response.blob();
      if (blob.type.split(';')[0] !== 'image/png' || !blob.size) throw new ApiError('The QR image could not be loaded. Please try again.');
      return blob;
    }
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(err.name === 'AbortError' ? TIMEOUT_MESSAGE : NETWORK_MESSAGE);
  } finally {
    clearTimeout(timer);
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    // Non-JSON body (proxy error page, empty response); handled below.
  }

  if (!response.ok || payload?.success === false) {
    if (response.status === 401 && token && sessionToken) onUnauthorized?.();
    throw new ApiError(messageFor(response.status, payload), {
      status: response.status,
      fieldErrors: payload?.error || [],
    });
  }

  return payload ?? {};
}
