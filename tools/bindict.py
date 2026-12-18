#!/usr/bin/env python3
"""Decoder for NeoX `bindict` blobs (Once Human game data), reverse engineered.

A data module `game_common/data/X.pyc` is `data = bindict.bindict(b'...')`.
The .pyc is plain CPython 3.11 marshal after a 16-byte header, so
`marshal.loads(pyc[16:])` gives the code object; the blob is the bytes constant.

Blob layout (all little endian):
  u32 nstr, u32 0, u32 end_offset[nstr], string bytes (utf-8, concatenated)
  B = start of the body. Every node reference is an offset from B.
  u32 root_offset at B.

Value types (a type byte, then the value):
  0x01 int (unsigned varint)     0x05 string (varint index into the pool)
  0x0b node reference (varint; 0 = None)  0x12 float32  0x22 float64
  0x11 signed int (varint, zigzag: v = 2|n| - 1 for n < 0)  0x03 bool (1 byte)  0x04 None (no payload)
  further codes: see TYPE_* below (some still guesses).

Node tags (the byte at a referenced offset):
  0x07 tuple, mixed:    count, count x (type, value)   (0x08: list)
  0x27 tuple, one type: type, count, count x value     (0x28: list)
  0x0c function call:   count, count x (type, value) -> (func_name, args...)
  0x?6 map (tag & 0x0f == 6, without 0x80): flags 0x10 = one key type byte,
       0x20 = one value type byte (else each key/value has its own type byte).
       count, then pairs (key, value). Only the root map has a hash table:
       count x (u32 hash, u32 pair_offset) before the pairs.
  0x96 struct instance: def_offset, values in the field order of the def
       def = nslots, nopt, nslots x (name index varint, type)
       The first nopt slots are optional: a bit mask (ceil(nopt/8) bytes) after
       def_offset says which are present. One name can have several slots with
       different types (e.g. float32 and float64).
  0xd6 struct instance like 0x96, but the mask is a varint offset to mask bytes
       stored earlier (shared masks). 0x86: struct instance with only the mandatory slots.
"""
import marshal
import struct
import sys


class Unknown(Exception):
    pass


class Reader:
    def __init__(self, blob, compact=False):
        # compact: the layout of the behaviour files (bindict_build_flag 2): maps with 0x40 have a
        # hash table, the struct tags 0x86 / 0xc6 carry the mask inline / by reference
        self.compact = compact
        self.b = blob
        n, zero = struct.unpack_from("<II", blob, 0)
        ends = struct.unpack_from(f"<{n}I", blob, 8)
        p = 8 + 4 * n
        self.strings, start = [], 0
        for e in ends:
            self.strings.append(blob[p + start:p + e].decode("utf-8", "replace"))
            start = e
        self.base = p + (ends[-1] if n else 0)
        self.root_off, = struct.unpack_from("<I", blob, self.base)

    # -- primitives
    def varint(self, pos):
        r = shift = 0
        while True:
            c = self.b[pos]
            pos += 1
            r |= (c & 0x7F) << shift
            shift += 7
            if not c & 0x80:
                return r, pos

    def value(self, t, pos):
        """Read a value of type t at absolute pos. Returns (value, newpos)."""
        if t == 0x01:
            return self.varint(pos)
        if t == 0x11:
            # zigzag: only odd values occur (negative ints); -25 is stored as 49
            v, pos = self.varint(pos)
            return (-((v + 1) >> 1) if v & 1 else v >> 1), pos
        if t == 0x03:
            return bool(self.b[pos]), pos + 1
        if t == 0x04:
            return None, pos
        if t == 0x05:
            v, pos = self.varint(pos)
            return self.strings[v], pos
        if t == 0x0b:
            v, pos = self.varint(pos)
            return (self.node(v) if v else None), pos
        if t == 0x12:
            return struct.unpack_from("<f", self.b, pos)[0], pos + 4
        if t == 0x22:
            return struct.unpack_from("<d", self.b, pos)[0], pos + 8
        raise Unknown(f"value type {t:#x} at {pos:#x}")

    # -- nodes
    def node(self, off, root=False):
        pos = self.base + off
        tag = self.b[pos]
        pos += 1
        if tag == 0x07 or tag == 0x08 or tag == 0x0c:
            n, pos = self.varint(pos)
            items = []
            for _ in range(n):
                t = self.b[pos]
                v, pos = self.value(t, pos + 1)
                items.append(v)
            if tag == 0x0c:
                return {"__call__": items[0], "args": items[1:]}
            return tuple(items) if tag == 0x07 else items
        if tag == 0x27 or tag == 0x28:
            t = self.b[pos]
            n, pos = self.varint(pos + 1)
            items = []
            for _ in range(n):
                v, pos = self.value(t, pos)
                items.append(v)
            return tuple(items) if tag == 0x27 else items
        if tag in (0x86, 0x96, 0xD6) or (self.compact and tag == 0xC6):
            # struct instance. 0x96: mask inline, 0xd6: mask by reference,
            # 0x86: no mask (all slots present)
            d, pos = self.varint(pos)
            nopt, fields = self.struct_def(d)
            nb = (nopt + 7) // 8  # mask: ceil(nopt / 8) bytes, little endian
            if not nopt:
                mask = -1
            elif tag == 0x86 and not self.compact:
                mask = 0
            elif tag in (0x86, 0x96):
                mask = int.from_bytes(self.b[pos:pos + nb], "little")
                pos += nb
            else:
                m, pos = self.varint(pos)
                mask = int.from_bytes(self.b[self.base + m:self.base + m + nb], "little")
            out = {}
            for i, (name, t) in enumerate(fields):
                if i < nopt and not mask >> i & 1:
                    continue
                out[name], pos = self.value(t, pos)
            return out
        if tag & 0x0F == 0x06 and not tag & 0x80:
            # map; 0x10: one key type, 0x20: one value type, 0x40: ?
            # only the root map has a hash table (u32 hash, u32 pair offset)
            kt = vt = None
            if tag & 0x10:
                kt = self.b[pos]
                pos += 1
            if tag & 0x20:
                vt = self.b[pos]
                pos += 1
            n, pos = self.varint(pos)
            if root or (self.compact and tag & 0x40):
                pairs = [self.base + struct.unpack_from("<I", self.b, pos + 8 * i + 4)[0]
                         for i in range(n)]
            else:
                pairs = None
            out = {}
            for i in range(n):
                p = pairs[i] if pairs else pos
                t = kt
                if t is None:
                    t, p = self.b[p], p + 1
                k, p = self.value(t, p)
                t = vt
                if t is None:
                    t, p = self.b[p], p + 1
                v, p = self.value(t, p)
                out[k] = v
                pos = p
            return out
        raise Unknown(f"node tag {tag:#x} at off {off:#x}")

    def struct_def(self, off):
        pos = self.base + off
        n, pos = self.varint(pos)
        nopt, pos = self.varint(pos)
        fields = []
        for _ in range(n):
            idx, pos = self.varint(pos)
            t = self.b[pos]
            pos += 1
            fields.append((self.strings[idx], t))
        return nopt, fields

    def root(self):
        return self.node(self.root_off, root=True)


def blob_from_pyc(path):
    co = marshal.loads(open(path, "rb").read()[16:])
    blobs = [c for c in co.co_consts if isinstance(c, bytes)]
    if "bindict" not in co.co_names or not blobs:
        raise ValueError("not a bindict module")
    return max(blobs, key=len)


def load(path, compact=None):
    """compact: None = the behaviour files (path contains /behavior/) use the compact layout."""
    if compact is None:
        compact = "/behavior/" in path.replace("\\", "/")
    return Reader(blob_from_pyc(path), compact).root()


def jsonable(v):
    """Convert for JSON: tuple keys become strings like "(1, 2)"."""
    if isinstance(v, dict):
        return {(k if isinstance(k, (str, int, float, bool)) or k is None else repr(k)): jsonable(x)
                for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [jsonable(x) for x in v]
    return v


if __name__ == "__main__":
    import json
    print(json.dumps(jsonable(load(sys.argv[1])), ensure_ascii=False, indent=1, default=str)[:20000])
