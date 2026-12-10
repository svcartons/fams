# Fix a missed check-out on the Review card — design

## Why

Fixing one forgotten check-out takes the Review screen, a separate correction form where the worker is picked again, and then an approval. Pressing Accept on the card removes it from the list while the check-out is still missing.

## Goals

- A supervisor or admin adds the missing check-out on the card itself.
- A card cannot be cleared while the check-out is still missing.
- The salary page says which workers and dates are incomplete.

Not in scope: a month-end bulk list, and any change to punching or pay rules.

## Approaches

| Option | Trade-off |
|---|---|
| **Fix on the card (chosen)** | One step; needs a small server change |
| Button opening a prefilled correction form | Least work; still submit then approve |
| Month-end list of all missing check-outs | Fastest for a pile; most to build |

## Design

**Card** (only those flagged "Forgot to check out"):

- "Left on [date] at [time]", starting at the end of that check-in's shift.
- **Save check-out** and **Reject check-in**. No Accept button.
- The time must be after the check-in and not in the future. A time the punch rules refuse shows the reason on the card.
- If the card has other reasons too, it stays after saving, with Accept, for those.

**Saving**

- It is recorded as a manual correction with the reason "Forgot to check out", so history and audit show who added it.
- Admins, and supervisors allowed to approve corrections: saved and applied in one press.
- Other supervisors: saved as pending. The card then reads "Check-out waiting for approval" with no form.
- One-press saving is checked fully before anything is written, so a refused time leaves no pending correction behind.

**Server**

- The review queue also returns the check-in's shift end and whether a check-out correction is already pending.
- The correction request gains an "apply now" option that needs approval permission.
- The server also refuses Accept on a card still missing its check-out when that is its only reason. With other reasons, Accept clears those and the card stays.

**Salary page**

- The warning lists each incomplete day as worker and date, with a link to Review. A shift still in progress today is labelled as such.

## Left to the builder

Layout details, and splitting the server work between the corrections route and the punches module.

## Risk

Someone may save the suggested shift end without checking, and any overtime is then missed.
