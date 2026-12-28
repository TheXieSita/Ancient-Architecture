"""Serve the two precompressed public opening models. Never transform API data."""
from pathlib import Path
import re

from starlette.datastructures import Headers
from starlette.exceptions import HTTPException
from starlette.staticfiles import StaticFiles

_OPENING = {"examples/song-hall.glb", "examples/song-hall-mobile.glb"}


def accepts_brotli(headers: Headers) -> bool:
    # Negotiate explicit br only. A byte range always references the original file.
    if "range" in headers:
        return False
    for encoding in headers.getlist("accept-encoding"):
        for token in encoding.lower().split(","):
            match = re.fullmatch(r"br(?:\s*;\s*q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?", token.strip())
            if match:
                return match[1] is None or float(match[1]) > 0
    return False


class WorkbenchFiles(StaticFiles):
    async def get_response(self, path, scope):
        if Path(path).as_posix() not in _OPENING:
            return await super().get_response(path, scope)
        if accepts_brotli(Headers(scope=scope)):
            try:
                response = await super().get_response(path + ".br", scope)
            except HTTPException as error:
                if error.status_code != 404:
                    raise
            else:
                if response.status_code in (200, 304):
                    response.headers["Content-Type"] = "model/gltf-binary"
                    response.headers["Content-Encoding"] = "br"
                    response.headers.add_vary_header("Accept-Encoding")
                    return response
        # Older builds and clients without Brotli keep the normal static path.
        response = await super().get_response(path, scope)
        response.headers.add_vary_header("Accept-Encoding")
        return response
