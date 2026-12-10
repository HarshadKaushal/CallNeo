import type { ConfigService } from '@nestjs/config';
import type { MediasoupService } from '../mediasoup/mediasoup.service.js';
import { CaptionsService, type CaptionSocket, type RoomCaption } from './captions.service.js';

class FakeSocket implements CaptionSocket {
  sent: Record<string, unknown>[] = [];
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;

  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.onclose?.();
  }
  receive(message: object) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
}

const meta = { roomId: 'room-1', socketId: 'sock-1', userId: 'user-1', userName: 'Asha' };
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(env: Record<string, string> = {}) {
  const config = { get: (key: string) => env[key] } as unknown as ConfigService;
  const mediasoup = {
    captionPayloadType: vi.fn(() => 100),
    createCaptionConsumer: vi.fn(async () => ({ transportId: 'plain-1', payloadType: 100 })),
    closeCaptionTransport: vi.fn(),
    getProducer: vi.fn(() => ({})),
  };
  const service = new CaptionsService(config, mediasoup as unknown as MediasoupService);
  const sockets: FakeSocket[] = [];
  service.socketFactory = () => {
    const socket = new FakeSocket();
    sockets.push(socket);
    return socket;
  };
  const captions: RoomCaption[] = [];
  service.onCaption((caption) => captions.push(caption));
  return { service, mediasoup, sockets, captions };
}

async function startConnected() {
  const ctx = setup();
  ctx.service.onModuleInit();
  ctx.sockets[0].onopen?.();
  const started = ctx.service.startStream('prod-1', meta);
  await flush();
  ctx.sockets[0].receive({ type: 'opened', streamId: 'prod-1', port: 5200 });
  await started;
  return ctx;
}

describe('CaptionsService', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('opens a stream with the router payload type, then connects mediasoup to the returned port', async () => {
    const { service, sockets, mediasoup } = await startConnected();
    expect(sockets[0].sent[0]).toEqual({ type: 'open', streamId: 'prod-1', payloadType: 100 });
    expect(mediasoup.createCaptionConsumer).toHaveBeenCalledWith('prod-1', 5200);
    service.onModuleDestroy();
  });

  it('maps caption messages to the speaker and room', async () => {
    const { service, sockets, captions } = await startConnected();
    const startedAt = Date.UTC(2026, 11, 9, 6, 30, 5);
    sockets[0].receive({ type: 'caption', streamId: 'prod-1', segmentId: 3, text: 'kal milte hain', isFinal: false, startedAt });
    sockets[0].receive({ type: 'caption', streamId: 'prod-1', segmentId: 3, text: 'Kal milte hain.', isFinal: true, startedAt });
    const common = { ...meta, streamId: 'prod-1', segmentId: 3, startedAt: '2026-12-09T06:30:05.000Z' };
    expect(captions).toEqual([
      { ...common, text: 'kal milte hain', isFinal: false },
      { ...common, text: 'Kal milte hain.', isFinal: true },
    ]);
    service.onModuleDestroy();
  });

  it('ignores captions for unknown streams and invalid JSON', async () => {
    const { service, sockets, captions } = await startConnected();
    sockets[0].receive({ type: 'caption', streamId: 'other', segmentId: 0, text: 'x', isFinal: true });
    sockets[0].onmessage?.({ data: 'not json' });
    expect(captions).toEqual([]);
    service.onModuleDestroy();
  });

  it('stops a socket\'s streams, and still delivers the final the service flushes on close', async () => {
    const { service, sockets, mediasoup, captions } = await startConnected();
    service.stopStreamsFor('sock-1');
    expect(mediasoup.closeCaptionTransport).toHaveBeenCalledWith('plain-1');
    expect(sockets[0].sent.at(-1)).toEqual({ type: 'close', streamId: 'prod-1' });
    sockets[0].receive({ type: 'caption', streamId: 'prod-1', segmentId: 4, text: 'bye', isFinal: true, startedAt: 0 });
    expect(captions).toEqual([
      { ...meta, streamId: 'prod-1', segmentId: 4, text: 'bye', isFinal: true, startedAt: '1970-01-01T00:00:00.000Z' },
    ]);
    service.onModuleDestroy();
  });

  it('waits for the service, then opens streams that started while it was down', async () => {
    vi.useFakeTimers();
    const { service, sockets, mediasoup } = setup();
    service.onModuleInit();
    sockets[0].onclose?.(); //connection refused
    await service.startStream('prod-1', meta); //returns at once; nothing sent
    expect(sockets[0].sent).toEqual([]);

    await vi.advanceTimersByTimeAsync(1_000); //reconnect attempt
    expect(sockets).toHaveLength(2);
    sockets[1].onopen?.();
    expect(sockets[1].sent[0]).toEqual({ type: 'open', streamId: 'prod-1', payloadType: 100 });
    sockets[1].receive({ type: 'opened', streamId: 'prod-1', port: 5202 });
    await vi.advanceTimersByTimeAsync(0);
    expect(mediasoup.createCaptionConsumer).toHaveBeenCalledWith('prod-1', 5202);
    service.onModuleDestroy();
  });

  it('closes the PlainTransport when the service drops, and reopens on reconnect', async () => {
    vi.useFakeTimers();
    const { service, sockets, mediasoup } = setup();
    service.onModuleInit();
    sockets[0].onopen?.();
    const started = service.startStream('prod-1', meta);
    await vi.advanceTimersByTimeAsync(0);
    sockets[0].receive({ type: 'opened', streamId: 'prod-1', port: 5200 });
    await started;

    sockets[0].close();
    expect(mediasoup.closeCaptionTransport).toHaveBeenCalledWith('plain-1');
    await vi.advanceTimersByTimeAsync(1_000);
    sockets[1].onopen?.();
    expect(sockets[1].sent[0]).toEqual({ type: 'open', streamId: 'prod-1', payloadType: 100 });
    service.onModuleDestroy();
  });

  it('does nothing when CAPTIONS_ENABLED=false', async () => {
    const { service, sockets, mediasoup } = setup({ CAPTIONS_ENABLED: 'false' });
    service.onModuleInit();
    await service.startStream('prod-1', meta);
    expect(sockets).toHaveLength(0);
    expect(mediasoup.captionPayloadType).not.toHaveBeenCalled();
  });

  it('gives up on an open the service never answers, without throwing', async () => {
    vi.useFakeTimers();
    const { service, sockets, mediasoup } = setup();
    service.onModuleInit();
    sockets[0].onopen?.();
    const started = service.startStream('prod-1', meta);
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(started).resolves.toBeUndefined();
    expect(mediasoup.createCaptionConsumer).not.toHaveBeenCalled();
    service.onModuleDestroy();
  });
});
