"""Pure Python reader for CPython 3.11 `marshal` data (as in game .pyc files).

The game's .pyc files have shuffled opcodes. The native `marshal.loads` builds real code
objects from them, which can crash the interpreter. This reader keeps code objects as plain
data (`Code`) and never executes or validates the bytecode.
"""
import struct

MAGIC = bytes([0xA8, 0x0D, 0x0D, 0x0A])
FLAG_REF = 0x80


class Code:
    """Code object as data. `code` is the raw bytecode (2 bytes per instruction/cache entry)."""

    __slots__ = ("argcount", "posonlyargcount", "kwonlyargcount", "stacksize", "flags", "code",
                 "consts", "names", "localsplusnames", "localspluskinds", "filename", "name",
                 "qualname", "firstlineno", "linetable", "exceptiontable")

    def __repr__(self):
        return "<Code %s (%d bytes)>" % (self.qualname, len(self.code))


class PySet(tuple):
    """A set or frozenset constant. Keeps the order of the file (the order of a Python set is
    not stable between runs); equal to a set with the same members."""

    def __eq__(self, other):
        return set(self) == set(other) if isinstance(other, (set, frozenset, PySet)) else NotImplemented

    __hash__ = tuple.__hash__


class MarshalError(ValueError):
    pass


def loads(buf, pos=0):
    refs = []
    p = [pos]

    def take(n):
        a = p[0]
        p[0] = a + n
        if p[0] > len(buf):
            raise MarshalError("marshal data is truncated")
        return buf[a:p[0]]

    def i32():
        return struct.unpack("<i", take(4))[0]

    def obj():
        code = take(1)[0]
        flag = code & FLAG_REF
        t = chr(code & 0x7F)
        idx = -1
        if flag:
            idx = len(refs)
            refs.append(None)

        def keep(o):
            if flag:
                refs[idx] = o
            return o

        if t == "0":
            return NULL
        if t == "N":
            return keep(None)
        if t == "F":
            return keep(False)
        if t == "T":
            return keep(True)
        if t == ".":
            return keep(Ellipsis)
        if t == "i":
            return keep(i32())
        if t == "l":
            n = i32()
            r = 0
            for i in range(abs(n)):
                r += struct.unpack("<H", take(2))[0] << (15 * i)
            return keep(-r if n < 0 else r)
        if t == "g":
            return keep(struct.unpack("<d", take(8))[0])
        if t == "y":
            re, im = struct.unpack("<dd", take(16))
            return keep(complex(re, im))
        if t == "s":
            return keep(bytes(take(i32())))
        if t in "tu":
            return keep(bytes(take(i32())).decode("utf-8", "surrogatepass"))
        if t in "aA":
            return keep(bytes(take(i32())).decode("latin-1"))
        if t in "zZ":
            return keep(bytes(take(take(1)[0])).decode("latin-1"))
        if t in "([<>)":
            n = take(1)[0] if t == ")" else i32()
            items = [] if t == "[" else None
            if t == "[":
                keep(items)
                for _ in range(n):
                    items.append(obj())
                return items
            # tuples and sets can be referenced by their members only after they are complete
            res = tuple(obj() for _ in range(n))
            if t in "<>":
                res = PySet(res)
            return keep(res)
        if t == "{":
            d = keep({})
            while True:
                k = obj()
                if k is NULL:
                    break
                d[k] = obj()
            return d
        if t == "r":
            return refs[i32()]
        if t == "c":
            co = keep(Code())
            co.argcount, co.posonlyargcount, co.kwonlyargcount, co.stacksize, co.flags = (
                i32(), i32(), i32(), i32(), i32())
            co.code = obj()
            co.consts = obj()
            co.names = obj()
            co.localsplusnames = obj()
            co.localspluskinds = obj()
            co.filename = obj()
            co.name = obj()
            co.qualname = obj()
            co.firstlineno = i32()
            co.linetable = obj()
            co.exceptiontable = obj()
            return co
        raise MarshalError("unknown marshal type %r at %d" % (t, p[0] - 1))

    return obj()


NULL = object()


def load_pyc(path):
    """Module code object of a game .pyc file (16-byte header, then marshal data)."""
    with open(path, "rb") as f:
        data = f.read()
    if data[:4] != MAGIC:
        raise MarshalError("not a game .pyc (magic %r)" % data[:4])
    return loads(data, 16)


def code_objects(co):
    """All code objects of a module, depth first, in a stable order."""
    yield co
    for c in co.consts:
        if isinstance(c, Code):
            yield from code_objects(c)
