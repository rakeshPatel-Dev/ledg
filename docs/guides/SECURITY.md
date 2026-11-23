# Security

## Authentication

Supabase Auth manages authentication.

The client sends a short-lived access token as `Authorization: Bearer`. The
backend verifies the JWT signature against the project JWKS, checks the issuer
and `authenticated` audience, and bootstraps the profile on first use.

---

# Authorization

Every query is scoped by

spaceId

Never trust IDs received from the client.

---

# Validation

Every request is validated using Zod.

Never rely solely on frontend validation.

---

# Passwords

Managed by Supabase Auth.

Never stored in our database. Password changes and resets happen through
Supabase; the API never receives a plaintext password.

---

# Environment Variables

Never commit secrets.

Use

.env.local

for development.

Use platform secrets in production.

---

# HTTP Headers

Helmet enabled.

Security headers configured.

---

# CORS

Only allow approved frontend origins.

---

# Rate Limiting

Protect

Authentication

AI endpoints

Export endpoints

---

# Logging

Never log:

Passwords

Tokens

Cookies

Sensitive personal information

---

# Postgres

Parameterized queries only. Drizzle parameterizes values; never interpolate
user input into `sql` fragments.

The Express API is the only database client. RLS is off, so every query must
be scoped by the authenticated user or a verified space membership.

---

# Dependencies

Run dependency audits regularly.

Update critical vulnerabilities immediately.

---

# File Uploads (Future)

Validate MIME type.

Validate size.

Scan for malware if public uploads are introduced.

---

# AI

Do not send unnecessary user data to AI providers.

Only include fields required for generating summaries or insights.

---

# Backups

Enable Supabase Postgres backups.

Document restore procedures.
