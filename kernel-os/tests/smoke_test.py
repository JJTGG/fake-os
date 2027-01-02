import argparse
import os
import re
import select
import socket
import subprocess
import sys
import tempfile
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


def monitor_read_until(monitor, expected, timeout=5):
    output = bytearray()
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        chunk = monitor.recv(4096)
        if not chunk:
            break
        output.extend(chunk)
        if expected in output:
            return bytes(output)
    raise RuntimeError(
        f"Timed out waiting for monitor output {expected!r}; got:\n"
        + output.decode("utf-8", errors="replace")
    )


def connect_monitor(path):
    monitor = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    monitor.settimeout(0.2)
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        try:
            monitor.connect(path)
            monitor.settimeout(2)
            monitor_read_until(monitor, b"(qemu)")
            return monitor
        except (FileNotFoundError, ConnectionRefusedError, socket.timeout):
            time.sleep(0.05)
    monitor.close()
    raise RuntimeError("Could not connect to the QEMU monitor.")


def monitor_command(monitor, command):
    monitor.sendall(command.encode("ascii") + b"\n")
    return monitor_read_until(monitor, b"(qemu)")


def type_with_keyboard(process, monitor, text):
    for key in text:
        monitor_command(monitor, f"sendkey {key}")
        time.sleep(0.12)
    monitor_command(monitor, "sendkey ret")
    return read_until(process, b"fakeos> ")


def start_qemu(qemu, iso, disk, monitor_path):
    process = subprocess.Popen(
        [
            qemu,
            "-accel", "tcg",
            "-m", "64M",
            "-cdrom", iso,
            "-boot", "d",
            "-drive", f"file={disk},format=raw,if=ide,index=0",
            "-display", "none",
            "-monitor", f"unix:{monitor_path},server=on,wait=off",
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
        if b"4 GiB identity map enabled" not in boot_output:
            raise RuntimeError(f"Paging did not initialize:\n{boot_output.decode(errors='replace')}")
        if b"PS/2 keyboard enabled" not in boot_output:
            raise RuntimeError(f"Interrupts did not initialize:\n{boot_output.decode(errors='replace')}")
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

    with tempfile.TemporaryDirectory(prefix="fake-os-monitor-") as monitor_dir:
        process = None
        monitor = None
        try:
            process = start_qemu(
                arguments.qemu,
                arguments.iso,
                arguments.disk,
                os.path.join(monitor_dir, "first.sock"),
            )
            monitor = connect_monitor(os.path.join(monitor_dir, "first.sock"))

            keyboard_output = type_with_keyboard(process, monitor, "about")
            if b"Tiny OS: a small 32-bit x86 kernel" not in keyboard_output:
                raise RuntimeError("PS/2 keyboard input did not execute a shell command.")

            help_output = run_command(process, "help")
            if (
                b"Commands: help" not in help_output
                or b"uptime" not in help_output
                or b"memtest" not in help_output
                or b"paging" not in help_output
            ):
                raise RuntimeError("The help command did not print the command list.")

            paging_output = run_command(process, "paging")
            if b"Identity paging is active for 4 GiB" not in paging_output:
                raise RuntimeError("The paging command did not report active identity paging.")

            time.sleep(1.05)
            uptime_output = run_command(process, "uptime")
            uptime_match = re.search(rb"Uptime: (\d+) seconds", uptime_output)
            if not uptime_match or int(uptime_match.group(1)) < 1:
                raise RuntimeError("The PIT timer did not advance system uptime.")

            memory_output = run_command(process, "mem")
            if (
                b"Managed physical memory:" not in memory_output
                or b"Free physical memory:" not in memory_output
            ):
                raise RuntimeError("The memory command did not report allocator state.")
            free_before = re.search(rb"Free physical memory: (\d+) KiB", memory_output)
            if not free_before:
                raise RuntimeError("Could not read the initial free-memory count.")

            memory_test_output = run_command(process, "memtest")
            if b"Memory allocator test passed" not in memory_test_output:
                raise RuntimeError("The physical frame allocator test failed.")
            memory_after = run_command(process, "mem")
            free_after = re.search(rb"Free physical memory: (\d+) KiB", memory_after)
            if not free_after or free_after.group(1) != free_before.group(1):
                raise RuntimeError("The allocator test leaked physical frames.")

            run_command(process, "write memo.txt hello from disk")
            cat_output = run_command(process, "cat memo.txt")
            if b"hello from disk" not in cat_output:
                raise RuntimeError("The disk file did not retain its contents.")

            list_output = run_command(process, "ls")
            if b"memo.txt" not in list_output:
                raise RuntimeError("The ls command did not list the disk file.")

            run_command(process, "write reboot.txt survives a reboot")
            monitor.close()
            monitor = None
            stop_qemu(process)
            process = start_qemu(
                arguments.qemu,
                arguments.iso,
                arguments.disk,
                os.path.join(monitor_dir, "second.sock"),
            )

            reboot_output = run_command(process, "cat reboot.txt")
            if b"survives a reboot" not in reboot_output:
                raise RuntimeError("The disk file did not survive a QEMU reboot.")

            run_command(process, "rm reboot.txt")
            run_command(process, "rm memo.txt")
            missing_output = run_command(process, "cat memo.txt")
            if b"File not found." not in missing_output:
                raise RuntimeError("The rm command did not remove the disk file.")

            print("QEMU smoke test passed: IRQ keyboard, PIT timer, frame allocator, shell, and persistent disk.")
        finally:
            if monitor:
                monitor.close()
            stop_qemu(process)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"QEMU smoke test failed: {error}", file=sys.stderr)
        raise SystemExit(1)
