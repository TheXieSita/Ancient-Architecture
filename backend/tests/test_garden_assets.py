"""Check the downloadable model as well as the copy displayed by the viewer."""
import hashlib
import json
import struct
import unittest
from pathlib import Path


EXAMPLES = Path(__file__).resolve().parents[2] / "frontend" / "public" / "examples"


class GardenAssetsTest(unittest.TestCase):
    def test_paved_court_is_clear_in_every_quality(self):
        for suffix in ("-mobile", "", "-ultra", "-blender"):
            with self.subTest(quality=suffix or "standard"):
                filename = "song-hall" + suffix
                model = EXAMPLES / (filename + ".glb")
                record = json.loads((EXAMPLES / (filename + "-case.json")).read_text("utf8"))
                self.assertEqual(record["file"], model.name)
                self.assertEqual(record["bytes"], model.stat().st_size)
                with model.open("rb") as stream:
                    magic, version, size, length, kind = struct.unpack("<4sIII4s", stream.read(20))
                    self.assertEqual((magic, version, size, kind), (b"glTF", 2, record["bytes"], b"JSON"))
                    gltf = json.loads(stream.read(length))
                    stream.seek(0)
                    self.assertEqual(hashlib.file_digest(stream, "sha256").hexdigest(), record["sha256"])

                # Only the planter on the right remains in this leaf group.
                # The old ground blades also appeared around and through the rock base on the left.
                plants = next(m for m in gltf["meshes"] if m["name"] == "Garden/Plants")
                leaves = {"苍竹绿叶", "嫩竹浅叶"}
                found = set()
                for primitive in plants["primitives"]:
                    name = gltf["materials"][primitive["material"]]["name"]
                    if name in leaves:
                        found.add(name)
                        positions = gltf["accessors"][primitive["attributes"]["POSITION"]]
                        self.assertGreater(positions["count"], 0)
                        x, height, _ = positions["min"]
                        self.assertGreater(x, 1.95)
                        self.assertGreater(height, 0.32)
                self.assertEqual(found, leaves)
