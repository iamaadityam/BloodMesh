"""Small offline OpenAPI viewer with no external scripts or fonts."""

import json
from html import escape

from fastapi.responses import HTMLResponse


def docs(app):
    spec = app.openapi()
    rows = []
    for path, methods in spec["paths"].items():
        for method, op in methods.items():
            schema = (
                op.get("requestBody", {})
                .get("content", {})
                .get("application/json", {})
                .get("schema", {})
            )
            if "$ref" in schema:
                schema = spec["components"]["schemas"][schema["$ref"].split("/")[-1]]
            params = [v for v in op.get("parameters", []) if v["in"] != "header"]
            payload = escape(json.dumps(dict(parameters=params, body=schema), indent=2))
            rows.append(
                f"<details><summary><b>{method.upper()}</b> {escape(path)}</summary><pre>{payload}</pre></details>"
            )
    return HTMLResponse(
        """<!doctype html><html lang=en><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
 <title>BloodMesh · Offline API</title><style>
 body{font:16px/1.6 system-ui;background:#f6f7f7;color:#172431;max-width:900px;margin:4vw auto;padding:0 20px}
 details{background:white;margin:8px 0;border:1px solid #dde3e4;border-radius:8px;padding:12px}
 summary{cursor:pointer;font:14px monospace}b,a{color:#9b2244}b{display:inline-block;min-width:65px}
 pre{overflow:auto;padding:12px;background:#edf2f4}h1{margin-bottom:0}
 </style><h1>BloodMesh · API</h1><p>Synthetic inventory · Demo role switching, not real auth.</p>
 <a href="/openapi.json">OpenAPI JSON</a> · Expand a route to inspect its input schema.
 <p>Send <code>X-Role</code> with NETWORK_ADMIN, BLOOD_BANK or HOSPITAL.
 Include <code>X-Institution-Id</code> for a bank or hospital.</p>
 <pre>curl -H 'X-Role: NETWORK_ADMIN' http://127.0.0.1:8000/api/health</pre>"""
        + "".join(rows)
        + "</html>"
    )
