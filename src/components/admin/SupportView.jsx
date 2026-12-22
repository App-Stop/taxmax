import { useCallback, useEffect, useRef, useState } from 'react';
import { Avatar, PageHeader, ListState, SearchField } from './ui';
import { relativeTime } from './adminApiMappers';
import ChatMessages from '../chat/ChatMessages';
import ChatComposer from '../chat/ChatComposer';
import useSupportThread from '../../hooks/useSupportThread';
import { onChatEvent, onChatReconnect, onChatStatus } from '../../services/chatSocket';
import {
  MAX_TEAM_ATTACHMENTS,
  isTeamSender,
  listSupportConversations,
  updateSupportConversation,
} from '../../services/support';

const PAGE_LIMIT = 30;
const FILTERS = [
  { id: 'open', label: 'Open', status: 'open' },
  { id: 'unread', label: 'Unread', status: 'all', unread: true },
  { id: 'closed', label: 'Closed', status: 'closed' },
  { id: 'all', label: 'All', status: 'all' },
];

const nameOf = (visitor) => visitor?.customer?.fullName || visitor?.name || 'Website visitor';

function previewOf(last) {
  if (!last) return 'No messages yet';
  const text = last.preview || (last.attachmentCount ? `${last.attachmentCount} attachment${last.attachmentCount > 1 ? 's' : ''}` : '');
  return ['visitor', 'customer'].includes(last.senderType) ? text : `${last.senderName || 'Team'}: ${text}`;
}

const pill = (tone) =>
  `shrink-0 text-[10px] font-bold uppercase tracking-[0.3px] rounded-[100px] px-[6px] py-[2px] ${tone}`;

function ConversationRow({ conversation, active, onSelect }) {
  const unread = conversation.unreadCount > 0 && !active;
  const muted = unread ? 'text-[#111]' : 'text-[#6a6a6a]';
  const name = nameOf(conversation.visitor);
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={active ? 'true' : undefined}
      className={`border-[#e8e8e8] border-b flex gap-[6px] items-center px-[14px] py-[16px] w-full text-left cursor-pointer transition-colors ${active ? 'bg-[rgba(0,148,197,0.1)]' : 'hover:bg-[#fafafa]'}`}
    >
      <Avatar name={name} size={40} />
      <span className="flex flex-[1_0_0] flex-col gap-[4px] min-w-px leading-[normal] whitespace-nowrap">
        <span className="flex gap-[8px] items-center justify-between w-full">
          <span className="flex gap-[6px] items-center min-w-0">
            <span className={`overflow-hidden text-ellipsis text-[14px] text-[#111] ${active || unread ? 'font-semibold' : 'font-medium'}`}>{name}</span>
            {conversation.visitor?.customer && <span className={pill('bg-[rgba(0,148,197,0.1)] text-[#0094c5]')}>Client</span>}
            {conversation.isBlocked && <span className={pill('bg-[#ffecec] text-[#ea0101]')}>Blocked</span>}
          </span>
          <span className={`shrink-0 text-[12px] ${muted}`}>{conversation.lastMessageAt ? relativeTime(conversation.lastMessageAt) : ''}</span>
        </span>
        <span className="flex gap-[8px] items-center justify-between w-full">
          <span className={`overflow-hidden text-ellipsis text-[12px] ${muted}`}>{previewOf(conversation.lastMessage)}</span>
          {unread && (
            <span className="bg-[#0094c5] text-white text-[10px] font-bold rounded-[100px] min-w-[18px] h-[18px] px-[5px] flex items-center justify-center shrink-0">
              {conversation.unreadCount > 99 ? '99+' : conversation.unreadCount}
            </span>
          )}
        </span>
      </span>
    </button>
  );
}

const actionButton =
  'bg-[#f5f5f5] hover:bg-[#ececec] rounded-[100px] px-[14px] py-[8px] text-[13px] font-semibold text-[#111] cursor-pointer disabled:opacity-50 disabled:cursor-default';

function SupportPanel({ conversationId, viewer, isAdmin, onOpenClient, onChanged, onNotify }) {
  const thread = useSupportThread({ conversationId, viewer });
  const [busy, setBusy] = useState(false);
  const { info, setInfo, status } = thread;
  const name = nameOf(info?.visitor);

  useEffect(() => {
    if (status === 'ready') onChanged(conversationId, { unreadCount: 0 });
  }, [status, conversationId, onChanged]);

  const update = async (changes, done) => {
    setBusy(true);
    try {
      const data = await updateSupportConversation(conversationId, changes);
      setInfo((i) => ({ ...i, status: data.status, isBlocked: data.isBlocked }));
      onChanged(conversationId, { status: data.status, isBlocked: data.isBlocked });
      onNotify(done);
    } catch (err) {
      onNotify(err.message);
    } finally {
      setBusy(false);
    }
  };

  const context = info?.context;

  return (
    <div className="bg-white flex flex-[1_0_0] flex-col min-h-[520px] lg:min-h-0 min-w-px rounded-[20px] self-stretch">
      <div className="border-[#e8e8e8] border-b flex flex-wrap gap-[10px] items-center justify-between p-[16px] shrink-0 w-full">
        <div className="flex gap-[14px] items-center min-w-0">
          <Avatar name={name} size={42} />
          <div className="flex flex-col gap-[4px] min-w-0 leading-[normal]">
            <p className="font-semibold text-[16px] text-[#111] truncate">{name}</p>
            <p className="text-[12px] text-[#6a6a6a] truncate">
              {info ? info.visitor?.email || 'No email given' : ' '}
              {context?.pageUrl ? ` · from ${context.pageUrl.replace(/^https?:\/\//, '')}` : ''}
            </p>
          </div>
        </div>
        {info && (
          <div className="flex flex-wrap gap-[8px] items-center">
            {info.visitor?.customer && (
              <button type="button" className={actionButton} onClick={() => onOpenClient({ id: info.visitor.customer._id, name: info.visitor.customer.fullName })}>
                View client
              </button>
            )}
            {info.status === 'open' ? (
              <button type="button" disabled={busy || info.isBlocked} className={actionButton} onClick={() => update({ status: 'closed' }, 'Support chat closed')}>
                Close chat
              </button>
            ) : (
              <button type="button" disabled={busy || info.isBlocked} className={actionButton} onClick={() => update({ status: 'open' }, 'Support chat reopened')}>
                Reopen
              </button>
            )}
            {isAdmin && (
              <button
                type="button"
                disabled={busy}
                className={`${actionButton} ${info.isBlocked ? '' : 'text-[#ea0101]'}`}
                onClick={() => update({ isBlocked: !info.isBlocked }, info.isBlocked ? 'Visitor unblocked' : 'Visitor blocked')}
              >
                {info.isBlocked ? 'Unblock' : 'Block visitor'}
              </button>
            )}
          </div>
        )}
      </div>

      {thread.status === 'error' ? (
        <ListState className="flex-1 w-full" error={thread.error} onRetry={thread.reload} />
      ) : thread.status === 'loading' && !thread.messages.length ? (
        <ListState className="flex-1 w-full" loading />
      ) : (
        <ChatMessages thread={thread} viewerIsTeam className="flex-1 min-h-0 w-full" innerClassName="pt-[30px] pb-[10px]" emptyText="No messages yet." />
      )}

      <ChatComposer
        variant="admin"
        onSend={thread.send}
        onTyping={thread.setTyping}
        maxAttachments={MAX_TEAM_ATTACHMENTS}
        placeholder="Reply as TaxMax Representative..."
        blockedReason={
          thread.status === 'error' ? 'This conversation could not be loaded.' : info?.isBlocked ? 'This visitor is blocked. Unblock them to reply.' : null
        }
      />
    </div>
  );
}

// Support (website chat). A shared inbox: every team member sees every thread and anyone
// can reply. Visitors see every reply as "TaxMax Representative".
export default function SupportView({ viewer, isAdmin, onOpenClient, onNotify }) {
  const [filter, setFilter] = useState('open');
  const [query, setQuery] = useState('');
  const [activeId, setActiveId] = useState(null);
  const [list, setList] = useState({ rows: [], page: 1, hasMore: false, loading: true, error: null, loadingMore: false });
  const [live, setLive] = useState(true);
  const reloadTimer = useRef(null);

  const load = useCallback(
    async (page) => {
      const f = FILTERS.find((x) => x.id === filter);
      setList((l) => ({ ...l, ...(page === 1 ? { loading: true } : { loadingMore: true }), error: null }));
      try {
        const res = await listSupportConversations({ status: f.status, unread: f.unread, page, limit: PAGE_LIMIT });
        setList((l) => ({
          rows: page === 1 ? res.data : [...l.rows, ...res.data.filter((r) => !l.rows.some((x) => x._id === r._id))],
          page,
          hasMore: res.pagination.hasMore,
          loading: false,
          loadingMore: false,
          error: null,
        }));
      } catch (error) {
        setList((l) => ({ ...l, loading: false, loadingMore: false, error }));
      }
    },
    [filter],
  );

  useEffect(() => {
    load(1);
  }, [load]);

  const currentId = activeId || list.rows[0]?._id || null;

  // Keep the inbox current: move the row a message belongs to to the top, or reload for a new thread.
  useEffect(() => {
    const reloadSoon = () => {
      clearTimeout(reloadTimer.current);
      reloadTimer.current = setTimeout(() => load(1), 500);
    };
    const offs = [
      onChatEvent('support:message', ({ conversationId, message }) => {
        setList((l) => {
          const row = l.rows.find((r) => String(r._id) === String(conversationId));
          if (!row) {
            reloadSoon();
            return l;
          }
          const fromVisitor = !isTeamSender(message.sender);
          const updated = {
            ...row,
            status: 'open',
            lastMessage: {
              _id: message._id,
              senderType: message.sender?.type,
              senderName: message.sender?.name,
              preview: message.body,
              attachmentCount: message.attachments?.length || 0,
              at: message.createdAt,
            },
            lastMessageAt: message.createdAt,
            unreadCount: fromVisitor && String(conversationId) !== String(currentId) ? row.unreadCount + 1 : row.unreadCount,
          };
          return { ...l, rows: [updated, ...l.rows.filter((r) => r !== row)] };
        });
      }),
      onChatEvent('support:status', ({ conversationId, status, isBlocked }) =>
        setList((l) => ({
          ...l,
          rows: l.rows.map((r) => (String(r._id) === String(conversationId) ? { ...r, status, ...(isBlocked !== undefined && { isBlocked }) } : r)),
        })),
      ),
      onChatReconnect(reloadSoon),
      onChatStatus(setLive),
    ];
    return () => {
      offs.forEach((off) => off());
      clearTimeout(reloadTimer.current);
    };
  }, [load, currentId]);

  const patchRow = useCallback(
    (id, changes) => setList((l) => ({ ...l, rows: l.rows.map((r) => (String(r._id) === String(id) ? { ...r, ...changes } : r)) })),
    [],
  );

  // No search endpoint: filters the loaded threads by name or email.
  const q = query.trim().toLowerCase();
  const rows = q
    ? list.rows.filter((r) => `${nameOf(r.visitor)} ${r.visitor?.email || ''}`.toLowerCase().includes(q))
    : list.rows;

  return (
    <div className="flex flex-col gap-[20px] items-start w-full lg:flex-1 lg:min-h-0">
      <PageHeader
        title="Support"
        subtitle="Website chat with visitors and clients. Replies show as TaxMax Representative."
        action={!live && <span className="text-[12px] font-medium text-[#e86907] bg-[#fff1e6] px-[10px] py-[6px] rounded-[100px]">Reconnecting… new messages may be delayed</span>}
      />

      <div className="flex flex-col lg:flex-row gap-[10px] items-stretch w-full lg:flex-1 lg:min-h-[560px]">
        <div className="bg-white flex flex-col gap-[10px] max-h-[420px] lg:max-h-none py-[16px] rounded-[20px] shrink-0 lg:w-[349px]">
          <div className="flex flex-col gap-[10px] px-[16px] w-full">
            <div role="tablist" aria-label="Filter support chats" className="bg-[#e8e8e8] flex p-[2px] rounded-[30px] self-start">
              {FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  role="tab"
                  aria-selected={filter === f.id}
                  onClick={() => {
                    setFilter(f.id);
                    setActiveId(null);
                  }}
                  className={`px-[12px] py-[4px] rounded-[20px] text-[12px] cursor-pointer ${filter === f.id ? 'bg-white font-semibold' : 'font-normal'}`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <SearchField value={query} onChange={setQuery} placeholder="Search name or email..." className="w-full" />
          </div>
          <div className="flex flex-col min-h-0 overflow-y-auto w-full [scrollbar-width:thin]">
            {rows.map((c) => (
              <ConversationRow key={c._id} conversation={c} active={String(c._id) === String(currentId)} onSelect={() => setActiveId(c._id)} />
            ))}
            {(list.error || list.loading || rows.length === 0) && (
              <ListState
                className="py-[20px] w-full"
                loading={list.loading}
                error={list.error}
                onRetry={() => load(1)}
                empty={query ? 'No loaded chats match.' : filter === 'unread' ? 'No unread support chats.' : 'No support chats yet.'}
              />
            )}
            {list.hasMore && !list.error && (
              <button type="button" onClick={() => load(list.page + 1)} disabled={list.loadingMore} className="mx-auto my-[10px] text-[13px] font-semibold text-[#0094c5] cursor-pointer hover:underline disabled:opacity-60">
                {list.loadingMore ? 'Loading…' : 'Load more'}
              </button>
            )}
          </div>
        </div>

        {currentId ? (
          <SupportPanel key={currentId} conversationId={currentId} viewer={viewer} isAdmin={isAdmin} onOpenClient={onOpenClient} onChanged={patchRow} onNotify={onNotify} />
        ) : (
          !list.loading && (
            <div className="bg-white flex flex-[1_0_0] items-center justify-center rounded-[20px] min-h-[300px] text-[14px] text-[#6a6a6a]">
              Website chats will appear here.
            </div>
          )
        )}
      </div>
    </div>
  );
}
