# Builds the prebuilt runtime image shipped with the editor. Works with Arch's
# arm-none-eabi-gcc; for devkitARM pass PREFIX=$(DEVKITARM)/bin/arm-none-eabi-
PREFIX ?= arm-none-eabi-
CC := $(PREFIX)gcc
OUT := ../packages/core/runtime
B := build
SRC := src/main.c src/vm.c src/text.c src/video.c src/effects.c src/world.c src/save.c src/audio.c
HDR := $(wildcard include/*.h)
CFLAGS := -std=c11 -O2 -Wall -Wextra -Werror -Iinclude -ffreestanding -fno-strict-aliasing \
  -fno-tree-loop-distribute-patterns -mcpu=arm7tdmi -mtune=arm7tdmi -mthumb -mthumb-interwork -g
OBJ := $(SRC:src/%.c=$(B)/%.o) $(B)/hw_gba.o $(B)/crt0.o

all: $(OUT)/runtime.bin $(OUT)/runtime.wasm
$(B)/%.o: src/%.c $(HDR) Makefile | $(B)
	$(CC) $(CFLAGS) -c $< -o $@
$(B)/%.o: gba/%.c $(HDR) Makefile | $(B)
	$(CC) $(CFLAGS) -c $< -o $@
$(B)/crt0.o: gba/crt0.s | $(B)
	$(CC) -mcpu=arm7tdmi -mthumb-interwork -c $< -o $@
$(B)/runtime.elf: $(OBJ) gba/link.ld
	$(CC) -nostdlib -mcpu=arm7tdmi -mthumb -mthumb-interwork -T gba/link.ld -Wl,-Map,$(B)/runtime.map $(OBJ) -lgcc -o $@
	$(PREFIX)size -A $@ | grep -E 'text|iwram|bss|ewram'
$(OUT)/runtime.bin: $(B)/runtime.elf | $(OUT)
	$(PREFIX)objcopy -O binary $< $@
$(OUT)/runtime.wasm: $(SRC) sim/ppu.c $(HDR) Makefile | $(OUT)
	clang --target=wasm32 -std=c11 -O2 -Wall -Wextra -Werror -DRV_SIM -Iinclude -ffreestanding \
	  -fno-strict-aliasing -fvisibility=hidden -nostdlib -Wl,--no-entry -Wl,--export-dynamic \
	  -Wl,--export=__heap_base -Wl,-z,stack-size=65536 $(SRC) sim/ppu.c -o $@
# Variants for finding faults on real hardware: start-up colours, and slower ROM reading.
VARIANTS := boot-test slow slowest
boot-test: EXTRA := -DRV_BOOT_TEST
slow: EXTRA := -DREFUSE=3
slowest: EXTRA := -DREFUSE=7
$(VARIANTS): | $(B)
	$(CC) -nostdlib $(CFLAGS) $(EXTRA) -T gba/link.ld $(SRC) gba/hw_gba.c gba/crt0.s -lgcc -o $(B)/$@.elf
	$(PREFIX)objcopy -O binary $(B)/$@.elf $(B)/$@.bin
$(B) $(OUT):
	mkdir -p $@
clean:
	rm -rf $(B)
.PHONY: all clean $(VARIANTS)
