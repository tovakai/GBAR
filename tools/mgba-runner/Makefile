# Needs the distribution's libmgba package (headers and library).
build/mgba-runner: runner.c
	mkdir -p build
	$(CC) -std=gnu11 -O2 -Wall $< -lmgba -o $@
