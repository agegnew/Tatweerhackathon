# 27 — Documentation package validation

**Package:** Liwa Community Platform v1.0. **Prepared:** 5 December 2026. These checks assess the documents/reference files, not a running application.

## Checks performed

| Check | Observed result |
|---|---|
| OpenAPI structural validation | Passed against OpenAPI 3.1 validation tooling |
| Operation identity and path parameters | 189 unique operations; path placeholders declared and scoped permissions/stages present |
| Component schemas and local references | 124 schemas; 2264 local references resolved |
| Reference SQL syntax | 127 statements parsed by PostgreSQL syntax parser; 86 table definitions |
| Example request bodies | 7 payloads validated against their referenced API schemas |
| Illustrative commerce arithmetic | POS total, box paid-line allocation and conservative example cost bound reconciled in integer fils |
| Assigned task inventory | 45 FE + 40 BE + 7 INT = 92 unique sequential task definitions; all initially TODO |
| Task index / progress | CSV and progress IDs match detailed task definitions |
| Requirement coverage | All RQ-001–040 mapped to documents, team tasks and integration/validation references |
| Acceptance catalog | T-001–048 present; traceability references resolve |
| Markdown delivery | Relative document links checked; fenced code balanced; no unsupported chat-only UI markup |
| ZIP structure | Documentation lives under docs/, including README; no CLAUDE.md/AGENTS.md included |
| Integrity | SHA-256 manifest and ZIP CRC/content checks applied during packaging |

## Consistency review performed

The product, frontend and backend/operations documents were cross-reviewed against the API/SQL. The consolidated specification addresses:

- Private receipt-proof issuance and reissue after no-scan/manual sales.
- Distinct public, customer, merchant and admin projections.
- Merchant-controlled challenges/rewards and private campaign acceptance terms.
- Assigned box operators and authorized fulfillment information.
- Refunds for late captured payments without fake orders, explicit cash-return confirmation and multiple partial demo-wallet reversals.
- One purchase stamp per order/program with customer/business provenance.
- OTP session/user binding for identity linking and sensitive-action verification.
- No zero-total fake payment; free benefits use dedicated redemption.
- No implicit marketing consent, no offline financial success and no customer Personal Impact Score.

## What these checks do not establish

The SQL has **not** been executed as migrations on a running PostgreSQL/PostGIS instance in this documentation task. Constraints still require runtime execution, authorization and concurrency tests. API validation confirms contract structure; it does not prove the endpoints exist or return the specified data. Task acceptance scenarios are planned tests, not completed results. No load/performance, browser, provider integration, backup restore or live merchant pilot was run.

The sample data is synthetic. No actual money moved, no external message was sent, no merchant accepted a campaign and no live service was deployed. Production provider, operational and funding dependencies remain in [the decision register](24-DECISIONS-AND-OPEN-QUESTIONS.md).

This is a checked implementation blueprint. Completion of product behavior is established by the named task and integration gates, with evidence recorded in [progress](22-PROGRESS.md).

## Revision 1.1 (6 December 2026)

Simeion joined the team. Task owners changed for 19 frontend and 3 backend tasks. Backend statuses were synced to the implemented code, and GitHub collaboration rules were added to [team responsibilities](17-TEAM-RESPONSIBILITIES.md). Product rules, the API contract, the reference SQL and the fixtures are unchanged. The task inventory is still 45 FE + 40 BE + 7 INT = 92. Relative links in the edited documents were re-checked, and `SHA256SUMS.txt` was regenerated over the LF-normalized files.

## Revision 1.2 (7 December 2026)

Backend statuses were synced after the P2 backend work: BE-029, BE-031, BE-033, BE-040 and BE-036/037 moved to IN_REVIEW in [backend tasks](20-BACKEND-TASKS.md), [progress](22-PROGRESS.md) and `TASK-INDEX.csv`. Product rules, the API contract, the reference SQL and the fixtures are unchanged. `SHA256SUMS.txt` was regenerated over the LF-normalized files.
