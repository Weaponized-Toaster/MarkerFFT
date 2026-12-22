"""
Step 6: write a real Online Sequencer .sequence file (Protocol Buffers).

Field numbers come from the proto.*.serializeBinaryToWriter functions in OS's own
JavaScript. No protobuf library needed. To convert a JSON made earlier:

    python -m osfft.sequence song.json song.sequence

    Sequence            1 settings   2 notes[]   3 markers[]
    SequenceSettings    1 bpm        3 instruments (map: 1 id, 2 settings)   4 one minus volume*
    InstrumentSettings  1 volume     10 reverb type   19 crusher depth
                        20 crusher level   17 color   14 synth
    Synth               1 type   2 volume envelope   3 filter envelope
                        4 filter Hz   5 resonance   6 filter type
    Note                1 type   2 time*   3 length*   4 instrument   5 volume*
    Marker              1 time*   2 setting   3 instrument   4 value*   5 blend
                        (* = 32-bit float, so half ticks are fine)
"""
import argparse
import json
import os
import struct


def varint(n):
    out = bytearray()
    while n > 127:
        out.append(n & 127 | 128)
        n >>= 7
    out.append(n)
    return bytes(out)


# Like OS itself, every writer leaves out values that are zero.
def integer(field, n):
    return varint(field << 3) + varint(int(n)) if n else b""


def real(field, x):
    return varint(field << 3 | 5) + struct.pack("<f", x) if x else b""


def message(field, body):
    return varint(field << 3 | 2) + varint(len(body)) + body


def _instrument(inst):
    synth = (integer(1, inst["synthType"]) + message(2, b"") + message(3, b"")
             + real(4, inst["filter"]) + real(5, inst["resonance"]) + integer(6, inst["filterType"]))
    # Volume (field 1) is left at 0 on purpose: the markers set it. OS's "too loud"
    # check uses this value wherever a volume marker is 0, so 1.0 would set it off.
    # The other values are simply OS's defaults.
    return (integer(10, 1) + integer(19, 12) + real(20, 0.5)
            + integer(17, inst["color"]) + message(14, synth))


def _note(n):
    return (integer(1, n["type"]) + real(2, n["time"]) + real(3, n["length"])
            + integer(4, n["instrument"]) + real(5, n["volume"]))


def encode(song):
    """Song dict (same layout as the JSON) -> bytes of a .sequence file."""
    settings = integer(1, song["meta"]["bpm"])
    for inst in song["instruments"]:
        settings += message(3, integer(1, inst["id"]) + message(2, _instrument(inst)))
    settings += real(4, 1.0 - song["meta"].get("volume", 1.0))
    parts = [message(1, settings)]
    parts += [message(2, _note(n)) for n in song["notes"]]
    middles = {}                    # setting + instrument bytes repeat a lot
    for m in song["markers"]:
        key = m["setting"], m["instrument"]
        if key not in middles:
            middles[key] = integer(2, key[0]) + integer(3, key[1])
        body = real(1, m["time"]) + middles[key] + real(4, m["value"]) + (b"\x28\x01" if m["blend"] else b"")
        parts.append(b"\x1a" + bytes((len(body),)) + body)      # always under 128 bytes
    return b"".join(parts)


def write_sequence(song, path):
    data = encode(song)
    with open(path, "wb") as f:
        f.write(data)
    return len(data)


def main():
    p = argparse.ArgumentParser(description="Convert a song JSON to a .sequence file.")
    p.add_argument("json")
    p.add_argument("sequence", nargs="?", help="default: same name with .sequence")
    a = p.parse_args()
    out = a.sequence or os.path.splitext(a.json)[0] + ".sequence"
    with open(a.json, encoding="utf-8") as f:
        song = json.load(f)
    print(f"Wrote {out} ({write_sequence(song, out) / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
