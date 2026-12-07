# KrytoCode

A desktop AI coding assistant built with Electron, React, TypeScript and Tailwind CSS. It works with free cloud models and with models running on your own computer.

## Features

- Chat, Project and Automation modes
- Free cloud providers, local models through LM Studio, and automatic fallback when a model fails
- Agent tool loop that asks for approval before it acts, with a diff view for changes
- Built-in and custom agents, playbooks, plugins and skills
- Model comparison, side chat and a Quick Ask window (`Alt+Space` by default)
- Several themes
- Optional sign-in through Supabase (Google or GitHub). Without it the app runs as a local guest

## Requirements

- Node.js and npm
- Windows for building the installer
- Optional: [LM Studio](https://lmstudio.ai) for local models

## Run it

```bash
npm install
npm start
```

`npm run dev` starts only the web interface in a browser, without the desktop features.

## Build for Windows

```bash
npm run build:win
```

The installer and the portable `.exe` are written to `release/`.

## Release an update

Installed copies update themselves from GitHub Releases (the portable `.exe` does not).

1. Bump `version` in `package.json`, commit and push.
2. `git tag v0.2.0 && git push origin v0.2.0` (the tag must match the version).

The Release workflow builds the installer on Windows and publishes it. Running copies check every four hours, download in the background, show a "Restart to update" button, and install on the next quit.

For sign-in to work in released builds, add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as repository variables (Settings > Secrets and variables > Actions > Variables).

## Optional sign-in

Copy `.env.example` to `.env` and fill in your Supabase URL and public anon key. Never use the `service_role` key.

## Check your providers

```bash
npm run doctor
```

## Run the tests

```bash
npm test            # builds, then runs every offline test (Node + Electron windows)
npm run test:node   # only the fast Node tests, no Electron window
npm run test:live   # tests that talk to OpenCode's free models (needs OpenCode installed and internet)
node scripts/test.mjs exe          # packaged-app tests (run `npm run build:win` first, Windows)
node scripts/test.mjs ui-local     # one test by name; add --no-build to skip the build
```

Each file in `test/` belongs to a group listed at the top of `scripts/test.mjs`. A new test file has to be added there, or `npm test` stops and says so.
