.section .text
.global irq_timer_stub
.type irq_timer_stub, @function
irq_timer_stub:
    pusha
    mov %esp, %ebx
    and $-16, %esp
    cld
    call timer_interrupt_handler
    mov %ebx, %esp
    popa
    iret

.global irq_keyboard_stub
.type irq_keyboard_stub, @function
irq_keyboard_stub:
    pusha
    mov %esp, %ebx
    and $-16, %esp
    cld
    call keyboard_interrupt_handler
    mov %ebx, %esp
    popa
    iret

.global default_interrupt_stub
.type default_interrupt_stub, @function
default_interrupt_stub:
    cli
1:
    hlt
    jmp 1b

.section .note.GNU-stack,"",@progbits
