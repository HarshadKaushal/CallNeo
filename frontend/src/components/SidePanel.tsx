import { useState } from "react";
import type { ChatMessage, TranscriptEntry } from "../lib/types";
import ChatPanel from "./ChatPanel";
import TranscriptPanel from "./TranscriptPanel";
import { ChatIcon, TranscriptIcon } from "./icons";

type Tab = "chat" | "transcript";

type SidePanelProps = {
  messages: ChatMessage[];
  onSend: (text: string) => Promise<boolean>;
  currentUserId?: string;
  transcript: TranscriptEntry[];
  transcriptName: (entry: TranscriptEntry) => string;
  roomCode: string;
};

// right-hand column: Chat and Transcript tabs. Both stay mounted (only hidden),
// so the chat draft and scroll positions survive switching tabs
export default function SidePanel({
  messages,
  onSend,
  currentUserId,
  transcript,
  transcriptName,
  roomCode,
}: SidePanelProps) {
  const [tab, setTab] = useState<Tab>("chat");
  // how many items each tab had when it was last left; more than that means something new arrived
  const [seen, setSeen] = useState({ chat: 0, transcript: 0 });
  const counts = { chat: messages.length, transcript: transcript.length };

  function open(next: Tab) {
    if (next === tab) return;
    setSeen((old) => ({ ...old, [tab]: counts[tab] }));
    setTab(next);
  }

  const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: "chat", label: "Chat", icon: <ChatIcon size={16} /> },
    {
      id: "transcript",
      label: "Transcript",
      icon: <TranscriptIcon size={16} />,
    },
  ];

  return (
    <aside className="chat side-panel">
      <div className="panel-tabs" role="tablist" aria-label="Side panel">
        {tabs.map(({ id, label, icon }) => {
          const unread = tab !== id && counts[id] > seen[id];
          return (
            <button
              key={id}
              type="button"
              role="tab"
              id={`tab-${id}`}
              aria-selected={tab === id}
              aria-controls={`pane-${id}`}
              className={tab === id ? "panel-tab active" : "panel-tab"}
              onClick={() => open(id)}
            >
              {icon}
              {label}
              {unread && <span className="unread-dot" aria-label="new" />}
            </button>
          );
        })}
      </div>

      <div
        className="panel-pane"
        role="tabpanel"
        id="pane-chat"
        aria-labelledby="tab-chat"
        hidden={tab !== "chat"}
      >
        <ChatPanel
          messages={messages}
          onSend={onSend}
          currentUserId={currentUserId}
          active={tab === "chat"}
        />
      </div>
      <div
        className="panel-pane"
        role="tabpanel"
        id="pane-transcript"
        aria-labelledby="tab-transcript"
        hidden={tab !== "transcript"}
      >
        <TranscriptPanel
          entries={transcript}
          nameOf={transcriptName}
          roomCode={roomCode}
          active={tab === "transcript"}
        />
      </div>
    </aside>
  );
}
