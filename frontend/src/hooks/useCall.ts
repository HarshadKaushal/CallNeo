import { useEffect, useState, useRef } from "react";
import { io } from "socket.io-client";
import type { Socket } from "socket.io-client";
import { Device } from "mediasoup-client";
import type { types } from "mediasoup-client";
import { errorText, API_URL } from "../lib/api";
import { ack } from "../lib/socket";
import type {
  Caption,
  ChatMessage,
  Peer,
  RemoteTrack,
  Room,
  TranscriptEntry,
  User,
} from "../lib/types";

//a caption line on screen. shownAt orders the lines; expiresAt is when it disappears
export type CaptionLine = Caption & { shownAt: number; expiresAt: number };

const FINAL_CAPTION_MS = 6_000; //finals stay this long
const LIVE_CAPTION_MS = 15_000; //live text whose final never came (caption service stopped)
const CAPTION_LINES_PER_SPEAKER = 3; //the live line plus the last two finals

//puts a caption into the list: replaces the line with the same speaker and segment,
//drops it when the final is empty, and keeps only the newest few lines per speaker
//adds or replaces a transcript line, keeping the list in speech order
function upsertTranscript(
  entries: TranscriptEntry[],
  entry: TranscriptEntry,
): TranscriptEntry[] {
  return [...entries.filter((e) => e.id !== entry.id), entry].sort((a, b) =>
    a.startedAt.localeCompare(b.startedAt),
  );
}

function upsertCaption(lines: CaptionLine[], caption: Caption): CaptionLine[] {
  const now = Date.now();
  const same = (line: CaptionLine) =>
    line.socketId === caption.socketId && line.segmentId === caption.segmentId;
  const existing = lines.find(same);
  const rest = lines.filter((line) => !same(line));
  if (!caption.text) {
    return rest;
  }
  const line: CaptionLine = {
    ...caption,
    shownAt: existing?.shownAt ?? now,
    expiresAt: now + (caption.isFinal ? FINAL_CAPTION_MS : LIVE_CAPTION_MS),
  };
  const speaker = [...rest.filter((l) => l.socketId === caption.socketId), line]
    .sort((a, b) => a.shownAt - b.shownAt)
    .slice(-CAPTION_LINES_PER_SPEAKER);
  return [
    ...rest.filter((l) => l.socketId !== caption.socketId),
    ...speaker,
  ].sort((a, b) => a.shownAt - b.shownAt);
}

// owns the whole call lifecycle: signaling socket, mediasoup device and transports,
// local mic/camera, remote tracks, peers, chat messages and live captions
export function useCall(room: Room, user: User) {
  const [error, setError] = useState("");
  const [peers, setPeers] = useState<Peer[]>([]);
  const [remoteTracks, setRemoteTracks] = useState<RemoteTrack[]>([]); //keeps track of all audio video stream recieved from other participants
  const [status, setStatus] = useState("Joining...");
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [captions, setCaptions] = useState<CaptionLine[]>([]);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const socketRef = useRef<Socket | null>(null);

  useEffect(() => {
    // first we need to think about the cleanup as we dont want the camera to be staying on even though the user has left the page
    let cancelled = false;

    // attempts to establish a connection to server for signaling communication
    const socket = io(API_URL);
    socketRef.current = socket;
    // here the device will represent the clients capabilities for communicating with a mediasoup server
    // such as rtp codecs
    // mediaCapabilites and how the client can communicate
    const device = new Device();

    // sending and recieving the local audio/video streams to/from the mediasoup server
    let sendTransport: types.Transport | null = null;
    let recvTransport: types.Transport | null = null;

    // mediastream is a browser webapi
    // requests for permission to access the mic and cam
    let myStream: MediaStream | null = null;

    //this will store all the consumer created by this browser
    const consumers = new Map<string, types.Consumer>();
    //this stores the producer id that we already consumed
    //prevents consuming the same producer twice
    const consumedProducers = new Set<string>();
    //waiting array before transports setup, this will store any media
    const waitingProducers: {
      producerId: string;
      socketId: string;
    }[] = [];
    // only handle this error if cancelled is still active
    function showError(err: unknown) {
      if (!cancelled) {
        setError(errorText(err));
      }
    }
    function listenForConnect(transport: types.Transport) {
      transport.on("connect", ({ dtlsParameters }, callback, errback) => {
        ack(socket, "connect-transport", {
          transportId: transport.id,
          dtlsParameters,
        })
          .then(() => callback())
          .catch(errback);
      });
    }
    //asks backend to create consumer and creates corresponding browser consumer - stores it in our map
    //creates a mediastream adds that stream to remotetracks asks the server to resume consumer
    async function consume(producerId: string, socketId: string) {
      const transport = recvTransport;

      if (!transport || consumedProducers.has(producerId)) {
        return;
      }

      consumedProducers.add(producerId);

      //ask the backend to create consumerId
      const data = await ack(socket, "consume", {
        transportId: transport.id,
        producerId: producerId,
        rtpCapabilities: device.recvRtpCapabilities,
      });

      //create the browser side consumer
      const consumer = await transport.consume(data);
      //storing the consumer in consumers map
      consumers.set(consumer.id, consumer);

      setRemoteTracks((old) => [
        ...old,
        {
          consumerId: consumer.id,
          socketId: socketId,
          kind: consumer.kind,
          stream: new MediaStream([consumer.track]), //we wrap consumer.track
          //inside a mediastream here because player component expects mediastream
        },
      ]);
      //server made the consumer paused, now we are ready to start it
      await ack(socket, "resume-consumer", { consumerId: consumer.id });
    }

    // socket.on is basically listening for an event from the server named peer-joined
    // this callback will revieve and objec called peer and then we update the peer state
    socket.on("chat-message", (message: ChatMessage) => {
      setMessages((old) => [...old, message]);
    });

    //live (grey) and final caption text for everyone speaking, including us
    socket.on("caption", (caption: Caption) => {
      setCaptions((old) => upsertCaption(old, caption));
    });

    //a finished utterance for the meeting transcript
    socket.on("transcript-line", (entry: TranscriptEntry) => {
      setTranscript((old) => upsertTranscript(old, entry));
    });

    socket.on("peer-joined", (peer: Peer) => {
      setPeers((old) => [...old, peer]);
    });

    socket.on("peer-left", (peer: Peer) => {
      // Get the existing particiapants first
      setPeers((oldPeers) => {
        // keep everyone except the one who left
        const updatedPeers = oldPeers.filter((existingPeer) => {
          return existingPeer.socketId !== peer.socketId;
        });

        return updatedPeers;
      });

      // get the existing remote tracks
      // remoteTacks are basically the audio/video streams recieved from the other people
      // and whenever a user leaves we must delete their tracks as well
      setRemoteTracks((oldTrack) => {
        // keep only tracks that dont belong to the person who left
        const updatedTracks = oldTrack.filter((track) => {
          return track.socketId !== peer.socketId;
        });

        return updatedTracks;
      });
    });

    socket.on(
      "new-producer",
      (producer: { producerId: string; socketId: string }) => {
        if (!recvTransport) {
          waitingProducers.push(producer);
          return;
        }
        consume(producer.producerId, producer.socketId).catch(showError);
      },
    );

    socket.on("consumer-closed", (data: { consumerId: string }) => {
      consumers.get(data.consumerId)?.close();
      consumers.delete(data.consumerId);
      setRemoteTracks((old) =>
        old.filter((t) => t.consumerId !== data.consumerId),
      );
    });

    async function start() {
      // first function is join the room.
      const joined = await ack(socket, "join", {
        roomId: room.id,
        userId: user.id,
        userName: user.name,
      });

      if (cancelled) return;

      setPeers(joined.peers);
      //what was said before we joined; lines that arrived meanwhile are kept too
      setTranscript((old) =>
        ((joined.transcript as TranscriptEntry[] | undefined) ?? []).reduce(
          upsertTranscript,
          old,
        ),
      );

      // second load the device
      await device.load({
        routerRtpCapabilities: joined.rtpCapabilities,
      });

      if (cancelled) return;
      //creating the recieve transport
      const recvParams = await ack(socket, "create-transport", {
        direction: "recv",
      });
      if (cancelled) return;

      //this will create the corresponding client side transport after the response from the backend in recvParams
      const recv = device.createRecvTransport(recvParams);
      //we are telling mediasoup-client to listen for the transports connection request
      //this runs right after the line 109 transport.consume for the very first consumer
      listenForConnect(recv);
      //save the transport so consume() and cleanup can access it
      recvTransport = recv;

      //consume what was already in the room if we joined late or setup was late
      const toConsume = [...joined.producers, ...waitingProducers];
      for (const producer of toConsume) {
        await consume(producer.producerId, producer.socketId).catch(showError);
      }

      //send transport here...
      //the browser's persmission may take a while popup can take a while so basically this tells users to wait
      setStatus("starting mic and camera");
      const sendParams = await ack(socket, "create-transport", {
        direction: "send",
      });
      if (cancelled) return;

      const send = device.createSendTransport(sendParams);
      listenForConnect(send);

      send.on("produce", ({ kind, rtpParameters }, callback, errback) => {
        ack(socket, "produce", {
          transportId: send.id,
          kind: kind,
          rtpParameters: rtpParameters,
        })
          //reply.id is the server's producer's id created by the mediasoup
          .then((reply) => callback({ id: reply.id }))
          .catch(errback);
      });
      sendTransport = send;

      //capture my local media
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: true,
      });
      //if the user lefts while the popup was forming by the browser stop it here
      if (cancelled) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      myStream = stream;
      setLocalStream(stream);
      //stream.getTrack() return [audioTrack, videoTrack]
      //on the first iteration the track is the audio track and await send.produce({track}) sends it to mediasoup
      //on the second iteration the track is the video track and await send.produce({track}) sends it to mediasoup
      for (const track of stream.getTracks()) {
        await send.produce({ track });
      }
      //user doesnt have a webcam it would avoid the stream.getAudioTracks()[0] undefined error
      //and crash send.produce()
      //await send.produce({ track: stream.getAudioTracks()[0] })
      //await send.produce({ track: stream.getVideoTracks()[0] })

      setStatus("");
    }

    // start is an asynchronous operation so basically we catch the error if it happens in the middle of the async execution.
    // it catches that and hands it over to the error handling fn at top.
    start().catch(showError);

    // we also need a cleanup function for useeffect later
    return () => {
      cancelled = true;
      myStream?.getTracks().forEach((track) => track.stop());
      sendTransport?.close();
      recvTransport?.close();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [room.id, user.id, user.name]);

  //remove expired caption lines; only runs while there is something on screen
  const hasCaptions = captions.length > 0;
  useEffect(() => {
    if (!hasCaptions) {
      return;
    }
    const timer = setInterval(() => {
      const now = Date.now();
      setCaptions((old) => {
        const kept = old.filter((line) => line.expiresAt > now);
        return kept.length === old.length ? old : kept;
      });
    }, 500);
    return () => clearInterval(timer);
  }, [hasCaptions]);

  async function sendChat(text: string) {
    const socket = socketRef.current;
    if (!socket) {
      return false;
    }
    try {
      await ack(socket, "chat-message", { text });
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    }
  }

  return {
    error,
    status,
    peers,
    remoteTracks,
    localStream,
    messages,
    captions,
    transcript,
    sendChat,
  };
}
