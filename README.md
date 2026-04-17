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

## Provider Setup

Each supported platform requires credentials before you can sync listings. Configure them in **Settings → Connections** after first login, or via environment variables for server-side OAuth flows.

### Google Business Profile

**Auth type:** OAuth 2.0 (no API key entry in the UI — credentials go in env vars)

**Required env vars:**
```
GOOGLE_CLIENT_ID=<your-client-id>
GOOGLE_CLIENT_SECRET=<your-client-secret>
```

**Steps:**
1. Go to [Google Cloud Console](https://console.cloud.google.com/) and create or select a project.
2. Enable the **Business Profile API** under APIs & Services → Library.
3. Create OAuth 2.0 credentials: APIs & Services → Credentials → Create Credentials → OAuth client ID.
4. Set the Application Type to **Web application** and add your redirect URI (e.g. `http://localhost:5173/api/connect/google/callback`).
5. Copy the Client ID and Client Secret into your `.env` file.

**Gotchas:**
- Your Google account must be a verified owner of the business in Google Business Profile before syncing.
- The OAuth consent screen must be published (not just in Testing mode) for non-test users.

---

### Facebook / Meta

**Auth type:** OAuth 2.0 (env vars)

**Required env vars:**
```
FACEBOOK_APP_ID=<your-app-id>
FACEBOOK_APP_SECRET=<your-app-secret>
```

**Steps:**
1. Go to [Meta for Developers](https://developers.facebook.com/) and create an app of type **Business**.
2. Add the **Facebook Login** product and the **Pages API** product.
3. Request the `pages_show_list`, `pages_read_engagement`, and `business_management` permissions.
4. Under App Settings → Basic, copy the App ID and App Secret.
5. Add your redirect URI to Valid OAuth Redirect URIs (e.g. `http://localhost:5173/api/connect/facebook/callback`).

**Gotchas:**
- Your app must be switched from **Development** to **Live** mode to access real Facebook Pages.
- Advanced permissions (`pages_manage_metadata`, `pages_manage_posts`) require Meta App Review before going live.

---

### Apple Business Connect

**Auth type:** OAuth 2.0 with JWT client assertions (env vars)

**Required env vars:**
```
APPLE_CLIENT_ID=<service-id>
APPLE_TEAM_ID=<10-char-team-id>
APPLE_KEY_ID=<key-id>
APPLE_PRIVATE_KEY=<ES256-private-key-PEM>
```

**Steps:**
1. Enroll in the [Apple Developer Program](https://developer.apple.com/programs/).
2. Request access to the **Business Connect API** at [Apple Business Connect](https://businessconnect.apple.com/) — access requires approval from Apple.
3. In the Apple Developer Portal, create a **Services ID** (this is your `APPLE_CLIENT_ID`).
4. Create a **Sign in with Apple** private key and note the Key ID (`APPLE_KEY_ID`).
5. Your Team ID is visible in the top-right of the Developer Portal (`APPLE_TEAM_ID`).
6. Download the `.p8` private key file and set its contents as `APPLE_PRIVATE_KEY` (newlines as `\n`).

**Gotchas:**
- Apple Business Connect API access is gated — apply early as approval can take days.
- The private key (`.p8`) can only be downloaded once.

---

### Bing Places

**Auth type:** OAuth 2.0 via Azure AD (env vars) — the Bing Places API uses Microsoft identity

**Required env vars:**
```
BING_CLIENT_ID=<azure-app-client-id>
BING_CLIENT_SECRET=<azure-app-client-secret>
BING_TENANT_ID=<azure-tenant-id>   # defaults to "common"
```

**Steps:**
1. Go to [Azure Portal](https://portal.azure.com/) → Azure Active Directory → App registrations → New registration.
2. Set a redirect URI: `http://localhost:5173/api/connect/bing/callback`.
3. Under Certificates & Secrets, create a new client secret.
4. Copy the Application (client) ID and the secret value into your `.env`.
5. Ensure the app has permission to access the Bing Maps / Bing Places API.

**Gotchas:**
- Use `BING_TENANT_ID=common` for multi-tenant (personal + work accounts). Set to your specific tenant ID to restrict to your organization.

---

### Yelp for Business

**Auth type:** API key (enter in Settings → Connections UI)

**What you need:** Yelp Fusion API key and Client Secret

**Steps:**
1. Go to [Yelp Developers](https://www.yelp.com/developers) and sign in.
2. Create an app under **Manage App**.
3. Copy the **API Key** and **Client Secret** from the app details page.
4. In ListFlow, go to Settings → Connections → Yelp → Connect and paste them in.

**Gotchas:**
- The Yelp Fusion API provides limited write access. Review response capabilities may require a Yelp partnership agreement.

---

### TripAdvisor

**Auth type:** API key (enter in Settings → Connections UI)

**What you need:** TripAdvisor Content API key

**Steps:**
1. Apply for access at the [TripAdvisor Developer Portal](https://www.tripadvisor.com/developers).
2. Once approved, create a project and copy the API key.
3. In ListFlow, go to Settings → Connections → TripAdvisor → Connect and paste it in.

**Note:** TripAdvisor access is **read-only** — you can pull reviews and listing data but cannot push updates.

---

### Foursquare

**Auth type:** API key (enter in Settings → Connections UI)

**What you need:** Foursquare Places API key

**Steps:**
1. Sign up at [Foursquare Developer](https://location.foursquare.com/developer/).
2. Create a project and generate an API key.
3. In ListFlow, go to Settings → Connections → Foursquare → Connect and paste it in.

**Note:** Foursquare is used for venue search and verification, not full listing management.

---

## Contributing

Every feature must be:
1. Security reviewed before merge
2. QA tested (unit + integration)
3. Documented in the relevant route or component

## License

MIT
