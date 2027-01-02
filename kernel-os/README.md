# Tiny OS

A minimal 32-bit x86 hobby operating system. It boots through GRUB in QEMU, writes to VGA text mode, accepts PS/2 keyboard input, and includes a small command shell with a disk-backed file system.

This is a learning kernel, not a general-purpose OS. Its tiny fixed-size TinyFS is designed for this project and is not compatible with host file systems. It supports up to 8 files of 511 bytes each. It targets desktop/laptop emulation in QEMU; it does not target phones or physical hardware yet.

## Requirements

On Ubuntu or Debian:

```sh
sudo apt install gcc make grub-common grub-pc-bin xorriso qemu-system-x86
```

## Build and run

From this directory:

```sh
make
make run
```

QEMU opens the OS in a virtual machine. Click its window and type `help`. The run target creates `tiny-os.img` in this directory and keeps it between runs, so files survive a reboot of the virtual machine. The image is ignored by Git and is not removed by `make clean`.

To run the headless boot-and-shell smoke test:

```sh
make test
```

The smoke test uses a disposable disk image and verifies that a saved file survives a QEMU restart.

## Commands

- `help` — show available commands
- `about` — describe the kernel
- `clear` — clear the terminal
- `echo TEXT` — print text
- `ls` — list files on the virtual disk
- `write NAME TEXT` — create or replace a disk file
- `cat NAME` — print a disk file
- `rm NAME` — delete a disk file
- `halt` — stop the CPU

The kernel uses GRUB's Multiboot v1 handoff, VGA text memory for the virtual display, PS/2 scan codes for keyboard input, polling ATA PIO for its virtual IDE disk, and COM1 serial input/output for automated QEMU testing.
