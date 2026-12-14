"""RTP (Opus) in, 16 kHz mono PCM out, one ffmpeg process per stream.

    mediasoup PlainTransport ─► UDP LISTEN_HOST:<port> (RTCP on port+1) ─► ffmpeg ─► s16le on stdout
                                                                           └─► reader thread ─► on_chunk(float32[1600])

ffmpeg is started before the backend connects its transport, so it is already
listening when the first RTP packet arrives.
"""

import logging
import socket
import subprocess
import sys
import threading
from pathlib import Path

import numpy as np

from .engine import CHUNK_SAMPLES

PORT_MIN, PORT_MAX = 5200, 5298  # even RTP ports; RTCP uses port + 1
SDP_DIR = Path(__file__).resolve().parent / ".sdp"
FFMPEG = "ffmpeg"

log = logging.getLogger("captions.rtp")
_lock = threading.Lock()
_used: set[int] = set()

# address ffmpeg receives RTP on; server.py sets it to its --host so a backend on
# another machine (e.g. over Tailscale) can reach it
LISTEN_HOST = "127.0.0.1"


def _udp_free(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.bind((LISTEN_HOST, port))
            return True
        except OSError:
            return False


def allocate_port() -> int:
    with _lock:
        for port in range(PORT_MIN, PORT_MAX + 1, 2):
            if port not in _used and _udp_free(port) and _udp_free(port + 1):
                _used.add(port)
                return port
    raise RuntimeError(f"no free UDP port pair in {PORT_MIN}-{PORT_MAX + 1}")


def release_port(port: int):
    with _lock:
        _used.discard(port)


_job = None


def _die_with_us(proc: subprocess.Popen):
    """Windows: put ffmpeg in a job object that kills it when this process exits, even on a hard kill."""
    global _job
    if sys.platform != "win32":
        return
    import ctypes
    from ctypes import wintypes

    class Basic(ctypes.Structure):
        _fields_ = [
            ("PerProcessUserTimeLimit", ctypes.c_int64),
            ("PerJobUserTimeLimit", ctypes.c_int64),
            ("LimitFlags", wintypes.DWORD),
            ("MinimumWorkingSetSize", ctypes.c_size_t),
            ("MaximumWorkingSetSize", ctypes.c_size_t),
            ("ActiveProcessLimit", wintypes.DWORD),
            ("Affinity", ctypes.c_size_t),
            ("PriorityClass", wintypes.DWORD),
            ("SchedulingClass", wintypes.DWORD),
        ]

    class Extended(ctypes.Structure):
        _fields_ = [
            ("Basic", Basic),
            ("IoInfo", ctypes.c_uint64 * 6),
            ("ProcessMemoryLimit", ctypes.c_size_t),
            ("JobMemoryLimit", ctypes.c_size_t),
            ("PeakProcessMemoryUsed", ctypes.c_size_t),
            ("PeakJobMemoryUsed", ctypes.c_size_t),
        ]

    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    k32.CreateJobObjectW.restype = wintypes.HANDLE
    k32.SetInformationJobObject.argtypes = [
        wintypes.HANDLE,
        ctypes.c_int,
        ctypes.c_void_p,
        wintypes.DWORD,
    ]
    k32.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    with _lock:
        if _job is None:
            job = k32.CreateJobObjectW(None, None)
            info = Extended()
            info.Basic.LimitFlags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            if not job or not k32.SetInformationJobObject(
                job, 9, ctypes.byref(info), ctypes.sizeof(info)
            ):
                log.warning(
                    "could not create a job object (error %d); ffmpeg may outlive a crash",
                    ctypes.get_last_error(),
                )
                return
            _job = job  # never closed: Windows closes it, killing ffmpeg, when this process exits
    if not k32.AssignProcessToJobObject(_job, int(proc._handle)):
        log.warning(
            "could not tie ffmpeg %d to this process (error %d)",
            proc.pid,
            ctypes.get_last_error(),
        )


def sdp_text(port: int, payload_type: int) -> str:
    return "\n".join(
        [
            "v=0",
            f"o=- 0 0 IN IP4 {LISTEN_HOST}",
            "s=CallNeo captions",
            f"c=IN IP4 {LISTEN_HOST}",
            "t=0 0",
            f"m=audio {port} RTP/AVP {payload_type}",
            f"a=rtpmap:{payload_type} opus/48000/2",
            "",
        ]
    )


class RtpInput:
    def __init__(self, stream_id: str, payload_type: int, on_chunk):
        self.stream_id, self.on_chunk = stream_id, on_chunk
        self.closed = False
        self.port = allocate_port()
        try:
            SDP_DIR.mkdir(exist_ok=True)
            self.sdp = SDP_DIR / f"{stream_id}.sdp"
            self.sdp.write_text(sdp_text(self.port, payload_type), encoding="ascii")
            self.proc = subprocess.Popen(
                [
                    FFMPEG,
                    "-hide_banner",
                    "-nostdin",
                    "-loglevel",
                    "error",
                    "-protocol_whitelist",
                    "file,udp,rtp",
                    # start decoding at once: the codec is known from the SDP, nothing to probe
                    "-fflags",
                    "nobuffer",
                    "-probesize",
                    "32",
                    "-analyzeduration",
                    "0",
                    "-i",
                    str(self.sdp),
                    "-ac",
                    "1",
                    "-ar",
                    "16000",
                    "-f",
                    "s16le",
                    "-flush_packets",
                    "1",
                    "-",
                ],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                creationflags=subprocess.CREATE_NO_WINDOW
                if sys.platform == "win32"
                else 0,
            )
        except Exception:
            release_port(self.port)
            raise
        _die_with_us(self.proc)
        threading.Thread(
            target=self._read, name=f"rtp-{stream_id[:8]}", daemon=True
        ).start()
        threading.Thread(
            target=self._stderr, name=f"ffmpeg-{stream_id[:8]}", daemon=True
        ).start()
        log.info(
            "stream %s: ffmpeg pid %d listening on %s:%d (pt %d)",
            stream_id,
            self.proc.pid,
            LISTEN_HOST,
            self.port,
            payload_type,
        )

    def _read(self):
        nbytes = CHUNK_SAMPLES * 2
        out = self.proc.stdout
        while True:
            data = out.read(nbytes)  # blocks until a full 100 ms chunk or EOF
            if len(data) < nbytes:
                break
            self.on_chunk(
                np.frombuffer(data, dtype=np.int16).astype(np.float32) / 32768.0
            )
        if not self.closed:
            log.warning(
                "stream %s: ffmpeg exited unexpectedly (code %s)",
                self.stream_id,
                self.proc.wait(),
            )

    def _stderr(self):
        for line in self.proc.stderr:
            text = line.decode(errors="replace").rstrip()
            if text:
                log.warning("stream %s ffmpeg: %s", self.stream_id[:8], text)

    def close(self):
        if self.closed:
            return
        self.closed = True
        self.proc.kill()
        try:
            self.proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            log.warning("stream %s: ffmpeg did not exit", self.stream_id)
        self.sdp.unlink(missing_ok=True)
        release_port(self.port)
