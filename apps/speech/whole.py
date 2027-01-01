"""Prove from a file's own bytes that all of its sound is there.

ffmpeg passes over what it cannot read, and over the later ones of several
recordings in one file, without a word. So nothing is taken on trust: each kind
of file that is read has a walk here that gives every byte a place, as sound or
picture, or as a part the format knows (header, index, title, cover, padding).
A byte without a place means that something is missing or was put in, and the
file is refused. A kind without a walk is not read at all.

What a walk finds (how many packets of sound) is then held against what ffmpeg
lists and decodes, in transcribe.py.
"""
import re
import struct
import zlib
from dataclasses import dataclass

import numpy as np


class NotWhole(Exception):
    """A byte has no place, or a checksum or a count is wrong."""


class Unproven(Exception):
    """Written in a way whose sound cannot be proven whole."""


@dataclass
class Walk:
    # Packets of the first sound track, and how long they last where the bytes say so.
    packets: int = 0
    seconds: float | None = None
    # The file stops in the middle of a part, or holds less than it says; by how many seconds, if it says.
    cut: bool = False
    missing: float | None = None
    # Whether the file says where it ends. If not, a clean cut there leaves no trace.
    ends: bool = True
    # For MP3: the first byte of each frame of sound, its length, and how long one lasts.
    frames: np.ndarray | None = None
    sizes: np.ndarray | None = None
    frame_s: float = 0.0
    # For MP4: seconds of its own sound that the file is told to leave out (trimmed on a phone, for instance).
    hidden: float = 0.0
    # For FLAC: the MD5 sum of its sound, and the bits of a sample.
    md5: str = ""
    bits: int = 0


def need(ok):
    if not ok:
        raise NotWhole


def zeros(data, at):
    """Whether only zeros are left: the padding some programs end a file with."""
    return not any(data[at:].strip(b"\0"))


# --- MP3 --------------------------------------------------------------------
# A frame says how long it is, so the next begins exactly there. A cut, a hole
# or a changed header puts the next frame out of its place.

_KBPS = {3: (0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320),
         2: (0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160)}
_HZ = {3: (44100, 48000, 32000), 2: (22050, 24000, 16000), 0: (11025, 12000, 8000)}


def _mp3_lengths():
    """Length of a frame by the 16 bits after its first byte, 0 where they are no layer 3 header."""
    table = [0] * 65536
    for b1 in range(0xE0, 0x100):
        version, layer = b1 >> 3 & 3, b1 >> 1 & 3
        if version == 1 or layer != 1:
            continue
        for b2 in range(256):
            rate, hz, pad = b2 >> 4, b2 >> 2 & 3, b2 >> 1 & 1
            if 0 < rate < 15 and hz < 3:
                kbps = _KBPS[3 if version == 3 else 2][rate]
                table[b1 << 8 | b2] = (144 if version == 3 else 72) * kbps * 1000 // _HZ[version][hz] + pad
    return table


def _count_frame(frame, mono, version):
    """Frames of sound that a Xing, Info or VBRI frame says follow it; 0 when it does not say; None: it is sound."""
    side = (17 if mono else 32) if version == 3 else (9 if mono else 17)
    for at in (4 + side, 6 + side):
        if frame[at : at + 4] in (b"Xing", b"Info"):
            return int.from_bytes(frame[at + 8 : at + 12]) if frame[at + 7] & 1 else 0
    if frame[36:40] == b"VBRI":
        return int.from_bytes(frame[50:54])
    return None


def _id3_is_full(data, at, end):
    """Whether named parts and then zeros fill a title tag: with a wrong length it would swallow sound."""
    version, flags = data[at + 3], data[at + 5]
    data = data[at + 10 : end - (10 if flags & 16 else 0)]
    if flags & 0x80 and version < 4:
        data = data.replace(b"\xff\0", b"\xff")  # a zero is put after every 255
    at, end = 0, len(data)
    if flags & 0x40:
        long = int.from_bytes(data[:4])
        at = {3: long + 4, 4: (long >> 3 & 0xFE00000 | long >> 2 & 0x1FC000 | long >> 1 & 0x3F80 | long & 127)}.get(version, end + 1)
    name, head = (3, 6) if version == 2 else (4, 10)
    while at + head <= end and data[at]:
        if not re.fullmatch(rb"[A-Z0-9 ]+", data[at : at + name]):
            return False
        long = data[at + name : at + name + (3 if version == 2 else 4)]
        plain = int.from_bytes(long)
        if version == 4 and max(long) < 128:
            seven = long[0] << 21 | long[1] << 14 | long[2] << 7 | long[3]
            # Some programs write this length the old way.
            after = at + head + seven
            plain = seven if after == end or after < end and (not data[after] or data[after : after + 4].isalnum()) else plain
        at += head + plain
    return at == end or at < end and not any(data[at:end].strip(b"\0"))


def _tag(data, at):
    """Length of the title, cover or lyrics that begin at `at`, or 0."""
    head = data[at : at + 32]
    if head[:3] == b"ID3" and head[3] < 5 and max(head[6:10], default=128) < 128:
        a, b, c, d = head[6:10]
        return 10 + (a << 21 | b << 14 | c << 7 | d) + (10 if head[5] & 16 else 0)
    if head[:8] == b"APETAGEX":
        long = 32 + int.from_bytes(head[12:16], "little") if int.from_bytes(head[20:24], "little") & 1 << 29 else 32
        need(long == 32 or data[at + long - 32 : at + long - 24] in (b"APETAGEX", b""))
        return long
    if head[:3] == b"TAG":
        return 227 if head[3:4] == b"+" else 128
    if head[:11] == b"LYRICSBEGIN":
        end = re.compile(rb"(\d{6})LYRICS200|LYRICSEND").search(data, at, at + 2_000_000)
        need(end and (not end[1] or int(end[1]) == end.start() - at))
        return end.end() - at
    return 0


def mp3(data):
    lengths = _mp3_lengths()
    at, size, same, starts, sizes, said, doubt = 0, len(data), None, [], [], [], False
    w = Walk()
    while at < size:
        long = lengths[data[at + 1] << 8 | data[at + 2]] if data[at] == 0xFF and at + 4 <= size else 0
        if long:
            # Version and sampling rate: another one in the middle cannot be read as one recording.
            now = data[at + 1] & 0xFE | 1, data[at + 2] & 0x0C
            need(same in (None, now))
            same = now
            if at + long > size:
                w.cut = True
                break
            count = _count_frame(data[at : at + 60], data[at + 3] >> 6 == 3, data[at + 1] >> 3 & 3)
            if count is None:
                starts.append(at)
                sizes.append(long)
            else:
                said.append((count, len(starts)))
            at += long
            continue
        long = _tag(data, at)
        if long:
            need(at + long <= size)
            doubt = doubt or data[at : at + 3] == b"ID3" and not _id3_is_full(data, at, at + long)
            at += long
            continue
        if zeros(data, at):
            break
        if not data[at]:
            # Before the first frame some programs leave room. Later it may be sound that was wiped: only the count can tell.
            doubt, at = doubt or bool(starts), re.compile(rb"\0+").match(data, at).end()
            continue
        # The first bytes of a frame whose header is cut too.
        if size - at < 4 and data[at] == 0xFF:
            w.cut = True
            break
        raise NotWhole
    need(starts)
    version = same[0] >> 3 & 3
    w.frame_s = (1152 if version == 3 else 576) / _HZ[version][same[1] >> 2]
    w.frames, w.sizes = np.array(starts), np.array(sizes)
    w.packets, w.seconds = len(starts), len(starts) * w.frame_s
    # Several files after each other have several counts. One frame more or less is a habit of the encoder.
    counts, begins = [0] + [n for n, _ in said], [0] + [at for _, at in said]
    less = [n - held for n, held in zip(counts, np.diff(begins + [len(starts)]).tolist())]
    short = sum(n for n in less if n > 1)
    w.ends = all(counts[1:]) and min(less) >= -1
    # A recording with another put in the middle has too few in one place and as many too many in the next.
    if short and abs(sum(less)) <= len(less):
        w.ends = True
    elif short:
        w.cut, w.missing = True, short * w.frame_s
    need(not doubt or w.ends)
    return w


# --- Ogg --------------------------------------------------------------------
# Every page has a number and a checksum.

_MIRROR = bytes(int(f"{i:08b}"[::-1], 2) for i in range(256))


def _ogg_checksum(page):
    """Ogg's CRC is zlib's with the bits of every byte, and of the result, the other way round."""
    crc = zlib.crc32(page.translate(_MIRROR), 0xFFFFFFFF) ^ 0xFFFFFFFF
    return int.from_bytes(crc.to_bytes(4).translate(_MIRROR), "little")


def ogg(data):
    at, size, w = 0, len(data), Walk()
    streams, begun = {}, False
    while at < size:
        if data[at : at + 4] != b"OggS":
            if b"OggS".startswith(data[at:]):
                w.cut = True
                break
            need(zeros(data, at))
            break
        parts = data[at + 27 : at + 27 + data[at + 26]] if at + 27 <= size else b""
        long = 27 + len(parts) + sum(parts)
        if at + 27 > size or len(parts) < data[at + 26] or at + long > size:
            w.cut = True
            break
        page = data[at : at + long]
        kind, serial, number, crc = page[5], page[14:18], *struct.unpack("<II", page[18:26])
        need(_ogg_checksum(page[:22] + b"\0\0\0\0" + page[26:]) == crc)
        if kind & 2:
            # All tracks begin before the first goes on; one that begins later is another recording.
            need(not begun and serial not in streams)
            streams[serial] = {"head": page[27 + len(parts) :][:8], "packets": 0, "next": number, "end": False}
        else:
            begun = True
        need(serial in streams)
        s = streams[serial]
        need(number == s["next"] and not s["end"])
        s["next"] += 1
        s["end"] = bool(kind & 4)
        s["packets"] += len(parts) - parts.count(255)
        at += long
    sound = [(s, heads) for s in streams.values() for sign, heads in ((b"OpusHead", 2), (b"\x01vorbis", 3)) if s["head"].startswith(sign)]
    need(sound)
    w.packets = sound[0][0]["packets"] - sound[0][1]
    w.ends = sound[0][0]["end"]
    return w


# --- WebM and Matroska ------------------------------------------------------
# Elements with a length, inside each other. Each must end exactly where its
# parent ends.

_SEGMENT, _CLUSTER, _EBML = 0x18538067, 0x1F43B675, 0x1A45DFA3
_INFO, _TRACKS, _VOID = 0x1549A966, 0x1654AE6B, 0xEC
# SeekHead, Info, Tracks, Cues, Attachments, Chapters, Tags, Cluster, Void, CRC-32
_TOP = {0x114D9B74, _INFO, _TRACKS, 0x1C53BB6B, 0x1941A469, 0x1043A770, 0x1254C367, _CLUSTER, 0xEC, 0xBF}
# Timestamp, SimpleBlock, BlockGroup, PrevSize, Position, SilentTracks, Void, CRC-32
_IN_CLUSTER = {0xE7, 0xA3, 0xA0, 0xAB, 0xA7, 0x5854, 0xEC, 0xBF}
# Block, duration, references, additions, state, padding, slices, priority, Void, CRC-32
_IN_GROUP = {0xA1, 0x9B, 0xFB, 0xFD, 0x75A1, 0xA4, 0x75A2, 0x8E, 0xFA, 0xEC, 0xBF, 0xA2}


class _Cut(Exception):
    """The file stops here, in the middle of an element."""


def _element(data, at):
    """(id, where its contents begin, their length or None when it does not say) of the element at `at`."""
    try:
        first = data[at]
        n = 9 - first.bit_length()
        need(n <= 4)
        name = int.from_bytes(data[at : at + n])
        at += n
        first = data[at]
        n = 9 - first.bit_length()
        need(n <= 8)
    except IndexError:
        raise _Cut from None
    if at + n > len(data):
        raise _Cut
    long = int.from_bytes(data[at : at + n]) - (1 << 7 * n)
    return name, at + n, None if long == (1 << 7 * n) - 1 else long


def _inside(data, at, end, known):
    """(id, first byte, last byte) of the elements that fill `at` to `end` exactly."""
    begin = at
    while at < end:
        name, first, long = _element(data, at)
        need(name in known if known else True)
        need(long is not None and first + long <= end)
        need(name != _VOID or zeros(data[first : first + long], 0))
        if name == 0xBF and at == begin:
            need(long == 4 and zlib.crc32(data[first + 4 : end]) == int.from_bytes(data[first : first + 4], "little"))
        yield name, first, first + long
        at = first + long


def _frames_in(data, at):
    """(track, number of packets, time after that of its cluster) of a block."""
    first = data[at]
    n = 9 - first.bit_length()
    track = int.from_bytes(data[at : at + n]) - (1 << 7 * n)
    return track, data[at + n + 3] + 1 if data[at + n + 2] & 6 else 1, int.from_bytes(data[at + n : at + n + 2], signed=True)


def matroska(data):
    size, w, counts = len(data), Walk(), {}
    name, at, long = _element(data, 0)
    need(name == _EBML and long is not None)
    at += long
    name, at, long = _element(data, at)
    need(name == _SEGMENT)
    end = size if long is None else at + long
    if end > size:
        w.cut, end = True, size
    sound, scale, lasts, tracks, now, latest = None, 1_000_000, None, {}, 0, 0

    def block(first, last):
        nonlocal latest
        need(last - first >= 4 and data[first])
        track, n, later = _frames_in(data, first)
        need(track in tracks)
        counts[track] = counts.get(track, 0) + n
        latest = max(latest, now + later)

    try:
        while at < end:
            name, first, long = _element(data, at)
            need(name in _TOP)
            if name == _CLUSTER:
                last = end if long is None else first + long
                here = first
                while here < last:
                    name, a, n = _element(data, here)
                    if long is None and name in _TOP - {0xEC, 0xBF}:
                        break  # a cluster without a length ends where the next part begins
                    need(name in _IN_CLUSTER and n is not None)
                    if a + n > size:
                        raise _Cut
                    need(a + n <= last and (name != _VOID or zeros(data[a : a + n], 0)))
                    if name == 0xE7:
                        now = int.from_bytes(data[a : a + n])
                    elif name == 0xA3:
                        block(a, a + n)
                    elif name == 0xA0:
                        for name, b, c in _inside(data, a, a + n, _IN_GROUP):
                            if name == 0xA1:
                                block(b, c)
                    elif name == 0xBF and here == first and long is not None and last <= size:
                        need(n == 4 and zlib.crc32(data[a + 4 : last]) == int.from_bytes(data[a : a + 4], "little"))
                    here = a + n
                at = here
                continue
            need(long is not None)
            if first + long > size:
                raise _Cut
            need(first + long <= end and (name != _VOID or zeros(data[first : first + long], 0)))
            if name == _INFO:
                need(lasts is None)
                for name, a, b in _inside(data, first, first + long, None):
                    if name == 0x2AD7B1:
                        scale = int.from_bytes(data[a:b])
                    elif name == 0x4489:
                        need(b - a in (4, 8))
                        lasts = struct.unpack(">f" if b - a == 4 else ">d", data[a:b])[0]
            elif name == _TRACKS:
                need(not tracks)  # a second description is a second recording
                for name, a, b in _inside(data, first, first + long, {0xAE, 0xEC, 0xBF}):
                    if name == 0xAE:
                        entry = {n: int.from_bytes(data[c:d]) for n, c, d in _inside(data, a, b, None) if n in (0xD7, 0x83)}
                        tracks[entry.get(0xD7)] = entry.get(0x83)
                        if entry.get(0x83) == 2 and sound is None:
                            sound = entry.get(0xD7)
            at = first + long
    except _Cut:
        w.cut = True
    if not w.cut:
        need(zeros(data, at))
    need(sound is not None)
    w.packets = counts.get(sound, 0)
    w.ends = lasts is not None
    if lasts is not None and (lasts - latest) * scale / 1e9 > 1:
        w.cut, w.missing = True, (lasts - latest) * scale / 1e9
    return w


# --- MP4, M4A and MOV -------------------------------------------------------
# Boxes with a length. The table in `moov` (or at the head of each piece of a
# file written live) gives the place of every packet; together they must fill
# `mdat`, where the sound and the picture are.

_BOXES = {b"ftyp", b"moov", b"mdat", b"free", b"skip", b"wide", b"udta", b"uuid", b"meta", b"moof", b"mfra", b"sidx",
          b"styp", b"pnot", b"PICT", b"emsg", b"prft", b"ssix", b"pdin"}
# After the name of a box that is not in the list above: its bytes count as bytes without a place.
_NAME = re.compile(rb"[A-Za-z0-9 _-]{4}")
_FULL_OF_BOXES = {b"moov", b"trak", b"mdia", b"minf", b"stbl", b"mvex", b"moof", b"traf", b"edts", b"mfra"}


def _boxes(data, at, end, top=False):
    """(name, first byte, last byte) of the boxes that fill `at` to `end` exactly."""
    while at < end:
        if not top and end - at == 4 and not any(data[at:end]):
            return  # QuickTime ends some lists with four zeros
        if at + 8 > end:
            need(top)
            raise _Cut
        long, name = int.from_bytes(data[at : at + 4]), data[at + 4 : at + 8]
        head = 8
        if long == 1:
            long, head = int.from_bytes(data[at + 8 : at + 16]), 16
        elif long == 0 and top:
            if zeros(data, at):
                return
            need(name == b"mdat")
            long = end - at
        need(long >= head and (not top or name in _BOXES or _NAME.fullmatch(name)))
        if at + long > end:
            need(top and name != b"moov")
            if name != b"moof":
                yield name, at + head, end
            raise _Cut
        yield name, at + head, at + long
        at += long


def _tree(data, at, end):
    """The boxes from `at` to `end` as {name: [contents]}, where contents are (first, last) or such a tree."""
    found = {}
    for name, a, b in _boxes(data, at, end):
        found.setdefault(name, []).append(_tree(data, a, b) if name in _FULL_OF_BOXES else (a, b))
    return found


def _numbers(data, box, skip, width=4, count=None):
    """The big-endian numbers in a table, which must fill its box."""
    a, b = box
    a += skip
    n = (b - a) // width if count is None else count
    need(n >= 0 and a + n * width <= b <= a + n * width + 7)
    return np.frombuffer(data, f">u{width}", n, a).astype(np.int64)


def _count(data, box, at=4):
    return int.from_bytes(data[box[0] + at : box[0] + at + 4])


def _one(tree, name):
    need(len(tree.get(name, ())) == 1)
    return tree[name][0]


def _samples(data, table):
    """((place, length) of each run of packets, lengths, durations) by the tables of one track."""
    stts, stsc = _one(table, b"stts"), _one(table, b"stsc")
    pairs = _numbers(data, stts, 8, count=2 * _count(data, stts)).reshape(-1, 2)
    if b"stsz" in table:
        stsz = _one(table, b"stsz")
        same, n = _count(data, stsz), _count(data, stsz, 8)
        sizes = np.full(n, same) if same else _numbers(data, stsz, 12, count=n)
    else:
        stz2 = _one(table, b"stz2")
        need(data[stz2[0] + 7] in (8, 16))
        sizes = _numbers(data, stz2, 12, data[stz2[0] + 7] // 8, _count(data, stz2, 8))
    need(pairs[:, 0].sum() == len(sizes))
    wide = b"co64" in table
    chunks = _one(table, b"co64" if wide else b"stco")
    places = _numbers(data, chunks, 8, 8 if wide else 4, _count(data, chunks))
    runs = _numbers(data, stsc, 8, count=3 * _count(data, stsc)).reshape(-1, 3)
    if not len(sizes):
        return np.zeros((0, 2), np.int64), sizes, pairs
    need(len(runs) and runs[0, 0] == 1 and (np.diff(runs[:, 0]) > 0).all() and runs[-1, 0] <= len(places))
    each = np.repeat(runs[:, 1], np.diff(np.append(runs[:, 0], len(places) + 1)))
    need(each.sum() == len(sizes))
    ends = np.concatenate(([0], np.cumsum(sizes)))
    upto = np.cumsum(each)
    return np.stack([places, ends[upto] - ends[upto - each]], 1), sizes, pairs


def _piece(data, moof, start, defaults, tracks):
    """The packets that one `moof` describes, added to `tracks`."""
    after = start
    for traf in moof.get(b"traf", []):
        a, b = _one(traf, b"tfhd")
        flags, track = int.from_bytes(data[a + 1 : a + 4]), _count(data, (a, b))
        need(track in tracks)
        a += 8
        base = after if not flags & 0x20000 else start
        if flags & 1:
            base, a = int.from_bytes(data[a : a + 8]), a + 8
        a += 4 if flags & 2 else 0
        long, size = defaults.get(track, (0, 0))
        if flags & 8:
            long, a = int.from_bytes(data[a : a + 4]), a + 4
        if flags & 16:
            size, a = int.from_bytes(data[a : a + 4]), a + 4
        need(a <= b)
        at = base
        for run in traf.get(b"trun", []):
            a, b = run
            flags, n = int.from_bytes(data[a + 1 : a + 4]), _count(data, run)
            a += 8
            if flags & 1:
                at, a = base + int.from_bytes(data[a : a + 4], signed=True), a + 4
            a += 4 if flags & 4 else 0
            fields = [f for f in (0x100, 0x200, 0x400, 0x800) if flags & f]
            need(a + 4 * n * len(fields) == b)
            rows = np.frombuffer(data, ">u4", n * len(fields), a).astype(np.int64).reshape(n, len(fields))
            sizes = rows[:, fields.index(0x200)] if 0x200 in fields else np.full(n, size)
            lasts = rows[:, fields.index(0x100)] if 0x100 in fields else np.full(n, long)
            tracks[track]["places"].append(np.array([[at, sizes.sum()]], np.int64))
            tracks[track]["packets"] += n
            tracks[track]["lasts"] += int(lasts.sum())
            at += int(sizes.sum())
        after = at


def _left_out(data, moov, trak, lasts):
    """Seconds of a track of `lasts` seconds that its edit list leaves out."""
    a, _ = _one(moov, b"mvhd")
    per_s = _count(data, (a, 0), 20 if data[a] else 12)
    kept = []
    for edts in trak.get(b"edts", []):
        for a, b in edts.get(b"elst", []):
            wide = 20 if data[a] else 12
            need(a + 8 + wide * _count(data, (a, b)) == b)
            for at in range(a + 8, b, wide):
                n = (wide - 4) // 2
                if int.from_bytes(data[at + n : at + 2 * n], signed=True) >= 0:
                    kept.append(int.from_bytes(data[at : at + n]) / max(1, per_s))
    gone = lasts - sum(kept) if any(kept) else 0
    return gone if gone > 1 else 0.0


def mov(data):
    w, size = Walk(), len(data)
    top, moov, pieces, tracks, defaults, sound = [], None, [], {}, {}, None
    try:
        for box in _boxes(data, 0, size, top=True):
            top.append(box)
    except _Cut:
        w.cut = True
    names = [name for name, *_ in top]
    need(names.count(b"moov") == 1 and names.count(b"ftyp") <= 1)
    for name, a, b in top:
        if name == b"moov":
            moov = _tree(data, a, b)
    for trak in moov.get(b"trak", []):
        a, _ = _one(trak, b"tkhd")
        number = _count(data, (a, 0), 20 if data[a] else 12)
        media = _one(trak, b"mdia")
        a, _ = _one(media, b"mdhd")
        per_s, lasts = (_count(data, (a, 0), 20), int.from_bytes(data[a + 24 : a + 32])) if data[a] else (_count(data, (a, 0), 12), _count(data, (a, 0), 16))
        kind = data[_one(media, b"hdlr")[0] + 8 :][:4]
        places, sizes, pairs = _samples(data, _one(_one(media, b"minf"), b"stbl"))
        need(per_s and number not in tracks)
        tracks[number] = {"places": [places], "packets": len(sizes), "lasts": int((pairs[:, 0] * pairs[:, 1]).sum()),
                          "said": lasts, "per_s": per_s, "sizes": sizes}
        if kind == b"soun" and sound is None:
            sound = tracks[number]
            w.hidden = _left_out(data, moov, trak, sound["lasts"] / per_s)
    need(sound)
    live = b"mvex" in moov
    for trex in moov.get(b"mvex", [{}])[0].get(b"trex", []):
        need(trex[1] - trex[0] == 24)
        defaults[_count(data, trex)] = _count(data, trex, 12), _count(data, trex, 16)
    for name, a, b in top:
        if name == b"moof":
            _piece(data, _tree(data, a, b), a - 8, defaults, tracks)
    w.packets, w.seconds = sound["packets"], sound["lasts"] / sound["per_s"]
    full = [(a, b) for name, a, b in top if name == b"mdat"]
    places = np.concatenate([p for t in tracks.values() for p in t["places"]])
    places = places[places[:, 1] > 0]
    places = places[np.argsort(places[:, 0], kind="stable")]
    # Bytes worth half a second of this sound may be without a place, more may not.
    spare = sum(int(p[:, 1].sum()) for p in sound["places"]) / max(w.seconds, 1) / 2
    lost = sum(b - a for name, a, b in top if name not in _BOXES)
    until = np.maximum.accumulate(places[:, 0] + places[:, 1]) if len(places) else places[:, 0]
    for a, b in full:
        mine = np.flatnonzero((places[:, 0] >= a) & (places[:, 0] < b))
        gaps = [(a, b)] if not len(mine) else [(a, int(places[mine[0], 0])), (int(until[mine[-1]]), b)]
        if len(mine) > 1:
            f, t = until[mine[:-1]], places[mine[1:], 0]
            gaps += [(int(x), int(y)) for x, y in zip(f[t > f], t[t > f])]
        lost += sum(y - x for x, y in gaps if y > x and any(data[x:y].strip(b"\0")))
    need(lost <= spare)
    inside = np.zeros(len(places), bool)
    for a, b in full:
        inside |= (places[:, 0] >= a) & (places[:, 0] + places[:, 1] <= b)
    need(w.cut or inside.all())
    if w.cut and not live:
        # The packets of sound that lie past the end of the file. One written live does not say how many more came.
        mine = np.concatenate(sound["places"])
        past = np.clip(mine[:, 0] + mine[:, 1] - size, 0, mine[:, 1]).sum() / max(1, mine[:, 1].sum())
        w.missing = float(past) * w.seconds
    if live:
        w.ends = b"mfra" in names
    elif not w.cut and sound["said"] != 0xFFFFFFFF and sound["said"] / sound["per_s"] > w.seconds + 1:
        w.cut, w.missing = True, sound["said"] / sound["per_s"] - w.seconds
    return w


# --- WAV --------------------------------------------------------------------
# One part, `data`, holds the sound and says how long it is. Sound here has no
# headers and no checksums, so data from elsewhere is looked for by its look.

_WAV_PARTS = {b"LIST", b"list", b"JUNK", b"junk", b"FLLR", b"PAD ", b"fact", b"bext", b"iXML", b"cue ", b"smpl", b"inst",
              b"id3 ", b"ID3 ", b"_PMX", b"cart", b"PEAK", b"DISP", b"LGWV", b"plst", b"acid", b"strc", b"afsp", b"ds64",
              b"axml", b"chna", b"minf", b"elm1", b"regn", b"umid", b"SAUR", b"levl", b"MARK", b"note", b"labl", b"ltxt"}


def random_data(data, width, channels):
    """Whether a part of the sound is not sound: numbers spread evenly and without any likeness to their neighbours."""
    top = np.frombuffer(data, np.uint8, len(data) // width * width)[width - 1 :: width]
    n = 512
    for begin in range(0, len(top) - n, n * 4096):
        rows = top[begin : begin + n * 4096]
        rows = rows[: len(rows) // n * n].reshape(-1, n)
        bins = np.stack([(rows >> 4 == i).sum(1) for i in range(16)])
        even = ((bins - n / 16) ** 2).sum(0) / (n / 16) < 45
        for row in rows[even]:
            v = row.astype(np.int8 if width > 1 else np.int16).astype(float)
            v -= v.mean()
            if all(abs((v[k:] * v[:-k]).sum()) < 0.2 * (v * v).sum() for k in {1, channels}):
                return True
    return False


def wav(data):
    size, w, at, fmt, sound, big = len(data), Walk(), 12, None, None, None
    need(data[8:12] == b"WAVE")
    while at < size:
        name, long, first = data[at : at + 4], int.from_bytes(data[at + 4 : at + 8], "little"), at + 8
        if size - at < 8:
            need(size - at <= 1 or zeros(data, at))
            break
        if name == b"fmt ":
            need(fmt is None and long >= 16)
            fmt = struct.unpack("<HHIIHH", data[first : first + 16])
            if fmt[0] == 0xFFFE:
                need(long >= 26)
                fmt = (int.from_bytes(data[first + 24 : first + 26], "little"), *fmt[1:])
        elif name == b"data":
            need(fmt and sound is None)
            if long == 0xFFFFFFFF and big is not None:
                long = big
            if long in (0, 0xFFFFFFFF, 0x7FFFFFFF) or long >= 0xFFFFFF00:
                w.ends, long = False, size - first  # written live: never told how long it became
            if first + long > size:
                w.cut = True
                w.missing = (first + long - size) / max(1, fmt[3])
            sound = first, min(size, first + long)
        elif sound and zeros(data, at):
            break
        else:
            need(name in _WAV_PARTS and first + long <= size)
            if name == b"ds64":
                big = int.from_bytes(data[first + 8 : first + 16], "little")
        at = first + long + (long & 1)
    need(fmt and sound)
    code, channels, rate, per_s, block, bits = fmt
    if code not in (1, 3, 6, 7):
        raise NotWhole if code == 0 else Unproven
    need(channels and rate and block == channels * ((bits + 7) // 8) and per_s == rate * block)
    a, b = sound
    # Half a sample left over: bytes may be gone from the middle, and then all after them is read out of step.
    need((b - a) % block == 0)
    w.seconds = (b - a) // block / rate
    need(not random_data(data[a:b], block // channels, channels))
    return w


# --- FLAC -------------------------------------------------------------------
# Its head has the MD5 sum of all its sound. Decoding everything and comparing
# is the proof (transcribe.py). Here only what stands before and after it, where
# another recording would be passed over.

def flac(data):
    at = 0
    while data[at : at + 4] != b"fLaC":
        long = _tag(data, at)
        need(long)
        at += long
    at += 4
    w, last = Walk(), False
    while not last:
        need(at + 4 <= len(data))
        last, kind, long = data[at] >> 7, data[at] & 127, int.from_bytes(data[at + 1 : at + 4])
        if kind == 0:
            need(long == 34)
            bits = int.from_bytes(data[at + 14 : at + 22])
            w.md5, w.bits = data[at + 22 : at + 38].hex(), (bits >> 36 & 31) + 1
            w.seconds = (bits & (1 << 36) - 1) / max(1, bits >> 44)
        at += 4 + long
    need(w.md5 and at < len(data))
    return w


def flac_ends(last):
    """Whether only tags or padding follow the last frame, given the bytes from its beginning to the end of the file."""
    crc = 0
    for at, byte in enumerate(last[: 1 << 20], 1):
        crc ^= byte << 8
        for _ in range(8):
            crc = (crc << 1 ^ 0x8005 if crc & 0x8000 else crc << 1) & 0xFFFF
        # A frame ends with its checksum, which makes the sum 0.
        if crc == 0 and at > 8:
            rest = at
            while long := _tag(last, rest):
                rest += long
            if rest == len(last) or rest < len(last) and zeros(last, rest):
                return True
    return False


WALKS = {"mp3": mp3, "mov": mov, "wav": wav, "ogg": ogg, "matroska": matroska, "flac": flac}


def kind_of(data):
    """Which of the kinds in WALKS a file is, by its first bytes, or None."""
    if data[:4] in (b"RIFF", b"RF64") and data[8:12] == b"WAVE":
        return "wav"
    for sign, kind in ((b"OggS", "ogg"), (b"fLaC", "flac"), (b"\x1a\x45\xdf\xa3", "matroska")):
        if data[:4] == sign:
            return kind
    if data[4:8] in (b"ftyp", b"moov", b"mdat", b"wide", b"free", b"skip", b"pnot"):
        return "mov"
    at = 0
    while long := _tag(data, at):
        at += long
    if data[at : at + 4] == b"fLaC":
        return "flac"
    if at or data[:1] == b"\xff" and len(data) > 4 and data[1] & 0xE6 == 0xE2:
        return "mp3"
    return None


def walk(data, kind):
    try:
        return WALKS[kind](data)
    except (_Cut, IndexError, struct.error, ValueError, OverflowError, MemoryError):
        raise NotWhole from None
