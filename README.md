# ListFlow

An open-source, self-hosted business listing management platform — like Uberall, but free.

Manage your business listings across Google Business, Apple Maps, and other platforms from a single dashboard. Supports multi-location businesses, bulk imports, and custom API keys.

## Features (planned)

- Multi-location, multi-listing management
- Google Business, Apple Maps, and other platform connectors
- Setup wizard for first-time configuration
- User management with role-based access
- Import existing listings
- Custom API keys for integrations
- Docker-first deployment

## Tech Stack

- [SvelteKit](https://svelte.dev/docs/kit) — full-stack web framework
- [PostgreSQL](https://www.postgresql.org/) — database
- [Docker](https://www.docker.com/) — containerized deployment
- TypeScript (strict mode)

## Getting Started

### Prerequisites

- Node.js 22+
- Docker & Docker Compose (for containerized dev/prod)

### Local Development (Node)

```bash
# Install dependencies
npm install

# Copy environment config
cp .env.example .env

# Start dev server
npm run dev
```

Open [http://localhost:5173](http://localhost:5173).

### Local Development (Docker)

```bash
# Start all services (app + db)
docker-compose -f docker-compose.yml -f docker-compose.dev.yml up
```

Open [http://localhost:5173](http://localhost:5173).

### Production

```bash
# Build and start production stack
docker-compose up --build
```

Open [http://localhost:3000](http://localhost:3000).

## Available Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start development server |
| `npm run build` | Build for production |
| `npm run preview` | Preview production build locally |
| `npm run check` | Type-check the project |
| `npm run lint` | Run ESLint |
| `npm run format` | Format code with Prettier |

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
```

## Contributing

Every feature must be:
1. Security reviewed before merge
2. QA tested (unit + integration)
3. Documented in the relevant route or component

## License

MIT
