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

//one caption line from the caption service. live text (isFinal false) may still change;
//the final with the same segmentId replaces it. an empty final means "drop this line"
export type Caption = {
  socketId: string; //which connnection spoke
  userId: string;
  userName: string; //shown on screen
  segmentId: number; //which sentence
  text: string;
  isFinal: boolean; //false=grey live text, true = settled text(whisper)
  startedAt: string; // ISO time the utterance's speech began 
};

// one finished utterance in the meeting transcript (finals only), kept by the server for the call
export type TranscriptEntry = {
  id: string;
  socketId: string;
  userId: string;
  userName: string;
  text: string;
  startedAt: string;
};
