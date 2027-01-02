typedef unsigned char u8;
typedef unsigned short u16;
typedef unsigned int u32;

#define VGA_WIDTH 80
#define VGA_HEIGHT 25
#define VGA_MEMORY ((volatile u16 *)0xB8000)
#define COM1 0x3F8
#define PIC1_COMMAND 0x20
#define PIC1_DATA 0x21
#define PIC2_COMMAND 0xA0
#define PIC2_DATA 0xA1
#define PIT_COMMAND 0x43
#define PIT_CHANNEL0 0x40
#define PIT_FREQUENCY 1193182
#define TIMER_HZ 100
#define IRQ_TIMER_VECTOR 32
#define IRQ_KEYBOARD_VECTOR 33
#define IDT_ENTRIES 256
#define KEYBOARD_BUFFER_SIZE 128
#define ATA_DATA 0x1F0
#define ATA_ERROR 0x1F1
#define ATA_SECTOR_COUNT 0x1F2
#define ATA_LBA_LOW 0x1F3
#define ATA_LBA_MID 0x1F4
#define ATA_LBA_HIGH 0x1F5
#define ATA_DRIVE 0x1F6
#define ATA_STATUS 0x1F7
#define ATA_COMMAND 0x1F7
#define ATA_ALT_STATUS 0x3F6
#define ATA_READ_SECTORS 0x20
#define ATA_WRITE_SECTORS 0x30
#define ATA_FLUSH_CACHE 0xE7
#define SECTOR_SIZE 512
#define FILESYSTEM_DIRECTORY_LBA 1
#define FILESYSTEM_DATA_LBA 2
#define FILESYSTEM_VERSION 1
#define MAX_FILES 8
#define MAX_NAME 32
#define MAX_CONTENT SECTOR_SIZE
#define INPUT_SIZE 512

static u32 cursor_x;
static u32 cursor_y;
static u8 shift_down;
static u8 caps_lock;
static u8 filesystem_ready;
static volatile u32 timer_ticks;
static volatile u8 keyboard_buffer[KEYBOARD_BUFFER_SIZE];
static volatile u8 keyboard_head;
static volatile u8 keyboard_tail;

typedef struct __attribute__((packed)) {
    u16 offset_low;
    u16 selector;
    u8 reserved;
    u8 attributes;
    u16 offset_high;
} idt_entry;

typedef struct __attribute__((packed)) {
    u16 limit;
    u32 base;
} idt_register;

static idt_entry interrupt_table[IDT_ENTRIES];

extern void irq_timer_stub(void);
extern void irq_keyboard_stub(void);
extern void default_interrupt_stub(void);
void timer_interrupt_handler(void);
void keyboard_interrupt_handler(void);

typedef struct {
    u8 used;
    char name[MAX_NAME];
    u32 size;
    char content[MAX_CONTENT];
} ram_file;

typedef struct __attribute__((packed)) {
    u8 used;
    char name[MAX_NAME];
    u32 size;
} disk_file;

static ram_file files[MAX_FILES];
static const u8 filesystem_magic[8] = { 'T', 'I', 'N', 'Y', 'F', 'S', '0', '1' };

static inline void outb(u16 port, u8 value) {
    __asm__ volatile ("outb %0, %1" : : "a"(value), "Nd"(port));
}

static inline u8 inb(u16 port) {
    u8 value;
    __asm__ volatile ("inb %1, %0" : "=a"(value) : "Nd"(port));
    return value;
}

static inline void outw(u16 port, u16 value) {
    __asm__ volatile ("outw %0, %1" : : "a"(value), "Nd"(port));
}

static inline u16 inw(u16 port) {
    u16 value;
    __asm__ volatile ("inw %1, %0" : "=a"(value) : "Nd"(port));
    return value;
}

static void io_wait(void) {
    outb(0x80, 0);
}

void timer_interrupt_handler(void) {
    timer_ticks++;
    outb(PIC1_COMMAND, 0x20);
}

void keyboard_interrupt_handler(void) {
    u8 scan_code = inb(0x60);
    u8 next = (u8)((keyboard_head + 1) & (KEYBOARD_BUFFER_SIZE - 1));
    if (next != keyboard_tail) {
        keyboard_buffer[keyboard_head] = scan_code;
        keyboard_head = next;
    }
    outb(PIC1_COMMAND, 0x20);
}

static void idt_set_gate(u8 vector, void (*handler)(void), u16 code_selector) {
    u32 address = (u32)handler;
    interrupt_table[vector].offset_low = (u16)address;
    interrupt_table[vector].selector = code_selector;
    interrupt_table[vector].reserved = 0;
    interrupt_table[vector].attributes = 0x8E;
    interrupt_table[vector].offset_high = (u16)(address >> 16);
}

static void interrupt_table_init(void) {
    u16 code_selector;
    __asm__ volatile ("mov %%cs, %0" : "=r"(code_selector));

    for (u32 vector = 0; vector < IDT_ENTRIES; vector++) {
        idt_set_gate((u8)vector, default_interrupt_stub, code_selector);
    }
    idt_set_gate(IRQ_TIMER_VECTOR, irq_timer_stub, code_selector);
    idt_set_gate(IRQ_KEYBOARD_VECTOR, irq_keyboard_stub, code_selector);

    idt_register idtr = {
        .limit = sizeof(interrupt_table) - 1,
        .base = (u32)interrupt_table
    };
    __asm__ volatile ("lidt %0" : : "m"(idtr));
}

static void pic_init(void) {
    outb(PIC1_COMMAND, 0x11);
    io_wait();
    outb(PIC2_COMMAND, 0x11);
    io_wait();
    outb(PIC1_DATA, IRQ_TIMER_VECTOR);
    io_wait();
    outb(PIC2_DATA, 40);
    io_wait();
    outb(PIC1_DATA, 0x04);
    io_wait();
    outb(PIC2_DATA, 0x02);
    io_wait();
    outb(PIC1_DATA, 0x01);
    io_wait();
    outb(PIC2_DATA, 0x01);
    io_wait();

    outb(PIC1_DATA, 0xFC);
    outb(PIC2_DATA, 0xFF);
}

static void pit_init(void) {
    u16 divisor = (u16)(PIT_FREQUENCY / TIMER_HZ);
    outb(PIT_COMMAND, 0x36);
    outb(PIT_CHANNEL0, (u8)divisor);
    outb(PIT_CHANNEL0, (u8)(divisor >> 8));
}

static void interrupts_init(void) {
    interrupt_table_init();
    pic_init();
    pit_init();
    __asm__ volatile ("sti");
}

static int keyboard_pop(u8 *scan_code) {
    if (keyboard_tail == keyboard_head) return 0;
    *scan_code = keyboard_buffer[keyboard_tail];
    keyboard_tail = (u8)((keyboard_tail + 1) & (KEYBOARD_BUFFER_SIZE - 1));
    return 1;
}

static void ata_delay(void) {
    inb(ATA_ALT_STATUS);
    inb(ATA_ALT_STATUS);
    inb(ATA_ALT_STATUS);
    inb(ATA_ALT_STATUS);
}

static int ata_wait(u8 require_data) {
    for (u32 timeout = 0; timeout < 1000000; timeout++) {
        u8 status = inb(ATA_STATUS);
        if (status == 0 || status == 0xFF || (status & 0x01)) return 0;
        if ((status & 0x80) == 0 && (!require_data || (status & 0x08))) return 1;
    }
    return 0;
}

static int ata_select_sector(u32 lba, u8 command) {
    if (lba >= 0x10000000) return 0;
    outb(ATA_DRIVE, (u8)(0xE0 | ((lba >> 24) & 0x0F)));
    ata_delay();
    if (!ata_wait(0)) return 0;

    outb(ATA_SECTOR_COUNT, 1);
    outb(ATA_LBA_LOW, (u8)lba);
    outb(ATA_LBA_MID, (u8)(lba >> 8));
    outb(ATA_LBA_HIGH, (u8)(lba >> 16));
    outb(ATA_COMMAND, command);
    return ata_wait(1);
}

static int ata_read_sector(u32 lba, u8 *buffer) {
    if (!ata_select_sector(lba, ATA_READ_SECTORS)) return 0;

    for (u32 index = 0; index < SECTOR_SIZE / 2; index++) {
        u16 word = inw(ATA_DATA);
        buffer[index * 2] = (u8)word;
        buffer[index * 2 + 1] = (u8)(word >> 8);
    }
    return ata_wait(0);
}

static int ata_write_sector(u32 lba, const u8 *buffer) {
    if (!ata_select_sector(lba, ATA_WRITE_SECTORS)) return 0;

    for (u32 index = 0; index < SECTOR_SIZE / 2; index++) {
        u16 word = (u16)(buffer[index * 2] | ((u16)buffer[index * 2 + 1] << 8));
        outw(ATA_DATA, word);
    }
    if (!ata_wait(0)) return 0;

    outb(ATA_COMMAND, ATA_FLUSH_CACHE);
    return ata_wait(0);
}

static void serial_init(void) {
    outb(COM1 + 1, 0x00);
    outb(COM1 + 3, 0x80);
    outb(COM1 + 0, 0x03);
    outb(COM1 + 1, 0x00);
    outb(COM1 + 3, 0x03);
    outb(COM1 + 2, 0xC7);
    outb(COM1 + 4, 0x0B);
}

static void serial_put(char character) {
    while ((inb(COM1 + 5) & 0x20) == 0) {
    }
    outb(COM1, (u8)character);
}

static void update_cursor(void) {
    u16 position = (u16)(cursor_y * VGA_WIDTH + cursor_x);
    outb(0x3D4, 14);
    outb(0x3D5, (u8)(position >> 8));
    outb(0x3D4, 15);
    outb(0x3D5, (u8)position);
}

static void scroll_if_needed(void) {
    if (cursor_y < VGA_HEIGHT) return;

    for (u32 row = 1; row < VGA_HEIGHT; row++) {
        for (u32 column = 0; column < VGA_WIDTH; column++) {
            VGA_MEMORY[(row - 1) * VGA_WIDTH + column] =
                VGA_MEMORY[row * VGA_WIDTH + column];
        }
    }
    for (u32 column = 0; column < VGA_WIDTH; column++) {
        VGA_MEMORY[(VGA_HEIGHT - 1) * VGA_WIDTH + column] = 0x0F20;
    }
    cursor_y = VGA_HEIGHT - 1;
}

static void terminal_clear(void) {
    for (u32 index = 0; index < VGA_WIDTH * VGA_HEIGHT; index++) {
        VGA_MEMORY[index] = 0x0F20;
    }
    cursor_x = 0;
    cursor_y = 0;
    serial_put('\033');
    serial_put('[');
    serial_put('2');
    serial_put('J');
    serial_put('\033');
    serial_put('[');
    serial_put('H');
    update_cursor();
}

static void terminal_put(char character) {
    if (character == '\n') {
        serial_put('\r');
        serial_put('\n');
        cursor_x = 0;
        cursor_y++;
    } else if (character == '\r') {
        cursor_x = 0;
    } else if (character == '\b') {
        serial_put('\b');
        serial_put(' ');
        serial_put('\b');
        if (cursor_x > 0) {
            cursor_x--;
            VGA_MEMORY[cursor_y * VGA_WIDTH + cursor_x] = 0x0F20;
        }
    } else {
        serial_put(character);
        VGA_MEMORY[cursor_y * VGA_WIDTH + cursor_x] =
            (u16)((u8)character | 0x0F00);
        cursor_x++;
        if (cursor_x >= VGA_WIDTH) {
            cursor_x = 0;
            cursor_y++;
        }
    }

    scroll_if_needed();
    update_cursor();
}

static void print(const char *text) {
    while (*text) terminal_put(*text++);
}

static void print_u32(u32 value) {
    char digits[10];
    u32 count = 0;
    do {
        digits[count++] = (char)('0' + value % 10);
        value /= 10;
    } while (value > 0);

    while (count > 0) terminal_put(digits[--count]);
}

static u32 text_length(const char *text) {
    u32 length = 0;
    while (text[length]) length++;
    return length;
}

static int text_equal(const char *left, const char *right) {
    while (*left && *right && *left == *right) {
        left++;
        right++;
    }
    return *left == '\0' && *right == '\0';
}

static int is_letter(char character) {
    return (character >= 'a' && character <= 'z') ||
        (character >= 'A' && character <= 'Z');
}

static const char keymap[128] = {
    [0x02] = '1', [0x03] = '2', [0x04] = '3', [0x05] = '4',
    [0x06] = '5', [0x07] = '6', [0x08] = '7', [0x09] = '8',
    [0x0A] = '9', [0x0B] = '0', [0x0C] = '-', [0x0D] = '=',
    [0x0E] = '\b', [0x10] = 'q', [0x11] = 'w', [0x12] = 'e',
    [0x13] = 'r', [0x14] = 't', [0x15] = 'y', [0x16] = 'u',
    [0x17] = 'i', [0x18] = 'o', [0x19] = 'p', [0x1A] = '[',
    [0x1B] = ']', [0x1C] = '\r', [0x1E] = 'a', [0x1F] = 's',
    [0x20] = 'd', [0x21] = 'f', [0x22] = 'g', [0x23] = 'h',
    [0x24] = 'j', [0x25] = 'k', [0x26] = 'l', [0x27] = ';',
    [0x28] = '\'', [0x29] = '`', [0x2B] = '\\', [0x2C] = 'z',
    [0x2D] = 'x', [0x2E] = 'c', [0x2F] = 'v', [0x30] = 'b',
    [0x31] = 'n', [0x32] = 'm', [0x33] = ',', [0x34] = '.',
    [0x35] = '/', [0x39] = ' '
};

static const char shifted_keymap[128] = {
    [0x02] = '!', [0x03] = '@', [0x04] = '#', [0x05] = '$',
    [0x06] = '%', [0x07] = '^', [0x08] = '&', [0x09] = '*',
    [0x0A] = '(', [0x0B] = ')', [0x0C] = '_', [0x0D] = '+',
    [0x10] = 'Q', [0x11] = 'W', [0x12] = 'E', [0x13] = 'R',
    [0x14] = 'T', [0x15] = 'Y', [0x16] = 'U', [0x17] = 'I',
    [0x18] = 'O', [0x19] = 'P', [0x1A] = '{', [0x1B] = '}',
    [0x1E] = 'A', [0x1F] = 'S', [0x20] = 'D', [0x21] = 'F',
    [0x22] = 'G', [0x23] = 'H', [0x24] = 'J', [0x25] = 'K',
    [0x26] = 'L', [0x27] = ':', [0x28] = '"', [0x29] = '~',
    [0x2B] = '|', [0x2C] = 'Z', [0x2D] = 'X', [0x2E] = 'C',
    [0x2F] = 'V', [0x30] = 'B', [0x31] = 'N', [0x32] = 'M',
    [0x33] = '<', [0x34] = '>', [0x35] = '?'
};

static char keyboard_getchar(void) {
    for (;;) {
        if (inb(COM1 + 5) & 0x01) {
            char character = (char)inb(COM1);
            if (character == '\n') continue;
            return character;
        }

        u8 scan_code;
        if (!keyboard_pop(&scan_code)) {
            __asm__ volatile ("hlt");
            continue;
        }

        if (scan_code == 0x2A || scan_code == 0x36) {
            shift_down = 1;
            continue;
        }
        if (scan_code == 0xAA || scan_code == 0xB6) {
            shift_down = 0;
            continue;
        }
        if (scan_code == 0x3A) {
            caps_lock = !caps_lock;
            continue;
        }
        if (scan_code & 0x80) continue;

        char character = shift_down ? shifted_keymap[scan_code] : keymap[scan_code];
        if (is_letter(character) && (shift_down ^ caps_lock)) {
            character = shift_down ? keymap[scan_code] : shifted_keymap[scan_code];
        }
        if (character) return character;
    }
}

static int copy_text(char *destination, const char *source, u32 capacity) {
    u32 index = 0;
    while (source[index] && index + 1 < capacity) {
        destination[index] = source[index];
        index++;
    }
    destination[index] = '\0';
    return source[index] == '\0';
}

static u32 read_u32(const u8 *bytes) {
    return (u32)bytes[0] |
        ((u32)bytes[1] << 8) |
        ((u32)bytes[2] << 16) |
        ((u32)bytes[3] << 24);
}

static void write_u32(u8 *bytes, u32 value) {
    bytes[0] = (u8)value;
    bytes[1] = (u8)(value >> 8);
    bytes[2] = (u8)(value >> 16);
    bytes[3] = (u8)(value >> 24);
}

static int sector_is_empty(const u8 *sector) {
    for (u32 index = 0; index < SECTOR_SIZE; index++) {
        if (sector[index] != 0) return 0;
    }
    return 1;
}

static int write_directory_slot(u32 slot, const ram_file *replacement) {
    u8 sector[SECTOR_SIZE] = { 0 };
    disk_file *entries = (disk_file *)sector;

    for (u32 index = 0; index < MAX_FILES; index++) {
        const ram_file *file = index == slot ? replacement : &files[index];
        if (!file->used) continue;

        entries[index].used = 1;
        if (!copy_text(entries[index].name, file->name, MAX_NAME)) return 0;
        entries[index].size = file->size;
    }
    return ata_write_sector(FILESYSTEM_DIRECTORY_LBA, sector);
}

static int format_filesystem(void) {
    u8 sector[SECTOR_SIZE] = { 0 };
    for (u32 index = 0; index < sizeof(filesystem_magic); index++) {
        sector[index] = filesystem_magic[index];
    }
    write_u32(&sector[8], FILESYSTEM_VERSION);
    if (!ata_write_sector(0, sector)) return 0;

    for (u32 index = 0; index < SECTOR_SIZE; index++) sector[index] = 0;
    return ata_write_sector(FILESYSTEM_DIRECTORY_LBA, sector);
}

static int filesystem_mount(void) {
    u8 sector[SECTOR_SIZE];
    if (!ata_read_sector(0, sector)) return 0;

    int has_magic = 1;
    for (u32 index = 0; index < sizeof(filesystem_magic); index++) {
        if (sector[index] != filesystem_magic[index]) {
            has_magic = 0;
            break;
        }
    }

    if (!has_magic) {
        if (!sector_is_empty(sector)) return 0;
        if (!format_filesystem()) return 0;
    } else if (read_u32(&sector[8]) != FILESYSTEM_VERSION) {
        return 0;
    }

    if (!ata_read_sector(FILESYSTEM_DIRECTORY_LBA, sector)) return 0;
    disk_file *entries = (disk_file *)sector;
    for (u32 index = 0; index < MAX_FILES; index++) {
        if (entries[index].used == 0) continue;
        if (entries[index].used != 1 ||
            entries[index].size >= MAX_CONTENT ||
            entries[index].name[MAX_NAME - 1] != '\0' ||
            entries[index].name[0] == '\0') {
            return 0;
        }

        u8 data[SECTOR_SIZE];
        if (!ata_read_sector(FILESYSTEM_DATA_LBA + index, data)) return 0;
        files[index].used = 1;
        files[index].size = entries[index].size;
        copy_text(files[index].name, entries[index].name, MAX_NAME);
        for (u32 byte = 0; byte < files[index].size; byte++) {
            files[index].content[byte] = (char)data[byte];
        }
        files[index].content[files[index].size] = '\0';
    }

    filesystem_ready = 1;
    return 1;
}

static int filesystem_store_file(u32 slot, const ram_file *file) {
    u8 sector[SECTOR_SIZE] = { 0 };
    for (u32 index = 0; index < file->size; index++) {
        sector[index] = (u8)file->content[index];
    }
    if (!ata_write_sector(FILESYSTEM_DATA_LBA + slot, sector)) return 0;
    return write_directory_slot(slot, file);
}

static int find_file(const char *name) {
    for (u32 index = 0; index < MAX_FILES; index++) {
        if (files[index].used && text_equal(files[index].name, name)) {
            return (int)index;
        }
    }
    return -1;
}

static void list_files(void) {
    if (!filesystem_ready) {
        print("Disk unavailable.\n");
        return;
    }

    int found = 0;
    for (u32 index = 0; index < MAX_FILES; index++) {
        if (!files[index].used) continue;
        print(files[index].name);
        print("  ");
        print_u32(files[index].size);
        print(" B\n");
        found = 1;
    }
    if (!found) print("No files.\n");
}

static void write_file(char *arguments) {
    if (!filesystem_ready) {
        print("Disk unavailable.\n");
        return;
    }

    char name[MAX_NAME];
    u32 name_length = 0;
    while (arguments[name_length] && arguments[name_length] != ' ') {
        if (name_length + 1 >= MAX_NAME) {
            print("Name is too long.\n");
            return;
        }
        name[name_length] = arguments[name_length];
        name_length++;
    }
    name[name_length] = '\0';
    if (name_length == 0) {
        print("Usage: write <name> <text>\n");
        return;
    }

    char *content = arguments + name_length;
    while (*content == ' ') content++;
    u32 content_length = text_length(content);
    if (content_length >= MAX_CONTENT) {
        print("Text is too long (maximum 511 characters).\n");
        return;
    }

    int file_index = find_file(name);
    if (file_index < 0) {
        for (u32 index = 0; index < MAX_FILES; index++) {
            if (!files[index].used) {
                file_index = (int)index;
                break;
            }
        }
    }
    if (file_index < 0) {
        print("File table is full.\n");
        return;
    }

    ram_file updated = { 0 };
    updated.used = 1;
    updated.size = content_length;
    copy_text(updated.name, name, MAX_NAME);
    copy_text(updated.content, content, MAX_CONTENT);
    if (!filesystem_store_file((u32)file_index, &updated)) {
        print("Disk write failed; file was not saved.\n");
        return;
    }
    files[file_index] = updated;
    print("Saved ");
    print(name);
    print(" to disk.\n");
}

static void read_file(const char *name) {
    if (!filesystem_ready) {
        print("Disk unavailable.\n");
        return;
    }

    int index = find_file(name);
    if (index < 0) {
        print("File not found.\n");
        return;
    }
    print(files[index].content);
    print("\n");
}

static void remove_file(const char *name) {
    if (!filesystem_ready) {
        print("Disk unavailable.\n");
        return;
    }

    int index = find_file(name);
    if (index < 0) {
        print("File not found.\n");
        return;
    }

    ram_file deleted = { 0 };
    if (!write_directory_slot((u32)index, &deleted)) {
        print("Disk write failed; file was not deleted.\n");
        return;
    }
    files[index] = deleted;
    print("Deleted ");
    print(name);
    print(".\n");
}

static char *skip_spaces(char *text) {
    while (*text == ' ') text++;
    return text;
}

static void execute_command(char *line) {
    char *arguments = line;
    while (*arguments && *arguments != ' ') arguments++;
    if (*arguments) {
        *arguments++ = '\0';
        arguments = skip_spaces(arguments);
    }

    if (text_equal(line, "help")) {
        print("Commands: help, about, uptime, clear, echo, ls, write, cat, rm, halt\n");
    } else if (text_equal(line, "about")) {
        print("Tiny OS: a small 32-bit x86 kernel running in protected mode.\n");
        print("Files use TinyFS on the virtual IDE disk and persist across reboots.\n");
    } else if (text_equal(line, "uptime")) {
        print("Uptime: ");
        print_u32(timer_ticks / TIMER_HZ);
        print(" seconds\n");
    } else if (text_equal(line, "clear")) {
        terminal_clear();
    } else if (text_equal(line, "echo")) {
        print(arguments);
        print("\n");
    } else if (text_equal(line, "ls")) {
        list_files();
    } else if (text_equal(line, "write")) {
        write_file(arguments);
    } else if (text_equal(line, "cat")) {
        read_file(arguments);
    } else if (text_equal(line, "rm")) {
        remove_file(arguments);
    } else if (text_equal(line, "halt")) {
        print("System halted.\n");
        for (;;) __asm__ volatile ("hlt");
    } else if (*line) {
        print("Unknown command. Type help.\n");
    }
}

static void shell(void) {
    char line[INPUT_SIZE];

    for (;;) {
        print("fakeos> ");
        u32 length = 0;
        for (;;) {
            char character = keyboard_getchar();
            if (character == '\r' || character == '\n') {
                terminal_put('\n');
                break;
            }
            if (character == '\b' || character == 127) {
                if (length > 0) {
                    length--;
                    terminal_put('\b');
                }
                continue;
            }
            if (character < 32 || character > 126) continue;
            if (length + 1 >= INPUT_SIZE) {
                print("\nInput line is too long.\n");
                length = 0;
                break;
            }
            line[length++] = character;
            terminal_put(character);
        }
        line[length] = '\0';
        execute_command(line);
    }
}

void kernel_main(u32 multiboot_magic, u32 multiboot_info) {
    (void)multiboot_info;
    serial_init();
    terminal_clear();

    if (multiboot_magic != 0x2BADB002) {
        print("Boot error: invalid Multiboot signature.\n");
        for (;;) __asm__ volatile ("hlt");
    }

    print("Tiny OS booted.\n");
    if (filesystem_mount()) {
        print("Storage: TinyFS mounted on the virtual IDE disk.\n");
    } else {
        print("Storage unavailable. Attach a blank or TinyFS IDE disk.\n");
    }
    interrupts_init();
    print("Interrupts: PIT timer and PS/2 keyboard enabled.\n");
    print("Test console: serial COM1.\n");
    print("Type help to see what this kernel can do.\n\n");
    shell();
}
