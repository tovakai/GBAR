# Working on Reverie

- Run `npm run check` before calling anything done. It needs the packages in README's second list.
- `runtime/` changes require `npm run runtime`; commit `packages/core/runtime/runtime.{bin,wasm}` with them.
- The simulator and the ROM must agree. A new visual feature needs support in `runtime/sim/ppu.c` and a test
  that replays it in mGBA through `tests/harness.ts`.
- Nothing visible may write VRAM, OAM or palette memory outside `video_commit()`. Use `video_queue()` or a shadow.
- No heap, no C library, no unbounded loops in the runtime. Touch hardware only through `rv_hw.h`.
- Opcodes are append-only. Keep `rv_format.h` and `ir.ts` in step.
- Never drop content silently. Exceeding a limit is a compiler error or warning with a location and a way out.
- Stored data changes need a format version step and a migration.
- Nothing in the engine may refer to the demo game. Regenerate the demo with `npm run demo:generate`.
- The editor must not show controls for things that do not work yet.
- TypeScript: erasable syntax only (Node runs it directly), imports with `.ts` extension.
- Record finished work, open issues and next steps in PROGRESS.md; keep claims to what was verified.
