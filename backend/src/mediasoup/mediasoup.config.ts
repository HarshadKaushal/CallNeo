import { types } from 'mediasoup';

export const workerSettings: types.WorkerSettings = {
  logLevel: 'warn',
  logTags: ['info', 'ice', 'dtls', 'rtp', 'srtp', 'rtcp'],
};

export const mediaCodecs: types.RouterRtpCodecCapability[] = [
  {
    kind: 'audio',
    mimeType: 'audio/opus',
    clockRate: 48000,
    channels: 2,
  },
  {
    kind: 'video',
    mimeType: 'video/VP8',
    clockRate: 90000,
    parameters: {
      'x-google-start-bitrate': 1000,
    },
  },
];

export type RoomRouterAppData = { 
  roomId: string;
}

// 'captions' is the server-side PlainTransport that feeds one audio producer to the caption service
export type TransportDirection = 'send' | 'recv' | 'captions';
export type ClientTransportDirection = Exclude<TransportDirection, 'captions'>;

export type PeerAppData = {
  roomId: string;
  socketId: string;
};

export type TransportAppData = PeerAppData & {
  direction: TransportDirection;
};


export function webRtcTransportOptions(
  appData: TransportAppData,
): types.WebRtcTransportOptions<TransportAppData> {
  //public IP browsers connect to; on a server this must be its public IP, not 127.0.0.1
  const announcedAddress = process.env.MEDIASOUP_ANNOUNCED_IP || '127.0.0.1';
  //open this UDP+TCP range in the server firewall
  const portRange = {
    min: Number(process.env.RTC_MIN_PORT) || 40000,
    max: Number(process.env.RTC_MAX_PORT) || 40100,
  };

  return {
    listenInfos: [
      {protocol: 'udp', ip:'0.0.0.0', announcedAddress, portRange}, //ip 0.0.0.0 listens on every network card on this pc 
      {protocol: 'tcp', ip:'0.0.0.0', announcedAddress, portRange},
    ],
    preferUdp:true,
    appData,
  };
}
