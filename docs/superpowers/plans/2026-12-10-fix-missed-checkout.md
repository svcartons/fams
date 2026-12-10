# Fix a missed check-out on the Review card — plan

**Goal:** add the missing check-out on the card; name incomplete days on the salary page.
**Spec:** docs/superpowers/specs/2026-12-10-fix-missed-checkout-design.md

## Constraints
- No change to punching or pay rules. No database change.
- Correction reason: "Forgot to check out". Non-admins apply only if `perm_supervisor_correction_approve` is `true`.

## Task 1: server (test first)
- `punches/rules.ts`: `checkoutProblem(checkIn: Date, deadline: Date, at: Date, now: Date): string | null` (not after check-in; in the future; after deadline).
- Unit cases in `scripts/test-punch-review.mjs`; end to end in new `scripts/e2e-missed-checkout.mjs`.
- `review/service.ts`: queue items gain `missingCheckout`, `shiftEndsAt`, `checkoutPending`; response gains `canApply`. Accept returns `needs_checkout` (409) or keeps only `no_checkout`.
- `routes/corrections.ts`: POST takes `closesEventId` and `applyNow`; everything is checked before anything is written; approve and apply-now share one apply function.
- `punches/jobs.ts`: photo expiry does not auto-accept a card still missing its check-out (ruling: the spec says it cannot be cleared).

## Task 2: screens
- `review/pages/PunchReview.tsx`: time field starting at `shiftEndsAt`, Save check-out, Reject check-in, waiting state; no Accept while missing.
- `modules/review/incompleteDays.ts` + `scripts/test-incomplete-days.mjs`; salary warning lists worker and date with a Review link.
- README: "Punch photos and review".

## Review focus
- Saving twice, or two people saving the same card: one check-out only.
- Night shift: check-out on the next calendar date.
- A refused time leaves no pending correction.
- Supervisor without approval rights cannot apply by calling the API.
