/*
 * WASM glue for the official zstd decoder (zstddeclib.c, zstd v1.6.0).
 *
 * Memory model: a bump allocator. JS calls heap_mark() after the long-lived
 * objects (DCtx, DDicts) exist, and heap_reset(mark) after each file.
 * malloc_count() lets JS check that decompression itself allocates nothing.
 */
#define ZSTD_STATIC_LINKING_ONLY
#include "zstddeclib.c"

#define EXPORT(name) __attribute__((export_name(#name)))

extern unsigned char __heap_base;
static unsigned long heap_top = 0;
static unsigned long n_malloc = 0;

void *memcpy(void *d, const void *s, size_t n) { __builtin_memcpy(d, s, n); return d; }
void *memmove(void *d, const void *s, size_t n) { __builtin_memmove(d, s, n); return d; }
void *memset(void *p, int v, size_t n) { __builtin_memset(p, v, n); return p; }
int memcmp(const void *a, const void *b, size_t n) {
    const unsigned char *x = a, *y = b;
    for (size_t i = 0; i < n; i++) if (x[i] != y[i]) return x[i] < y[i] ? -1 : 1;
    return 0;
}

void *malloc(size_t n) {
    if (!heap_top) heap_top = (unsigned long)&__heap_base;
    unsigned long p = (heap_top + 15) & ~15UL;
    unsigned long end = p + n;
    unsigned long have = __builtin_wasm_memory_size(0) * 65536UL;
    if (end > have) {
        unsigned long pages = (end - have + 65535) / 65536;
        if (__builtin_wasm_memory_grow(0, pages) == (unsigned long)-1) return 0;
    }
    heap_top = end;
    n_malloc++;
    return (void *)p;
}
void *calloc(size_t n, size_t s) { void *p = malloc(n * s); if (p) memset(p, 0, n * s); return p; }
void free(void *p) { (void)p; }

EXPORT(alloc) void *alloc(size_t n) { return malloc(n); }
EXPORT(heap_mark) unsigned long heap_mark(void) { if (!heap_top) heap_top = (unsigned long)&__heap_base; return heap_top; }
EXPORT(heap_reset) void heap_reset(unsigned long m) { heap_top = m; }
EXPORT(malloc_count) unsigned long malloc_count(void) { return n_malloc; }

EXPORT(dctx_create) ZSTD_DCtx *dctx_create(void) { return ZSTD_createDCtx(); }
/* the dictionary bytes must stay in place (by reference) */
EXPORT(ddict_create) ZSTD_DDict *ddict_create(const void *d, size_t n) {
    return ZSTD_createDDict_advanced(d, n, ZSTD_dlm_byRef, ZSTD_dct_auto, ZSTD_defaultCMem);
}
/* returns the decompressed size, or a negative error code */
EXPORT(decompress) long decompress(ZSTD_DCtx *dctx, ZSTD_DDict *ddict,
                                   void *dst, size_t dstCap, const void *src, size_t srcSize) {
    size_t r = ddict ? ZSTD_decompress_usingDDict(dctx, dst, dstCap, src, srcSize, ddict)
                     : ZSTD_decompressDCtx(dctx, dst, dstCap, src, srcSize);
    if (ZSTD_isError(r)) return -(long)ZSTD_getErrorCode(r) - 1;
    return (long)r;
}
