import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MediasoupService } from '../mediasoup/mediasoup.service.js';

//who an audio stream belongs to; the caption service only knows the streamId (= producer id)
export type CaptionMeta = {
  roomId: string;
  socketId: string;
  userId: string;
  userName: string;
};

export type RoomCaption = CaptionMeta & {
  streamId: string; //the audio producer id; with segmentId it names one utterance
  segmentId: number;
  startedAt: string; //ISO time when the utterance's speech began
  text: string;
  isFinal: boolean; //false: live text that may still change. true: replaces the live text of the same segmentId
};

//the part of the WebSocket API we use. Node's built-in WebSocket fits it; tests pass a fake
export interface CaptionSocket {
  send(data: string): void;
  close(): void;
  onopen: (() => void) | null;
  onclose: (() => void) | null;
  onerror: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
}
export type CaptionSocketFactory = (url: string) => CaptionSocket;

type ServiceMessage =
  | { type: 'opened'; streamId: string; port: number }
  | { type: 'error'; streamId: string; error: string }
  | { type: 'caption'; streamId: string; segmentId: number; text: string; isFinal: boolean; startedAt?: number };

type Stream = { meta: CaptionMeta; transportId?: string };
type PendingOpen = { resolve: (port: number) => void; reject: (error: Error) => void; timer: NodeJS.Timeout };

const OPEN_TIMEOUT_MS = 5_000;
const RETRY_MIN_MS = 1_000;
const RETRY_MAX_MS = 10_000;
//after a stream is stopped the service still flushes one final for it; keep its owner this long to deliver it
const CLOSED_STREAM_GRACE_MS = 15_000;

//client of the local caption service (captions/server.py, ws://127.0.0.1:5100).
//every audio producer gets a stream: the service opens a UDP port, mediasoup sends it the RTP,
//and captions come back tagged with the streamId. When the service is down calls carry on
//without captions; streams are (re)opened when it connects again.
@Injectable()
export class CaptionsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CaptionsService.name);
  readonly enabled: boolean;
  private readonly url: string;
  socketFactory: CaptionSocketFactory = (url) => new WebSocket(url) as unknown as CaptionSocket;

  private socket: CaptionSocket | null = null;
  private connected = false;
  private stopped = false;
  private retryMs = RETRY_MIN_MS;
  private retryTimer: NodeJS.Timeout | null = null;

  private readonly streams = new Map<string, Stream>(); //streamId (producer id) -> owner + its PlainTransport
  private readonly closedStreams = new Map<string, CaptionMeta>();
  private readonly pendingOpens = new Map<string, PendingOpen>();
  private readonly handlers: ((caption: RoomCaption) => void)[] = [];

  constructor(
    config: ConfigService,
    private readonly mediasoup: MediasoupService,
  ) {
    this.enabled = String(config.get('CAPTIONS_ENABLED') ?? 'true').toLowerCase() !== 'false';
    this.url = config.get<string>('CAPTIONS_URL') ?? 'ws://127.0.0.1:5100';
  }

  onModuleInit() {
    if (!this.enabled) {
      this.logger.log('captions disabled (CAPTIONS_ENABLED=false)');
      return;
    }
    this.connect();
  }

  onModuleDestroy() {
    this.stopped = true;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
    }
    const socket = this.socket;
    this.socket = null; //so its close event is not treated as an outage
    socket?.close();
  }

  //the gateway subscribes here instead of the service depending on the gateway
  onCaption(handler: (caption: RoomCaption) => void) {
    this.handlers.push(handler);
  }

  //never throws: captions are optional, the produce call must not fail because of them
  async startStream(producerId: string, meta: CaptionMeta): Promise<void> {
    if (!this.enabled) {
      return;
    }
    this.streams.set(producerId, { meta });
    if (!this.connected) {
      return; //opened when the service connects
    }
    await this.open(producerId);
  }

  stopStream(producerId: string) {
    const stream = this.streams.get(producerId);
    if (!stream) {
      return;
    }
    this.streams.delete(producerId);
    this.pendingOpens.get(producerId)?.reject(new Error('stream stopped'));
    if (stream.transportId) {
      this.mediasoup.closeCaptionTransport(stream.transportId);
    }
    this.send({ type: 'close', streamId: producerId });
    this.closedStreams.set(producerId, stream.meta);
    setTimeout(() => this.closedStreams.delete(producerId), CLOSED_STREAM_GRACE_MS).unref();
  }

  stopStreamsFor(socketId: string) {
    for (const [streamId, stream] of this.streams) {
      if (stream.meta.socketId === socketId) {
        this.stopStream(streamId);
      }
    }
  }

  private async open(streamId: string) {
    const stream = this.streams.get(streamId);
    if (!stream) {
      return;
    }
    try {
      //ffmpeg must be listening before mediasoup sends, so the service gets the payload type up front
      const payloadType = this.mediasoup.captionPayloadType(streamId);
      const port = await this.request(streamId, payloadType);
      if (this.streams.get(streamId) !== stream) {
        return; //stopped while waiting; stopStream already sent close
      }
      const { transportId } = await this.mediasoup.createCaptionConsumer(streamId, port);
      if (this.streams.get(streamId) !== stream) {
        this.mediasoup.closeCaptionTransport(transportId);
        return;
      }
      stream.transportId = transportId;
      this.logger.log(`captions on for user ${stream.meta.userId} (producer ${streamId}, port ${port})`);
    } catch (error) {
      if (this.streams.get(streamId) !== stream) {
        return;
      }
      this.logger.warn(`captions for producer ${streamId} failed: ${error instanceof Error ? error.message : error}`);
      if (!this.mediasoup.getProducer(streamId)) {
        this.streams.delete(streamId); //producer is gone, nothing to retry on reconnect
      }
      this.send({ type: 'close', streamId });
    }
  }

  //sends open and waits for the service's port
  private request(streamId: string, payloadType: number): Promise<number> {
    this.pendingOpens.get(streamId)?.reject(new Error('superseded'));
    return new Promise<number>((resolve, reject) => {
      const done = () => {
        clearTimeout(timer);
        if (this.pendingOpens.get(streamId) === pending) {
          this.pendingOpens.delete(streamId);
        }
      };
      const timer = setTimeout(() => pending.reject(new Error('caption service did not answer open')), OPEN_TIMEOUT_MS);
      const pending: PendingOpen = {
        resolve: (port) => (done(), resolve(port)),
        reject: (error) => (done(), reject(error)),
        timer,
      };
      this.pendingOpens.set(streamId, pending);
      if (!this.send({ type: 'open', streamId, payloadType })) {
        pending.reject(new Error('caption service not connected'));
      }
    });
  }

  private send(message: object): boolean {
    if (!this.connected || !this.socket) {
      return false;
    }
    try {
      this.socket.send(JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  }

  private connect() {
    this.retryTimer = null;
    let socket: CaptionSocket;
    try {
      socket = this.socketFactory(this.url);
    } catch (error) {
      this.logger.warn(`caption service: ${error instanceof Error ? error.message : error}`);
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;
    socket.onopen = () => this.handleOpen();
    socket.onmessage = (event) => this.handleMessage(event.data);
    socket.onerror = () => {}; //onclose follows and handles it
    socket.onclose = () => {
      if (this.socket === socket) {
        this.handleClose();
      }
    };
  }

  private handleOpen() {
    this.connected = true;
    this.retryMs = RETRY_MIN_MS;
    this.logger.log(`caption service connected at ${this.url}`);
    for (const streamId of this.streams.keys()) {
      void this.open(streamId);
    }
  }

  private handleClose() {
    const wasConnected = this.connected;
    this.connected = false;
    this.socket = null;
    for (const pending of this.pendingOpens.values()) {
      pending.reject(new Error('caption service disconnected'));
    }
    //the service closed its ffmpeg processes; stop sending RTP to dead ports and reopen on reconnect
    for (const stream of this.streams.values()) {
      if (stream.transportId) {
        this.mediasoup.closeCaptionTransport(stream.transportId);
        stream.transportId = undefined;
      }
    }
    if (wasConnected) {
      this.logger.warn(`caption service at ${this.url} disconnected; calls continue without captions`);
    }
    this.scheduleReconnect();
  }

  private scheduleReconnect() {
    if (this.stopped || this.retryTimer) {
      return;
    }
    this.logger.log(`caption service unreachable at ${this.url}; retrying in ${this.retryMs / 1000}s`);
    this.retryTimer = setTimeout(() => this.connect(), this.retryMs);
    this.retryTimer.unref();
    this.retryMs = Math.min(this.retryMs * 2, RETRY_MAX_MS);
  }

  private handleMessage(data: unknown) {
    let message: ServiceMessage;
    try {
      message = JSON.parse(String(data)) as ServiceMessage;
    } catch {
      this.logger.warn('caption service sent invalid JSON');
      return;
    }
    switch (message.type) {
      case 'opened':
        this.pendingOpens.get(message.streamId)?.resolve(message.port);
        break;
      case 'error':
        this.pendingOpens.get(message.streamId)?.reject(new Error(message.error));
        break;
      case 'caption': {
        const meta = this.streams.get(message.streamId)?.meta ?? this.closedStreams.get(message.streamId);
        if (!meta) {
          return;
        }
        const caption: RoomCaption = {
          ...meta,
          streamId: message.streamId,
          segmentId: message.segmentId,
          startedAt: new Date(message.startedAt ?? Date.now()).toISOString(),
          text: message.text,
          isFinal: message.isFinal,
        };
        for (const handler of this.handlers) {
          handler(caption);
        }
        break;
      }
    }
  }
}
