"""Optional per-launch identity check before sending a project token over loopback."""
import hmac
import re

PATH = "/api/agent/mcp-identity"
HEADER = "x-gujian-challenge"


def challenge(request):
    if (request.method == "GET" and request.scope["path"] == PATH
            and "origin" not in request.headers and "authorization" not in request.headers
            and len(request.headers.getlist(HEADER)) == 1):
        value = request.headers[HEADER]
        if re.fullmatch("[0-9a-f]{48}", value):
            return value
    return None


def proof(instance, nonce):
    message = ("gujian-mcp-instance-v1:" + nonce).encode("ascii")
    return hmac.digest(instance.encode("ascii"), message, "sha256").hex()
