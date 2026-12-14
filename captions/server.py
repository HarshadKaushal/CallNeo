"""Caption service: WebSocket on 127.0.0.1:5100, one JSON message per frame.

    backend -> service  {"type":"open","streamId","payloadType"}   start ffmpeg on a free UDP port
    service -> backend  {"type":"opened","streamId","port"}         send the stream's RTP there (RTCP on port+1)
    service -> backend  {"type":"error","streamId","error"}         open failed
    backend -> service  {"type":"close","streamId"}                 stop ffmpeg, flush a final
    service -> backend  {"type":"caption","streamId","segmentId","text","isFinal","startedAt"}
                     startedAt: epoch ms when the segment's speech began

Streams belong to the connection that opened them; if it drops, they are closed.

usage (from the repo root):
    captions\\.venv\\Scripts\\python.exe -m captions.server [--port 5100] [--threads 4] [--language hi] [--no-apex]
"""
import argparse
import asyncio
import json
import logging

from websockets.asyncio.server import serve
from websockets.exceptions import ConnectionClosed

from .engine import Engine
from . import rtp_input
from .rtp_input import RtpInput

log = logging.getLogger("captions.server")


class Connection:
    def __init__(self, ws, engine: Engine):
        self.ws, self.engine = ws, engine
        self.loop = asyncio.get_running_loop()
        self.out: asyncio.Queue = asyncio.Queue()
        self.inputs: dict[str, RtpInput] = {}

    def emit(self, msg: dict):
        """Thread-safe: engine and Apex threads call this."""
        self.loop.call_soon_threadsafe(self.out.put_nowait, msg)

    async def sender(self):
        while True:
            msg = await self.out.get()
            try:
                await self.ws.send(json.dumps(msg, ensure_ascii=False))
            except ConnectionClosed:
                return

    async def open(self, stream_id: str, payload_type: int):
        if stream_id in self.inputs:
            await self.close(stream_id)
        seg = self.engine.open(stream_id, self.emit)
        try:
            inp = await asyncio.to_thread(RtpInput, stream_id, payload_type, seg.push)
        except Exception as e:
            log.exception("stream %s: open failed", stream_id)
            self.engine.close(stream_id)
            self.emit({"type": "error", "streamId": stream_id, "error": str(e)})
            return
        self.inputs[stream_id] = inp
        self.emit({"type": "opened", "streamId": stream_id, "port": inp.port})

    async def close(self, stream_id: str):
        inp = self.inputs.pop(stream_id, None)
        if inp:
            await asyncio.to_thread(inp.close)
        self.engine.close(stream_id)

    async def run(self):
        peer = self.ws.remote_address
        log.info("backend connected from %s", peer)
        sender = asyncio.create_task(self.sender())
        try:
            async for raw in self.ws:
                try:
                    msg = json.loads(raw)
                    kind, stream_id = msg.get("type"), str(msg.get("streamId", ""))
                    if not stream_id:
                        raise ValueError("streamId missing")
                    if kind == "open":
                        await self.open(stream_id, int(msg["payloadType"]))
                    elif kind == "close":
                        await self.close(stream_id)
                    else:
                        raise ValueError(f"unknown message type {kind!r}")
                except (ValueError, KeyError, TypeError) as e:
                    log.warning("bad message %r: %s", raw[:200], e)
        except ConnectionClosed:
            pass
        finally:
            log.info("backend %s disconnected; closing %d streams", peer, len(self.inputs))
            for stream_id in list(self.inputs):
                await self.close(stream_id)
            sender.cancel()


async def main_async(a):
    rtp_input.LISTEN_HOST = a.host  # receive RTP on the same address as the WebSocket
    engine = await asyncio.to_thread(Engine, a.threads, a.pause, a.max_utt, not a.no_apex, a.language)

    async def handler(ws):
        await Connection(ws, engine).run()

    async with serve(handler, a.host, a.port, max_size=2**16) as server:
        log.info("caption service ready on ws://%s:%d", a.host, a.port)
        await server.serve_forever()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=5100)
    ap.add_argument("--threads", type=int, default=4, help="CPU threads for Nemotron")
    ap.add_argument("--pause", type=float, default=0.8, help="silence (s) that ends an utterance")
    ap.add_argument("--max-utt", type=float, default=15.0, help="force a final after this many seconds")
    ap.add_argument("--language", default="hi",
                    help='Nemotron language hint: "hi" (default; English words still come through) or "auto"')
    ap.add_argument("--no-apex", action="store_true", help="live text only; finals repeat it")
    a = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname).1s %(name)s: %(message)s",
                        datefmt="%H:%M:%S")
    try:
        asyncio.run(main_async(a))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
