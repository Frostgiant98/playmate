# Playmate

**Two people. One link. Endless ways to play.**

Playmate is a lightweight, browser-based multiplayer gaming platform where two players can open a shareable link and play immediately—no accounts, downloads, or installations required.

## Architecture

Monorepo layout:

```text
playmate/
├── .env.example          # Shared environment variable template
├── .gitignore
├── README.md
├── backend/              # Django + Channels + PostgreSQL + Redis
│   ├── apps/
│   │   ├── core/         # Health checks & shared utilities
│   │   ├── games/        # Modular server-authoritative game registry
│   │   ├── players/      # Guest player sessions & identities
│   │   └── rooms/        # 2-player rooms, invite links & WebSocket routing
│   ├── config/           # Django settings, ASGI/WSGI & root URLs
│   ├── manage.py
│   └── requirements.txt
└── frontend/             # TypeScript + Vite (Native DOM, CSS, SVG)
    ├── index.html
    ├── package.json
    ├── tsconfig.json
    ├── vite.config.ts
    └── src/
        ├── games/        # Lazy-loaded game modules & registry
        ├── router/       # Lightweight History API router
        ├── services/     # Backend API client
        ├── styles/       # Base CSS
        └── main.ts       # Application entry point
```

## Prerequisites

- **Python** 3.11+
- **Node.js** 20+ and **npm**
- **PostgreSQL** 15+
- **Redis** 7+

## Local Setup

### 1. Environment Variables

Copy `.env.example` to `.env` at the repository root and update values as needed:

```bash
cp .env.example .env
```

On Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

Ensure PostgreSQL is accessible via `DATABASE_URL` (or `POSTGRES_*` variables) and Redis is running at `REDIS_URL`.

### 2. Backend Setup (Django + Channels)

```powershell
python -m venv backend\.venv
backend\.venv\Scripts\Activate.ps1
pip install -r backend\requirements.txt
python backend\manage.py migrate
```

Start the ASGI development server (Daphne via Django):

```powershell
python backend\manage.py runserver
```

Backend endpoints:
- Liveness: `http://127.0.0.1:8000/api/health/`
- Readiness (PostgreSQL + Redis): `http://127.0.0.1:8000/api/health/ready/`
- Game catalogue: `http://127.0.0.1:8000/api/games/`
- WebSocket room endpoint: `ws://127.0.0.1:8000/ws/rooms/<invite_code>/`

### 3. Frontend Setup (Vite + TypeScript)

```powershell
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. Vite proxies `/api` and `/ws` requests to `http://127.0.0.1:8000`.

To create a production build:

```powershell
cd frontend
npm run build
```

## Deployment & Environments (GitHub + Vercel)

Playmate deploys both the Vite frontend and the Django ASGI backend (`config.asgi:application`) on Vercel using [Vercel Services](vercel.json):

- `/api/*` and `/ws/*` route to the `backend` service (`backend/`, Django ASGI).
- All other routes serve the `frontend` Vite SPA with [frontend/vercel.json](frontend/vercel.json) handling deep-link fallback (e.g., `/room/<invite_code>`).

### Environment Strategy

Maintain isolated secrets, PostgreSQL databases, and Redis instances per environment in Vercel Project Settings:

| Environment | Git Branch / Trigger | Purpose |
| --- | --- | --- |
| **Local** | Working tree (`.env`) | Local development & `vercel dev` simulation |
| **Preview** | Pull Requests / feature branches | Automatic preview deployments per PR |
| **Alpha** | `alpha` branch (Vercel Custom Environment) | Dedicated live alpha testing with real users |
| **Production** | `main` branch | Live production deployment |

Required Vercel environment variables for Preview, Alpha, and Production:
- `DJANGO_SECRET_KEY` (unique per environment)
- `DJANGO_DEBUG=False`
- `DATABASE_URL` (managed PostgreSQL connection string)
- `REDIS_URL` (managed Redis connection string for Channels)

### Vercel CLI Workflow

```powershell
# Link local repository to your Vercel project
vercel link

# Pull environment variables for local simulation
vercel env pull .env.local

# Run full monorepo locally through Vercel's routing layer
vercel dev

# Trigger a manual preview deployment
vercel deploy
```

> **Note on WebSockets:** On Vercel Fluid Compute, WebSocket connections are bound to the function's `maxDuration` limit (300s default on Hobby; configurable higher on Pro/Enterprise). `frontend/src/services/ws.ts` (`ReconnectingSocket`) automatically reconnects with exponential backoff so rooms recover transparently without relying on in-process memory.
