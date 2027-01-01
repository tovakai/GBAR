OUTPUT_ARCH(arm)
ENTRY(_start)
MEMORY {
    rom   (rx)  : ORIGIN = 0x08000000, LENGTH = 32M
    ewram (rwx) : ORIGIN = 0x02000000, LENGTH = 256K
    iwram (rwx) : ORIGIN = 0x03000000, LENGTH = 32K - 0x900  /* rest: stacks, BIOS */
}
SECTIONS {
    .text : { KEEP(*(.crt0)) KEEP(*(.savetype)) *(.text .text.*) *(.rodata .rodata.*) . = ALIGN(4); } > rom
    .iwram ORIGIN(iwram) : {
        __iwram_start = .;
        KEEP(*(.debugblock))
        *(.iwram.*)
        *(.data .data.*)
        . = ALIGN(4);
        __iwram_end = .;
    } > iwram AT> rom
    __iwram_lma = LOADADDR(.iwram);
    .bss (NOLOAD) : { __bss_start = .; *(.bss .bss.* COMMON) . = ALIGN(4); __bss_end = .; } > iwram
    .ewram (NOLOAD) : { __ewram_start = .; *(.ewram) . = ALIGN(4); __ewram_end = .; } > ewram
    __pack_start = ALIGN(LOADADDR(.iwram) + SIZEOF(.iwram), 256);
    /DISCARD/ : { *(.ARM.exidx*) *(.ARM.attributes) *(.comment) }
}
