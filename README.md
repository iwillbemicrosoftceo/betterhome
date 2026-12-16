# BetterHome

BetterHome is a small Node.js app that serves the student dashboard and its education portal. The education portal can save pinned games, tab titles, and favicon presets to PostgreSQL per browser. Without a database connection it remains usable and keeps preferences in browser storage.

## Run locally

1. Install Node.js 20.6 or newer.
2. Run `npm install`.
3. Copy `.env.example` to `.env` and set `DATABASE_URL` to a PostgreSQL connection string. `PORT` is optional and defaults to `3000`.
4. Run `npm start` and open `http://localhost:3000`.

The app creates the `education_preferences` table on startup. If `DATABASE_URL` is empty, it runs in browser-storage-only mode. Do not commit `.env`; configure `DATABASE_URL` as an environment variable or deployment secret on the host running the Node.js server.

GitHub Pages only hosts static files and does not run this server or provide a general-purpose PostgreSQL database. To use the database-backed app online, deploy this Node.js app to a server host and connect a PostgreSQL service there; use the provider's free tier if available. The database connection string is not needed in GitHub unless the app is deployed on a GitHub-hosted server environment.
