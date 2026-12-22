// The visitor's live connection for support chat, opened with the support token. It only
// receives events for the visitor's own thread (support:message, support:read,
// support:typing, support:status) and sends support:typing. The team receives support
// events on its normal chat connection (services/chatSocket.js).

import { io } from 'socket.io-client';
import { API_BASE_URL } from './api';
import { getSupportToken } from './support';

let socket = null;
let socketToken = null;
const reconnectListeners = new Set();
const endListeners = new Set();

function connect() {
  const token = getSupportToken();
  if (!token) return null;
  if (socket && socketToken === token) return socket;

  socket?.disconnect();
  socketToken = token;
  let connectedBefore = false;
  socket = io(API_BASE_URL, { auth: { token }, transports: ['websocket', 'polling'] });

  socket.on('connect', () => {
    if (connectedBefore) reconnectListeners.forEach((listener) => listener());
    connectedBefore = true;
  });
  // The server ends the connection when the chat is blocked or the token is revoked.
  socket.on('disconnect', (reason) => {
    if (reason === 'io server disconnect') endListeners.forEach((listener) => listener());
  });
  socket.on('connect_error', (err) => {
    if (/unauthori[sz]ed|no longer available|ended/i.test(err.message)) {
      socket?.disconnect();
      endListeners.forEach((listener) => listener());
    }
  });
  return socket;
}

export function onSupportEvent(event, handler) {
  const s = connect();
  if (!s) return () => {};
  s.on(event, handler);
  return () => s.off(event, handler);
}

export function onSupportReconnect(listener) {
  connect();
  reconnectListeners.add(listener);
  return () => reconnectListeners.delete(listener);
}

// Called when the server closes the connection for good (chat blocked or ended).
export function onSupportEnded(listener) {
  endListeners.add(listener);
  return () => endListeners.delete(listener);
}

export function sendVisitorTyping(isTyping) {
  if (socket?.connected) socket.emit('support:typing', { isTyping });
}

// After the token changes or is dropped.
export function disconnectSupport() {
  socket?.disconnect();
  socket = null;
  socketToken = null;
}
