import { useCallback, useEffect, useRef, useState } from 'react';
import ChatMessages from '../chat/ChatMessages';
import ChatComposer from '../chat/ChatComposer';
import useSupportThread from '../../hooks/useSupportThread';
import { isValidEmail, decodeToken } from '../../services/auth';
import { newClientMessageId } from '../../services/chat';
import {
  MAX_VISITOR_ATTACHMENTS,
  TEAM_DISPLAY_NAME,
  clearSupportToken,
  customerSession,
  getSupportToken,
  isTeamSender,
  startSupport,
  updateSupportDetails,
} from '../../services/support';
import { disconnectSupport, onSupportEnded, onSupportEvent } from '../../services/supportSocket';

const VISITOR = { isTeam: false };
const PRIVACY_NOTE = 'Please don’t share your SSN or tax documents here. Sign in and use your secure dashboard for those.';
const inputClass =
  'w-full bg-white border border-[#dcdcdc] focus:border-[#0094c5] outline-none rounded-[10px] px-[12px] py-[10px] text-[14px] text-[#111] placeholder:text-[#848484]';

function Header({ onClose }) {
  return (
    <div className="flex items-center justify-between gap-[12px] bg-[#07152a] px-[18px] py-[16px] shrink-0">
      <div className="flex items-center gap-[12px] min-w-0">
        <span className="flex items-center justify-center shrink-0 size-[40px] rounded-full bg-[#0094c5]">
          <img alt="" src="/figma/admin/chat-white.svg" className="block size-[22px]" />
        </span>
        <div className="min-w-0">
          <p className="font-bold text-[16px] leading-[normal] text-white">TaxMax Support</p>
          <p className="text-[12px] leading-[normal] text-[#b8c4d6] mt-[2px]">Questions before you sign up? Ask us here.</p>
        </div>
      </div>
      <button
        type="button"
        onClick={onClose}
        aria-label="Close support chat"
        className="shrink-0 size-[32px] rounded-full flex items-center justify-center text-white text-[22px] leading-none hover:bg-white/10 cursor-pointer"
      >
        ×
      </button>
    </div>
  );
}

// Before the first message: optional name and email, then the message itself.
function Intro({ signedIn, notice, onStarted, onUnavailable }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const send = async (text, files) => {
    if (busy) return setDraft(text);
    const cleanEmail = email.trim();
    if (cleanEmail && !isValidEmail(cleanEmail)) {
      setDraft(text);
      return setError('Please enter a valid email, or leave it blank.');
    }
    setBusy(true);
    setError('');
    try {
      // Attachments need the thread's token first, so a message with files is sent once the thread exists.
      const conversation = await startSupport({
        name: signedIn ? undefined : name.trim(),
        email: signedIn ? undefined : cleanEmail,
        ...(text && !files.length ? { clientMessageId: newClientMessageId(), body: text } : {}),
      });
      onStarted(conversation, files.length ? { body: text, files } : null);
    } catch (err) {
      setDraft(text);
      if (err.status === 403) onUnavailable(err.message);
      else setError(err.message);
      setBusy(false);
    }
  };

  return (
    <>
      <div className="flex-1 min-h-0 overflow-y-auto px-[18px] py-[18px] flex flex-col gap-[14px]">
        <div className="bg-[#f5f5f5] rounded-[16px] px-[14px] py-[12px]">
          <p className="font-semibold text-[14px] text-[#111]">Hi there</p>
          <p className="text-[14px] leading-[21px] text-[#444] mt-[4px]">
            Send us a message and a {TEAM_DISPLAY_NAME} will reply here. No account needed.
          </p>
        </div>
        {notice && <p role="status" className="text-[13px] text-[#444] bg-[#fff8e6] border border-[#fde7b0] rounded-[12px] px-[12px] py-[8px]">{notice}</p>}
        {signedIn ? (
          <p className="text-[13px] text-[#6a6a6a]">You’re signed in, so the team will see which account you’re writing from.</p>
        ) : (
          <div className="flex flex-col gap-[8px]">
            <p className="text-[13px] text-[#6a6a6a]">Optional: leave your email and we’ll let you know when we reply.</p>
            <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} placeholder="Your name" aria-label="Your name" autoComplete="name" />
            <input className={inputClass} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email address" aria-label="Email address" autoComplete="email" />
          </div>
        )}
        <p className="text-[12px] text-[#848484]">{PRIVACY_NOTE}</p>
        {error && <p role="alert" className="text-[13px] text-[#ea0101]">{error}</p>}
      </div>
      <ChatComposer
        variant="widget"
        draft={draft}
        onDraftChange={setDraft}
        onSend={send}
        maxAttachments={MAX_VISITOR_ATTACHMENTS}
        placeholder={busy ? 'Starting chat…' : 'Write your message...'}
      />
    </>
  );
}

// "Email me when you reply", for an anonymous thread with no email yet.
function DetailsForm({ onSaved }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-[12px] font-semibold text-[#0094c5] hover:underline cursor-pointer">
        Get an email when we reply
      </button>
    );
  }

  const save = async (e) => {
    e.preventDefault();
    if (!isValidEmail(email)) return setError('Please enter a valid email.');
    setBusy(true);
    setError('');
    try {
      onSaved(await updateSupportDetails({ email: email.trim(), ...(name.trim() ? { name: name.trim() } : {}) }));
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} className="flex flex-col gap-[6px] w-full">
      <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} placeholder="Your name (optional)" aria-label="Your name" autoComplete="name" />
      <div className="flex gap-[6px]">
        <input className={inputClass} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email address" aria-label="Email address" autoComplete="email" required />
        <button type="submit" disabled={busy} className="shrink-0 bg-[#0094c5] hover:bg-[#0082ad] text-white font-semibold text-[13px] rounded-[10px] px-[14px] cursor-pointer disabled:opacity-60">
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
      {error && <p role="alert" className="text-[12px] text-[#ea0101]">{error}</p>}
    </form>
  );
}

function Thread({ initial, firstSend, linked, onAuthError }) {
  const thread = useSupportThread({ viewer: VISITOR, initial, onAuthError });
  const sentFirst = useRef(false);
  const { send, info, setInfo } = thread;

  useEffect(() => {
    if (firstSend && !sentFirst.current) {
      sentFirst.current = true;
      send(firstSend.body, firstSend.files);
    }
  }, [firstSend, send]);

  const hasEmail = Boolean(info?.visitor?.email);

  return (
    <>
      {thread.status === 'error' && thread.error?.status !== 401 && thread.error?.status !== 403 ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-[10px] p-[20px] text-center">
          <p className="text-[14px] text-[#444]">{thread.error.message}</p>
          <button type="button" onClick={thread.reload} className="text-[13px] font-semibold text-[#0094c5] hover:underline cursor-pointer">Try again</button>
        </div>
      ) : thread.status === 'loading' ? (
        <p className="flex-1 flex items-center justify-center text-[14px] text-[#6a6a6a]">Loading your chat…</p>
      ) : (
        <ChatMessages thread={thread} viewerIsTeam={false} className="flex-1 min-h-0 w-full" innerClassName="pt-[16px] pb-[10px]" emptyText="Send us a message to get started." />
      )}
      <div className="px-[14px] pt-[8px] flex flex-col gap-[6px] items-start shrink-0">
        {info?.status === 'closed' && <p className="text-[12px] text-[#6a6a6a]">This chat was closed. Send a message to reopen it.</p>}
        {!linked && info && !hasEmail && <DetailsForm onSaved={(visitor) => setInfo((i) => ({ ...i, visitor }))} />}
      </div>
      <ChatComposer
        variant="widget"
        onSend={send}
        onTyping={thread.setTyping}
        maxAttachments={MAX_VISITOR_ATTACHMENTS}
        placeholder="Write your message..."
        blockedReason={thread.status === 'error' ? 'This chat could not be loaded.' : null}
      />
    </>
  );
}

// The floating support button and chat panel on the public site. Anyone can use it:
// visitors get an anonymous thread, signed-in customers one linked to their account.
export default function SupportWidget({ hidden = false }) {
  const [open, setOpen] = useState(false);
  const [token, setToken] = useState(getSupportToken);
  const [initial, setInitial] = useState(null);
  const [firstSend, setFirstSend] = useState(null);
  const [notice, setNotice] = useState('');
  const [unavailable, setUnavailable] = useState('');
  const [unread, setUnread] = useState(0);
  const [threadKey, setThreadKey] = useState(0);

  const signedIn = Boolean(customerSession());
  const linked = Boolean(token && decodeToken(token)?.cid);

  // Who is on the site can change (sign in or out in another tab): pick the right token on open.
  const toggle = () => {
    if (!open) {
      const current = getSupportToken();
      if (current !== token) {
        disconnectSupport();
        setToken(current);
        setInitial(null);
      }
      setUnread(0);
    }
    setOpen((o) => !o);
  };

  const ended = useCallback((error) => {
    disconnectSupport();
    if (error?.status === 403) {
      setUnavailable(error.message || 'Support chat is not available.');
      return;
    }
    clearSupportToken();
    setToken(null);
    setInitial(null);
    setFirstSend(null);
    setNotice('Your previous chat has ended. Send a message to start a new one.');
  }, []);

  // Replies that arrive while the panel is closed light up the button.
  useEffect(() => {
    if (!token || open) return undefined;
    return onSupportEvent('support:message', ({ message }) => {
      if (isTeamSender(message?.sender)) setUnread((n) => n + 1);
    });
  }, [token, open]);

  // The server closed the connection (chat blocked or ended): reload the thread to find out why.
  useEffect(() => onSupportEnded(() => setThreadKey((k) => k + 1)), []);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const started = (conversation, pendingFirst) => {
    disconnectSupport();
    setNotice('');
    setInitial(conversation);
    setFirstSend(pendingFirst);
    setToken(getSupportToken());
  };

  if (hidden) return null;

  return (
    <>
      {open && (
        <section
          role="dialog"
          aria-label="TaxMax support chat"
          className="fixed z-[45] right-[16px] bottom-[88px] sm:right-[24px] w-[min(380px,calc(100vw-32px))] h-[min(600px,calc(100dvh-120px))] bg-white rounded-[20px] shadow-[0_20px_60px_rgba(7,21,42,0.35)] flex flex-col overflow-hidden font-['Manrope',sans-serif]"
        >
          <Header onClose={() => setOpen(false)} />
          {unavailable ? (
            <p className="flex-1 flex items-center justify-center p-[24px] text-center text-[14px] text-[#444]">{unavailable}</p>
          ) : token ? (
            <Thread key={`${token}-${threadKey}`} initial={threadKey ? null : initial} firstSend={firstSend} linked={linked} onAuthError={ended} />
          ) : (
            <Intro signedIn={signedIn} notice={notice} onStarted={started} onUnavailable={setUnavailable} />
          )}
        </section>
      )}
      <button
        type="button"
        onClick={toggle}
        aria-label={open ? 'Close support chat' : unread ? `Open support chat, ${unread} new replies` : 'Open support chat'}
        aria-expanded={open}
        className="fixed z-[45] right-[16px] bottom-[20px] sm:right-[24px] size-[60px] rounded-full bg-[#0094c5] hover:bg-[#0082ad] shadow-[0_10px_30px_rgba(0,148,197,0.45)] flex items-center justify-center cursor-pointer transition-colors"
      >
        {open ? (
          <span className="text-white text-[30px] leading-none" aria-hidden>×</span>
        ) : (
          <img alt="" src="/figma/admin/chat-white.svg" className="block size-[28px]" />
        )}
        {!open && unread > 0 && (
          <span className="absolute -top-[2px] -right-[2px] min-w-[20px] h-[20px] px-[5px] rounded-full bg-[#ea0101] text-white text-[11px] font-bold flex items-center justify-center">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>
    </>
  );
}
