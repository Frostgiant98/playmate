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

Ensure PostgreSQL has a database and user matching `POSTGRES_DB`, `POSTGRES_USER`, and `POSTGRES_PASSWORD`, and that Redis is running at `REDIS_URL`.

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
