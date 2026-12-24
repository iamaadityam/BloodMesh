# BloodMesh

**Network-wide blood logistics decision support.**

BloodMesh connects hospitals and blood banks into one network and recommends how to move blood components between them, so a shortage at one facility can be met by surplus or soon-to-expire stock at another. When the network cannot cover demand, it raises targeted donor alerts. Authorised staff approve every transfer.

The intelligence is deterministic algorithms: min-cost max-flow, CP-SAT, weighted moving averages and discrete-event simulation. BloodMesh uses **no generative AI or LLM APIs**.

> **Prototype.** All data is synthetic. This is a logistics decision-support prototype, not a clinical system. Cross-matching, compatibility confirmation and every clinical decision stay with qualified staff.

---

## The five-stage workflow

| # | Stage | What runs | Where in the UI |
|---|---|---|---|
| 1 | Inventory data | Stock by facility, component, ABO/Rh group, expiry and screening status | Stock |
| 2 | Forecasting | Weighted moving average of daily usage, days of cover, shortage and wastage risk, held-out accuracy vs. a naive baseline | Planning → Forecast; Shortage forecast (hospitals and blood banks) |
| 3 | Optimization engine | Min-cost max-flow over a layered graph with hard ABO/Rh rules, reserve floors, FEFO and traffic-aware ETAs | Planning → Current plan |
| 4 | Redistribution / donations | Transfer recommendations with per-source reasons; donor alerts for whatever remains unmet | Planning → Current plan; Ask donors, on a request |
| 5 | Staff approval | Source facility approves (fee or credit), then dispatch and receipt checklists | Home |

## How the optimizer works

For each run BloodMesh builds one flow network (NetworkX) and solves it with OR-Tools `SimpleMinCostFlow` (NetworkX `min_cost_flow` is the fallback):

```
SOURCE → stock pool (inst, component, group)   capacity = stock − reserve floor
       → batch                                capacity = available units
       → request                              only if compatible, released, survives transit
       → SINK                                 capacity = units requested
SOURCE → shortfall → request                  penalty by urgency (CRITICAL ≫ URGENT ≫ ROUTINE)
```

- **Hard rules are structural.** An arc exists only if ABO/Rh compatibility, release status, transit time and expiry all allow it, so the solver cannot break them.
- **Reserve floors** cap what each facility can give away.
- **Arc cost** = route ETA + transport fee + FEFO term (sooner expiry is cheaper to move) + substitution penalty (exact group preferred, which also preserves O-negative).
- **Unmet demand** flows through the shortfall arcs and becomes a targeted donor alert with eligible donor groups and the nearest collection sites.
- Every plan is re-checked by an independent audit before it is stored.

Other selectable strategies:

- `BLOODMESH`: lexicographic CP-SAT (critical first, then wastage, then distance).
- `NEAREST_FIRST`: the nearest-bank baseline.
- `FEFO_ONLY`: a soonest-expiry greedy.
- `INDEPENDENT`: no sharing between facilities.

## Digital twin and KPIs

`POST /api/simulation/twin` runs a seeded, hour-by-hour discrete-event simulation of the current network. It models:

- Poisson demand at the forecast rate
- daily donor collections
- replanning every 6 hours and immediately on any urgent shortfall
- transit by route ETA
- expiry

Each strategy is scored against the nearest-bank baseline on identical events in five scenarios: Normal, Emergency surge, Demand spike, Traffic disruption and Mass expiry.

| KPI | Definition |
|---|---|
| Blood wastage | Share of stocked units expiring unused |
| Demand fulfilment | Share of urgent units met on time |
| Average delivery time | Mean transit minutes per shipment |
| Transport cost | Route distance × rate + fixed dispatch cost |
| Inventory utilisation | Near-expiry units used before they expire |

Results are reported as they come out, including where BloodMesh loses. In our runs it usually reduces wastage but has longer average delivery times and higher transport cost than nearest-bank. They are **simulation results on synthetic data, not evidence of real-world performance**. This README quotes no figures; run the twin to produce them.

## Pilot-readiness features

- **Shadow mode** (`PUT /api/network/settings {"shadow_mode": true}`): plans are computed and logged, but approvals are refused (HTTP 409). This lets the engine run alongside manual coordination for comparison.
- **Inventory feed connector** (`POST /api/connectors/inventory-feed`): a facility pushes a CSV or JSON stock snapshot keyed by its own `external_ref`. Re-sending a ref updates the record rather than duplicating it, and invalid rows are reported individually. A new record without a `screening_status` is saved as `TESTING`; in an update, a value that is left out keeps what is stored. Times without an offset are read as UTC. Units dispatched through BloodMesh stay subtracted until the file's own count goes down after the dispatch. If the count had left them out earlier, the stock shown is too low until staff enter the right number. A row that is refused can still take a known batch out of use (`QUARANTINED`, `REACTIVE` or `TESTING`). The component and blood group cannot change while units are in an approved or dispatched transfer.
- **Traffic control**: a network-wide traffic multiplier and blocked routes feed every new plan.
- **Role-scoped access and audit**: every call carries `X-Role` and `X-Institution-Id`, and approvals, dispatches, feeds and simulations are written to the audit log. *Demo role switching is not real authentication.*

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React 19, TypeScript, Vite, Tailwind CSS 4, Recharts, Leaflet |
| Backend | Python 3.12, FastAPI, Pydantic v2 |
| Database | **Firebase Firestore** through the Admin SDK, with optimistic-concurrency transactions. An in-memory store is used for tests. |
| Optimization | OR-Tools (min-cost flow, CP-SAT), NetworkX |
| Routing | Deterministic demo ETAs; opt-in Google Maps Routes API |
| Tooling | pytest, ruff, Vitest, ESLint |

## Getting started

Prerequisites: Python 3.12, Node.js 20+, and a Firebase project with Firestore enabled.

```bash
python -m venv .venv && source .venv/bin/activate
make install
cp .env.example .env
```

### Connect Firestore

1. In the Firebase console, create (or open) a project, then **Build → Firestore Database → Create database** (Native mode).
2. **Project settings → Service accounts → Generate new private key.** Save the file as `firebase-service-account.json` in the repo root. It is gitignored; never commit it.
3. In `.env`, set `FIREBASE_PROJECT_ID=<your project id>` and `FIREBASE_CREDENTIALS=firebase-service-account.json`.
4. Optionally publish the deny-all client rules (the backend uses the Admin SDK, which bypasses them): `make deploy-rules`.

```bash
make seed       # writes the synthetic network to Firestore (replaces existing BloodMesh collections)
make run        # API on http://127.0.0.1:8000  (OpenAPI docs at /docs)
make frontend   # UI on http://localhost:5173  (proxies /api to :8000)
```

To try it without Firebase, run `make run-memory`, which uses an in-process store that is seeded on startup and lost on exit.

### Tests and lint

```bash
make test            # backend suite on the in-memory store
make test-frontend   # typecheck + Vitest
make lint            # ruff + eslint
make test-firestore  # backend suite against your Firebase project, in test_* collections that each test removes
```

### Configuration

| Variable | Purpose |
|---|---|
| `FIREBASE_PROJECT_ID` | Firebase project id |
| `FIREBASE_CREDENTIALS` | Path to the service-account key (empty → Application Default Credentials) |
| `FIRESTORE_COLLECTION_PREFIX` | Optional prefix to share one project between environments |
| `FIRESTORE_CACHE_TTL_S` | Seconds to reuse whole-collection reads (default 2) |
| `BLOODMESH_STORE` | `memory` to skip Firestore (tests, offline demo) |
| `ROUTING_MODE` / `GOOGLE_MAPS_SERVER_API_KEY` | `google` uses live Routes API when a key is set; otherwise demo estimates, labelled as such |
| `VITE_API_BASE_URL` | Frontend API origin; leave empty in dev |

## Demo walkthrough

Each role opens on a Home page with only its own work. **Viewing as**, at the top right, switches between them. Pages that are needed less often are under **More**.

1. **As a hospital, ask for blood**: Home → *Request blood*. Choose what you need, the blood group, the units and how soon. An emergency request is planned as soon as it is sent.
2. **As the network admin, find stock** for requests that are not emergencies: Home → *Find transfers*. The plan opens under **Planning → Current plan**, with the reasons for each source, the map and the units that still have no source.
3. **As the source blood bank, approve and send**: Home → *To approve*, then *To send*. The safety facts are beside the button. Charge the handling fee, or let the other site owe units.
4. **As the hospital, confirm receipt**: Home → *On the way to you*. The units are added to the stock.
5. **Ask donors** for units without a source: on the request, as the hospital or the network admin.
6. **Look ahead** (network admin): **Planning → Forecast** for likely shortages, expiring stock and forecast accuracy, **Digital twin** for five scenarios scored on five KPIs, **Compare methods** for a seeded comparison with CSV export. **Test a disruption** makes a real new plan with slower traffic or a blocked route.
7. **More → Network settings** (network admin): traffic and shadow mode.

## Project status

**Implemented and tested**
- Firestore persistence (transactions, ID counters, optimistic concurrency) and an in-memory test store
- Min-cost max-flow engine; CP-SAT and baseline strategies; independent plan audit
- Allocation breakdown with selection reasons; targeted donor alerts (raise, refresh, cover, resolve)
- WMA forecasting with held-out evaluation
- Digital twin: five scenarios, five KPIs, baseline comparison
- Approval workflow (approve, dispatch, receive, reject, cancel) with an audit log
- Shadow mode, traffic settings, inventory feed connector
- Role-scoped API (demo headers)

**Partial**
- Routing: demo ETAs by default; Google Routes is opt-in and untested against live traffic in this repo
- Facility coordinates are approximate and marked *verify before use*
- Role-based access is header-based for the demo; there is no real authentication

**Planned (future scope)**
- Platelet and plasma-specific optimisation and storage classes beyond the current shelf-life rules
- EHR / LIS integration beyond the CSV feed connector
- Regional and state-level coordination tiers
- Real authentication (e.g. Firebase Auth) and clinical governance review

## Limitations

- Synthetic data only. Compatibility rules, shelf lives and transit limits are unverified defaults that a transfusion medicine professional must review.
- Forecasting is intentionally simple and will not capture rare events.
- Min-cost flow is linear: it cannot price "one more shipment", so large orders may be split across several banks when reserve floors leave each bank only a few spare units.
- Simulation results are not real-world outcomes; a field pilot would be needed.
- Regulatory, privacy (including India's DPDP Act) and clinical governance review are required before any real deployment.

See [`docs/ALGORITHM.md`](docs/ALGORITHM.md) and [`docs/LIMITATIONS.md`](docs/LIMITATIONS.md).
