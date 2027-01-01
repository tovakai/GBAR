/* Headless mGBA driver for tests. Drives a ROM built by Reverie and captures
 * frames, synchronised on the runtime's own frame counter so results can be
 * compared one-to-one with the simulator even if a frame takes longer.
 *
 * usage: mgba-runner game.gba script.txt out-dir [game.sav [sound.pcm]]
 * The save file must exist and is updated in place.
 * script lines (frame numbers ascending):
 *   K <frame> <keymask>   keys held from this update onwards
 *   S <frame>             save the picture after <frame> commits as <frame>.rgb
 *   E <frame>             stop
 * With a fifth argument, all sound is written there as 16-bit stereo at 32768 Hz.
 * REVERIE_DIRTY=1 starts as after the menu of a flash cartridge: memory full of
 * rubbish, screen, sound, DMA, timers and interrupts running.
 * stdout: one JSON object of runtime state per captured frame.  */
#include <mgba/flags.h>
#include <mgba/core/core.h>
#include <mgba/core/blip_buf.h>
#include <mgba/core/log.h>
#include <mgba/gba/core.h>
#include <mgba-util/vfs.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static void quiet(struct mLogger* l, int c, enum mLogLevel lv, const char* f, va_list a) {
    (void)l; (void)c;
    if (lv & (mLOG_FATAL | mLOG_ERROR | mLOG_GAME_ERROR)) { vfprintf(stderr, f, a); fputc('\n', stderr); }
}
static struct mLogger logger = {.log = quiet};

/* State after an update, read while its commit is still pending. */
typedef struct { unsigned st, mp, pos, vb; int vars[64]; } State;
static void snapshot(struct mCore* c, State* s) {
    s->st = c->busRead32(c, 0x03000008); s->mp = c->busRead32(c, 0x03000010); s->pos = c->busRead32(c, 0x03000014);
    s->vb = c->busRead32(c, 0x03000020);
    unsigned v = c->busRead32(c, 0x03000018);
    for (int i = 0; i < 64; i++) s->vars[i] = (int)c->busRead32(c, v + i * 4);
}

static void dirty(struct mCore* c) {
    unsigned r = 0x1234567;
    static const unsigned area[][2] = {{0x02000000, 0x40000}, {0x03000000, 0x7E00}, {0x05000000, 0x400}, {0x06000000, 0x18000}, {0x07000000, 0x400}};
    for (int a = 0; a < 5; a++) for (unsigned i = 0; i < area[a][1]; i += 4) { r ^= r << 13; r ^= r >> 17; r ^= r << 5; c->busWrite32(c, area[a][0] + i, r); }
    for (unsigned i = 0x10; i < 0x56; i += 2) c->busWrite16(c, 0x04000000 + i, 0x1F1F);
    c->busWrite16(c, 0x04000000, 0x7F40);
    c->busWrite16(c, 0x04000084, 0x80); c->busWrite16(c, 0x04000082, 0xFB0E);
    for (unsigned d = 0xBC; d <= 0xC8; d += 12) { c->busWrite32(c, 0x04000000 + d, 0x02000000); c->busWrite32(c, 0x04000004 + d, d == 0xBC ? 0x040000A0 : 0x040000A4); c->busWrite32(c, 0x04000008 + d, 0xB6400004); }
    for (unsigned t = 0x100; t < 0x110; t += 4) c->busWrite32(c, 0x04000000 + t, 0x00C0F000);
    c->busWrite16(c, 0x04000004, 0x5038);      /* all screen interrupts */
    c->busWrite32(c, 0x03007FFC, 0x02001000);  /* the menu's handler, overwritten since */
    c->busWrite16(c, 0x04000200, 0x00FF); c->busWrite16(c, 0x04000208, 1);
}

typedef struct { char op; unsigned frame, arg; } Cmd;

int main(int argc, char** argv) {
    if (argc < 4 || argc > 6) { fprintf(stderr, "usage: mgba-runner rom script outdir [save]\n"); return 2; }
    static Cmd cmds[65536]; size_t n = 0;
    FILE* f = fopen(argv[2], "r");
    if (!f) { perror(argv[2]); return 2; }
    char line[128];
    while (n < 65536 && fgets(line, sizeof line, f)) {
        Cmd c = {0, 0, 0};
        if (sscanf(line, "%c %u %u", &c.op, &c.frame, &c.arg) >= 2) cmds[n++] = c;
    }
    fclose(f);

    mLogSetDefaultLogger(&logger);
    struct mCore* core = GBACoreCreate();
    if (!core || !core->init(core)) return 2;
    mCoreInitConfig(core, NULL);
    static color_t fb[240 * 160];
    core->setVideoBuffer(core, fb, 240);
    if (!mCoreLoadFile(core, argv[1])) { fprintf(stderr, "cannot load ROM\n"); return 2; }
    if (argc >= 5) {
        struct VFile* sav = VFileOpen(argv[4], O_RDWR);
        if (!sav || !core->loadSave(core, sav)) { fprintf(stderr, "cannot open save file\n"); return 2; }
    }
    core->setAudioBufferSize(core, 2048);
    for (int c = 0; c < 2; c++) blip_set_rates(core->getAudioChannel(core, c), core->frequency(core), 32768);
    FILE* pcm = argc == 6 ? fopen(argv[5], "wb") : NULL;
    core->reset(core);
    if (getenv("REVERIE_DIRTY")) dirty(core);

    static State cur, prev;
    size_t ki = 0, si = 0; unsigned keys = 0, lag = 0, last = 0, stuck = 0;
    for (;;) {
        core->runFrame(core);
        static short snd[4096];
        blip_t *bl = core->getAudioChannel(core, 0), *br = core->getAudioChannel(core, 1);
        for (int got; (got = blip_samples_avail(bl)) > 0;) {
            if (got > 2048) got = 2048;
            blip_read_samples(bl, snd, got, 1); blip_read_samples(br, snd + 1, got, 1);
            if (pcm) fwrite(snd, 4, got, pcm);
        }
        /* At VBlank start `count` commits are visible; the next update is #count+1. */
        unsigned magic = core->busRead32(core, 0x03000000), count = core->busRead32(core, 0x03000004);
        if (magic != 0x42445652) { if (++stuck > 600) { fprintf(stderr, "runtime did not start\n"); return 1; } continue; }
        if (count != last) prev = cur;
        snapshot(core, &cur);
        if (count == last && count) { lag++; if (++stuck > 600) { fprintf(stderr, "runtime hung at frame %u\n", count); return 1; } continue; }
        stuck = 0; last = count;
        for (; ki < n && cmds[ki].frame <= count + 1; ki++) if (cmds[ki].op == 'K') keys = cmds[ki].arg;
        core->setKeys(core, keys);
        for (; si < n && cmds[si].frame <= count; si++) {
            if (cmds[si].op == 'E') { if (pcm) fclose(pcm); core->deinit(core); return 0; }
            if (cmds[si].op != 'S' || cmds[si].frame != count) continue;
            char path[4096];
            snprintf(path, sizeof path, "%s/%u.rgb", argv[3], count);
            FILE* o = fopen(path, "wb");
            if (!o) { perror(path); return 2; }
            for (int i = 0; i < 240 * 160; i++) {
                unsigned char p[3] = {fb[i] & 255, fb[i] >> 8 & 255, fb[i] >> 16 & 255};
                fwrite(p, 1, 3, o);
            }
            fclose(o);
            unsigned st = prev.st, mp = prev.mp, pos = prev.pos;
            printf("{\"frame\":%u,\"lag\":%u,\"vblank\":%u,\"mode\":%u,\"active\":%u,\"error\":%u,\"map\":%u,\"picture\":%u,\"x\":%d,\"y\":%d,\"vars\":[",
                   count, lag, prev.vb, st & 255, st >> 8 & 255, st >> 24, mp & 0xFFFF, mp >> 16, (short)(pos & 0xFFFF), (short)(pos >> 16));
            for (int i = 0; i < 64; i++) printf("%s%d", i ? "," : "", prev.vars[i]);
            puts("]}");
        }
    }
}
