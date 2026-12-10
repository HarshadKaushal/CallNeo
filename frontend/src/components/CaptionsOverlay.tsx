import type { CaptionLine } from "../hooks/useCall";

type CaptionsOverlayProps = {
  captions: CaptionLine[];
  // display name for a caption's speaker
  nameOf: (caption: CaptionLine) => string;
};

const MAX_LINES = 4;

// bottom-of-stage caption strip: "name: text", live text grey and italic, finals white
export default function CaptionsOverlay({ captions, nameOf }: CaptionsOverlayProps) {
  if (captions.length === 0) {
    return null;
  }
  return (
    <div className="captions" aria-live="polite" aria-label="Live captions">
      {captions.slice(-MAX_LINES).map((line) => (
        <p
          key={`${line.socketId}:${line.segmentId}`}
          className={line.isFinal ? "caption-line final" : "caption-line live"}
        >
          <span className="caption-name">{nameOf(line)}:</span>{" "}
          <span className="caption-text">{line.text}</span>
        </p>
      ))}
    </div>
  );
}
