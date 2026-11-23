# API Design

## Base URL

/api/v1

---

# Authentication

Handled by Supabase Auth.

Protected routes require `Authorization: Bearer <access_token>`. The backend
verifies the JWT against the project JWKS and resolves the profile from
`public.users`.

---

# Response Format

Success

{
success: true,
data: {}
}

Failure

{
success: false,
message: "",
errors: []
}

---

# Transactions

GET

/transactions

List transactions

---

GET

/transactions/:id

Single transaction

---

POST

/transactions

Create transaction

---

PUT

/transactions/:id

Update transaction

---

DELETE

/transactions/:id

Delete transaction

---

GET

/transactions/search

Search transactions

Query Params

category

account

type

dateFrom

dateTo

keyword

---

# Accounts

GET

/accounts

POST

/accounts

PUT

/accounts/:id

DELETE

/accounts/:id

---

# Categories

GET

/categories

POST

/categories

PUT

/categories/:id

DELETE

/categories/:id

---

# Dashboard

GET

/dashboard

Returns

- Balance
- Income
- Expenses
- Monthly Spending
- Recent Transactions
- Category Breakdown

---

# User

GET

/me/profile

Current profile

PATCH

/me/profile

Update name and/or username

PATCH

/me/username

Update username

GET

/me/provider

Auth provider (`email` or `google`)

DELETE

/me

Delete the account and owned data. Refused while the user owns a shared space
with other members.

Email and password changes happen directly in the client through
`supabase.auth.updateUser`; the API has no password or email routes.

---

# Settings

GET

/settings

PUT

/settings

---

# Future APIs

POST

/voice/parse

Input

Spent 350 on coffee

Returns

{
amount:350,
category:"Food",
account:"Cash"
}

---

POST

/ai/summarize

Returns

Monthly summary

---

POST

/ai/insights

Returns

Financial behavior analysis

---

POST

/receipt/scan

Receipt OCR

---

GET

/budgets

---

POST

/budgets

---

GET

/notifications

---

POST

/push/subscribe

---

DELETE

/push/subscribe

---

GET

/push/vapid-public-key

---

POST

/spaces

---

GET

/spaces

---

POST

/spaces/:id/invite

---

GET

/reports/monthly

---

GET

/reports/yearly

---

# Status Codes

200

201

400

401

403

404

409

422

429

500
