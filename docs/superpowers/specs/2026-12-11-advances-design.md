# Salary advances

Approved 2026-12-11: monthly instalment.

## Intent
Record advances paid to workers, take them back from salary, and show the final amount to pay.

## Approaches
| | Gain | Cost |
|---|---|---|
| **Monthly instalment (chosen)** | Large advances are spread out; leaving it blank takes all at once | One more field |
| All at once | Simpler | A large advance can leave nothing that month |

## Rules
- An advance has a worker, amount, date (India time), per month or all at once, normal salary or OT pay, optional note.
- OT pay and normal salary are separate: what one cannot cover is not taken from the other. Each is its share of the pay after tax.
- A month takes back from advances dated on or before its last day, oldest first: the monthly amount (or all that is owed), never more than is owed or than the pay it comes out of. The rest carries on.
- Final pay = salary after tax minus advance taken back.
- The balance changes only when a month is finalized. Before that it is a preview. Unfinalizing puts it back.
- A finalized month keeps what it recorded; an advance added later comes off a later month.
- Admin adds and removes. Supervisors who may see salary may see advances. An advance already partly taken back cannot be removed.
- Salary screen and CSV show advance taken off, final pay and still owed.

## Not included
Editing an advance, cash repayments outside salary, weekly pay periods.
