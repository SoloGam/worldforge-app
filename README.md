# WorldForge

This repository contains two independent components:

| Path | What | Toolchain |
| --- | --- | --- |
| `/` (repo root) | WorldForge web app (TanStack Start + Vite + React + TypeScript, Vercel output) | Node.js >= 22.12, npm |
| `mod/` | WorldForge Minecraft mod v2 (NeoForge, Minecraft 1.21.1) | JDK 21 (Gradle wrapper included) |

## Web app

Requirements: **Node.js 22 and npm 10** (see `engines` in `package.json`: `node >=22 <23`, `npm >=10 <11`; `.nvmrc` selects Node 22, so `nvm use` works). Use Node 22 with its bundled npm 10 (npm 10.9.9 was used to write `package-lock.json`). npm 11 rewrites the lockfile: `npm install --package-lock-only` drops the unused optional peer entry `nitro/node_modules/lru-cache`, and npm 10 adds it back, so running npm 11 produces a lockfile diff.

```bash
npm ci              # install exact locked dependencies
npm run typecheck   # tsc --noEmit
npm run lint        # eslint .
npm test            # every test suite: scripts/**/*.test.mjs and src/**/*.test.ts (node --test)
npm run build       # vite build -> .vercel/output, then db:migrate
```

Notes:

- `npm test` runs all suites in a single `node --test` run and exits non-zero if any test fails.
- `npm run build` runs `db:migrate` afterwards. Without `DATABASE_URL` it is skipped (the PGLite fallback migrates at startup). **With `DATABASE_URL` set it applies `migrations/` to that database**, so leave it unset for local builds.
- `npm run dev` starts the dev server on port 8080.

## Minecraft mod

Requirements: **JDK 21** (`JAVA_HOME` must point at a JDK 21 install).

```bash
cd mod
./gradlew build              # compiles, runs unit tests
./gradlew runGameTestServer  # runs the GameTests
./gradlew runServer          # dev dedicated server (needs run/eula.txt with eula=true)
```

The jar is written to `mod/build/libs/worldforge-<version>.jar`; the version lives only in `mod/gradle.properties`. `mod/` is the single mod source: CI fails if a committed `*.zip`, a `worldforge-mod/` directory or a `MOD_SOURCE` copy reappears (`npm run check:no-mod-copies`). The v1 Forge mod and its source zips are kept under the `legacy-v1` tag.
