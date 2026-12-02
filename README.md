# Intelosint

An OSINT platform for conducting threat intelligence: a curated, shared dataset of
threat actors, their online personas, the PGP keys those personas use, and the links
between them.

Intelosint is in early development. The product design is documented in
[`documentation/api_docs.md`](documentation/api_docs.md) and
[`documentation/db_schema.md`](documentation/db_schema.md); the application UI is
still being built on top of that design.

## What it tracks

- **Threat actors** — name, aliases, summary and motivation (financial, espionage,
  hacktivism, unknown).
- **Personas** — one account on one platform (Telegram, forums, GitHub, ...),
  attached to an actor when attributed.
- **PGP keys** — fingerprints tied to personas, with a proof of binding (posted on
  profile, signed message, or keyserver only).
- **Links between personas** — shared PGP keys, signed messages, profile
  cross-links and shared onion services: the connections that let an investigator
  say two accounts belong to the same operator.

Every signed-in user can read and search the whole dataset and keep a private
watchlist of actors; dataset writes are admin-only.

## Stack

- [Next.js](https://nextjs.org) 16 (App Router, React 19, TypeScript)
- [Supabase](https://supabase.com) — Postgres, Auth (`@supabase/ssr` cookie
  sessions) and Storage
- Tailwind CSS

## API surface

REST over JSON served by Next.js route handlers under `/api`; full request/response
details in [`documentation/api_docs.md`](documentation/api_docs.md).

| Area | Endpoints |
| --- | --- |
| Current user | `GET/PATCH /api/me` |
| Search | `GET /api/search` — actors by name/alias, personas by handle, PGP keys by fingerprint (or its last 16 chars) |
| Threat actors | CRUD + `GET /api/actors/:id/graph` |
| Personas | CRUD, per-persona PGP keys and messages |
| PGP keys | CRUD |
| Links | CRUD |
| Watchlist | `GET /api/watchlist`, `PUT/DELETE /api/watchlist/:actorId` |

## Getting started

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the
result.

The app expects a Supabase project; the database schema (enums, tables, triggers)
is specified in [`documentation/db_schema.md`](documentation/db_schema.md).

You can start editing the page by modifying `app/page.tsx`. The page auto-updates
as you edit the file.

## Project layout

- `app/` — Next.js App Router pages and API route handlers
- `documentation/` — API and database design documents
- `types/` — shared TypeScript types
- `AGENTS.md` — instructions for AI coding agents working in this repository

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) — learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) — an interactive Next.js tutorial.
