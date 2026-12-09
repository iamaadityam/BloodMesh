# Limitations

- This is synthetic decision-support software and is not clinically validated. Compatibility suggestions, screening interpretation, crossmatch, and release decisions require qualified blood-bank staff.
- No patient-identifiable data is modeled. Seeded stock and demand are always synthetic and are not real institutional inventory.
- Institution names are fictional. Coordinates are real-area approximations and must be verified before use.
- Component shelf lives, receiving buffer, fee amounts, transport cost estimates, and storage notes are illustrative; verify with licensed blood banks and NBTC/state guidance.
- No eRaktKosh integration exists.
- Demo role switching is not real authentication or authorization for production.
- Plasma and cryo are present in the component schema/config only; they are not seeded or demonstrated.
- Routing is a deterministic estimate unless explicitly configured with a Google Routes API key. No live routing was exercised here.
- There is no multi-stop routing, cold-chain telemetry, or electronic crossmatch.
- The benchmark currently applies seeded scenario changes to copied state and compares optimizer plans; the full 1-hour event loop, transfer-arrival queue, consumption sequence, and replenishment stream remain incomplete.
- The comparison does not model all operational events, clinical compatibility decisions, real consumption seasonality, or external blood-bank processes.
- Dengue-related platelet surges are a roadmap item.
- SQLite serializes approval writes for this local demo; production concurrency, identity, privacy, regulatory, disaster-recovery, and deployment design remain to be built.
