/* Software mixer: 12 music voices and 3 sound effects, 18157 Hz, 8-bit stereo.
 *
 * Music arrives as a stream of voice changes per tick that the compiler worked
 * out from the tracker file, so all effects of all formats cost nothing here.
 * One video frame is exactly 304 samples. Four frames form a ring that the
 * sound DMA plays; mixing stays ahead of it, so dropped video frames are not heard. */
#include "rv.h"

#define MUSIC_VOICES 12
#define SOUND_VOICES 3
#define VOICES (MUSIC_VOICES + SOUND_VOICES)
#define AHEAD 2
#define FRAC 14

typedef struct {
    const s8 *p;              /* next sample, or NULL when silent */
    const RvSample *smp;
    u32 pos, step, left;      /* pos: fraction only; left: samples until the end */
    u8 l, r;
    u32 born;
} Voice;
static Voice voice[VOICES];

static struct {
    const u8 *p, *start;      /* NULL = nothing playing */
    u32 tick_len, tick_left;  /* samples with 5 fraction bits */
    u16 id, next;             /* next: song waiting for a fade-out, NONE = stop then */
    u8 switching;
    s32 vol, from, target;    /* 0..256 */
    u16 t, n;
} song;

s8 audio_ring[2][AUDIO_FRAME * AUDIO_FRAMES + AUDIO_GUARD] __attribute__((aligned(4)));
u32 audio_mixed;              /* frames mixed so far */
static s32 acc[AUDIO_FRAME];

/* Both channels share one multiplication: right volume in the upper half. */
IWRAM_CODE __attribute__((noinline)) static u32 mix_run(s32 *out, const s8 *p, u32 pos, u32 step, s32 vol, u32 n) {
    while (n >= 4) {
        out[0] += p[pos >> FRAC] * vol; pos += step;
        out[1] += p[pos >> FRAC] * vol; pos += step;
        out[2] += p[pos >> FRAC] * vol; pos += step;
        out[3] += p[pos >> FRAC] * vol; pos += step;
        out += 4; n -= 4;
    }
    while (n--) { *out++ += p[pos >> FRAC] * vol; pos += step; }
    return pos;
}

/* A sum of 64 * 127 is full scale; 16 bits hold four times that, then clip. */
IWRAM_CODE __attribute__((noinline)) static void mix_out(s8 *l, s8 *r, const s32 *in) {
    for (u32 i = 0; i < AUDIO_FRAME; i++) {
        s32 a = in[i], x = (s16)a, y = (a - x) >> 16;
        x >>= 6; y >>= 6;
        if (x > 127) x = 127; else if (x < -128) x = -128;
        if (y > 127) y = 127; else if (y < -128) y = -128;
        l[i] = x; r[i] = y;
    }
}

static void voice_mix(Voice *v, s32 *out, u32 n, s32 scale) {
    s32 vol = (v->l * scale >> 8) | (v->r * scale >> 8) << 16;
    while (n && v->p) {
        u32 k = n, reach = (v->pos + n * v->step) >> FRAC;
        if (reach >= v->left) { /* ends within this run */
            k = ((v->left << FRAC) - v->pos + v->step - 1) / v->step;
            if (k > n) k = n;
        }
        v->pos = mix_run(out, v->p, v->pos, v->step, vol, k);
        u32 adv = v->pos >> FRAC;
        v->pos &= (1 << FRAC) - 1;
        out += k; n -= k;
        if (adv < v->left) { v->p += adv; v->left -= adv; continue; }
        if (v->smp->loop == RV_NONE32) { v->p = NULL; return; }
        u32 size = v->smp->length - v->smp->loop, over = (adv - v->left) % size;
        v->p = (const s8 *)at(v->smp->o_data) + v->smp->loop + over;
        v->left = size - over;
    }
}

static void voice_start(Voice *v, u32 sample, u32 offset) {
    const RvSample *s = (const RvSample *)at(hdr->o_samples) + sample;
    v->smp = s;
    if (offset >= s->length) { v->p = NULL; return; }
    v->p = (const s8 *)at(s->o_data) + offset;
    v->left = s->length - offset;
    v->pos = 0;
    v->born = audio_mixed;
}

/* --- Music ----------------------------------------------------------------- */
static u32 get16(const u8 **p) { u32 v = (*p)[0] | (*p)[1] << 8; *p += 2; return v; }

static void music_halt(void) {
    for (u32 i = 0; i < MUSIC_VOICES; i++) voice[i].p = NULL;
    song.p = NULL; song.id = RV_NONE16;
}

static void tick(void) {
    const u8 *p = song.p;
    u32 mask = get16(&p);
    if (mask & SONG_END) {
        u32 to = get16(&p); to |= get16(&p) << 16;
        if (to == RV_NONE32) { music_halt(); return; }
        p = song.start + to;
        mask = get16(&p);
    }
    if (mask & SONG_TEMPO) song.tick_len = get16(&p);
    for (u32 i = 0; i < MUSIC_VOICES; i++) {
        if (!(mask >> i & 1)) continue;
        Voice *v = &voice[i];
        u32 f = *p++;
        if (f & NOTE_STOP) v->p = NULL;
        if (f & NOTE_START) {
            u32 s = *p++, off = 0;
            if (f & NOTE_OFFSET) { off = get16(&p); off |= get16(&p) << 16; }
            voice_start(v, s + song.start[-4] + (song.start[-3] << 8), off);
        }
        if (f & NOTE_STEP) v->step = get16(&p) << (FRAC - 12);
        if (f & NOTE_VOL) { v->l = *p++; v->r = *p++; }
    }
    song.p = p;
    song.tick_left += song.tick_len;
}

static void song_start(u16 id) {
    music_halt();
    if (id == RV_NONE16) return;
    if (id >= hdr->n_songs) { rv_debug.error = ERR_BAD_REF; return; }
    song.start = song.p = at(table(hdr->o_songs, id));
    song.id = id;
    song.tick_left = 0;
    song.tick_len = 363 * 32;
}

void audio_volume(u8 vol, u16 frames) {
    song.from = song.vol; song.target = vol * 256 / 100;
    song.t = 0; song.n = frames;
    if (!frames) song.vol = song.target;
}

/* A song that is already playing goes on, so every map can name its music. */
void audio_music(u16 id, u16 fade) {
    if (!song.switching && id == song.id) return;
    if (song.switching && id == song.id) { song.switching = 0; audio_volume(100, fade); return; }
    if (!song.p || !fade) { song.switching = 0; song.vol = song.target = 256; song.t = song.n = 0; song_start(id); return; }
    song.next = id; song.switching = 1;
    audio_volume(0, fade);
}

static void fade_step(void) {
    if (song.t >= song.n) return;
    song.t++;
    song.vol = song.from + (song.target - song.from) * song.t / song.n;
    if (song.t == song.n && song.switching) { song.switching = 0; song.vol = song.target = 256; song_start(song.next); }
}

/* --- Sound effects --------------------------------------------------------- */
void audio_sound(u16 id, u8 vol, u8 pan) {
    if (id >= hdr->n_sounds) { rv_debug.error = ERR_BAD_REF; return; }
    const RvSound *s = (const RvSound *)at(hdr->o_sounds) + id;
    Voice *v = &voice[MUSIC_VOICES];
    for (u32 i = MUSIC_VOICES; i < VOICES; i++) { /* a free voice, else the oldest */
        if (!voice[i].p) { v = &voice[i]; break; }
        if (voice[i].born < v->born) v = &voice[i];
    }
    voice_start(v, s->sample, 0);
    v->step = (u32)s->step << (FRAC - 12);
    u32 a = s->volume * vol / 100; /* 0..64, pan 0..128 */
    v->l = pan > 64 ? a * (128 - pan) >> 6 : a;
    v->r = pan < 64 ? a * pan >> 6 : a;
}

/* --- Frame ------------------------------------------------------------------ */
static void mix_frame(void) {
    hw_fill(acc, 0, sizeof acc);
    fade_step();
    for (u32 at_ = 0; at_ < AUDIO_FRAME;) {
        u32 n = AUDIO_FRAME - at_;
        if (song.p) {
            while (song.p && song.tick_left < 32) tick();
            if (song.p && song.tick_left >> 5 < n) n = song.tick_left >> 5;
            for (u32 i = 0; i < MUSIC_VOICES; i++) if (voice[i].p) voice_mix(&voice[i], acc + at_, n, song.vol * pref[PREF_MUSIC] >> 2);
            if (song.p) song.tick_left -= n << 5;
        }
        at_ += n;
    }
    for (u32 i = MUSIC_VOICES; i < VOICES; i++) if (voice[i].p) voice_mix(&voice[i], acc, AUDIO_FRAME, 64 * pref[PREF_SOUND]);
    u32 slot = audio_mixed % AUDIO_FRAMES;
    mix_out(audio_ring[0] + slot * AUDIO_FRAME, audio_ring[1] + slot * AUDIO_FRAME, acc);
    /* If the interrupt that rewinds the DMA is late, it plays on into a copy. */
    if (!slot) for (u32 c = 0; c < 2; c++) hw_copy(audio_ring[c] + AUDIO_FRAME * AUDIO_FRAMES, audio_ring[c], AUDIO_GUARD);
    audio_mixed++;
}

void audio_update(void) {
    u32 now = hw_audio_frame();
    if ((s32)(audio_mixed - now) < 1) audio_mixed = now + 1; /* fell behind */
    while (audio_mixed - now <= AHEAD) mix_frame();
}

void audio_reset(void) {
    for (u32 i = 0; i < VOICES; i++) voice[i].p = NULL;
    music_halt();
    song.switching = 0; song.vol = song.target = 256; song.t = song.n = 0;
}

void audio_save(void) {
    sv_put(key_of(KEY_SONG, song.switching ? song.next : song.id));
    sv_put(song.switching ? 256 : song.target);
}
/* Saves from before there was music end here and read as silence. */
void audio_load(void) {
    audio_reset();
    u16 id = key_find(KEY_SONG, sv_get());
    u32 vol = sv_get();
    song_start(id);
    if (id != RV_NONE16) song.vol = song.target = vol > 256 ? 256 : vol;
}
