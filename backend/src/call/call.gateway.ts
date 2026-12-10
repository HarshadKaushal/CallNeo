import { Logger, UsePipes, ValidationPipe } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  WsException,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import { MediasoupService } from '../mediasoup/mediasoup.service.js';
import { CaptionsService } from '../captions/captions.service.js';
import { TranscriptService } from '../captions/transcript.service.js';
import { RoomService } from '../rooms/room.service.js';
import { CORS_ORIGINS, errorMessage, validationPipeOptions } from '../common/http.config.js';
import { JoinCallDto } from './dto/join-call.dto.js';
import { ConnectTransportDto, ConsumeDto, CreateTransportDto, ProduceDto, ResumeConsumerDto } from './dto/media.dto.js';
import { ChatMessageDto } from './dto/chat-message.dto.js';

//every handler replies through the socket ack as { ok: true, ...data } or { ok: false, error }
//if we dont catch the error it will propogate to the WsException handling and the browser never gets a reply.
async function respond<T extends object>(work: () => Promise<T> | T) {
  try {
    return { ok: true as const, ...(await work()) };
  } catch (error) {
    return { ok: false as const, error: errorMessage(error) };
  }
}

//the roomId is saved on the socket when joined, the browser never sends the roomid again
function requireRoom(socket: Socket): string {
  const roomId: string | undefined = socket.data.roomId;
  if (!roomId) {
    throw new Error('Join a room first');
  }
  return roomId;
}

@WebSocketGateway({
  cors: { origin: CORS_ORIGINS },
})
@UsePipes(
  new ValidationPipe({
    ...validationPipeOptions,
    exceptionFactory: (errors) =>
      new WsException({
        status: 'error',
        message: errors.flatMap((error) => Object.values(error.constraints ?? {})),
      }),
  }),
)
export class CallGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(CallGateway.name);

  @WebSocketServer()
  server: Server;

  constructor(
    private readonly rooms: RoomService,
    private readonly mediasoup: MediasoupService,
    private readonly captions: CaptionsService,
    private readonly transcript: TranscriptService,
  ) { }

  //captions come back from the caption service tagged with the speaker; send them to everyone in the room.
  //finals with text also go into the room's transcript
  afterInit() {
    this.captions.onCaption(({ roomId, streamId, ...caption }) => {
      this.server.to(roomId).emit('caption', caption);
      //a late final for a room that has already emptied (and been cleared) is not kept
      if (caption.isFinal && caption.text && this.mediasoup.getRouter(roomId)) {
        const entry = this.transcript.add(roomId, {
          id: `${streamId}:${caption.segmentId}`,
          socketId: caption.socketId,
          userId: caption.userId,
          userName: caption.userName,
          text: caption.text,
          startedAt: caption.startedAt,
        });
        this.server.to(roomId).emit('transcript-line', entry);
      }
    });
  }

  handleConnection(socket: Socket) {
    this.logger.log(`socket ${socket.id} connected`);
  } // there is where jwt will be checked later

  @SubscribeMessage('join')
  join(@ConnectedSocket() socket: Socket, @MessageBody() body: JoinCallDto) {
    return respond(async () => {
      if (socket.data.roomId) {
        throw new Error('This connection is already in a room');
      }

      const allowed = await this.rooms.isParticipant(body.roomId, body.userId);
      if (!allowed) {
        throw new Error('You are not a participant of this room');
      }

      const router = await this.mediasoup.getOrCreateRouter(body.roomId);

      socket.data.roomId = body.roomId;
      socket.data.userId = body.userId;
      socket.data.userName = body.userName;

      const others = await this.server.in(body.roomId).fetchSockets();
      await socket.join(body.roomId);

      socket.to(body.roomId).emit('peer-joined', {
        socketId: socket.id,
        userId: body.userId,
      });
      this.logger.log(`user ${body.userId} joined room ${body.roomId} (socket ${socket.id})`);

      return {
        rtpCapabilities: router.rtpCapabilities,
        peers: others.map((peer) => ({ socketId: peer.id, userId: peer.data.userId })),
        producers: this.mediasoup.getProducers(body.roomId, socket.id),
        transcript: this.transcript.get(body.roomId),
      };
    });
  }

  @SubscribeMessage('leave')
  async leave(@ConnectedSocket() socket: Socket) {
    await this.leaveRoom(socket);
    return { ok: true };
  }

  async handleDisconnect(socket: Socket) {
    this.logger.log(`socket ${socket.id} disconnected`);
    await this.leaveRoom(socket);
  }

  private async leaveRoom(socket: Socket) {
    const roomId: string | undefined = socket.data.roomId;
    if (!roomId) {
      return;
    }
    this.mediasoup.closePeer(socket.id);
    this.captions.stopStreamsFor(socket.id);
    socket.to(roomId).emit('peer-left', {
      socketId: socket.id,
      userId: socket.data.userId,
    });
    await socket.leave(roomId);
    socket.data.roomId = undefined;
    socket.data.userId = undefined;
    socket.data.userName = undefined;

    const remaining = await this.server.in(roomId).fetchSockets();
    if (remaining.length === 0) {
      this.mediasoup.closeRouter(roomId);
      //handles memory leaks because a last final transcript recieves after avg of 15 sec 
      // and if everyone leaves the transcript will be in memory for ever 
      this.transcript.clear(roomId);
    }
  }

  @SubscribeMessage('create-transport')
  createTransport(@ConnectedSocket() socket: Socket, @MessageBody() body: CreateTransportDto) {
    return respond(async () => {
      const roomId = requireRoom(socket);
      const transport = await this.mediasoup.createWebRtcTransport(roomId, socket.id, body.direction);
      //the 4 things mediasoup-client needs to build its side.
      return {
        id: transport.id,
        iceParameters: transport.iceParameters,
        iceCandidates: transport.iceCandidates,
        dtlsParameters: transport.dtlsParameters,
      };
    });
  }

  @SubscribeMessage('connect-transport')
  connectTransport(@ConnectedSocket() socket: Socket, @MessageBody() body: ConnectTransportDto) {
    return respond(async () => {
      await this.mediasoup.connectTransport(socket.id, body.transportId, body.dtlsParameters);
      return {};
    });
  }

  @SubscribeMessage('produce')
  produce(@ConnectedSocket() socket: Socket, @MessageBody() body: ProduceDto) {
    return respond(async () => {
      const roomId = requireRoom(socket);
      const producer = await this.mediasoup.produce(socket.id, body.transportId, body.kind, body.rtpParameters);
      socket.to(roomId).emit('new-producer', {
        producerId: producer.id,
        socketId: socket.id,
        userId: socket.data.userId,
        kind: producer.kind,
      });

      //not awaited: the browser's produce must not wait for (or fail because of) the caption service
      if (producer.kind === 'audio') {
        void this.captions.startStream(producer.id, {
          roomId,
          socketId: socket.id,
          userId: socket.data.userId,
          userName: socket.data.userName || 'Unknown',
        });
      }

      return { id: producer.id };
    });
  }

  @SubscribeMessage('consume')
  consume(@ConnectedSocket() socket: Socket, @MessageBody() body: ConsumeDto) {
    return respond(async () => {
      requireRoom(socket);
      const consumer = await this.mediasoup.consume(socket.id, body.transportId, body.producerId, body.rtpCapabilities);
      consumer.on('producerclose', () => {
        socket.emit('consumer-closed', {
          consumerId: consumer.id,
          producerId: consumer.producerId,
        });
      });

      return {
        id: consumer.id,
        producerId: consumer.producerId,
        kind: consumer.kind,
        rtpParameters: consumer.rtpParameters,
      };
    });
  }

  @SubscribeMessage('resume-consumer')
  resumeConsumer(@ConnectedSocket() socket: Socket, @MessageBody() body: ResumeConsumerDto) {
    return respond(async () => {
      await this.mediasoup.resumeConsumer(socket.id, body.consumerId);
      return {};
    });
  }

  @SubscribeMessage('chat-message')
  chatMessage(@ConnectedSocket() socket: Socket, @MessageBody() body: ChatMessageDto) {
    return respond(() => {
      const roomId = requireRoom(socket);
      const text = body.text.trim();
      if (!text) {
        throw new Error('Message is empty');
      }

      const message = {
        id: crypto.randomUUID(),
        text,
        userId: socket.data.userId,
        userName: socket.data.userName || 'Unknown',
        sentAt: new Date().toISOString(),
      };

      this.server.to(roomId).emit('chat-message', message);
      return {};
    });
  }
}
