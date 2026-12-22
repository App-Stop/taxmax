// Support chat (/support). Anyone on the website can talk to the team, signed in or not.
// Visitors hold a support token from POST /support/start (kept in localStorage); every
// team member sees every thread in a shared inbox. Visitors only ever see the team as
// "TaxMax Representative". Live events: services/supportSocket.js (visitor) and
// services/chatSocket.js (team, whose socket also receives support events).

import { apiRequest } from './api';
import { decodeToken, getAccountType, getStoredToken, getTokenType } from './auth';
import { postToStorage, uploadRequest } from './chat';

export const MAX_VISITOR_ATTACHMENTS = 3;
export const MAX_TEAM_ATTACHMENTS = 5;
export const TEAM_DISPLAY_NAME = 'TaxMax Representative';
const OUTSIDE_TYPES = ['visitor', 'customer'];

// Visitor messages come from a "visitor" or a signed-in "customer"; everything else is the team.
export const isTeamSender = (sender) => !OUTSIDE_TYPES.includes(sender?.type);

const query = (params) => {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '' && value !== false) search.set(key, value);
  });
  const text = search.toString();
  return text ? `?${text}` : '';
};

// --- Visitor token ---------------------------------------------------------

const SUPPORT_TOKEN_KEY = 'taxmax_support_token';

export const clearSupportToken = () => localStorage.removeItem(SUPPORT_TOKEN_KEY);

// The signed-in customer's session token and id, or null.
export function customerSession() {
  const token = getStoredToken();
  if (getAccountType(token) !== 'customer') return null;
  return { token, id: decodeToken(token)?.sub || null };
}

// The stored support token when it belongs to whoever is on the site now: an anonymous
// thread for a signed-out visitor, the customer's own thread for a signed-in customer.
export function getSupportToken() {
  const token = localStorage.getItem(SUPPORT_TOKEN_KEY);
  if (getTokenType(token) !== 'support') {
    if (token) clearSupportToken();
    return null;
  }
  const linkedTo = decodeToken(token)?.cid || null;
  const customer = customerSession();
  if (linkedTo && (!customer || customer.id !== linkedTo)) {
    // A signed-in customer's thread, after they signed out (the server has revoked it).
    clearSupportToken();
    return null;
  }
  if (!linkedTo && customer) return null; // signed in now: their own thread takes over
  return token;
}

// The visitor's 401s mean the chat ended, not that a signed-in session did.
const visitor = (path, { method, body } = {}) =>
  apiRequest(`/support/me${path}`, { method, body, token: getSupportToken(), sessionToken: false });

// Starts a thread (or resumes the stored one). A signed-in customer's session token links the
// thread to their account. `first` ({ clientMessageId, body }) sends the first message in the
// same call. Returns the widget screen and stores the token.
export async function startSupport({ name, email, clientMessageId, body } = {}) {
  const customer = customerSession();
  const token = customer?.token || getSupportToken() || undefined;
  const { data } = await apiRequest('/support/start', {
    method: 'POST',
    token,
    sessionToken: Boolean(customer),
    body: {
      ...(name ? { name } : {}),
      ...(email ? { email } : {}),
      pageUrl: window.location.href.slice(0, 500),
      ...(body ? { clientMessageId, body } : {}),
    },
  });
  localStorage.setItem(SUPPORT_TOKEN_KEY, data.token);
  return data.conversation;
}

// { _id, status, team, visitor: { name, email }, visitorReadAt, teamReadAt, messages, hasMore }. Marks read.
export const openSupport = async ({ limit } = {}) => (await visitor(query({ limit }))).data;

export const listSupportMessages = ({ before, after, limit }) => visitor(`/messages${query({ before, after, limit })}`);

export const sendSupportMessage = async ({ clientMessageId, body, attachments }) =>
  (await visitor('/messages', { method: 'POST', body: { clientMessageId, body: body || undefined, attachments } })).data;

export async function uploadSupportAttachments(files) {
  const { data } = await visitor('/attachments/upload-urls', { method: 'POST', body: uploadRequest(files) });
  return postToStorage(data.files, files);
}

export const markSupportRead = () => visitor('/read', { method: 'POST' });

// { name, email }: "" clears a value. 409 for a thread linked to a customer account.
export const updateSupportDetails = async (details) => (await visitor('', { method: 'PATCH', body: details })).data;

// --- Team ------------------------------------------------------------------

const team = (path, { method, body } = {}) => apiRequest(path, { method, body, token: getStoredToken() });
const teamThread = (id) => `/support/conversations/${encodeURIComponent(id)}`;

// Shared inbox. { data: Summary[], pagination: { page, limit, hasMore } }
// Summary: { _id, status, isBlocked, visitor: { name, email, customer }, lastMessage, lastMessageAt, unreadCount }
export const listSupportConversations = ({ status, unread, page, limit }) =>
  team(`/support/conversations${query({ status, unread: unread ? 'true' : undefined, page, limit })}`);

// { unreadMessages, unreadConversations }
export const getSupportUnreadCount = async () => (await team('/support/unread-count')).data;

// { _id, status, isBlocked, visitor, context: { pageUrl, userAgent }, visitorReadAt, teamReadAt, messages, hasMore }
export const openSupportConversation = async (id, { limit } = {}) => (await team(`${teamThread(id)}${query({ limit })}`)).data;

export const listSupportConversationMessages = (id, { before, after, limit }) =>
  team(`${teamThread(id)}/messages${query({ before, after, limit })}`);

export const sendSupportReply = async (id, { clientMessageId, body, attachments }) =>
  (await team(`${teamThread(id)}/messages`, { method: 'POST', body: { clientMessageId, body: body || undefined, attachments } })).data;

export async function uploadSupportReplyAttachments(id, files) {
  const { data } = await team(`${teamThread(id)}/attachments/upload-urls`, { method: 'POST', body: uploadRequest(files) });
  return postToStorage(data.files, files);
}

export const markSupportConversationRead = (id) => team(`${teamThread(id)}/read`, { method: 'POST' });

// { status: 'open' | 'closed' } and/or { isBlocked } (admin only). Returns { conversationId, status, isBlocked }.
export const updateSupportConversation = async (id, changes) => (await team(teamThread(id), { method: 'PATCH', body: changes })).data;
