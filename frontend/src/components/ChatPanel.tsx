import { useEffect, useRef, useState } from "react";
import type { ChatMessage } from "../lib/types";

type ChatPanelProps = {
  messages: ChatMessage[];
  // resolves true when the message was sent, so the draft can be cleared
  onSend: (text: string) => Promise<boolean>;
};

export default function ChatPanel({ messages, onSend }: ChatPanelProps) {
  const [draft, setDraft] = useState("");
  const chatLogRef = useRef<HTMLUListElement>(null);

  //keep the newest message in view
  useEffect(() => {
    const log = chatLogRef.current;
    if (!log) {
      return;
    }
    log.scrollTop = log.scrollHeight;
  }, [messages]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text) {
      return;
    }
    if (await onSend(text)) {
      setDraft("");
    }
  }

  return (
    <aside className="chat">
      <ul className="chat-log" ref={chatLogRef}>
        {messages.length === 0 ? (
          <li className="hint">No messages yet.</li>
        ) : (
          messages.map((message) => (
            <li key={message.id}>
              <strong>{message.userName}</strong>: {message.text}
            </li>
          ))
        )}
      </ul>
      <form className="chat-form" onSubmit={submit}>
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Message"
          maxLength={500}
        />
        <button type="submit" disabled={draft.trim() === ""}>
          Send
        </button>
      </form>
    </aside>
  );
}
