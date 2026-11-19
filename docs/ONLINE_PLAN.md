# WordClass Online — product and architecture plan

> Status: **planning only** (2026-11-19). Nothing in this document is implemented yet. The local desktop version described in `HANDOFF.md` keeps working and stays in maintenance mode.
> Decisions marked **[decided]** were made by the product owner. Items marked **[open]** need an answer before the phase that depends on them starts.

## 1. Goals

Turn WordClass from a single-teacher local tool into a hosted multi-tenant product:

1. **Self-operated business**: the owner's own company runs one-on-one lessons with contracted teachers who earn a **fixed commission per completed lesson** (trial and formal lessons pay differently).
2. **Subscription product**: independent teachers who have their own students subscribe monthly or yearly and manage everything themselves.
3. Keep the classroom experience and algorithms exactly as they are today (24-step memorization, eliminate game, anti-forgetting reviews, notes, PDF export).

Non-goals for now: a student-facing app, real-time student/teacher sync (students keep watching the teacher's screen in a video meeting), online payment, automatic payouts, cross-tenant teaching, a marketplace.

## 2. Tenancy model

Two layers:

- **Platform layer** (the vendor): platform administrators manage tenants, plans, subscriptions and the official word-book library. They do **not** browse tenant student data; any "assist the customer" access is explicit and written to the audit log.
- **Tenant layer**: every customer is a tenant. All business data belongs to exactly one tenant.

Tenant kinds **[decided]**:

| Kind | Who | Roles inside | Commission module | Billing |
|---|---|---|---|---|
| **Self-operated** | The owner's own company and its contracted teachers | tenant admin, teacher, academic (教务), finance (财务) | on | free / internal |
| **Solo teacher** | An independent teacher with their own students | one person holding all needed permissions | off | subscription |
| **Institution** (future) | Another organization | same four roles as self-operated | optional per plan | subscription |

- The self-operated company is just a normal tenant, so contracted teachers never need cross-tenant access.
- **One account belongs to exactly one tenant.** A person who is both a contracted teacher and a subscriber gets two accounts with different usernames.
- Usernames are globally unique so login needs no tenant code.

**Data isolation (the most important property)**
- Every business table has `tenant_id`.
- PostgreSQL **row-level security** enforces it as a second line of defense behind application checks.
- An automated test suite tries every endpoint with a tenant-A session against tenant-B data and must see 100% denials.
- Uploaded files (word books, exports) and caches are partitioned by tenant. The pronunciation cache is not personal data and may be shared.

## 3. Roles and permissions

Permission-driven RBAC: a role is a named bundle of permissions; code checks **permissions plus a data scope**, never role names. Scope is `all` (within the tenant) or `own` (only the user's own students/lessons). One user may hold several roles (union of permissions). The four tenant roles are built in; their permission sets live in the database so an administrator can adjust them later.

| Capability | Tenant admin | Teacher | Academic | Finance |
|---|---|---|---|---|
| Create / disable accounts, reset passwords | ✅ | | | |
| Upload / manage tenant word books | ✅ | | | |
| Create / edit students | ✅ | own tenant: ❌ | ✅ | |
| Assign / transfer a student's teacher | ✅ | | ✅ | |
| Open word books for a student | ✅ | | ✅ | |
| View students and progress | all | own | all | summary only |
| Schedule lessons, set lesson type (trial / formal) | ✅ | | ✅ | |
| Teach, write notes, run reviews | | own students | | |
| Export worksheets | ✅ | own students | ✅ | |
| Configure commission rates | ✅ | | | |
| View commissions | all | own | | all |
| Confirm / settle / reverse commissions | | | | ✅ |
| View audit log | ✅ | | | finance-related |

For a **solo teacher** tenant, the single user is created with every permission the tenant's plan allows; academic/finance/commission screens are hidden because the plan has no such modules.

Platform roles: `platform_admin` (tenants, plans, subscriptions, official word books, platform audit log). Kept in a separate table from tenant users.

The matrix above becomes a **table-driven test**: every role × endpoint × expected allow/deny.

## 4. Accounts and authentication **[decided]**

- Username + password. **No self-registration.** Accounts are created by a tenant admin (solo teachers' accounts are created by a platform admin when the subscription is opened).
- Accounts are **disabled, never deleted** (history and money records must stay traceable). Disabling invalidates all of the account's sessions immediately.
- Sessions: HttpOnly, Secure, SameSite cookies, server-side session table (not JWT) so they can be revoked.
- Passwords stored with argon2id. Login rate limiting per username and per IP; lockout with exponential back-off.
- **Default initial password `123456`, no forced change on first login** **[decided by the owner — see risk R1 in section 12]**.

## 5. Subscription **[decided unless marked]**

- **Plans** (editable by a platform admin): name, monthly price, yearly price, default limits. The first plan is **Solo teacher**.
- **Limits** are defaults from the plan, **overridable per tenant by a platform admin**:
  - active students: **10** for Solo teacher;
  - word books and upload size: **[open]** proposal — 20 books, 5 MB each, adjustable.
  Disabled students do not count toward the limit; their data is kept.
- **Collection is manual**: the customer pays by bank transfer or off-platform; a platform admin records the payment and extends `paid_until`. No online payment in v1.
- **Tenant states**: `trial` → `active` → `expired`. **Expired = read-only and no export** **[decided — see risk R2]**:
  - all write endpoints return 403 "subscription expired";
  - export endpoints (worksheet PDFs, backups) return 403;
  - data stays viewable; renewing restores everything immediately.
  - A lesson in progress when the subscription expires can still be viewed but not finished **[open]** (proposal: allow finishing the lesson that was already started that day).
- Expiry is checked on the server per request, not by a background job alone; a daily job sends the platform admin a list of tenants expiring in 7 days.
- Self-operated tenant: permanent internal plan, never expires.

## 6. Word books **[decided]**

- **Official library**: uploaded by platform admins, selectable by any tenant, read-only for tenants.
- **Tenant word books**: uploaded by the tenant (solo teachers can upload their own), visible only to that tenant. Import reuses the existing importer (Excel / CSV / JSON, word-id rule `word|pos`, merging rules). Server-side size and row limits.
- Opening a word book for a student is a row in `student_wordbooks`; closing it never deletes progress or notes.
- Copyright: the vendor decides whether the official library's source is acceptable; terms of service must say tenants are responsible for what they upload.

## 7. Commission **[decided]**

- **Fixed amount per completed lesson, by lesson type**: `trial` and `formal` have different amounts.
- **Lesson type is set by the academic role when scheduling** and cannot be changed by the teacher.
- A **rate table** with an effective date: `(tenant, lesson type, amount, effective_from)`; optional per-teacher override reserved in the schema but off in v1. Changing a rate never changes existing entries.
- When a teacher finishes a lesson, the server writes an **immutable ledger entry** (teacher, lesson, type, rate snapshot, amount in cents, duration). Corrections are new reversing entries, never edits.
- Status flow: `pending → confirmed → settled`. Finance confirms and settles; a monthly statement can be exported.
- Anti-abuse: lessons shorter than a configurable minimum, or with no studied words, do not create an automatic entry; finance can confirm them manually. **[open]** thresholds.
- Money is stored as integer cents.
- Only tenants whose plan includes the commission module have this feature.

## 8. Data model sketch

`platform_admins`, `plans`, `tenants` (kind, plan_id, status, paid_until, limit overrides), `users` (tenant_id, username, password_hash, disabled_at), `roles`, `role_permissions`, `user_roles`, `sessions`, `audit_log`, `wordbooks` (tenant_id or null for official), `wordbook_entries` (stable `entry_key` = `word|pos`), `students` (tenant_id, teacher_id, status), `student_wordbooks`, `progress`, `notes`, `lessons` (type, status), `lesson_drafts`, `lesson_results`, `review_tasks`, `commission_rates`, `commission_entries` (append-only), `payments` (manual records), `subscription_events`.

Existing local data maps cleanly: progress and notes are already keyed by student + word book + word id.

## 9. Architecture

- **pnpm/npm workspace** inside this repository:
  - `packages/core` — the pure classroom and data logic extracted from `src/lesson`, `src/data`, `src/export`, `src/wordbook` (shared by local and online versions);
  - `apps/web` — the React UI;
  - `apps/server` — new online API;
  - the local desktop app stays as `apps/local` using `core`.
- Server: Node + TypeScript, Fastify, zod for every request body, PostgreSQL, numbered SQL migrations each with a down script, `node-pg-migrate` or equivalent.
- **Classroom state stays in the teacher's browser** (the algorithms don't change). The browser autosaves a draft to the server every few seconds and submits the result in one transaction when the lesson finishes. Refresh and reconnection resume from the draft.
- PDF export stays client-side (the user's data never needs to leave for rendering).
- Deployment **[decided: servers in mainland China]**: one cloud VM, Docker Compose (API, PostgreSQL, Caddy for HTTPS), daily database backups copied off the machine, health check, log rotation.
- CI on every push: type check, unit tests, tenant-isolation tests, permission-matrix tests; e2e at phase boundaries.

## 10. Compliance and operations (not legal advice)

- **Mainland-China hosting needs an ICP filing** for the domain before public access, and a real-name domain. Start this early; it can take weeks.
- Students are often minors: a privacy policy, guardian consent, and data minimization are needed; the owner should have them reviewed by a qualified person.
- Terms of service and a data-handling statement for tenants (who owns the data, what happens at expiry, uploads' copyright).
- Operational duties the software cannot cover: customer support, incident response, backup restoration drills, invoices and refunds.
- Security review of authentication and tenancy before the first external customer.

## 11. Phases and exit criteria

| Phase | Content | Exit criteria |
|---|---|---|
| 0 | This document confirmed; open items answered | Owner signs off |
| 1 Foundation | Workspace, CI, Docker, migrations, tenants, users, sessions, RBAC, RLS, audit log | Login works; permission matrix and cross-tenant tests green |
| 2 Students and word books | Student CRUD, teacher assignment/transfer, official + tenant word books, per-student word-book opening | Academic role can run the whole student lifecycle |
| 3 Online lessons | Lesson start/draft/finish via API, progress, notes, PDF export | A teacher runs a full lesson online; refresh resumes |
| 4 Reviews and schedule | Anti-forgetting tasks, teacher schedule, due badges | Matches local behaviour |
| 5 Subscription | Plans, limits, manual payment records, expiry read-only enforcement, solo-teacher onboarding | An expired tenant is provably read-only with no export |
| 6 Commission | Rates, ledger, statements, finance workflow | Totals reconcile against lesson records |
| 7 Hardening | Security review, backup restore drill, load test, legal documents | Restore drill passes; no high-severity findings |
| 8 Pilot and migration | 1–2 real customers; import existing local `data.json` files | Pilot customers run real lessons |

Phases 1–2 involve no money and can be put in front of users early.

## 12. Open decisions and risks

**R1 — Default password `123456` without forced change (owner's decision).** On a public internet service holding minors' data this is the first password anyone would try, and accounts that are never changed stay guessable forever. If the decision stands, minimum mitigations: strict login rate limiting and lockout, a persistent in-app warning while an account still uses the initial password, and an admin report listing such accounts. Strongly recommended alternatives: a random initial password shown once, or forced change on first login. Needs a final owner decision before phase 1 ends.

**R2 — Expired tenants cannot export their data (owner's decision).** Customers (and students' guardians) may have a legal right to obtain their personal data, and "read-only, no export" can cause disputes. This should be reviewed with a qualified person. A common compromise: read-only with export disabled in the UI, but the vendor provides an export on written request. Needs a final owner decision before phase 5.

**R3 — Contracted teachers bringing their own students into the self-operated tenant** is not allowed in v1 (only academic staff add students). Revisit if needed.

**R4 — Hosting in mainland China** adds filing time and ties SMS/payment choices; confirm the cloud provider and domain early.

**R5 — Open items:** in-progress lesson at expiry, word-book upload limits, lesson-too-short thresholds for commission, subscription prices, who may disable a tenant.
