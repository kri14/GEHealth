# PARTS+ | Research Synthesis, Architecture & Requirements Traceability

## 1. Source Control & Missing Documents

| Source | Status in Workspace | Classification |
|---|---|---|
| Master Product Build Specification (`Paste_December_20__2026_-_11_39AM_55fe5343`) | Present | Primary brief |
| GE HealthCare Think Aloud 2026 Case Study (`GE_2bc4b29e.pdf`) | Present (4 pages reviewed) | `[F]` Confirmed primary source |
| Q1 research and risk assessment | **Missing** | Flagged explicitly |
| Q2 AI implementation and benchmarking | **Missing** | Flagged explicitly |
| Q3 top-ten problem and solution analysis | **Missing** | Flagged explicitly |
| Q3 PARTS+ recommendation memo | **Missing** | Flagged explicitly |
| Original financial model Excel spreadsheet | **Missing** | Provisional formula-audited model substituted |

## 2. Confirmed Facts from `GE_2bc4b29e.pdf` `[F]`
- Topic: *AI-Powered Supply Chain Resilience in MedTech* (Think Aloud 2026).
- Three Strategic Business Units: Advanced Imaging Solutions (AIS), Patient Care Solutions (PCS), Pharmaceutical Diagnostics (PDx).
- Two regions: Global Markets and China.
- Appendix B explicitly highlights the **Service & Aftermarket ("Keep Care Running")** lifecycle loop connecting installed-base support, service parts planning, maintenance/repairs, refurbishment/upgrades, and end-of-life circularity.
- Explicit disclaimer: *"Any assumptions in the case study are provided for the competition and should not be interpreted as an assessment of GE HealthCare's current operations."*

## 3. Product Boundary & Existing GE Capabilities
- **OnWatch Predict** `[E]`: Component degradation monitoring / predicted part requirement ("Which component may this scanner need?").
- **GoldSeal** `[E]`: Refurbished and remanufactured parts pool.
- **Service Shop / MyGEHealthCare / ERP** `[E]`: Ordering, tracking, execution.
- **PARTS+ (Proposed Layer)** `[H]`: Network-level positioning, transfer, repair/refurb vs. procure optimization with human approval. Public evidence does not confirm whether GE already executes all of this internally; this requires internal validation.

## 4. Runtime Architecture (Adapted for Full-Stack Node.js Environment)
- **Canonical Data Model**: `/shared/types.ts` (strictly shared between backend & frontend).
- **Persistence**: `/server/data/repository.ts` backed by `/server/data/store.json` seeded deterministically via Mulberry32 PRNG (`20260401`).
- **Engines** (`/server/engines/`):
  - `forecasting.ts`: Naive, Seasonal Naive, MA(4), ETS, Croston-SBA, TSB + 12-week rolling-origin backtesting (MAE, RMSE, WAPE, MASE, Bias, Pinball Q10/Q50/Q90) + tracking-signal drift detection.
  - `optimization.ts`: Multi-echelon cost-minimizing network solver enforcing `available = onHand - reserved`, part compatibility, depot capacity, supplier capacity, MOQ, repair yield, obsolescence, and global budget caps with explicit infeasibility reporting.
  - `simulation.ts`: Paired common-random-number discrete-event Monte Carlo engine across 6 scenarios with P10/P50/P90 bands and honest limitations.
  - `financial.ts`: Provisional illustrative model strictly separating GE recurring P&L savings, one-time working-capital release, and non-GE hospital scanner-hours returned.
- **REST API**: `/server.ts` with Express + Zod input validation + Vite dev middleware / static prod serving on port 3000.

## 5. Key Questions Requiring Internal GE HealthCare Validation
1. Does GE HealthCare currently run automated lateral transfer optimization across regional CT depots internally?
2. What structured lead times and confidence intervals do OnWatch Predict alerts provide to planning systems?
3. What are actual unit holding costs, GoldSeal core yields, turnaround times, and expedite air-freight rates by modality?
4. What human-in-the-loop approval thresholds and regulatory quality-release rules govern cross-border refurbished part transfers?
