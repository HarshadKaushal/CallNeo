"""Test client: stream a WAV file to the caption service as Opus RTP and print the captions.

    captions\\.venv\\Scripts\\python.exe -m captions.tools.send_wav research/asr-bench/data/mixed/coshe_110.wav

Plays the file in real time (ffmpeg -re), like the backend's PlainTransport would.
Grey = live text, bold = final. Times are seconds since the file started playing.
"""

import argparse
import asyncio
import json
import os
import subprocess
import time

from websockets.asyncio.client import connect

PT = 100
GREY, BOLD, RESET, CLEAR = "\x1b[90m", "\x1b[1m", "\x1b[0m", "\r\x1b[2K"


async def main_async(a):
    os.system("")  # ANSI escapes in the Windows console
    async with connect(a.url) as ws:
        stream_id = f"test-{int(time.time())}"
        await ws.send(
            json.dumps({"type": "open", "streamId": stream_id, "payloadType": PT})
        )
        msg = json.loads(await ws.recv())
        if msg.get("type") != "opened":
            raise SystemExit(f"open failed: {msg}")
        port = msg["port"]
        print(f"stream {stream_id} -> rtp://127.0.0.1:{port}")
        ff = subprocess.Popen(
            [
                "ffmpeg",
                "-hide_banner",
                "-loglevel",
                "error",
                "-re",
                "-i",
                a.wav,
                "-c:a",
                "libopus",
                "-b:a",
                "32k",
                "-ar",
                "48000",
                "-ac",
                "2",
                "-payload_type",
                str(PT),
                "-f",
                "rtp",
                f"rtp://127.0.0.1:{port}?rtcpport={port + 1}",
            ],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
        )  # it prints its SDP
        t0 = time.perf_counter()
        ended = closed_at = None
        finals = 0

        async def stop_after_playback():
            nonlocal ended, closed_at
            await asyncio.to_thread(ff.wait)
            ended = time.perf_counter() - t0
            print(
                f"{CLEAR}{GREY}-- file ended at {ended:.1f}s; closing in {a.linger}s --{RESET}"
            )
            await asyncio.sleep(a.linger)
            await ws.send(json.dumps({"type": "close", "streamId": stream_id}))
            closed_at = time.perf_counter()

        stopper = asyncio.create_task(stop_after_playback())
        try:
            while closed_at is None or time.perf_counter() - closed_at < a.wait_final:
                try:
                    msg = json.loads(await asyncio.wait_for(ws.recv(), 0.5))
                except (asyncio.TimeoutError, TimeoutError):
                    continue
                if msg.get("type") != "caption":
                    print(f"{CLEAR}{msg}", flush=True)
                    continue
                t = time.perf_counter() - t0
                if msg["isFinal"]:
                    finals += 1
                    note = f" (+{t - ended:.1f}s after file end)" if ended else ""
                    print(
                        f"{CLEAR}{BOLD}[{t:5.1f}s #{msg['segmentId']}] {msg['text'] or '(dropped)'}{RESET}{GREY}{note}{RESET}",
                        flush=True,
                    )
                else:
                    print(
                        f"{CLEAR}{GREY}[{t:5.1f}s #{msg['segmentId']}] {msg['text']}{RESET}",
                        end="",
                        flush=True,
                    )
        finally:
            ff.kill()
        print(f"\n{finals} finals")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("wav")
    ap.add_argument("--url", default="ws://127.0.0.1:5100")
    ap.add_argument(
        "--linger",
        type=float,
        default=2.0,
        help="seconds to wait after playback before closing",
    )
    ap.add_argument(
        "--wait-final",
        type=float,
        default=8.0,
        help="seconds to wait for more captions after close",
    )
    asyncio.run(main_async(ap.parse_args()))


if __name__ == "__main__":
    main()
