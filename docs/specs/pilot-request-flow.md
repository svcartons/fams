# Request a pilot: user flow

```mermaid
flowchart TD
  A["Landing page: any 'Request a pilot' button"] --> B["/welcome/pilot/"]
  B --> C1["1. What is your factory called? Factory and city"]
  C1 --> C2["2. How many people come to work? Workers, shifts"]
  C2 --> C3["3. How do you run it today? Attendance now, pay"]
  C3 --> C["4. Who do we call? Name, mobile, best time, start, note"]
  C1 & C2 & C3 & C -.-> P["Their own FAMS fills in beside the questions"]
  C --> D{"Everything filled in correctly?"}
  D -- No --> E["Red line under each box, cursor on the first one"] --> C
  D -- Yes --> F["Sending. After 5 seconds: keep this page open"]
  F --> G{"Saved?"}
  G -- "No, offline or server down" --> H["Not sent yet. Nothing typed is lost. Try again, or send the same details by email"] --> F
  G -- Yes --> I["We have your request. Shows the number we will call"]
  I --> J["Wrong number? Correct my details"] --> C
  G -- Yes --> K["Owner gets an email with Call and WhatsApp"]
  G -- Yes --> L["Owner dashboard at /owner lists it"]
  K --> M["Owner calls"]
  L --> M --> N["Mark called"]
```

## Rules

- Each step checks its own boxes before the next one opens. Back keeps every answer.
- Shifts, attendance, pay, best time and start are optional.
- A request counts as sent only after the server has saved it. If the email fails, it is still on the dashboard.
- Trying again after a slow or failed send never makes a second copy. "Correct my details" does send a new request.
- Limits: 20 requests an hour from one network, 100 a day in all. Past that, the page offers email.
- The page sends nothing until the button is pressed, and never puts details in the address.
- Only the owner's password opens the list. Companies using FAMS cannot see it.

## Needed on the server

`OWNER_EMAIL` and `BREVO_API_KEY` for the email, `OWNER_PASSWORD` for the dashboard. The table is created the first time it is needed.
