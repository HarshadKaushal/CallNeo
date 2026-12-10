import { useState } from "react";
import {
  CaptionsIcon,
  CaptionsOffIcon,
  MicIcon,
  MicOffIcon,
  PhoneOffIcon,
  VideoIcon,
  VideoOffIcon,
} from "./icons";

type CallControlsProps = {
  localStream: MediaStream | null;
  onLeave: () => void;
  // captions on/off only hides the overlay on this screen; others still get them
  captionsOn: boolean;
  onToggleCaptions: () => void;
};

// flips the first track of the given kind on/off and returns its new state
// a user without a webcam has no video track, so we return null instead of crashing
function toggleTrack(stream: MediaStream, kind: "audio" | "video") {
  const [track] =
    kind === "audio" ? stream.getAudioTracks() : stream.getVideoTracks();
  if (!track) {
    return null;
  }
  track.enabled = !track.enabled;
  return track.enabled;
}

export default function CallControls({
  localStream,
  onLeave,
  captionsOn,
  onToggleCaptions,
}: CallControlsProps) {
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);

  function toggleMic() {
    if (!localStream) return;
    const enabled = toggleTrack(localStream, "audio");
    if (enabled !== null) setMicOn(enabled);
  }

  function toggleCam() {
    if (!localStream) return;
    const enabled = toggleTrack(localStream, "video");
    if (enabled !== null) setCamOn(enabled);
  }

  return (
    <div className="controls" role="toolbar" aria-label="Call controls">
      <button
        type="button"
        className={micOn ? "ctrl-btn" : "ctrl-btn off"}
        onClick={toggleMic}
        disabled={!localStream}
        aria-label={micOn ? "Mute mic" : "Unmute mic"}
        title={micOn ? "Mute mic" : "Unmute mic"}
      >
        {micOn ? <MicIcon /> : <MicOffIcon />}
      </button>
      <button
        type="button"
        className={camOn ? "ctrl-btn" : "ctrl-btn off"}
        onClick={toggleCam}
        disabled={!localStream}
        aria-label={camOn ? "Turn off camera" : "Turn on camera"}
        title={camOn ? "Turn off camera" : "Turn on camera"}
      >
        {camOn ? <VideoIcon /> : <VideoOffIcon />}
      </button>
      <button
        type="button"
        className={captionsOn ? "ctrl-btn" : "ctrl-btn off"}
        onClick={onToggleCaptions}
        aria-pressed={captionsOn}
        aria-label={captionsOn ? "Hide captions" : "Show captions"}
        title={captionsOn ? "Hide captions" : "Show captions"}
      >
        {captionsOn ? <CaptionsIcon /> : <CaptionsOffIcon />}
      </button>
      <button
        type="button"
        className="ctrl-btn leave"
        onClick={onLeave}
        aria-label="Leave call"
        title="Leave call"
      >
        <PhoneOffIcon />
        <span className="label">Leave</span>
      </button>
    </div>
  );
}
