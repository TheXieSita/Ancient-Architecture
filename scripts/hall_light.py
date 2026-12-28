"""Generate small local equirectangular RGBE lighting probes. No image inputs."""

import math
from pathlib import Path


def build_lights(dest: Path):
    # horizon tint, broad window colour, sun direction (azimuth and elevation)
    scenes = {
        "ink": ((0.58, 0.64, 0.68), (1, 0.88, 0.70), -0.82, 0.75, 13),
        "paper": ((0.76, 0.74, 0.68), (1, 0.96, 0.92), 0.45, 1.02, 10),
        "mist": ((0.74, 0.86, 0.89), (0.95, 1, 0.91), -1.12, 0.55, 6),
        "dusk": ((0.55, 0.46, 0.44), (1, 0.49, 0.18), -0.94, 0.28, 18),
        "night": ((0.28, 0.35, 0.53), (0.48, 0.70, 1), 1.18, 0.72, 12),
    }
    for name, (fill, key, az, alt, intensity) in scenes.items():
        width, height = 256, 128
        data = bytearray(b"#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 128 +X 256\n")
        for j in range(height):
            lat = math.pi * (0.5 - (j + 0.5) / height)
            row = []
            for i in range(width):
                lon = math.tau * ((i + 0.5) / width - 0.5)
                dot = math.cos(lat) * math.cos(alt) * math.cos(lon - az) + math.sin(lat) * math.sin(alt)
                window = intensity * math.exp((dot - 1) * 14)
                bounce = 0.22 + 0.6 * max(0, math.sin(lat)) + 0.26 * max(0, math.cos(lat))
                rim = 4 * max(0, -math.cos(lon - az) * math.cos(lat - 0.45)) ** 12
                rgb = [bounce * f + window * k + rim * r for f, k, r in zip(fill, key, (0.7, 0.87, 1))]
                exp = math.frexp(max(rgb))[1]
                row.append([int(v * 2 ** (8 - exp)) for v in rgb] + [128 + exp])
            data.extend((2, 2, 1, 0))
            for channel in zip(*row):
                for start in range(0, width, 64):
                    data.append(64)
                    data.extend(channel[start : start + 64])
        (dest / f"hall-{name}.hdr").write_bytes(data)


if __name__ == "__main__":
    build_lights(Path(__file__).resolve().parents[1] / "frontend/public/examples")
