import Player from "../components/Player";
import ChatPanel from "../components/ChatPanel";
import CallControls from "../components/CallControls";
import { useCall } from "../hooks/useCall";
import type { Room, User } from "../lib/types";

type CallProps = {
  room: Room;
  user: User;
  onLeave: () => void;
};

export default function Call({ room, user, onLeave }: CallProps) {
  const { error, status, peers, remoteTracks, localStream, messages, sendChat } =
    useCall(room, user);

  //the peers state contains the information about the participants(socketId and userId)
  // so when displaying we need to show their name but the remotetrack only has only has socketId not userId so we use that to get the userID and slice it
  function nameOf(socketId: string) {
    const peer = peers.find((p) => p.socketId === socketId);
    return peer ? "user" + peer.userId.slice(0, 8) : "something broke";
  }

  return (
    <main className="call">
      <h1>Room {room.roomCode}</h1>
      <p className="hint">
        {peers.length === 0
          ? "Nobody else is here yet. Share the code."
          : `${peers.length + 1} people in the call`}
      </p>
      {status && <p className="hint">{status}</p>}
      {error && <p className="error">{error}</p>}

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
        </div>

        <ChatPanel messages={messages} onSend={sendChat} />
      </div>

      <CallControls localStream={localStream} onLeave={onLeave} />
    </main>
  );
}
