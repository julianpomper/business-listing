# ListFlow

An open-source, self-hosted business listing management platform — like Uberall, but free.

Manage your business listings across Google Business, Apple Maps, and other platforms from a single dashboard. Supports multi-location businesses, bulk imports, and custom API keys.

## Features (planned)

- Multi-location, multi-listing management
- Google Business, Apple Maps, and other platform connectors
- Setup wizard for first-time configuration
- User management with role-based access (Keycloak)
- Import existing listings
- Custom API keys for integrations
- Docker-first deployment

## Tech Stack

- [SvelteKit 2](https://svelte.dev/docs/kit) + [Svelte 5](https://svelte.dev/docs) — full-stack web framework
- [PostgreSQL 16](https://www.postgresql.org/) — primary database
- [Drizzle ORM](https://orm.drizzle.team/) — type-safe database access
- [Valkey](https://valkey.io/) — Redis-compatible queue/cache (BullMQ)
- [MinIO](https://min.io/) — S3-compatible object storage for media
- [Keycloak](https://www.keycloak.org/) — identity & access management
- [Docker](https://www.docker.com/) — containerized deployment

## Getting Started

### Prerequisites

- Node.js 22+
- Docker & Docker Compose v2

### Local Development (Docker — recommended)

The full dev stack runs with a single command. It starts PostgreSQL, Valkey, MinIO, and Keycloak alongside the SvelteKit dev server with hot-reload.

```bash
# 1. Copy and review environment config
cp .env.example .env

# 2. Start all services
docker compose -f docker-compose.yml -f docker-compose.dev.yml up

# 3. Open the app
open http://localhost:5173
```

On first boot the following happen automatically:
- PostgreSQL creates the `listflow` database with the `keycloak` schema and required extensions.
- MinIO creates the `listflow-media` bucket with anonymous download access.
- Keycloak imports the `listflow` realm with two dev users (see below).

#### Dev Keycloak accounts

| Username    | Password | Role  |
|-------------|----------|-------|
| `dev-admin` | `admin`  | admin |
| `dev-user`  | `user`   | user  |

Keycloak admin console: http://localhost:8080 (admin / admin)
MinIO console: http://localhost:9001 (listflow / changeme123)

### Local Development (Node only)

If you don't need the full stack, you can run the SvelteKit dev server directly against local services.

```bash
# Install dependencies
npm install

# Copy environment config and adjust connection URLs for local services
cp .env.example .env

# Start dev server
npm run dev
```

Open [http://localhost:5173](http://localhost:5173).

### Production

```bash
# Build and start the full production stack
docker compose up --build -d

# Check service health
docker compose ps
```

Open [http://localhost:3000](http://localhost:3000).

In production, Keycloak client secrets and MinIO credentials **must** be rotated from the defaults in `.env.example`. Update `docker/keycloak/listflow-realm.json` (`clients[].secret`) to match.

## Dev Stack Services

| Service   | Purpose                          | Dev port      |
|-----------|----------------------------------|---------------|
| SvelteKit | Web app (hot-reload in dev)      | 5173          |
| PostgreSQL| Primary database                 | 5432          |
| Valkey    | Job queue / cache (BullMQ)       | 6379          |
| MinIO     | Media object storage             | 9000 / 9001*  |
| Keycloak  | Identity & auth                  | 8080          |

*9001 is the MinIO web console.

## Available Scripts

| Command           | Description                       |
|-------------------|-----------------------------------|
| `npm run dev`     | Start development server          |
| `npm run build`   | Build for production              |
| `npm run preview` | Preview production build locally  |
| `npm run check`   | Type-check the project            |
| `npm run lint`    | Run ESLint                        |
| `npm run format`  | Format code with Prettier         |

## Project Structure

```
src/
  lib/
    components/   # Shared Svelte components
    server/       # Server-only code (DB, auth, etc.)
    types/        # Shared TypeScript types
  routes/         # SvelteKit file-based routes
  app.html        # HTML template
  app.d.ts        # Global type declarations

docker/
  postgres/
    init-db.sql   # Creates keycloak schema + extensions on first boot
  minio/
    init-buckets.sh  # Creates MinIO buckets on first boot
  keycloak/
    listflow-realm.json  # Keycloak realm config (imported on first boot)
```

## Contributing

Every feature must be:
1. Security reviewed before merge
2. QA tested (unit + integration)
3. Documented in the relevant route or component

## License

MIT
