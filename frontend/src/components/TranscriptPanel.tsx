import { useEffect, useRef } from "react";
import type { TranscriptEntry } from "../lib/types";
import { DownloadIcon } from "./icons";

type TranscriptPanelProps = {
  entries: TranscriptEntry[];
  // display name for a line's speaker ("You" for yourself)
  nameOf: (entry: TranscriptEntry) => string;
  roomCode: string;
  // the panel's tab is showing; jump to the newest line when it opens
  active?: boolean;
};

function timeOf(iso: string) {
  return new Date(iso).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

// plain-text transcript for the download: one "[time] Name: text" line per utterance
function transcriptText(entries: TranscriptEntry[], roomCode: string) {
  const day = entries.length
    ? new Date(entries[0].startedAt).toLocaleDateString()
    : "";
  const header = `CallNeo transcript, room ${roomCode}, ${day}`;
  const lines = entries.map(
    (e) => `[${timeOf(e.startedAt)}] ${e.userName}: ${e.text}`,
  );
  return [header, "", ...lines, ""].join("\n");
}

function download(entries: TranscriptEntry[], roomCode: string) {
  const blob = new Blob([transcriptText(entries, roomCode)], {
    type: "text/plain;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  link.href = url;
  link.download = `callneo-${roomCode}-${stamp}.txt`;
  link.click();
  URL.revokeObjectURL(url);
}

// transcript body (log + download). SidePanel provides the box and the tab header.
// lines are what Apex finalised after each pause, so they arrive ~3 s after someone stops talking
export default function TranscriptPanel({
  entries,
  nameOf,
  roomCode,
  active = true,
}: TranscriptPanelProps) {
  const logRef = useRef<HTMLOListElement>(null);
  // follow new lines only while the reader is at the bottom, so scrolling back to read is not interrupted
  const atBottom = useRef(true);

  useEffect(() => {
    const log = logRef.current;
    if (log && atBottom.current) {
      log.scrollTop = log.scrollHeight;
    }
  }, [entries]);

  useEffect(() => {
    const log = logRef.current;
    if (log && active) {
      log.scrollTop = log.scrollHeight;
      atBottom.current = true;
    }
  }, [active]);

  function onScroll() {
    const log = logRef.current;
    if (log) {
      atBottom.current =
        log.scrollHeight - log.scrollTop - log.clientHeight < 40;
    }
  }

  return (
    <>
      <ol className="transcript-log" ref={logRef} onScroll={onScroll}>
        {entries.length === 0 ? (
          <li className="chat-empty">
            Nothing transcribed yet. What people say appears here a few seconds
            after each pause.
          </li>
        ) : (
          entries.map((entry) => (
            <li key={entry.id} className="transcript-line">
              <div className="transcript-meta">
                <span className="transcript-name">{nameOf(entry)}</span>
                <time dateTime={entry.startedAt}>
                  {timeOf(entry.startedAt)}
                </time>
              </div>
              <p className="transcript-text">{entry.text}</p>
            </li>
          ))
        )}
      </ol>
      <div className="transcript-footer">
        <span className="hint">Kept until everyone leaves the call</span>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => download(entries, roomCode)}
          disabled={entries.length === 0}
        >
          <DownloadIcon size={16} />
          Download .txt
        </button>
      </div>
    </>
  );
}
