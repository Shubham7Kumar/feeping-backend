# FeePing Backend

FeePing is a multi-tenant SaaS application that helps coaching institutes manage their fee operations.

The backend provides APIs for managing students, invoices, payments, receipts, outstanding dues, and related organizational operations. It also provides the foundation for WhatsApp payment reminders.

This repository contains the backend application responsible for business logic, data management, authentication, authorization, and communication with the database.

## 1. What does FeePing do?

A coaching institute can use FeePing to:

- Manage students and their admission information.
- Create and manage fee invoices.
- Record payments and generate receipts.
- Track outstanding fees and dues.
- View financial information through dashboard APIs.
- Manage organization-level access.
- Support consent-based WhatsApp reminders.

### Example workflow

1. An organization registers on FeePing.
2. An authorized user adds a student.
3. The organization creates an invoice for that student.
4. When the student pays, the payment is recorded.
5. FeePing updates the outstanding balance.
6. The system makes payment and receipt information available through its APIs.

## 2. Technology Stack

| Area | Technology |
|---|---|
| Runtime | Node.js |
| Backend framework | Express.js |
| Database | PostgreSQL |
| Database client | `pg` |
| Validation | Zod |
| Authentication | JWT |
| Password hashing | bcrypt |
| Testing | Jest, Supertest |
| Security | Helmet, CORS, rate limiting |
| Deployment database | Neon PostgreSQL |
| Backend hosting | Render |

Refer to the package configuration for the exact dependency versions.

## 3. Backend Architecture

FeePing follows a layered backend architecture.

```text
Client / Frontend
       |
       v
     Routes
       |
       v
   Middleware
       |
       v
  Controllers
       |
       v
    Services
       |
       v
  Repositories
       |
       v
   PostgreSQL
```

Each layer has a separate responsibility.

| Layer | Responsibility |
|---|---|
| Routes | Define API endpoints |
| Middleware | Authentication, authorization and request validation |
| Controllers | Handle HTTP requests and responses |
| Services | Implement business rules |
| Repositories | Execute database queries |
| Database | Persist application data |

### Why separate these layers?

Imagine putting authentication, SQL queries, payment calculations, and HTTP response handling inside one function.

As the application grows, that function becomes difficult to understand, test, and maintain.

Layered architecture separates these responsibilities so developers can work on individual parts without unnecessarily coupling the entire application.

## 4. Important Engineering Concepts

### Multi-tenancy

FeePing supports multiple organizations within the same application.

An organization must only access its own data.

Database operations therefore use organization-level scoping rather than trusting an ID supplied by the frontend.

### Dependency injection

Dependencies such as repositories and services are passed into the components that need them.

This makes the application easier to test and allows implementations to be replaced without rewriting business logic.

### Database transactions

Financial operations may involve multiple database operations.

Transactions help ensure that related changes either complete together or roll back together.

### Row-level locking

FeePing uses PostgreSQL row locking for important financial operations.

For example, invoice-related operations lock the invoice before making decisions about its payment state. This helps prevent concurrent requests from independently making conflicting decisions.

### Payment history

Original payment records are important financial records.

Invoice cancellation is rejected when payment history exists. The cancellation operation does not delete or modify recorded payments.

## 5. Project Structure

The backend source code is organized around application modules and shared infrastructure.

```text
backend/
│
├── src/
│   ├── modules/
│   │   ├── auth/
│   │   ├── students/
│   │   ├── invoices/
│   │   ├── payments/
│   │   ├── dues/
│   │   └── ...
│   │
│   ├── shared/
│   │   ├── middleware/
│   │   └── utils/
│   │
│   ├── infrastructure/
│   │   └── database/
│   │
│   └── ...
│
├── migrations/
├── package.json
└── README.md
```

This is an architectural overview, not a complete directory listing. Check the actual repository before assuming every folder or file exists.

### Module organization

A typical module may contain files for:

- Routes
- Controller
- Service
- Repository
- Validation
- Tests

For example, when investigating invoice cancellation, start with the invoice routes and follow the request through the controller, service, and repository.

## 6. Getting Started

### Prerequisites

Before working on the backend, install:

- Node.js (use the version supported by the repository).
- npm.
- PostgreSQL access.
- Git.
- A code editor such as Visual Studio Code.

### Clone the repository

```bash
git clone <repository-url>
cd <repository-folder>
```

### Install dependencies

```bash
npm install
```

### Configure environment variables

Create a local environment file using the repository's environment example, if available.

Do not copy production credentials into local development.

Before starting the server, inspect:

- The environment validation file.
- The database configuration.
- The application entry point.
- The package scripts.

These files define the actual required variables and startup configuration.

**Important:** Never commit `.env` files, database credentials, JWT secrets, API tokens, or other private credentials.

### Database setup

FeePing uses PostgreSQL migrations to manage database schema changes.

Before running migrations:

1. Confirm which database your environment points to.
2. Read the migration runner implementation.
3. Inspect the available migration scripts in `package.json`.
4. Confirm that the database is a local development or dedicated test database.

Never run migrations against production just to test a local change.

### Start the backend

First inspect the available scripts:

```bash
npm run
```

Use the development or start command defined by the repository's `package.json`.

Do not assume that a script name used in another Node.js project also exists here.

## 7. Running Tests

FeePing uses Jest and Supertest for automated testing.

Run the complete test suite:

```bash
npm test -- --runInBand
```

Run a specific test file:

```bash
npm test -- --runInBand src/modules/invoices/invoice.service.integration.test.js
```

For HTTP integration tests:

```bash
npm test -- --runInBand src/modules/invoices/invoice.routes.integration.test.js
```

### What should tests verify?

For a financial feature, tests should cover more than the successful scenario.

Consider:

- Valid requests.
- Invalid input.
- Missing authentication.
- Unauthorized organization access.
- Missing database records.
- Duplicate requests.
- Concurrent operations.
- Transaction rollback.
- Existing payment history.
- Correct HTTP status and error codes.

Integration tests should verify the actual interaction between application layers and the database.

## 8. Important Development Rules

When adding or modifying a feature:

1. Understand the existing module before changing it.
2. Keep HTTP handling inside controllers.
3. Keep business rules inside services.
4. Keep SQL queries inside repositories.
5. Validate incoming data.
6. Scope organization-owned records by organization ID.
7. Use transactions for operations that require atomicity.
8. Consider concurrent requests when modifying financial records.
9. Add tests for both success and failure scenarios.
10. Never expose secrets in logs or API responses.

### Financial data rules

- Avoid floating-point arithmetic for financial comparisons.
- Preserve original payment records.
- Use the existing adjustment model where applicable.
- Maintain idempotency for operations that support it.
- Verify outstanding balances using the application's established calculation rules.

## 9. Background Jobs and WhatsApp

FeePing includes infrastructure for background processing and WhatsApp-related operations.

A background worker can process queued work independently of normal API requests.

This separation is useful because external services may be slow or temporarily unavailable.

WhatsApp integration also requires attention to:

- User consent.
- Approved message templates.
- Webhook verification.
- Delivery status.
- Retry handling.

The initial MVP can operate with WhatsApp sending disabled or mocked. Full operational integration is a separate implementation phase.

## 10. Suggested Learning Path for New Developers

If you are new to this codebase, explore it in this order:

1. Understand the application entry point.
2. Understand environment validation and database configuration.
3. Explore authentication and authorization.
4. Follow one student API from route to repository.
5. Explore invoice creation and lifecycle management.
6. Understand payment recording and database transactions.
7. Explore dues and dashboard calculations.
8. Understand background jobs and WhatsApp processing.
9. Read integration tests alongside the implementation.

**Recommended first feature to trace:** Invoice creation.

It introduces routing, validation, authentication, business logic, database access, and testing in one practical workflow.

## 11. Troubleshooting

### Database connection errors

Check:

- Database URL.
- Database availability.
- SSL configuration.
- Network connectivity.
- Whether migrations have been applied.

### Authentication errors

Check:

- Cookie configuration.
- Access token expiration.
- Refresh token behavior.
- CORS credentials configuration.
- Origin validation.

### Integration test failures

Check:

- Test database configuration.
- Database schema.
- Migration state.
- Test fixtures.
- Transaction cleanup.
- Whether another test is modifying shared state.

### Worker issues

Check:

- Worker configuration.
- Database connectivity.
- Outbox job state.
- Retry count.
- Lease expiration.
- External provider availability.

## 12. Contributing

Before submitting a backend change:

- Understand the existing implementation.
- Keep changes focused.
- Add or update relevant tests.
- Run the appropriate test suite.
- Check for unintended changes to financial calculations.
- Review organization isolation.
- Review error handling.
- Never include secrets in commits.

## 13. Documentation

FeePing's developer documentation should be maintained alongside the codebase.

Recommended documents:

| Document | Purpose |
|---|---|
| `README.md` | Project introduction and getting started |
| `DEVELOPER_GUIDE.md` | Architecture and internal working |
| `API_REFERENCE.md` | API endpoints and request/response contracts |

Whenever an API or architectural decision changes, update the relevant documentation.

---

**FeePing is not just a collection of CRUD APIs.** It is a financial application where data consistency, tenant isolation, transaction safety, and accurate payment history are core engineering responsibilities.