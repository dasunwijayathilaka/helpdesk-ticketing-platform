<div align="center">

<img src="docs/assets/helpdesk-banner.png" alt="Helpdesk Ticketing System — Project 07 banner, featuring an authentic support dashboard screenshot" width="100%" />

# Helpdesk Ticketing System

**A full-stack support-ticket workflow built for a hands-on software QA portfolio.**

Create requests, triage support work, coordinate replies and review operational activity through role-aware dashboards.

[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-149ECA?style=for-the-badge&logo=react&logoColor=white)](https://react.dev/)
[![Express](https://img.shields.io/badge/Express-243247?style=for-the-badge&logo=express&logoColor=white)](https://expressjs.com/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-336791?style=for-the-badge&logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Vitest](https://img.shields.io/badge/Vitest-729B1B?style=for-the-badge&logo=vitest&logoColor=white)](https://vitest.dev/)
[![MIT License](https://img.shields.io/badge/License-MIT-f97316?style=for-the-badge)](LICENSE)

**Project 07** · **3 user roles** · **4 ticket statuses** · **67 automated tests passed in the last recorded verification**

[Overview](#overview) · [Features](#features) · [Screenshots](#product-showcase) · [Architecture](#architecture) · [Local Setup](#getting-started) · [QA & Security](#quality-assurance-and-security) · [Documentation](#project-documentation)

</div>

---

## Product showcase

<div align="center">
  <img src="docs/assets/helpdesk-showcase.png" alt="Five authentic Helpdesk Ticketing System screens: support dashboard, ticket list, ticket details, user management and sign in" width="100%" />
  <sub>Showcase composed from real application screenshots. No mock UI or fabricated test results.</sub>
</div>

## Overview

**Helpdesk Ticketing System** organizes incoming support requests from submission through investigation and resolution. Customers can raise and follow up on tickets; agents can work their queues and communicate with requesters; administrators can oversee the broader workload and manage accounts.

The project also serves as a **QA portfolio case study**: the repository includes test planning, documented cases, test results, defect notes, security documentation and an automated test suite alongside the application code.

| At a glance | Details |
| --- | --- |
| Product type | Full-stack web application / helpdesk workflow |
| User roles | Administrator, Agent, Customer |
| Ticket lifecycle | Open → In Progress → Resolved → Closed (subject to role and transition rules) |
| Ticket priorities | Urgent, High, Normal, Low |
| Example categories | Bug, Question, Feature Request, Billing, Access |
| Frontend | React, TypeScript, Vite |
| Backend | Node.js, Express, TypeScript |
| Persistence | PostgreSQL |
| Validation / testing | Zod, Vitest |
| Repository | Private QA portfolio project |

## Features

### Ticket lifecycle and collaboration

- **Ticket creation:** capture support requests with a subject, description, category and priority.
- **Central ticket list:** search by subject/description and filter by status, priority, category and queue ownership.
- **Ticket triage:** inspect requests, claim or assign work, and update ticket status and priority where permitted.
- **Conversations:** maintain a reply thread for each ticket; authorized support personnel can add internal notes that are not intended for customers.
- **Activity history:** review ticket updates and conversations in context.

### Operations and administration

- **Support dashboard:** review total/open/in-progress/resolved counts, category and priority breakdowns, recent activity and agent workload.
- **Role-aware experience:** distinct permissions and navigation for administrators, agents and customers.
- **User management:** administrators can view and manage supported account roles and status.
- **Responsive interface:** application screens are designed for desktop and smaller layouts; supporting captures are available under [`docs/screenshots`](docs/screenshots).

### User roles

| Role | Typical responsibilities |
| --- | --- |
| **Administrator** | Oversee all tickets, review dashboard metrics, manage accounts and perform permitted ticket triage. |
| **Agent** | Work on assigned or claimable tickets, handle status/priority updates, reply to customers and add internal notes when authorized. |
| **Customer** | Create support requests, follow their own ticket progress and participate in ticket conversations. |

> **Access-control note:** the interface is role-aware, but authorization must also be enforced server-side. The security-oriented tests and documentation cover the application's access rules; do not rely on hidden UI elements as a security control.

## Architecture

```text
┌────────────────────────────────────┐
│ React + TypeScript client          │
│ Dashboard · Tickets · Users · Auth │
└──────────────────┬─────────────────┘
                   │ HTTP / JSON
                   ▼
┌────────────────────────────────────┐
│ Express + TypeScript server        │
│ Auth · Dashboard · Ticket routes   │
│ Validation · Access control        │
└──────────────────┬─────────────────┘
                   │
                   ▼
┌────────────────────────────────────┐
│ PostgreSQL                         │
│ Accounts · Tickets · Replies       │
│ Activity / related records         │
└────────────────────────────────────┘
```

### Technology stack

| Layer | Technology | Purpose |
| --- | --- | --- |
| Frontend | React, TypeScript, Vite | Screens, routing and interactive workflows |
| Server | Node.js, Express, TypeScript | Request handling, sessions and business logic |
| Validation | Zod | Runtime input/configuration validation |
| Database | PostgreSQL | Relational persistence and migrations |
| Automated tests | Vitest | API, authentication, ticket and security scenarios |
| Development tooling | npm, Git, GitHub CLI | Reproducible setup and version control |
| Security audit tooling | npm audit, Gitleaks | Dependency and potential secret scanning |

## Getting started

### Prerequisites

- Git and an account authorized to access this **private** repository.
- Node.js and npm. The project was verified locally with **Node.js 22.15.0** and **npm 11.6.2**.
- PostgreSQL. The verified local environment used **PostgreSQL 16.15**.
- Two **separate project-specific databases** if you plan to run automated tests (development and test databases must not share credentials/targets).

### 1. Clone and install dependencies

```bash
git clone https://github.com/dasunwijayathilaka/project-07-helpdesk-ticketing.git
cd project-07-helpdesk-ticketing
npm ci
```

### 2. Configure the environment

Create a local `.env` from the committed template, then provide your **own secure values**:

**Windows PowerShell**

```powershell
Copy-Item .env.example .env
```

**macOS / Linux**

```bash
cp .env.example .env
```

Use [`.env.example`](.env.example) and [`server/config.ts`](server/config.ts) as the source of truth for the expected configuration. Relevant settings include:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Connection to the **development** PostgreSQL database |
| `TEST_DATABASE_URL` | Connection to a **dedicated test-only** database |
| `SESSION_SECRET` | Secret used by the application's session mechanism |
| `ADMIN_PASSWORD` | Explicit strong password required by the optional seed workflow (minimum **16 characters**) |
| `PORT` | Backend listener port (verified locally on `3007`) |
| `APP_ORIGIN` | Allowed application origin / local development URL configuration |
| `NODE_ENV` | Runtime environment |

**Never commit `.env`, database passwords, tokens, session secrets or real customer data.** The `.env.example` file is a template and must not contain working credentials.

### 3. Prepare a dedicated PostgreSQL database

Create a project-specific development database and role, give that role only the permissions it needs, and ensure `DATABASE_URL` points to it. For automated tests, separately create a test database and test role and point `TEST_DATABASE_URL` to those dedicated test resources.

The previously verified local development databases were named `helpdesk_ticketing` and `helpdesk_ticketing_test`. Those names are examples of isolation, **not shared credentials**. Verify the targets before running migrations or seed scripts.

### 4. Run migrations

For a new, correctly configured **development** database:

```bash
npm run migrate
```

Read the migration code and [`migrations/`](migrations) before applying it to any existing database. Do not run migrations against production or a database used by another project without a separate review.

### 5. Optionally seed demo data

```bash
npm run seed
```

Seeding is **optional** and intended for an isolated demo/dev database. Set `ADMIN_PASSWORD` to a strong, unique value of at least 16 characters in your private environment. The seed workflow requires an explicit password rather than silently falling back to a known default.

**Do not rerun seed against a database containing data you want to preserve** until you have inspected the seed logic and taken an appropriate backup. Never publish demo passwords or real user credentials.

### 6. Start the application

```bash
npm run dev
```

The unified dev command starts the backend and the Vite frontend together in the verified Windows setup:

| Service | Verified local address |
| --- | --- |
| Frontend | `http://127.0.0.1:5177/` |
| Backend | `http://127.0.0.1:3007/` |

The local backend was hardened to bind to `127.0.0.1` for development. Adjusting the host binding for a production deployment requires a separate deployment/network security review.

## Quality assurance and security

This project pairs feature implementation with QA planning and verification evidence. The results below reflect the **last recorded local verification**, not a promise that future changes or other environments will automatically pass.

| Verification | Last recorded result |
| --- | --- |
| Automated test suites | **4 suites, 67/67 tests passed** |
| TypeScript validation | Passed |
| Production build | Passed |
| Dependency audit | **0 reported vulnerabilities** at the time of the check |
| Gitleaks source/staged-file scan | Passed (no detected findings in the scanned scope) |
| Local backend binding | `127.0.0.1:3007` verified |
| GitHub repository visibility | Private at publication |
| Private `.env` inclusion in Git | Excluded from the published commit |

### Useful development and QA commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the development backend and frontend |
| `npm run typecheck` | Validate server/client TypeScript |
| `npm run build` | Run checks and build production assets |
| `npm test` | Run automated tests (may reset **test database data**) |
| `npm audit` | Check npm dependencies for reported vulnerabilities |
| `npm run migrate` | Apply configured database migrations |
| `npm run seed` | Populate demo data in the configured development database |

> **Important before running tests:** review [`server/tests/global-setup.ts`](server/tests/global-setup.ts) and verify the isolated test DB connection. Tests intentionally manage test data and must **never** point at the development database or another project's database.

### Security practices in the verified setup

- Separate development and test database roles and databases.
- Private environment configuration excluded from Git.
- Server-side access checks supporting role-based workflows.
- Password handling and a seed-time requirement for a caller-supplied password; no published default seed password.
- Gitleaks and dependency checks prior to the initial private GitHub push.
- Local-only backend network binding during development.

These checks are part of an ongoing secure-development process and are **not a third-party security certification or penetration test**.

## Project documentation

The `docs/` directory contains the QA artifacts and engineering notes for this portfolio project:

| Resource | Description |
| --- | --- |
| [`docs/test-plan.md`](docs/test-plan.md) | Test strategy and scope |
| [`docs/test-cases.md`](docs/test-cases.md) | Documented test scenarios |
| [`docs/test-results.md`](docs/test-results.md) | Recorded verification results |
| [`docs/bug-reports.md`](docs/bug-reports.md) | Defect reports and observations |
| [`docs/known-issues.md`](docs/known-issues.md) | Known limitations / follow-up work |
| [`docs/security.md`](docs/security.md) | Security considerations and testing |
| [`docs/api.md`](docs/api.md) | API documentation |
| [`docs/screenshots/`](docs/screenshots) | Additional screenshots across user roles and layouts |

### Screenshots by workflow

| Support overview | Ticket workflow | User roles |
| :---: | :---: | :---: |
| ![Admin dashboard](docs/screenshots/admin/dashboard.png) | ![Agent triage](docs/screenshots/agent/triage.png) | ![Admin users](docs/screenshots/admin/users.png) |
| [Admin dashboard](docs/screenshots/admin/dashboard.png) | [Agent triage](docs/screenshots/agent/triage.png) | [Manage users](docs/screenshots/admin/users.png) |

### Repository structure

```text
project-07-helpdesk-ticketing/
├── client/
│   ├── index.html
│   └── src/                 # React UI, pages, auth and API helpers
├── server/
│   ├── db/                  # Pool, migrations and seed
│   ├── lib/                 # Access, sessions, validation, etc.
│   ├── middleware/          # Authentication, errors and security
│   ├── modules/             # Auth, dashboard and ticket modules
│   └── tests/               # Vitest suites and test setup
├── migrations/              # SQL migration scripts
├── scripts/                 # Development / utility scripts
├── docs/
│   ├── assets/              # README banner and screen collage
│   └── screenshots/         # Role-based application captures
├── .env.example             # Safe environment template
├── .gitignore
├── LICENSE                  # MIT
├── README.md
└── package.json
```

## Project scope and next steps

This repository documents a tested **local development and QA portfolio workflow**; it is not presented here as a publicly hosted SaaS application. Additional production hardening, infrastructure monitoring, deployment configuration, accessibility review and continuous-integration automation would require separate implementation and verification.

## License

Licensed under the [MIT License](LICENSE). Copyright © 2026 `dasunwijayathilaka`.

---

<div align="center">
  <strong>Project 07 · Helpdesk Ticketing System</strong><br />
  <sub>Built to demonstrate full-stack engineering, reproducible testing and security-conscious development.</sub>
</div>
