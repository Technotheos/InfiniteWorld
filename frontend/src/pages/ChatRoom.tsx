import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Send } from 'lucide-react';
import { useWebSocket } from '../hooks/useWebSocket';
import { UserAvatar } from '../components/Avatar';
import { UserName } from '../social/UserName';
import { Ambient } from '../sound';

interface Props {
  room: string;
  username: string;
  backLabel: string;
  onBack: () => void;
}

/**
 * The live chat that goes with a lab, at /chat/:room. The socket belongs to this component: when the
 * route changes it unmounts, and useWebSocket closes the connection.
 */
export default function ChatRoom({ room, username, backLabel, onBack }: Props) {
  const { messages, sendMessage } = useWebSocket(room);
  const [inputMessage, setInputMessage] = useState('');
  const roomTitle = room.replace(/[-_]+/g, ' ');
  const end = useRef<HTMLDivElement>(null);

  // Only real chat lines: the server relays other actions too, and an empty line would show as a blank bubble.
  const lines = messages.filter((m) => typeof m.content === 'string' && m.content.length > 0);

  // Keep the newest message in view: the saved history arrives as a long list, and new lines must not hide below the fold.
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [lines.length]);

  return (
    <div className="h-[100dvh] bg-[#06050b] text-slate-100 flex flex-col items-center justify-center sm:p-4">
      <Ambient scene="home" />
      <div className="w-full sm:max-w-2xl h-full sm:h-[88vh] bg-[#0d0b16] sm:border border-white/10 sm:rounded-3xl p-3 sm:p-6 shadow-2xl flex flex-col min-h-0">
        <div className="flex items-center justify-between gap-3 pb-3 sm:pb-4 border-b border-white/10">
          <button
            onClick={onBack}
            className="flex shrink-0 items-center gap-2 text-sm bg-white/5 hover:bg-white/10 px-3 py-2 rounded-xl transition-colors"
          >
            <ArrowLeft size={16} /> {backLabel}
          </button>
          <span className="font-semibold text-slate-200 capitalize truncate">{roomTitle}</span>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto space-y-3 py-4 pr-1">
          {lines.length === 0 && <p className="text-center text-sm text-slate-400 pt-6">No messages yet. Say hi.</p>}
          {lines.map((msg, index) => {
            const mine = msg.sender === username;
            return (
              <div key={index} className={`flex items-end gap-2.5 ${mine ? 'flex-row-reverse' : ''}`}>
                <UserAvatar name={String(msg.sender ?? '?')} size={32} />
                <div
                  className={`max-w-[78%] rounded-2xl px-3.5 py-2.5 border ${
                    mine ? 'bg-[#e9b872]/15 border-[#e9b872]/30 rounded-br-md' : 'bg-white/5 border-white/10 rounded-bl-md'
                  }`}
                >
                  <UserName name={String(msg.sender ?? '?')} className={`text-xs font-semibold ${mine ? 'text-[#e9b872]' : 'text-cyan-300'}`} />
                  <p className="text-sm text-slate-100 mt-0.5 break-words">{msg.content}</p>
                </div>
              </div>
            );
          })}
          <div ref={end} />
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!inputMessage.trim()) return;
            sendMessage(inputMessage);
            setInputMessage('');
          }}
          className="flex gap-2 pt-3 sm:pt-4 border-t border-white/10 pb-[env(safe-area-inset-bottom)]"
        >
          <input
            type="text"
            value={inputMessage}
            onChange={(e) => setInputMessage(e.target.value)}
            placeholder="Type a message..."
            autoComplete="off"
            enterKeyHint="send"
            maxLength={1000}
            aria-label="Message"
            style={{ colorScheme: 'dark', color: '#f1f5f9', backgroundColor: '#06050b' }}
            className="flex-1 min-w-0 border border-white/15 rounded-xl px-4 py-2.5 text-base placeholder:text-slate-500 focus:outline-none focus:border-[#e9b872]"
          />
          <button
            type="submit"
            aria-label="Send"
            className="bg-[#e9b872] hover:brightness-110 text-[#1a1208] px-4 py-2.5 rounded-xl transition flex items-center justify-center"
          >
            <Send size={16} />
          </button>
        </form>
      </div>
    </div>
  );
}
