# Limitations

- This is synthetic decision-support software and is not clinically validated. Compatibility suggestions, screening interpretation, crossmatch, and release decisions require qualified blood-bank staff.
- No patient-identifiable data is modeled. Seeded stock and demand are always synthetic and are not real institutional inventory.
- Institution names are fictional. Coordinates are real-area approximations and must be verified before use.
- Component shelf lives, receiving buffer, fee amounts, transport cost estimates, and storage notes are illustrative; verify with licensed blood banks and NBTC/state guidance.
- No eRaktKosh integration exists.
- Demo role switching is not real authentication or authorization for production.
- Plasma and cryo are present in the component schema/config only; they are not seeded or demonstrated.
- Routing is a deterministic estimate unless explicitly configured with a Google Routes API key, and whenever Google does not answer. No live routing was exercised here.
- There is no multi-stop routing, cold-chain telemetry, or electronic crossmatch.
- The single-shot benchmark compares one plan per scenario. The digital twin adds the hour-stepped loop (demand, arrivals, collections, expiry, replanning), but its demand is Poisson at forecast rates, donor supply is a simple daily stream, and transport capacity is unlimited.
- Min-cost flow has linear costs: it cannot charge a fixed cost per shipment, so it may split an order across several banks. CP-SAT (BLOODMESH strategy) does model shipment-open costs, at higher runtime.
- The comparison does not model all operational events, clinical compatibility decisions, real consumption seasonality, or external blood-bank processes.
- Dengue-related platelet surges are a roadmap item.
- Firestore transactions with per-document revisions serialise conflicting approvals (the loser is checked again and gets HTTP 409 if it no longer fits). Whole-collection reads are cached for a couple of seconds per process, so a second backend instance can briefly see stale lists; writes are still revision-checked. Identity, privacy, regulatory, disaster-recovery and deployment design remain to be built.
- Firestore read costs scale with collection size because the backend reads whole collections; this suits the demo network, not a national one.
