# Kiosk Bug Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** The floor kiosk records the right punch, once, without a reload or a tap.

**Architecture:** Punch and kiosk rules become small pure modules with their own checks; routes and `KioskMode.tsx` call them.

**Spec:** `docs/superpowers/specs/2026-12-02-kiosk-bugfix-design.md`

## Global Constraints
- Cooldown 3 minutes; night-shift window under 16 hours; threshold range 0.30–0.60; idle scan every 2 seconds.
- No new dependencies. No matching-quality changes. No commits unless asked.

## Review Focus
- Offline punches synced out of order within 3 minutes: only one is kept.
- Manual punches are never ignored by the cooldown.
- Workers without a shift behave as before.
- Tab hidden while a result overlay is up: no black camera on return.
- A scan still running when the camera stops must not record a punch.

## Task 1: Punch rules
**Files:** create `backend/src/utils/punchRules.ts`, `backend/scripts/test-punch-rules.mjs`; modify `backend/src/routes/attendance.ts`.

**Produces:** `AUTO_PUNCH_COOLDOWN_MS`; `findRecentPunch(workerId: string, at: Date)`; `resolveAutoPunch({ latestOnDay, previous, at, workDate, shift }): { eventType: 'checked-in' | 'checked-out'; workDate: string }`.

- [ ] Failing checks: overnight shift + yesterday's check-in 15h59m old gives `checked-out` on yesterday; 16h, no shift, or day shift gives `checked-in` today
- [ ] Implement; apply to live and bulk-sync for `eventType === 'auto'` only
- [ ] End-to-end against a throwaway local database

## Task 2: Kiosk
**Files:** create `frontend/src/app/utils/kioskRules.ts`, `frontend/scripts/test-kiosk-rules.mjs`; modify `KioskMode.tsx`, `Settings.tsx`.

**Produces:** `clampThreshold(raw?: string): number`; `confirmWindowMs(intervalMs: number): number`; `nextScanDelayMs(intervalMs: number, dozing: boolean): number`.

- [ ] Failing checks: `clampThreshold('0.99') === 0.6`, `clampThreshold(undefined) === 0.55`; window exceeds interval at 800 and 5000; dozing delay is at least 2000
- [ ] Slider labels and range
- [ ] One scan at a time; held worker released after 2 empty scans or another worker
- [ ] Scan failures shown as overlay; idle dozes without stopping the camera
- [ ] Type check, build, update README limitations
