export type User = {
    id: string;
    name: string;
    email: string;
  };

  export type Room = {
    id: string;
    roomCode: string;
  };

export type ChatMessage = {
  id: string;
  text: string;
  userId: string;
  userName: string;
  sentAt: string;
};

export type Peer = {
  socketId: string;
  userId: string;
};

//remoteTracks is the list and each item in that list holds a MediaStream
//that is how the call remembers which stream belongs to whom.
//consumed media of other participants to show their tiles
export type RemoteTrack = {
  consumerId: string;
  socketId: string;
  kind: "audio" | "video";
  stream: MediaStream;
};
