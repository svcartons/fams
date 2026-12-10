# Company sign-up plan

Spec: ../specs/2026-12-10-company-signup-design.md

1. `utils/signupInput.ts`: check the answers and turn them into shifts and settings. Test: `scripts/test-signup-input.mjs`.
2. Weekly off day in `utils/payrollRules.ts`. Same test file.
3. `core/createCompany.ts` (used by `cli/company.ts`) and `routes/signup.ts`; `signupOpen` in `/auth/config`; setup counts on `/dashboard`. Test: `scripts/e2e-signup.mjs`.
4. Web: `Register.tsx`, link on `Login.tsx`, list on `Today.tsx`, weekly off day in `Settings.tsx`.
5. README, all tests, browser check.
