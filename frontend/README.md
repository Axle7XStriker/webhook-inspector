# Webhook Inspector

A NextJs application to create endpoints, list and inspect requests, initiate replays.

## Project structure

```
nextjs/
├── .env.example            # env-var doc; copy to .env.local for local dev
├── .gitignore
├── README.md
├── eslint.config.mjs       # ESLint 9 flat config (eslint-config-next)
├── next.config.ts
├── package-lock.json       # locked npm dependency versions
├── package.json
├── postcss.config.mjs      # Tailwind CSS v4 via @tailwindcss/postcss
├── tsconfig.json
├── vitest.config.ts
├── public/
│   └── favicon.ico
├── tests/
│   └── smoke.test.ts       # smoke test: health route returns ok
└── src/
    └── app/
        ├── globals.css
        ├── layout.tsx
        ├── page.tsx        # example home page
        └── api/
            └── health/
                └── route.ts  # example GET /api/health
```

## What it includes

- Next.js App Router with TypeScript
- Tailwind CSS for styling
- ESLint with `eslint-config-next`
- A lockfile so installs are reproducible
- One example page, one JSON health route, and a Vitest smoke test

## Intentionally excluded

User accounts and sign-in are outside the dashboard. FastAPI owns browser
sessions and stores endpoint data.

## Prerequisites

- Node.js 20.9 or later (Next.js 16 requirement)
- npm 10 or later (used below)

## Environment variables

None are required to start the app. Copy `.env.example` to `.env.local` and
replace the placeholders when you add configuration. `.env.local` is
gitignored.

## Setup and usage

From the directory that contains `package.json`:

```sh
npm ci
npm run dev
```

The development server listens on `http://127.0.0.1:3000`.

## Deployment

Serve Next.js on the public HTTPS dashboard origin and set `BACKEND_ORIGIN`
to FastAPI’s internal origin at build and runtime. The dashboard uses the
existing same-origin `/api` rewrites. Forward request cookies and response
`Set-Cookie` headers, and bypass shared caching for browser API routes.
Set FastAPI’s `DASHBOARD_ORIGIN` to the public dashboard origin. [Backend deployment setup](../backend/README.md#first-deployment)

## Verify

With the development server running:

```sh
curl -s http://127.0.0.1:3000/api/health
```

Expected response:

```json
{"status":"ok","version":"dev","env":"local"}
```

From the same directory, without a running server:

```sh
npm test
npm run lint
npm run typecheck
npm run build
```

## Deps overview

**Runtime**
- `next`, `react`, `react-dom` — App Router application

**Dev**
- `typescript` and `@types/*` — typecheck
- `eslint`, `eslint-config-next` — lint
- `vitest` — unit tests (`npm test` runs `vitest run`)
- `tailwindcss`, `@tailwindcss/postcss` — CSS
