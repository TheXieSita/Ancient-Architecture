"""Fixed, offline whole-photo pairs. See docs/registration-stress-protocol.md.

Only the two identified inputs are read. No product code, network, temporary
images, fixture downloads or process-wide random state are used.
"""

import argparse
import hashlib
import io
import json
import math
from dataclasses import dataclass
from pathlib import Path
from typing import Iterator

from PIL import Image, ImageFilter


_ROOT = Path(__file__).resolve().parents[1]
_PHOTOS = {
    "jt": (
        "frontend/public/examples/jintang/original.jpg",
        "11f42e1a20b41594d8c271d70dca7029214384777a209478c58856e85d431c2c",
        (3072, 1728),
    ),
    "ct": (
        "work/photo-check/courtyard.jpg",
        "8378025ad2519d649d02e32bd98990db4ab572357d9f09841c2fbfbb4fefad29",
        (640, 427),
    ),
}

# Hand-selected landmarks in the unmodified originals, half-open edges.
_BOXES = {
    "jt": {
        "A": (277, 137, 526, 359),     # left ridge
        "B": (280, 431, 518, 658),     # eave above end wall
        "C": (305, 715, 472, 1050),    # end wall
        "D": (539, 663, 723, 853),     # meter on wall
        "E": (727, 373, 1117, 549),    # repeated tiles
        "F": (804, 669, 1182, 1062),   # barred window
        "G": (940, 517, 1239, 683),    # tile ends
        "H": (1330, 608, 1588, 839),   # left of door
        "I": (1382, 1030, 1657, 1247), # sill, left
        "J": (1583, 807, 1924, 1046),  # door panels
        "K": (1732, 640, 2004, 793),   # number / lintel
        "L": (1987, 627, 2221, 833),   # right of door
        "M": (2224, 759, 2491, 1038),  # right window
        "N": (2534, 515, 2776, 766),   # roof junction
        "P": (1250, 357, 1598, 542),   # ridge / tile courses
        "Q": (261, 1153, 499, 1411),   # foot of wall
        "S": (2014, 1043, 2213, 1223), # sill, right
        "V": (777, 827, 1041, 1052),   # lower window
    },
    "ct": {
        "b": (83, 82, 164, 154),       # upper roof, left
        "c": (151, 79, 253, 126),      # upper roof, centre
        "d": (250, 98, 329, 155),      # upper roof, right
        "e": (76, 157, 156, 231),      # middle corner, left
        "f": (160, 138, 226, 193),     # middle eave
        "g": (251, 144, 331, 202),     # middle corner, right
        "h": (174, 184, 267, 245),     # middle windows
        "i": (261, 194, 332, 248),     # side rail
        "j": (55, 232, 140, 297),      # lower eave, left
        "k": (142, 233, 249, 288),     # lower roof
        "l": (260, 234, 357, 302),     # lower eave, right
        "m": (89, 283, 184, 350),      # lower rail, left
        "n": (175, 287, 264, 347),     # lower rail, centre
        "o": (262, 287, 350, 346),     # lower rail, right
        "p": (204, 345, 303, 391),     # base roof
        "q": (300, 305, 386, 381),     # base corner
    },
}


@dataclass(frozen=True)
class _View:
    size: tuple[int, int]
    centre: tuple[int, int]
    span: int                 # horizontal field at centre, in original pixels
    roll: float               # degrees of the sampling frame
    px: float                 # perspective denominator, per half-frame
    py: float

    def _axes(self):
        w, h = self.size
        rad = math.radians(self.roll)
        return math.cos(rad), math.sin(rad), self.span / 2, self.span * h / (2 * w)

    def sampling(self):
        """Pillow's eight inverse-map coefficients, target to original."""
        w, h = self.size
        x, y = self.centre
        c, s, a, b = self._axes()
        d = 1 - self.px - self.py
        g, k = 2 * self.px / w, 2 * self.py / h
        return tuple(v / d for v in (
            x*g + 2*c*a/w, x*k - 2*s*b/h, x*d - c*a + s*b,
            y*g + 2*s*a/w, y*k + 2*c*b/h, y*d - s*a - c*b,
            g, k,
        ))

    def project(self, x, y):
        """Original edges to target edges, by independent closed-form inversion."""
        w, h = self.size
        cx, cy = self.centre
        c, s, a, b = self._axes()
        u = (c*(x-cx) + s*(y-cy)) / a
        v = (c*(y-cy) - s*(x-cx)) / b
        d = 1 - self.px*u - self.py*v
        if d <= 0:
            raise ValueError("point beyond projection horizon")
        return (1 + u/d)*w/2, (1 + v/d)*h/2

    def label(self, box):
        w, h = self.size
        xs, ys = zip(*(self.project(x, y) for x, y in _corners(box)))
        left, top, right, bottom = min(xs), min(ys), max(xs), max(ys)
        # No judgement calls for partial overlap, grazing edges or visible slivers.
        if right <= -5 or left >= w+5 or bottom <= -5 or top >= h+5:
            return None
        if left < 0 or top < 0 or right > w or bottom > h:
            raise ValueError(f"ambiguous crop for {box}: {(left, top, right, bottom)}")
        return [left, top, right, bottom]

    def checked_sampling(self, original_size):
        w, h = self.size
        a, b, c, d, e, f, g, k = self.sampling()
        for x, y in (*_corners((0, 0, w, h)), (w/2, h/2)):
            den = 1 + g*x + k*y
            if den <= 0:
                raise ValueError("sampling horizon inside frame")
            u, v = (a*x+b*y+c)/den, (d*x+e*y+f)/den
            if not (1 <= u <= original_size[0]-1 and 1 <= v <= original_size[1]-1):
                raise ValueError(f"sampling outside original at {(u,v)}")
            if math.dist(self.project(u, v), (x, y)) > 1e-7:
                raise ValueError("projection disagrees with image sampler")
        return self.sampling()


def _corners(box):
    l, t, r, b = box
    return ((l, t), (r, t), (r, b), (l, b))


@dataclass(frozen=True)
class _Case:
    kind: str
    landmarks: str
    view: _View | None
    gamma: float = 1
    quality: int = 86
    blur: float = 0
    crop: tuple[int, int, int, int] | None = None
    pole: tuple[float, float] | None = None  # centre and diameter / target width


_CASES = {
    "jt": (
        _Case("exposure", "BDFKMQ", _View((2560,1440), (1506,862), 2800, 0.6, .003,-.004), .73, 76),
        _Case("oblique", "CEGILM", _View((2016,1176), (1480,858), 2460,-2.8, .075,-.015), 1.09, 89),
        _Case("reframe", "FGJKPS", _View((1536,1152), (1640,824), 2050, 2.1,-.026, .023), 1.21, 66, .55),
        _Case("portrait", "EFGHIP", _View((864,1152), (1260,835), 1164, 1.4, .018,-.016), .88, 82),
        _Case("landscape", "HIJKLP", _View((2240,1260), (1640,855), 2536,-1.8, .014, .011),
              1.06, 87, crop=(1220,64,2420,1664)),
        _Case("occlusion", "DFHIKS", _View((1800,1200), (1385,848), 2220,-1.2, .016, .021),
              .85, 79, .40, pole=(.531, .030)),
        _Case("crop-away", "ABDKMV", _View((1344,1008), (2010,935), 1600, 2.5,-.035, .018), .96, 85),
        _Case("wrong-photo", "BFHLMN", None),
    ),
    "ct": (
        _Case("exposure", "behlmp", _View((576,384), (320,213), 600, .6, .004, .002), 1.32, 74),
        _Case("oblique", "dfgjnq", _View((480,320), (300,214), 510, 2.65, .064,-.017), .91, 88),
        _Case("reframe", "ceikop", _View((400,300), (247,235), 448,-2.5,-.035, .023), .81, 67, .44),
        _Case("portrait", "bcfghn", _View((264,352), (209,209), 280, 1.6,-.024, .012), .93, 86),
        _Case("landscape", "bfikmo", _View((560,360), (305,212), 577,-1.2, .025, .010),
              1.12, 87, crop=(48,1,366,425)),
        _Case("occlusion", "cehklp", _View((432,324), (267,217), 476, 1.5, .009,-.009),
              1.15, 81, .36, pole=(.373, .042)),
        _Case("crop-away", "begjmo", _View((288,336), (365,216), 302,-2.0,-.017, .012), .95, 86),
        _Case("wrong-photo", "bdgknp", None),
    ),
}


def _read(key):
    path, expected, size = _PHOTOS[key]
    data = (_ROOT / path).read_bytes()
    if hashlib.sha256(data).hexdigest() != expected:
        raise ValueError(f"{key}: input hash mismatch")
    with Image.open(io.BytesIO(data)) as opened:
        if opened.format != "JPEG" or opened.size != size or opened.getexif().get(274, 1) != 1:
            raise ValueError(f"{key}: unexpected image format, dimensions or orientation")
        return data, opened.convert("RGB")


def _jpeg(photo, quality):
    buf = io.BytesIO()
    photo.save(buf, "JPEG", quality=quality, subsampling=2, optimize=False, progressive=False)
    return buf.getvalue()


def _add_pole(photo, centre, diameter):
    # A soft-edged vertical foreground obstruction with a cylindrical highlight.
    w, h = photo.size
    width = round(w*diameter)
    left = round(w*centre - width/2)
    strip = Image.new("RGB", (width, 1))
    for i in range(width):
        u = (i+.5)/width
        v = round(78 + 47*math.sin(math.pi*u) - 22*u)
        strip.putpixel((i, 0), (v+8, v+4, v))
    mask = Image.new("L", (w, h))
    mask.paste(255, (left, 0, left+width, h))
    pole = Image.new("RGB", (w, h), (79, 75, 71))
    pole.paste(strip.resize((width, h)), (left, 0))
    photo.paste(pole, (0, 0), mask.filter(ImageFilter.GaussianBlur(max(.7, width*.04))))


def _render(original, case):
    view = case.view
    photo = original.transform(view.size, Image.Transform.PERSPECTIVE,
                               view.checked_sampling(original.size), Image.Resampling.BICUBIC)
    lut = [round(255 * (x/255)**case.gamma) for x in range(256)]
    photo = photo.point(lut*3)
    if case.pole:
        _add_pole(photo, *case.pole)
    if case.blur:
        photo = photo.filter(ImageFilter.GaussianBlur(case.blur))
    return _jpeg(photo, case.quality)


def _rows(key, case):
    l, t, r, b = case.crop or (0, 0, *_PHOTOS[key][2])
    rows = []
    for mark in case.landmarks:
        box = _BOXES[key][mark]
        x1, y1, x2, y2 = box
        if not (l <= x1 < x2 <= r and t <= y1 < y2 <= b):
            raise ValueError(f"{key}/{case.kind}: {mark} outside source")
        rows.append({
            "source": [x1-l, y1-t, x2-l, y2-t],
            "expected": case.view.label(box) if case.view else None,
        })
    absent = {"wrong-photo": 6, "crop-away": 4}.get(case.kind, 0)
    actual_absent = sum(row["expected"] is None for row in rows)
    if len(set(case.landmarks)) != 6 or len(rows) != 6 or actual_absent != absent:
        raise ValueError(f"{key}/{case.kind}: landmark count mismatch")
    return rows


def pairs(examples_only: bool = False) -> Iterator[dict]:
    """Stream complete JPEG pairs and answer keys. Keep labels out of the matcher."""
    photos = {"jt": _read("jt")}
    if not examples_only:
        photos["ct"] = _read("ct")
    for key, (data, original) in photos.items():
        for index, case in enumerate(_CASES[key], 1):
            if examples_only and case.view is None:
                continue
            rows = _rows(key, case)
            source = _jpeg(original.crop(case.crop), 90) if case.crop else data
            target = (_render(original, case) if case.view
                      else photos["ct" if key == "jt" else "jt"][0])
            yield {"id": f"{key}-{index:02}", "kind": case.kind,
                   "source": source, "target": target, "rows": rows}


def _summary(examples_only):
    digest = hashlib.sha256()
    total = present = absent = 0
    for item in pairs(examples_only):
        for side in ("source", "target"):
            raw = item[side]
            with Image.open(io.BytesIO(raw)) as photo:
                if photo.format != "JPEG":
                    raise ValueError("non-JPEG image")
                photo.load()
            item[side] = hashlib.sha256(raw).hexdigest()
        digest.update((json.dumps(item, sort_keys=True, separators=(",", ":")) + "\n").encode())
        total += 1
        for row in item["rows"]:
            if row["expected"] is None:
                absent += 1
            else:
                present += 1
    return {"pairs": total, "present": present, "absent": absent, "sha256": digest.hexdigest()}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Validate the in-memory stress set without running a matcher.")
    parser.add_argument("--examples-only", action="store_true")
    print(json.dumps(_summary(parser.parse_args().examples_only)))
