    .section .crt0, "ax"
    .arm
    .global _start
_start:
    b   reset
    .space 0xBC             @ logo, title, checksum: written by the compiler
    b   reset               @ 0xC0: multiboot entry, unused
    .balign 16
    .global rv_marker
rv_marker:                  @ 0xD0: describes this runtime to the compiler
    .ascii "RVRT"
    .word 14                 @ pack format version
    .word __pack_start - 0x08000000
    .word rv_debug

@ A flash cartridge's menu may leave interrupts, DMA, timers and sound running, and
@ its interrupt handler is gone by now: silence everything before anything else.
reset:
    mov r0, #0xD3           @ interrupts off in the processor too
    msr cpsr_c, r0
    mov r0, #0x04000000
    mov r1, #0
    str r1, [r0, #0x208]    @ IME
    str r1, [r0, #0xB8]     @ DMA 0 to 3
    str r1, [r0, #0xC4]
    str r1, [r0, #0xD0]
    str r1, [r0, #0xDC]
    add r2, r0, #0x100
    str r1, [r2], #4        @ timers
    str r1, [r2], #4
    str r1, [r2], #4
    str r1, [r2]
    str r1, [r0, #0x84]     @ sound
    mov r1, #0x80
    strh r1, [r0]           @ screen off (white)
    mov r1, #0
    strh r1, [r0, #4]
    ldr r1, =0xFFFF0000     @ no interrupt enabled, none pending
    str r1, [r0, #0x200]

    mov r0, #0xD2           @ IRQ mode stack
    msr cpsr_c, r0
    ldr sp, =0x03007FA0
    mov r0, #0xDF           @ system mode stack
    msr cpsr_c, r0
    ldr sp, =0x03007F00

    ldr r0, =__iwram_lma
    ldr r1, =__iwram_start
    ldr r2, =__iwram_end
1:  cmp r1, r2
    ldrlo r3, [r0], #4
    strlo r3, [r1], #4
    blo 1b
    mov r3, #0
    ldr r1, =__bss_start
    ldr r2, =__bss_end
2:  cmp r1, r2
    strlo r3, [r1], #4
    blo 2b
    ldr r1, =__ewram_start
    ldr r2, =__ewram_end
3:  cmp r1, r2
    strlo r3, [r1], #4
    blo 3b

    ldr r0, =irq
    ldr r1, =0x03007FFC
    str r0, [r1]
    mov r0, #0
    strh r0, [r1, #-4]      @ interrupt flags of the BIOS
    mov r0, #0x1F           @ interrupts are possible once hw_init wants them
    msr cpsr_c, r0
    ldr r0, =main
    mov lr, pc
    bx  r0
4:  b 4b

@ Acknowledge every interrupt and tell the BIOS so VBlankIntrWait returns.
    .section .iwram.irq, "ax"
    .arm
irq:
    mov r0, #0x04000000
    ldr r1, [r0, #0x200]
    and r1, r1, r1, lsr #16
    add r2, r0, #0x200
    strh r1, [r2, #2]
    ldrh r2, [r0, #-8]      @ 0x03FFFFF8 mirrors 0x03007FF8
    orr r2, r2, r1
    strh r2, [r0, #-8]
    ldr r0, =hw_vblank       @ only the VBlank interrupt is enabled
    push {r4, lr}
    mov lr, pc
    bx r0
    pop {r4, lr}
    bx lr
    .pool
