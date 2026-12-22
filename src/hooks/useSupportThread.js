import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { newClientMessageId } from '../services/chat';
import {
  isTeamSender,
  openSupport,
  listSupportMessages,
  sendSupportMessage,
  uploadSupportAttachments,
  markSupportRead,
  openSupportConversation,
  listSupportConversationMessages,
  sendSupportReply,
  uploadSupportReplyAttachments,
  markSupportConversationRead,
} from '../services/support';
import { onSupportEvent, onSupportReconnect, sendVisitorTyping } from '../services/supportSocket';
import { onChatEvent, onChatReconnect, sendSupportTyping } from '../services/chatSocket';

const PAGE = 30;
const TYPING_TTL_MS = 6000;
const READ_DELAY_MS = 600;

const byTime = (a, b) => new Date(a.createdAt) - new Date(b.createdAt) || String(a._id || '').localeCompare(String(b._id || ''));

// Same message: the server id, or the clientMessageId chosen for our optimistic copy.
const sameMessage = (a, b) => (a._id && b._id && a._id === b._id) || (a.clientMessageId && a.clientMessageId === b.clientMessageId);

function merge(list, incoming) {
  const next = [...list];
  incoming.forEach((message) => {
    const at = next.findIndex((m) => sameMessage(m, message));
    if (at === -1) next.push(message);
    else next[at] = message; // the server copy also clears "Sending…" / "Failed"
  });
  return next.sort(byTime);
}

const without = (obj, key) => {
  const next = { ...obj };
  delete next[key];
  return next;
};

const lastServerId = (messages) => [...messages].reverse().find((m) => m._id)?._id;

// Where the thread's data and live events come from, for each side.
function sourceFor(conversationId, isTeam) {
  if (isTeam) {
    return {
      open: () => openSupportConversation(conversationId, { limit: PAGE }),
      list: (params) => listSupportConversationMessages(conversationId, params),
      send: (message) => sendSupportReply(conversationId, message),
      upload: (files) => uploadSupportReplyAttachments(conversationId, files),
      markRead: () => markSupportConversationRead(conversationId),
      on: onChatEvent,
      onReconnect: onChatReconnect,
      typing: (isTyping) => sendSupportTyping(conversationId, isTyping),
    };
  }
  return {
    open: () => openSupport({ limit: PAGE }),
    list: listSupportMessages,
    send: sendSupportMessage,
    upload: uploadSupportAttachments,
    markRead: markSupportRead,
    on: onSupportEvent,
    onReconnect: onSupportReconnect,
    typing: sendVisitorTyping,
  };
}

/**
 * One support thread, kept live. Works for both sides:
 * - visitor: `conversationId` may be null (the token picks the thread); `initial` is the
 *   screen POST /support/start already returned, so it isn't fetched again.
 * - team: `viewer` is { id, type, name, isTeam: true }.
 * `onAuthError(error)` is called when the server refuses the thread (401 ended, 403 blocked).
 */
export default function useSupportThread({ conversationId = null, viewer, initial = null, onAuthError }) {
  const isTeam = Boolean(viewer.isTeam);
  const [state, setState] = useState({ status: initial ? 'ready' : 'loading', error: null });
  const [info, setInfo] = useState(initial);
  const [messages, setMessages] = useState(initial?.messages || []);
  const [hasMore, setHasMore] = useState(Boolean(initial?.hasMore));
  const [older, setOlder] = useState({ loading: false, error: null });
  const [readAt, setReadAt] = useState({ visitor: initial?.visitorReadAt ?? null, team: initial?.teamReadAt ?? null });
  const [typing, setTyping] = useState({});
  const [nonce, setNonce] = useState(0);
  const skipFirstOpen = useRef(Boolean(initial));

  const source = useMemo(() => sourceFor(conversationId, isTeam), [conversationId, isTeam]);
  const authError = useRef(onAuthError);
  useEffect(() => {
    authError.current = onAuthError;
  }, [onAuthError]);

  const messagesRef = useRef(messages);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  const readTimer = useRef(null);
  const uploaded = useRef(new Map());

  const fail = useCallback((error) => {
    if (error?.status === 401 || error?.status === 403) authError.current?.(error);
  }, []);

  const isMine = useCallback(
    (message) => (isTeam ? String(message.sender?._id) === String(viewer.id) : !isTeamSender(message.sender)),
    [isTeam, viewer.id],
  );
  const fromOtherSide = useCallback((message) => (isTeam ? !isTeamSender(message.sender) : isTeamSender(message.sender)), [isTeam]);
  // The visitor's socket only carries their own thread; the team's carries every one.
  const isThisThread = useCallback((payload) => !isTeam || String(payload?.conversationId) === String(conversationId), [isTeam, conversationId]);

  const scheduleRead = useCallback(() => {
    clearTimeout(readTimer.current);
    readTimer.current = setTimeout(() => {
      source.markRead().catch(fail);
    }, READ_DELAY_MS);
  }, [source, fail]);

  // Load (or reload) the newest page. Opening marks the thread read.
  useEffect(() => {
    if (skipFirstOpen.current) {
      skipFirstOpen.current = false;
      return undefined;
    }
    let active = true;
    setState((s) => ({ status: s.status === 'ready' ? 'ready' : 'loading', error: null }));
    source.open().then(
      (data) => {
        if (!active) return;
        setInfo(data);
        setMessages((prev) => merge(prev.filter((m) => m.pending), data.messages));
        setHasMore(data.hasMore);
        setReadAt({ visitor: data.visitorReadAt, team: data.teamReadAt });
        setState({ status: 'ready', error: null });
      },
      (error) => {
        if (!active) return;
        setState({ status: 'error', error });
        fail(error);
      },
    );
    return () => {
      active = false;
    };
  }, [source, nonce, fail]);

  useEffect(() => () => clearTimeout(readTimer.current), []);

  // Live events.
  useEffect(() => {
    const { on, onReconnect, list } = source;
    const offs = [
      on('support:message', (payload) => {
        if (!isThisThread(payload)) return;
        setMessages((l) => merge(l, [payload.message]));
        setTyping((t) => without(t, String(payload.message.sender?._id ?? 'team')));
        if (fromOtherSide(payload.message)) scheduleRead();
      }),
      on('support:read', (payload) => {
        if (!isThisThread(payload)) return;
        setReadAt((r) => ({ ...r, [payload.side]: payload.at }));
      }),
      on('support:typing', (payload) => {
        if (!isThisThread(payload)) return;
        const id = String(payload.sender?._id ?? 'team');
        if (isTeam ? id === String(viewer.id) : !isTeamSender(payload.sender)) return;
        setTyping((t) => (payload.isTyping ? { ...t, [id]: { name: payload.sender?.name || 'Visitor', until: Date.now() + TYPING_TTL_MS } } : without(t, id)));
      }),
      on('support:status', (payload) => {
        if (!isThisThread(payload)) return;
        setInfo((i) => (i ? { ...i, status: payload.status, ...(payload.isBlocked !== undefined && { isBlocked: payload.isBlocked }) } : i));
      }),
      onReconnect(() => {
        const after = lastServerId(messagesRef.current);
        if (!after) return setNonce((n) => n + 1);
        list({ after, limit: 100 }).then(
          (res) => {
            setMessages((l) => merge(l, res.data));
            if (res.pagination?.hasMore) setNonce((n) => n + 1);
            if (res.data.some(fromOtherSide)) scheduleRead();
          },
          fail,
        );
      }),
    ];
    return () => offs.forEach((off) => off());
  }, [source, isTeam, isThisThread, fromOtherSide, scheduleRead, viewer.id, fail]);

  // Typing indicators expire if the "stopped" event never comes.
  useEffect(() => {
    if (!Object.keys(typing).length) return undefined;
    const timer = setTimeout(() => setTyping((t) => Object.fromEntries(Object.entries(t).filter(([, v]) => v.until > Date.now()))), 1000);
    return () => clearTimeout(timer);
  }, [typing]);

  const loadOlder = useCallback(async () => {
    const before = messagesRef.current.find((m) => m._id)?._id;
    if (!before) return;
    setOlder({ loading: true, error: null });
    try {
      const res = await source.list({ before, limit: PAGE });
      setMessages((l) => merge(l, res.data));
      setHasMore(res.pagination.hasMore);
      setOlder({ loading: false, error: null });
    } catch (error) {
      setOlder({ loading: false, error });
      fail(error);
    }
  }, [source, fail]);

  const deliver = useCallback(
    async (pending) => {
      const { clientMessageId, body, localFiles = [] } = pending;
      setMessages((l) => merge(l, [{ ...pending, pending: 'sending', error: null }]));
      try {
        let attachments = uploaded.current.get(clientMessageId);
        if (!attachments && localFiles.length) {
          attachments = await source.upload(localFiles);
          uploaded.current.set(clientMessageId, attachments);
        }
        const saved = await source.send({ clientMessageId, body, attachments: attachments || [] });
        uploaded.current.delete(clientMessageId);
        setMessages((l) => merge(l, [saved]));
      } catch (error) {
        setMessages((l) => l.map((m) => (m.clientMessageId === clientMessageId && !m._id ? { ...m, pending: 'failed', error: error.message } : m)));
        fail(error);
      }
    },
    [source, fail],
  );

  const send = useCallback(
    (body, files = []) => {
      source.typing(false);
      return deliver({
        _id: null,
        clientMessageId: newClientMessageId(),
        sender: isTeam ? { _id: viewer.id, type: viewer.type, name: viewer.name } : { _id: null, type: 'visitor', name: null },
        body: body || null,
        attachments: files.map((file) => ({ fileName: file.name, contentType: file.type, size: file.size, url: null })),
        localFiles: files,
        createdAt: new Date().toISOString(),
      });
    },
    [source, deliver, isTeam, viewer.id, viewer.type, viewer.name],
  );

  const retry = useCallback((message) => deliver(message), [deliver]);

  const discard = useCallback((message) => {
    uploaded.current.delete(message.clientMessageId);
    setMessages((l) => l.filter((m) => !(m.clientMessageId === message.clientMessageId && !m._id)));
  }, []);

  const isSeen = useCallback(
    (message) => {
      const at = isTeam ? readAt.visitor : readAt.team;
      return Boolean(at && message.createdAt && new Date(at) >= new Date(message.createdAt));
    },
    [readAt, isTeam],
  );

  return {
    status: state.status,
    error: state.error,
    reload: () => setNonce((n) => n + 1),
    info,
    setInfo,
    messages,
    hasMore,
    older,
    loadOlder,
    send,
    retry,
    discard,
    isMine,
    isSeen,
    isTeamMessage: (message) => isTeamSender(message.sender),
    typingNames: Object.values(typing).map((t) => t.name).filter(Boolean),
    setTyping: (isTyping) => source.typing(isTyping),
  };
}
