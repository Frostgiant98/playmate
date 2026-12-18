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

## Phase 1A API & WebSocket Reference

### Guest Identity

- **`POST /api/players/guest/`**
  - **Create guest**: Send `{}` or `{"nickname": "Ada"}` with no token header. Returns `201 Created` with `{"token": "<raw_token>", "player": {"id", "nickname", "created_at"}}`. Only the SHA-256 hash of `token` is stored in the database; the raw token is returned once.
  - **Retrieve guest**: Send `Authorization: Bearer <token>` (or `X-Guest-Token: <token>`). Returns `200 OK` with `{"player": ...}`, or `401 Unauthorized` if invalid.

### Rooms

- **`POST /api/rooms/`** *(Requires guest token)*
  - Body: `{"game": "tic-tac-toe"}` (must match a registered game slug).
  - Returns `201 Created` with `{"room": {"invite_code", "game", "status", "players", "player_count", "max_players", "is_full", "created_at", "last_activity_at", "expires_at"}}`.
- **`GET /api/rooms/{invite_code}/`**
  - Returns `200 OK` with public room metadata (`404` if missing, `410` if expired).
- **`POST /api/rooms/{invite_code}/join/`** *(Requires guest token)*
  - Assigns the authenticated guest to slot 2 if available (`200 OK`, status becomes `active`).
  - Idempotent if the guest is already in the room (`200 OK`); returns `409 Conflict` (`room_full`) if two other players already occupy the room, `404` if missing, and `410` if expired.

### WebSocket Room Connection

- **Route**: `/ws/rooms/{invite_code}/`
- **Authentication**: Pass the guest token via `?token=<raw_token>` query parameter (or `Authorization: Bearer <raw_token>` / `X-Guest-Token` header).
- **Authorization**: Connection is rejected if the token is missing/invalid (`4401`), the room does not exist (`4404`), the room is expired (`4410`), or the guest is not a member of the room (`4403`).
- **Events**:
  - Client -> Server: `{"type": "ping"}` → Server -> Client: `{"type": "pong"}`
  - Server -> Other room member: `{"type": "player.connected", "player": {"id", "nickname"}}` and `{"type": "player.disconnected", "player": {"id", "nickname"}}`
  - Arbitrary client messages are rejected (`{"type": "error", "error": "unsupported_message"}`) and never broadcast.
