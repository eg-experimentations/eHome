"""Serve the local app and a read-only Home Assistant decision endpoint."""
import http.client
import json
import os
import re
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

SENSOR = "sensor.perth_household_advice"


def controller_status(url, token, day=None):
    if not url or not token:
        return 503, {"message": "Home Assistant connection is unconfigured."}
    origin = urlsplit(url)
    if origin.scheme not in ("http", "https") or not origin.hostname or origin.username or origin.path.strip("/"):
        return 503, {"message": "Configure a Home Assistant base URL."}
    connection = (http.client.HTTPSConnection if origin.scheme == "https" else http.client.HTTPConnection)(
        origin.hostname, origin.port, timeout=5)
    try:
        connection.request("GET", ("/api/ehome/history/" + day if day else "/api/states/" + SENSOR), headers={"Authorization": "Bearer " + token})
        response = connection.getresponse()
        if response.status != 200:
            message = {401: "Home Assistant authentication failed.", 403: "Home Assistant denied access.",
                       404: "The household advice sensor is unavailable."}.get(response.status, "Home Assistant is unavailable.")
            return 502, {"message": message}
        data = json.load(response)
        if day:
            return 200, data
        reason = data.get("state")
        if data.get("entity_id") != SENSOR or not reason or reason in ("unknown", "unavailable"):
            return 502, {"message": "The controller has no decision available."}
        return 200, {"reason": reason, "updated": data["last_updated"]}
    finally:
        connection.close()


class Preview(SimpleHTTPRequestHandler):
    def do_GET(self):
        path = urlsplit(self.path).path
        history = re.fullmatch(r"/api/ehome/history/(\d{4}-\d{2}-\d{2})",path)
        if not history and path != "/api/controller":
            return super().do_GET()
        if self.headers.get("Host") not in ("127.0.0.1:4174", "localhost:4174"):
            return self.send_error(403)
        try:
            code, data = controller_status(os.getenv("HA_URL"), os.getenv("HA_TOKEN"), (history[1]+("?totals=1" if urlsplit(self.path).query=="totals=1" else "")) if history else None)
        except (OSError, http.client.HTTPException, ValueError, KeyError, AttributeError):
            code, data = 502, {"message": "Could not read the Home Assistant decision."}
        body = json.dumps(data).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    handler = partial(Preview, directory=str(Path(__file__).resolve().parent / "dist"))
    ThreadingHTTPServer(("127.0.0.1", 4174), handler).serve_forever()
