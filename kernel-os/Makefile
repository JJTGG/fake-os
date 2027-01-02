CC := gcc
LD := ld
GRUB_FILE := grub-file
GRUB_MKRESCUE := grub-mkrescue
QEMU := qemu-system-i386

CFLAGS := -m32 -std=gnu11 -O2 -Wall -Wextra -Werror \
	-ffreestanding -fno-pie -fno-stack-protector -fno-builtin \
	-mno-sse -mno-mmx -mno-80387
BUILD_DIR := build
ISO_ROOT := $(BUILD_DIR)/iso
KERNEL := $(BUILD_DIR)/kernel.elf
ISO := $(BUILD_DIR)/fake-os.iso
DISK := tiny-os.img
TEST_DISK := $(BUILD_DIR)/test-disk.img

.PHONY: all run test clean

all: $(ISO)

$(BUILD_DIR):
	mkdir -p $@

$(BUILD_DIR)/boot.o: src/boot.S | $(BUILD_DIR)
	$(CC) $(CFLAGS) -c $< -o $@

$(BUILD_DIR)/interrupts.o: src/interrupts.S | $(BUILD_DIR)
	$(CC) $(CFLAGS) -c $< -o $@

$(BUILD_DIR)/kernel.o: src/kernel.c | $(BUILD_DIR)
	$(CC) $(CFLAGS) -c $< -o $@

$(KERNEL): $(BUILD_DIR)/boot.o $(BUILD_DIR)/interrupts.o $(BUILD_DIR)/kernel.o linker.ld
	$(LD) -m elf_i386 -nostdlib -T linker.ld -z max-page-size=0x1000 \
		-o $@ $(BUILD_DIR)/boot.o $(BUILD_DIR)/interrupts.o $(BUILD_DIR)/kernel.o
	$(GRUB_FILE) --is-x86-multiboot $@

$(ISO_ROOT)/boot/kernel.elf: $(KERNEL)
	mkdir -p $(ISO_ROOT)/boot
	cp $(KERNEL) $@

$(ISO_ROOT)/boot/grub/grub.cfg: boot/grub/grub.cfg
	mkdir -p $(ISO_ROOT)/boot/grub
	cp $< $@

$(ISO): $(ISO_ROOT)/boot/kernel.elf $(ISO_ROOT)/boot/grub/grub.cfg
	$(GRUB_MKRESCUE) -o $@ $(ISO_ROOT) >/dev/null 2>&1

$(DISK):
	truncate -s 1M $@

run: $(ISO) $(DISK)
	$(QEMU) -m 64M -cdrom $(ISO) -boot d \
		-drive file=$(DISK),format=raw,if=ide,index=0 \
		-serial stdio -monitor none

test: $(ISO) | $(BUILD_DIR)
	truncate -s 0 $(TEST_DISK)
	truncate -s 1M $(TEST_DISK)
	python3 tests/smoke_test.py --qemu $(QEMU) --iso $(ISO) --disk $(TEST_DISK)

clean:
	rm -rf $(BUILD_DIR)
