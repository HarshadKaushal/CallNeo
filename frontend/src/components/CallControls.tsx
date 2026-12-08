import { useState } from "react";

type CallControlsProps = {
  localStream: MediaStream | null;
  onLeave: () => void;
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

export default function CallControls({ localStream, onLeave }: CallControlsProps) {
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
    <div className="controls">
      <button type="button" onClick={toggleMic} disabled={!localStream}>
        {micOn ? "Mute mic" : "UnmuteMic"}
      </button>
      <button type="button" onClick={toggleCam} disabled={!localStream}>
        {camOn ? "Turn Off Camera" : "Turn On Camera"}
      </button>
      <button type="button" onClick={onLeave}>
        Leave
      </button>
    </div>
  );
}
