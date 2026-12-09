# BloodMesh | Delhi NCR synthetic demo

Offline FastAPI backend for a fictional network of eight blood banks and seven hospitals. Every inventory record and event is synthetic. No patient data. Qualified staff retain responsibility for compatibility, crossmatching and clinical decisions.

## Run locally

Use Python 3.12 and GNU Make from this directory. Install dependencies once with package access or a populated local wheel cache. Runtime needs no key or network access in demo mode.

```sh
python3.12 -m venv .venv
. .venv/bin/activate
make install
make seed
make test
make run
```

On Windows, activate with `.venv\Scripts\Activate.ps1` in PowerShell. Without Make, use the Python commands in the Makefile directly. The seed command replaces local demo state. The server initializes a missing database automatically. Open [offline API docs](http://127.0.0.1:8000/docs) and [OpenAPI JSON](http://127.0.0.1:8000/openapi.json). The viewer displays request schemas. Response fields are documented in [the contract](docs/BRIEF.md). CORS allows http://localhost:5173.

## First demo

Run in a second shell while the server is active.

```sh
api=http://127.0.0.1:8000/api
admin='X-Role: NETWORK_ADMIN'
json='Content-Type: application/json'
curl -H "$admin" "$api/health"
curl -H "$admin" -H "$json" -d '{"seed":42}' "$api/demo/reset"
curl -H "$admin" -H "$json" -d '{"strategy":"NEAREST_FIRST"}' "$api/optimization/run"
curl -H "$admin" -H "$json" -d '{"strategy":"BLOODMESH","compat_mode":"STRICT","time_budget_s":3}' "$api/optimization/run"
curl -H "$admin" "$api/optimization/latest"
curl -H "$admin" "$api/optimization?limit=10"
curl -H "$admin" -H "$json" -d '{"type":"BANK_DOWN","institution_id":1}' "$api/disruptions"
curl -H "$admin" -H "$json" -d '{"scenario":"NORMAL"}' "$api/benchmark/run"
```

Compare the two critical requests at hospitals 8 and 9. Only one source has the required tag for hospital 9. Inspect the run totals, transfer checks and unmet list. A disruption returns a preview and becomes the newest run. Use the original live run's transfer IDs for approvals. See tests/test_api.py for executable lifecycle examples.

## Demo role switching, not real auth

Every /api call needs X-Role. Supply X-Institution-Id for either institution role. An admin may omit the institution ID. Wrong roles or mismatched institution IDs return 403.

| Role | Scope |
| --- | --- |
| NETWORK_ADMIN | All routes, including reset, optimization history, disruptions, ledger, audit and benchmark |
| BLOOD_BANK | IDs 1–7 and 14. Own inventory and outgoing transfers. Approve, reject, cancel or dispatch |
| HOSPITAL | IDs 8–13 and 15. Own requests, incoming transfers and receipt confirmation |

Institution dashboards and risks are scoped. An SOS creates a request and automatically computes a network plan. The hospital response contains its own slice. Ordinary requests return only the request. Use UTC or timezone-aware ISO 8601 dates. Headers label the data synthetic.

## Evaluation

Run `make benchmark` for all five scenarios, 10 seeds each, 72 hours. It writes benchmark.json and benchmark.csv in this directory. For a quick check use `python -m backend.app.simulation.cli --scenario NORMAL --seeds 1 --hours 12`. The synchronous HTTP version returns a persisted ID for GET /api/benchmark/{id} and /csv. Allow the request to finish before navigating away. Reports use a separate SQLite file. The CLI writes standalone results without an API ID.

See [measured results](docs/RESULTS.md), [algorithm](docs/ALGORITHM.md), [limitations](docs/LIMITATIONS.md), [test output](docs/test-output.txt) and [sample runs](docs/sample-runs.json). Export environment variables before startup if overriding .env.example. Optional Google routing requires both ROUTING_MODE=google and GOOGLE_MAPS_SERVER_API_KEY. Never send this key to a frontend.
