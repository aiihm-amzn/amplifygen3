# `@aws-amplifygen3/auth-js` example

A small React app (bootstrapped with the Vite CLI) that exercises `@aws-amplifygen3/auth-js`
against a backend.

> **What the backend auth actually supports.** The backend runs BetterAuth with a cookie session.
> Email/password sign-up, sign-in, sign-out, and the session→JWT exchange work. The
> OAuth, phone/OTP, magic-link, anonymous sign-in, and identity-linking buttons in this
> example are **inherited from upstream and will not work against the backend** — those
> methods throw `AuthPluginNotEnabledError`, naming the BetterAuth plugin that would need
> enabling. They are kept visible so the gap is obvious rather than silently missing.

## Setup

### 1. Get a backend

Either run one locally or deploy one — there is no hosted console or signup flow yet.

```bash
# Local: from the web app's directory (it needs a package.json)
aws amplifygen3 local init --type fullstack --app my-app
aws amplifygen3 local run    # prints the gateway endpoint; also written to amplify.local.json "local"

# Deployed (to the app's preview environment by default):
aws amplifygen3 deploy --app my-app
```

`aws amplifygen3 local run` picks the first free port at or above 3000 — read the endpoint
from the `local.endpoint` field of `amplify.local.json` rather than assuming
`localhost:3000`. A deployed backend is reachable at its backend URL.

### 2. Point the example at it

Create a copy of `.env.local.example`:

```bash
cp .env.local.example .env.local
```

Set `VITE_BACKEND_URL` to the gateway base URL from step 1 — the app appends `/auth`
itself. `VITE_BACKEND_PUBLISHABLE_KEY` is optional: unauthenticated requests map to the
gateway's `anon` role without any key.

## Run

### Install root dependencies and build `@aws-amplifygen3/auth-js`

```bash
pnpm install
```

```bash
pnpm --filter @aws-amplifygen3/auth-js run build
```

### Install the dependencies and run the example

```bash
cd example/react
```

```bash
pnpm install && pnpm run dev
```
