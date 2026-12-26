"""Runs a command in a terminal of its own: bridge.py <rows> <columns> <command...>

What comes on stdin is typed there. When stdin closes, the command has to end.
"""

import fcntl
import os
import pty
import select
import signal
import struct
import sys
import termios
import time

GRACE_S = 3


def pump(terminal: int) -> None:
    while True:
        ready, _, _ = select.select([terminal, 0], [], [])
        if terminal in ready:
            try:
                output = os.read(terminal, 65536)
            except OSError:  # Linux reports the end of the command this way
                return
            if not output:
                return
            os.write(1, output)
        if 0 in ready:
            keys = os.read(0, 65536)
            if not keys:
                return
            os.write(terminal, keys)


def main() -> None:
    size = struct.pack("HHHH", int(sys.argv[1]), int(sys.argv[2]), 0, 0)
    pid, terminal = pty.fork()
    if pid == 0:
        fcntl.ioctl(0, termios.TIOCSWINSZ, size)
        os.execvp(sys.argv[3], sys.argv[3:])
    pump(terminal)
    os.kill(pid, signal.SIGTERM)
    # On macOS the command cannot end while its output waits here.
    os.close(terminal)
    deadline = time.monotonic() + GRACE_S
    while os.waitpid(pid, os.WNOHANG) == (0, 0):
        if time.monotonic() > deadline:
            os.kill(pid, signal.SIGKILL)
        time.sleep(0.05)


main()
