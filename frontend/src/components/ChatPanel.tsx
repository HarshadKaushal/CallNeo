import { useEffect, useRef, useState } from "react";
import type { ChatMessage } from "../lib/types";
import { SendIcon } from "./icons";

type ChatPanelProps = {
  messages: ChatMessage[];
  // resolves true when the message was sent, so the draft can be cleared
  onSend: (text: string) => Promise<boolean>;
  // only used to style your own messages differently
  currentUserId?: string;
  // the panel's tab is showing; scroll to the newest message when it opens
  active?: boolean;
};

// chat body (log + form). SidePanel provides the box and the tab header
export default function ChatPanel({ messages, onSend, currentUserId, active = true }: ChatPanelProps) {
  const [draft, setDraft] = useState("");
  const chatLogRef = useRef<HTMLUListElement>(null);

  //keep the newest message in view
  useEffect(() => {
    const log = chatLogRef.current;
    if (!log) {
      return;
    }
    log.scrollTop = log.scrollHeight;
  }, [messages, active]);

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
    <>
      <ul className="chat-log" ref={chatLogRef}>
        {messages.length === 0 ? (
          <li className="chat-empty">No messages yet. Say hello 👋</li>
        ) : (
          messages.map((message) => {
            const own = message.userId === currentUserId;
            return (
              <li key={message.id} className={own ? "chat-message own" : "chat-message"}>
                <span className="chat-author">{own ? "You" : message.userName}</span>
                <span className="chat-bubble">{message.text}</span>
              </li>
            );
          })
        )}
      </ul>
      <form className="chat-form" onSubmit={submit}>
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Send a message"
          aria-label="Message"
          maxLength={500}
        />
        <button
          type="submit"
          className="btn btn-primary"
          disabled={draft.trim() === ""}
          aria-label="Send"
        >
          <SendIcon size={16} />
        </button>
      </form>
    </>
  );
}
