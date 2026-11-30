#!/usr/bin/env python3
"""Einfacher HTTP-Server der die JSON-Vorlage für OpenEPaperLink ausliefert."""

import json
from http.server import HTTPServer, BaseHTTPRequestHandler
from pathlib import Path

PORT = 8090
TEMPLATE_FILE = Path(__file__).parent / "template.json"


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/" or self.path == "/template.json":
            try:
                data = TEMPLATE_FILE.read_text()
                # Validieren dass es gültiges JSON ist
                json.loads(data)
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(data.encode())
            except FileNotFoundError:
                self.send_error(404, "template.json nicht gefunden")
            except json.JSONDecodeError as e:
                self.send_error(500, f"Ungültiges JSON: {e}")
        else:
            self.send_error(404)

    def log_message(self, format, *args):
        print(f"[{self.log_date_time_string()}] {args[0]}")


if __name__ == "__main__":
    server = HTTPServer(("0.0.0.0", PORT), Handler)
    print(f"OpenEPaperLink JSON-Server läuft auf http://0.0.0.0:{PORT}")
    print(f"Template-URL: http://<server-ip>:{PORT}/template.json")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServer gestoppt.")
