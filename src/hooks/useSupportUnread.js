import { useCallback, useEffect, useRef, useState } from 'react';
import { getSupportUnreadCount } from '../services/support';
import { onChatEvent, onChatReconnect } from '../services/chatSocket';

const REFRESH_DELAY_MS = 800;

// Team only: unread visitor messages across the shared support inbox, kept current over the socket.
export default function useSupportUnread(enabled = true) {
  const [counts, setCounts] = useState({ unreadMessages: 0, unreadConversations: 0 });
  const timer = useRef(null);

  const refresh = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      getSupportUnreadCount().then(setCounts, () => {});
    }, REFRESH_DELAY_MS);
  }, []);

  useEffect(() => {
    if (!enabled) return undefined;
    getSupportUnreadCount().then(setCounts, () => {});
    const offs = [onChatEvent('support:message', refresh), onChatEvent('support:read', refresh), onChatReconnect(refresh)];
    return () => {
      offs.forEach((off) => off());
      clearTimeout(timer.current);
    };
  }, [enabled, refresh]);

  return { ...counts, refresh };
}
