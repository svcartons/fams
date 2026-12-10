# Companies sign themselves up

## Why
A company should register itself, answer a few questions and find FAMS ready to use. Nobody approves or adds it.
This replaces "public sign-up" in the non-goals of the company isolation design.

## Goals
- "Register your company" on the sign-in screen, three short steps, then signed in.
- 1. Company name, your name, mobile number, username, password (12 or more).
- 2. Shifts (name, start, end, number of workers) and paid lunch minutes.
- 3. Weekly off day, extra pay on that day and on holidays, holiday dates.
- A short "left to do" list on Today: add workers, register faces, record the first kiosk scan.

## Non-goals
Approval, SMS or email verification, billing, a company admin screen.

## Approaches
- One form, then create everything (chosen): no half-set-up company.
- Create the account first and ask afterwards: a company can stop half way.

## How
- Sign-up is open only with several companies on (`REGISTRY_DATABASE_URL`) and a first company set up. `SIGNUP=off` closes it.
- The same code creates a company for the sign-up page and the owner's command.
- Limits, as anyone can reach it: 3 companies per network per day (`SIGNUP_DAILY_LIMIT`), 50 companies in all (`MAX_COMPANIES`), one creation at a time.
- Name and mobile number are kept in the registry so the owner can reach the company.
- New setting `weekly_off_days` ("0" is Sunday). Unset keeps Saturday and Sunday, so existing companies are paid as before.
- A company that signed up does not get the button-by-button tour.
- The sign-in screen no longer shows an error when Google sign-in is not set up.
