import argparse
import os
import select
import subprocess
import sys
import time


def read_until(process, expected, timeout=10):
    output = bytearray()
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        ready, _, _ = select.select([process.stdout], [], [], 0.1)
        if not ready:
            if process.poll() is not None:
                break
            continue
        chunk = os.read(process.stdout.fileno(), 4096)
        if not chunk:
            break
        output.extend(chunk)
        if expected in output:
            return bytes(output)
    raise RuntimeError(
        f"Timed out waiting for {expected!r}; output was:\n"
        + output.decode("utf-8", errors="replace")
    )


def run_command(process, command):
    process.stdin.write(command.encode("ascii") + b"\r")
    process.stdin.flush()
    return read_until(process, b"fakeos> ")


def start_qemu(qemu, iso, disk):
    process = subprocess.Popen(
        [
            qemu,
            "-accel", "tcg",
            "-m", "64M",
            "-cdrom", iso,
            "-boot", "d",
            "-drive", f"file={disk},format=raw,if=ide,index=0",
            "-display", "none",
            "-monitor", "none",
            "-serial", "stdio",
            "-no-reboot",
        ],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        bufsize=0,
    )
    try:
        boot_output = read_until(process, b"fakeos> ")
        if b"Tiny OS booted." not in boot_output:
            raise RuntimeError("Kernel prompt appeared without the expected boot message.")
        if b"TinyFS mounted" not in boot_output:
            raise RuntimeError(f"TinyFS did not mount:\n{boot_output.decode(errors='replace')}")
    except Exception:
        stop_qemu(process)
        raise
    return process


def stop_qemu(process):
    if process and process.poll() is None:
        process.terminate()
        process.wait(timeout=3)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--qemu", required=True)
    parser.add_argument("--iso", required=True)
    parser.add_argument("--disk", required=True)
    arguments = parser.parse_args()

    process = None
    try:
        process = start_qemu(arguments.qemu, arguments.iso, arguments.disk)

        help_output = run_command(process, "help")
        if b"Commands: help" not in help_output:
            raise RuntimeError("The help command did not print the command list.")

        run_command(process, "write memo.txt hello from disk")
        cat_output = run_command(process, "cat memo.txt")
        if b"hello from disk" not in cat_output:
            raise RuntimeError("The disk file did not retain its contents.")

        list_output = run_command(process, "ls")
        if b"memo.txt" not in list_output:
            raise RuntimeError("The ls command did not list the disk file.")

        run_command(process, "write reboot.txt survives a reboot")
        stop_qemu(process)
        process = start_qemu(arguments.qemu, arguments.iso, arguments.disk)

        reboot_output = run_command(process, "cat reboot.txt")
        if b"survives a reboot" not in reboot_output:
            raise RuntimeError("The disk file did not survive a QEMU reboot.")

        run_command(process, "rm reboot.txt")
        run_command(process, "rm memo.txt")
        missing_output = run_command(process, "cat memo.txt")
        if b"File not found." not in missing_output:
            raise RuntimeError("The rm command did not remove the disk file.")

        print("QEMU smoke test passed: boot, shell, and persistent disk files.")
    finally:
        stop_qemu(process)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"QEMU smoke test failed: {error}", file=sys.stderr)
        raise SystemExit(1)
