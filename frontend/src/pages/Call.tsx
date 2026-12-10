import { useState } from "react";
import Player from "../components/Player";
import SidePanel from "../components/SidePanel";
import CallControls from "../components/CallControls";
import CaptionsOverlay from "../components/CaptionsOverlay";
import { useCall } from "../hooks/useCall";
import type { Room, User } from "../lib/types";
import { Brand, ErrorAlert, UsersIcon } from "../components/icons";

type CallProps = {
  room: Room;
  user: User;
  onLeave: () => void;
};

export default function Call({ room, user, onLeave }: CallProps) {
  const {
    error,
    status,
    peers,
    remoteTracks,
    localStream,
    messages,
    captions,
    transcript,
    sendChat,
  } = useCall(room, user);
  const [captionsOn, setCaptionsOn] = useState(true);

  //the peers state contains the information about the participants(socketId and userId)
  // so when displaying we need to show their name but the remotetrack only has only has socketId not userId so we use that to get the userID and slice it
  function nameOf(socketId: string) {
    const peer = peers.find((p) => p.socketId === socketId);
    return peer ? "user" + peer.userId.slice(0, 8) : "something broke";
  }

  // captions and transcript lines carry the speaker's name from the server; nameOf is the fallback
  function captionName(caption: {
    socketId: string;
    userId: string;
    userName: string;
  }) {
    if (caption.userId === user.id) return "You";
    return caption.userName || nameOf(caption.socketId);
  }

  return (
    <main className="call">
      <header className="call-header">
        <Brand />
        <div className="call-meta">
          <span className="room-pill">
            <span className="live-dot" aria-hidden="true" />
            Room <code>{room.roomCode}</code>
          </span>
          <span className="room-pill">
            <UsersIcon size={14} />
            {peers.length === 0
              ? "Only you"
              : `${peers.length + 1} people in the call`}
          </span>
        </div>
      </header>

      {(status || error) && (
        <div className="call-notices">
          {status && <p className="status">{status}</p>}
          {error && <ErrorAlert>{error}</ErrorAlert>}
        </div>
      )}

      <div className="call-body">
        <div className="tiles">
          {localStream && (
            <Player
              stream={localStream}
              kind="video"
              label={`${user.name} (you)`}
              muted
            />
          )}
          {remoteTracks.map((track) => (
            <Player
              key={track.consumerId}
              stream={track.stream}
              kind={track.kind}
              label={nameOf(track.socketId)}
            />
          ))}
          {peers.length === 0 && (
            <div className="tile tile-empty">
              <span className="action-icon">
                <UsersIcon size={22} />
              </span>
              <p className="hint">
                Nobody else is here yet. Share the code{" "}
                <code>{room.roomCode}</code>
              </p>
            </div>
          )}
        </div>

        <SidePanel
          messages={messages}
          onSend={sendChat}
          currentUserId={user.id}
          transcript={transcript}
          transcriptName={captionName}
          roomCode={room.roomCode}
        />
      </div>

      {captionsOn && (
        <CaptionsOverlay captions={captions} nameOf={captionName} />
      )}

      <CallControls
        localStream={localStream}
        onLeave={onLeave}
        captionsOn={captionsOn}
        onToggleCaptions={() => setCaptionsOn((on) => !on)}
      />
    </main>
  );
}
