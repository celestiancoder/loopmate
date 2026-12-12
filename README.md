# Loopmate — AI Music Co-Producer

Loopmate is a browser studio where you write a short loop of music (drums, bass, chords, melody) and an AI co-producer tells you what to add next. It reads the structure of your song (tempo, key, scale, what each track contains) and the choices you made before, then proposes up to three ideas. Each idea has a plain title, a plain explanation and a small picture of the pattern, so you do not need music theory to judge it. You can preview an idea over your song, accept it, reject it or ask for a change, and the app remembers what you did. The AI is Google Gemini, called only from the server. Its answers pass through a schema check and a music-theory validator before you see them, and a built-in rule-based helper takes over when Gemini is unavailable.

<!-- TODO: screenshots. Add the image files first, then uncomment these lines. Do not link files that do not exist.
![Home page](docs/images/home.png)
![Studio with the co-producer panel](docs/images/studio.png)
![Suggestion cards with thumbnails](docs/images/suggestions.png)
-->

## What it is, and what it isn't

**It is:**
- A focused composition studio in the browser, with a piano roll, a drum grid and looped playback.
- A co-producer that reads your song and your past choices, then proposes up to 3 explained ideas.
- A memory: it records what you accepted, rejected, refined or changed, and uses that in later suggestions.

**It isn't a DAW.** There is no mixing console, recording, plugins, mastering, sample upload, waveform editing, vocals or collaboration. These are out of scope for every priority level.

## Key features

- **Home page, collapsible sidebar and studio.** The sidebar remembers its state (Ctrl+B toggles it) and starts collapsed in the studio on narrow windows.
- **Editing.** Canvas piano roll, 16-step drum grid, per-track volume, mute and solo, tempo, key, scale and loop length (1 to 8 bars).
- **Undo and redo.** Buttons next to the transport, plus Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z. Every edit, generation and accepted suggestion is one step (the last 200 are kept). They do not work while you are typing in a text box.
- **Multi-select.** In the piano roll, Shift+click adds or removes a note, Shift+drag on empty space draws a selection box, Ctrl+A selects all notes in the track and Escape clears the selection. Moving or deleting a selection is one undo step and keeps the notes' spacing.
- **Generation.** Seeded chord progression, bassline and melody generators that stay in the chosen key and scale. The melody has an adjustable pitch range (note numbers 0 to 127, default 60 to 84), and when a chords track has notes, beat 1 of each bar is a tone of the chord playing there. Regenerate gives a different result each time.
- **Playback.** Tone.js playback with a smooth playhead, and a preview that plays a suggestion over your song without changing it.
- **AI co-producer.** Up to 3 suggestions per request, each with a plain title, plain description, rationale, and a thumbnail. Accept, reject, or Refine with a short instruction (for example "make it simpler"). Pressing Play on a card also shows a faded **ghost preview** of its notes or steps on the target track (dashed outline, not clickable, not part of your song). A **What is this?** button on a card explains music words such as bass line, chords, hi-hat, kick, snare, key and BPM in plain language.
- **MIDI export.** A download button in the studio's top bar saves your song as a standard MIDI file (format 1, one track per studio track, tempo and 4/4 included, drums on channel 10). Open it in a full music program to keep working. Muted tracks are included, and two overlapping notes of the same pitch are cut so the earlier one ends where the later one starts, because MIDI cannot hold both. An empty song shows "nothing to export" and makes no file.
- **Autosave and project files.** A project that is already saved on the server saves itself 30 seconds after your last change (each new change restarts the wait, and it pauses during a save conflict or after your session expires). A project you never saved stays manual, because its first save needs a name you chose. Two buttons next to Save let you keep a copy as a file: **Save project file** downloads the whole project as a .loopmate.json file, and **Open project file** reads one back as a new, unsaved project (it asks first if you have unsaved changes). Both work without a connection. A bad file is refused with a message that names the problem and changes nothing, files up to 5 MB are accepted, and unknown fields in a file are ignored.
- **Decision memory.** Past accepts, rejects, refinements and edits shape later suggestions. A feature you reject twice for a layer is not suggested again. If you change the notes of an accepted idea (move, add or remove notes), the decision becomes **modified** with a short summary (notes added, removed, average pitch shift), sent when you save or after 60 seconds without an edit. An optional **taste profile** (`TASTE_PROFILE_ENABLED=true` in `backend/.env`, off by default) lets a project with fewer than 5 decisions also use your choices from your other projects, where a decision counts half as much every 14 days. It never blocks a feature on its own and is never cited.
- **Accounts.** Email sign-in or **Try as guest**. Projects are saved per user, with conflict detection if you edit in two tabs. A guest can press **Keep my work** in the guest banner to turn the guest into a real account: confirm an email, then set a password. The user id stays the same, so every project and decision stays. Guests get a small AI allowance (5 requests a day).
- **Demo project.** One click copies a ready-made song (drums and chords, no bass) into your account.

## 3-minute demo

1. Open the home page and press **Try the demo** (the sidebar also has **Open demo**). Sign in first, or press **Try as guest**. The demo project opens in the studio. You can also press **Open studio** to start from the starter project. To seed a demo for a specific user from the command line, see [Seed the demo project](#seed-the-demo-project).
2. Press play (or Space) to hear the drums and chords. The demo has no bass, so the co-producer will have an obvious gap to fill.
3. In the co-producer panel press **Ask the co-producer**.
4. Press **Play** on a suggestion card to preview it over your song. The project is not changed.
5. Press **Accept** to add the notes through a normal store action, or **Reject** to dismiss the idea. Both are saved as decisions.
6. Press **Refine** on a card, type a change (for example "make it simpler"), and press **Send**.
7. Ask again. The next suggestions now take your accepted and rejected choices into account.

Word list: [docs/glossary.md](docs/glossary.md).

**Supported browsers:** the latest stable desktop versions of Chrome, Edge and Firefox, on a screen of at least 1280 by 720. Safari and mobile layouts are not supported yet.

## Architecture

### System context

```mermaid
flowchart LR
    subgraph Browser["Browser: React + Vite single-page app"]
        direction TB
        Store["Project_Store<br/>Zustand + Immer"]
        Audio["Audio_Engine<br/>Tone.js"]
        Roll["Piano roll"]
        Drums["Drum grid"]
        Panel["Co-producer panel"]
        Store --> Audio
        Roll --> Store
        Drums --> Store
        Panel --> Store
    end

    subgraph Server["FastAPI Backend_API  /api/v1"]
        direction TB
        Routes["Routes: projects, decisions, ai, me, health"]
        Orch["AI_Orchestrator"]
        Rule["Rule_Based_Provider<br/>fallback, no network"]
        Routes --> Orch
        Orch --> Rule
    end

    subgraph Supabase["Supabase"]
        direction TB
        PG[("Postgres<br/>projects, decision_records,<br/>ai_request_logs, ai_response_cache")]
        Auth["Supabase Auth<br/>JWT, JWKS"]
    end

    Gemini["Google Gemini<br/>server-side only"]

    Browser -- "HTTPS + JWT" --> Server
    Browser -- "sign-in only" --> Auth
    Server -- "SQL, filtered by owner_id" --> PG
    Server -. "verifies tokens with public keys" .-> Auth
    Orch -- "structured JSON request" --> Gemini
```

The browser talks to Supabase only to sign in. Every other call goes through the Backend_API. The Gemini key never leaves the server.

### Frontend layers

```mermaid
flowchart TD
    features["features<br/>screens: studio, pianoroll, drums, coproducer, projects, home"]
    ui["ui<br/>shared components and theme"]
    app["app<br/>shell, sidebar, routing"]
    store["store<br/>Zustand + Immer, named actions, selectors"]
    audio["audio<br/>Tone.js engine, scheduler, mixer"]
    api["api<br/>openapi-fetch client, generated types"]
    auth["auth<br/>Supabase sign-in"]
    theory["theory<br/>pure music theory"]
    domain["domain<br/>types, ticks, validation"]

    app --> features
    features --> ui
    features --> store
    features --> audio
    features --> api
    features --> auth
    features --> theory
    api --> auth
    store --> theory
    store --> domain
    audio -- "selectors only" --> store
    theory --> domain
    api --> domain
    audio --> domain
```

`npm run lint:deps` (dependency-cruiser, config in `frontend/.dependency-cruiser.cjs`) fails the build when a rule is broken. The rules:

- `domain` imports nothing else in the app, and no React, Tone.js, Supabase or fetch code.
- `theory` imports only `domain`, with no UI, audio, network or Supabase code.
- `store` imports only `domain` and `theory`, and no React.
- `audio` reads the store through `store/selectors.ts` only and never calls store actions. It has no React and does not import `api`, `auth`, `features` or `app`.
- `api` does not import `store`, `audio`, `theory`, `features` or `app`, and has no React.
- `auth` does not import `store`, `audio`, `features` or `app`.
- A feature folder may not import another feature's internals.
- No lower layer imports `features` or `app`.

### One "Ask the co-producer" request

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant B as Browser
    participant A as Backend_API
    participant O as AI_Orchestrator
    participant D as Postgres
    participant G as Gemini
    participant R as Rule_Based_Provider

    U->>B: Press "Ask the co-producer"
    B->>B: Build Composition_Snapshot from the store
    B->>A: POST /projects/{id}/ai/recommend with JWT
    A->>A: Verify token, user id = sub
    A->>O: recommend(user, project, snapshot)
    O->>D: Quota check (ai_request_logs)
    O->>O: In-flight guard, one request per project
    O->>D: Memory summary from Decision_Records
    O->>D: Cache lookup (ai_response_cache)
    alt cache hit
        O-->>A: Cached response plus a notice
    else cache miss
        O->>O: Render versioned prompt (backend/prompts/v1)
        O->>G: Structured JSON request (lean response schema)
        G-->>O: JSON
        O->>O: Pydantic validation
        O->>O: Suggestion_Validator (music theory checks)
        O->>O: Memory rules: 2 or more rejections block a feature
        opt nothing valid, or provider error
            O->>G: One retry, only if fast and worth retrying
            O->>R: Fall back to rule-based suggestions
        end
        O->>D: Write ai_request_logs row
        O->>O: Steps to ticks, assign suggestion ids
        O->>D: Cache the response (not fallback answers)
    end
    O-->>A: Response with suggestions and notices
    A-->>B: JSON
    B->>U: Cards with thumbnails
    U->>B: Preview (plays over the song, project unchanged)
    U->>B: Accept
    B->>B: Store action writes the notes
    B->>A: POST /projects/{id}/decisions
    A->>D: Save Decision_Record
```

## How the AI co-producer works

**What it reads.** The browser builds a `Composition_Snapshot`: tempo, key, scale, loop length, per-track statistics (note count, lowest and highest pitch, average velocity, notes per bar), the chords detected in each bar, the active drum steps, and which layers are still missing. It never contains project names, track names, free text or user ids. The server validates it again.

**How memory works.** Every accept, reject, refine and modify is saved as a Decision_Record with coarse features of the pattern (density, pitch span, register, rhythm feel). Before each request the server summarizes these for the project: counts per layer and outcome, counts per feature, the 10 most recent decisions, and the list of blocked features. A feature rejected at least twice for a layer is blocked. A refine is not counted as a rejection.

**The LLM never touches the database.** The orchestrator reads from and writes to the database. Gemini only receives a JSON document and returns a JSON document. It cannot run anything. Nothing it says reaches the browser unless the checks below accept it.

**Why output is constrained and validated.** Gemini is asked for structured JSON with a response schema. The schema is deliberately lean (types, required fields, a few enums), because a richer schema with counted lists was rejected by Gemini with "too many states for serving". All limits (counts, ranges, word limits) are written into the prompt and the schema descriptions, then enforced in code: first by Pydantic, then by the Suggestion_Validator. The validator checks, among others: pitch and velocity ranges, notes inside the loop, at least 90% of notes in the scale or the bar's chords, title up to 8 words, description up to 20 words, rationale up to 60 words that cites a value from the song, no "MIDI" or "tick" in beginner text, only citations of real past decisions, and no duplicate patterns. A suggestion that fails any check is dropped.

**The 16th-step unit.** The model works in 16th steps (64 for a 4-bar loop), which are easy for it to count. The server converts steps to ticks (480 per quarter note, so one 16th step is 120 ticks) after validation.

**Fallback behavior and notices.** If the key or model is missing, or Gemini times out, is rate limited, is blocked, or returns unusable output, the orchestrator uses the Rule_Based_Provider, which needs no network. The response names the provider that answered and carries a notice that says why. If every idea is removed by memory rules, the user gets a plain message (HTTP 409 `memory_exhausted`). Fallback answers are not cached.

**Rejection-avoidance is enforced in code.** The prompt tells the model which features are blocked, but that is only a hint. After generation, `memory_rules.enforce` removes any suggestion that uses a blocked feature, unless the user's refinement text asks for that feature.

**Prompt versioning.** Prompts live in `backend/prompts/v1/` (system prompt, recommend and refine templates, model parameters, few-shot examples). The server records `promptVersion` on each response and log row. A bigger change goes into a new folder, so old requests stay traceable. The files are owned by the user. See [backend/prompts/v1/README.md](backend/prompts/v1/README.md). Current parameters: temperature 0.9, top_p 0.95, max output 6144 tokens.

**Caching.** An identical request (same snapshot, memory, prompt version and model) is answered from `ai_response_cache` for `AI_CACHE_TTL_SECONDS` (default 3600). The user can bypass it with Regenerate.

**Quotas.** Per verified user id, counted from `ai_request_logs`: registered users 10 per minute and 100 per day, guests 2 per minute and 5 per day (all configurable). Only requests that actually called Gemini count. Cache hits and rule-based-only answers are free. Going over the limit returns 429 with `Retry-After`. One request per project can run at a time.

**Privacy.** The snapshot has no names or free text. Logs hold ids, timings, outcomes and validator reason codes, never prompts, keys, tokens or project contents. The user id in logs is a salted hash of the token's `sub`. The browser shows a privacy notice at sign-in.

## Engineering highlights

- **Ticks, not seconds.** All time is stored as ticks (PPQ 480). Seconds exist only at the audio boundary, so a tempo change never rewrites notes. A property test checks the ticks to seconds to ticks round trip for every BPM from 40 to 240.
- **Transport scheduling.** Sounds are scheduled on the Tone.js Transport. One repeating callback fires every 16th step and reads the notes in that window straight from the store, so edits are heard on the next pass without a rebuild. The Transport schedules slightly ahead of the audio clock, which keeps timing steady when the main thread is busy. Playback is never driven by `setTimeout` or `setInterval`.
- **Imperative playhead.** The playhead is drawn with `requestAnimationFrame` and direct canvas or DOM updates, not React state, so playback does not cause re-renders. A watchdog re-anchors it if it drifts more than 50 ms for more than 500 ms.
- **State.** Zustand with Immer. Every project change goes through a named action that validates input. The raw `set` function is never exported. The audio engine reads state through selectors and owns no copy of the notes.
- **Typed API.** The backend publishes an OpenAPI schema and `npm run gen:api` turns it into TypeScript types. A contract test (`npm run test:contract`) fails if the committed types are out of date.
- **Shared test vectors.** TypeScript and Python each have their own music theory library. Both must pass the same JSON vectors in `shared/test-vectors/` (PRNG output, scale membership, chords, chord detection, progression generation, validator cases), so they cannot drift apart.
- **Property-based tests.** fast-check (frontend) and Hypothesis (backend), at least 100 cases per property. Main areas: generated notes stay in scale, generator determinism, snapshot round trip, project round trip, validator rules, ownership isolation, authentication, rejection avoidance, tick and time conversion, thumbnail mark count, scheduler plays each hit once per pass, input validation, mute and solo rules, snapping.
- **Network guards in tests.** The backend suite blocks sockets and names the test that tried a real request. The frontend has a network guard too. Tests use `MockProvider` and `MockVerifier`, never real Gemini or Supabase.
- **Optimistic concurrency.** Each project has a `revision`. A save succeeds only if the stored revision matches the one the client sent, otherwise the server returns 409 `revision_conflict` and the UI offers to reload or save a copy.
- **Ownership isolation.** The user id comes only from the verified token's `sub` claim, never from a body, query or header. Every repository function takes `owner_id` and filters by it. Another user's project returns 404, the same as a missing one.
- **Row Level Security on, no policies.** Every table has RLS enabled and no public policies. Only the backend connects to the database, and it enforces ownership itself. The migration tests check this.
- **Structured logging with redaction.** JSON log lines. A filter removes keys, tokens, passwords, JWTs and database URLs, both by field name and by pattern in free text, and a second pass runs in the formatter.
- **Pooled DB connections.** Opening a connection to a far pooler costs about 2.4 s. The engine reuses connections, opens a few in the background at startup, pings a connection only if it sat idle for 30 s, and releases the connection during the long Gemini call.
- **Health check fix.** `/api/v1/health` once built a new engine on every call (about 7 s against a far database). It now runs `SELECT 1` on the shared pool, in a background thread with a 3.5 s budget, one check at a time, so a slow database shows "down" instead of hanging.
- **Accessibility.** Keyboard-reachable controls, labelled sidebar links (labels stay in the DOM when collapsed), live regions for save status and loading, a text alternative for each suggestion thumbnail, and `prefers-reduced-motion` support in the home page, sidebar and animations.

### Trade-offs

- **Two copies of music theory** (TypeScript and Python) because the server must validate on its own. The shared vectors are the cost of that choice.
- **A lean Gemini schema** trades stricter model-side constraints for reliability. The checks run in code instead.
- **One service and one database.** No queues, Redis or microservices. Simple to run, but AI calls hold a worker for the length of the Gemini call.
- **The AI timeout default is a testing value.** `AI_TIMEOUT_SECONDS` defaults to 1000 in `backend/app/config.py` and `backend/.env.example`, and the browser limit in `frontend/src/api/aiClient.ts` is that plus 10 s. For a demo or deployment set a much smaller value (for example 30) and keep the browser limit at least 10 s above it.

### Deliberately left out

- **Out of scope:** mixing, recording, plugins, mastering, collaboration, AI vocals, waveform editing, sample uploads, training a custom model.
- **P2 (not built):** documented in the spec so the architecture does not block them. Safari and mobile layouts are in this group.
- **P1 (built so far):** undo and redo, multi-select, ghost preview, the "What is this?" help, melody generation, MIDI export, autosave and project files, modified detection and the taste profile, the evaluation harness (tasks 41 to 47), and guest-to-account linking with guest cleanup (49.2, 49.3).
- **P1 (not built yet):** 32-step drums and sound presets (48), Google or GitHub sign-in (49.1), CAPTCHA for guest sign-in, Playwright smoke test and CI, deployment config. Check the checkboxes in `.kiro/specs/ai-music-co-producer/tasks.md` for the current state.
- **P2 (documented, not built):** using ListenBrainz listening history as an opt-in style hint (Requirement 25 in the spec).

### Known limitations

- **Gemini free tier.** It can return 503 or time out under load. The app then falls back to the rule-based helper and says so.
- **Distant database region.** The Supabase region is fixed at project creation. A far region makes every query slow (see [Pooler or direct connection](#2-pooler-or-direct-connection)).
- **Guest abuse.** Guest sign-in has no CAPTCHA yet, and Supabase's CAPTCHA option must stay off until a widget is added (see the abuse note in Setup). The guest AI limit (5 requests a day) protects the Gemini quota meanwhile.
- **Memory window.** Only the newest 500 decision records of a project are used.
- **Free-tier pauses.** A paused Supabase project makes sign-in and saving fail until restored.

## Tech stack

| Area | Technology |
| --- | --- |
| Frontend | React, TypeScript (strict), Vite |
| State | Zustand + Immer |
| Audio | Tone.js (Transport scheduling) |
| API client | openapi-fetch, types generated from OpenAPI |
| Auth (browser) | Supabase JS, sign-in only |
| Backend | Python 3.12, FastAPI (synchronous routes), Pydantic v2 |
| Database access | SQLAlchemy 2, psycopg 3, Alembic |
| Database and auth | Supabase Postgres and Supabase Auth |
| AI | Google Gemini through the `google-genai` SDK, server-side only; built-in rule-based provider |
| Frontend tests | Vitest, fast-check, dependency-cruiser |
| Backend tests | pytest, Hypothesis, pytest-socket |
| Local dev | Docker Compose |

## Repository layout

```
.
├── backend/              FastAPI service
│   ├── alembic/          database migrations
│   ├── app/              ai/, api/v1/, auth/, db/, schemas/, theory/, config.py, main.py, seed.py
│   ├── prompts/v1/       prompt templates and model parameters (owned by the user)
│   ├── scripts/          OpenAPI export, validator vector generator
│   └── tests/            pytest and Hypothesis tests
├── frontend/             React app
│   ├── public/
│   ├── scripts/          gen-api, check-api (contract test), gen-vectors
│   └── src/              domain/, theory/, store/, audio/, api/, auth/, features/, ui/, app/, test/
├── shared/
│   ├── demo/             bundled demo project
│   └── test-vectors/     JSON vectors used by both TypeScript and Python tests
├── docs/                 glossary and project documents
├── scripts/              test-all.mjs (root `npm test`)
├── .kiro/
│   ├── specs/ai-music-co-producer/   requirements, design, tasks
│   └── steering/                     product, tech, testing and prompt-ownership rules
├── docker-compose.yml, docker-compose.local-db.yml
├── README-docker.md, TESTING.md
└── package.json          root test command
```

## Setup

You need: Docker Desktop, Node.js 20+, Python 3.12, and a free [Supabase](https://supabase.com) account. A [Gemini API key](https://aistudio.google.com/apikey) is optional (without it the app uses the rule-based provider).

Every environment variable is listed with a description in the example files. Copy them and fill in your own values. Never commit the real files.

| Copy this | To this | Holds |
| --- | --- | --- |
| [.env.example](.env.example) | `.env` (repo root) | Docker Compose Postgres port and local credentials |
| [backend/.env.example](backend/.env.example) | `backend/.env` | Database URL, Supabase keys, Gemini key, limits (secrets) |
| [frontend/.env.example](frontend/.env.example) | `frontend/.env.local` | Public Supabase URL and publishable key, API URL |

```powershell
Copy-Item .env.example .env
Copy-Item backend\.env.example backend\.env
Copy-Item frontend\.env.example frontend\.env.local
```

macOS/Linux: use `cp` instead of `Copy-Item`, and `/` instead of `\`.

### 1. Create and configure the Supabase project

1. In Supabase, create a new project. Save the database password somewhere safe.
2. **Authentication > Sign In / Providers:** keep Email enabled, turn on **Allow anonymous sign-ins** (without it the guest button fails) and turn on **Allow manual linking** (without it **Keep my work** shows "not switched on"). Supabase needs manual linking to attach an email to a guest.
3. **Project Settings > API:** copy the project URL and the publishable (anon) key.
   - `frontend/.env.local`: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`.
   - `backend/.env`: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_JWKS_URL` (the project URL plus `/auth/v1/.well-known/jwks.json`). Keep `JWT_VERIFY_MODE=jwks`. Only an older project that uses a shared secret needs `JWT_VERIFY_MODE=hs256` and `SUPABASE_JWT_SECRET`.
4. Leave `SUPABASE_SERVICE_ROLE_KEY` empty. The app does not need it.
5. **Database connection** (see the next section) goes into `DATABASE_URL` in `backend/.env`.

Secret rules: the Gemini key, database password and JWT secret are backend-only. Never put them in a `VITE_` variable, because everything with that prefix is shipped to the browser. The frontend refuses to start if it finds one.

**Abuse note for guests:** guests get small AI limits (`AI_ANON_QUOTA_PER_MINUTE=2`, `AI_ANON_QUOTA_PER_DAY=5`) against 10 per minute and 100 per day for registered users, so a script that creates many guests cannot use up the Gemini quota quickly. Supabase limits anonymous sign-ins per IP address too. **CAPTCHA is not built:** Supabase's CAPTCHA option (Authentication > Bot and Abuse Protection) applies to sign-up, sign-in and guest sign-in, and each of those calls must then send a token from an hCaptcha or Turnstile widget on the page. This app has no widget yet, so **do not turn that option on**, or every sign-in fails. Old guest data is removed with the cleanup command (see [Clean up old guests](#clean-up-old-guests)).

### 2. Pooler or direct connection

Use the **session pooler** string for `DATABASE_URL`. On the free tier the direct connection (`db.<ref>.supabase.co:5432`) is IPv6 only, and many home networks and hosts cannot reach it.

1. In Supabase, press **Connect** and copy the **Session pooler** string (port 5432, host `...pooler.supabase.com`).
2. Change the start to `postgresql+psycopg://` (the driver name is required) and keep SSL on:

```
DATABASE_URL=postgresql+psycopg://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres?sslmode=require
DB_CONNECTION_MODE=session
```

| Mode | Port | Use it for |
| --- | --- | --- |
| `session` (recommended) | 5432 on the pooler | Running the API and Alembic migrations. Works over IPv4. |
| `direct` | 5432 on `db.<ref>` | Hosts with IPv6 or the paid IPv4 add-on. |
| `transaction` | 6543 on the pooler | Serverless or many short-lived containers. Turns off prepared statements. **Never run migrations through it.** |

Pool sizes (`DB_POOL_SIZE`, `DB_MAX_OVERFLOW`, `DB_POOL_TIMEOUT_SECONDS`) are in `backend/.env.example`. Keep them small on the free tier.

**Pick the Supabase region closest to you.** You choose the region when you create the project and cannot change it later. Every database query waits for one network round trip. Measured from India to a Sydney (`ap-southeast-2`) project, one round trip took about 400 ms, so opening a connection took about 2.4 s and a simple save or list took 1.5 to 2 s. A nearby region (for India, Mumbai `ap-south-1`) should make each round trip several times shorter. The API reuses pooled connections and opens them in the background at startup, which hides the connection cost but not the round trips. With a far region keep `DB_CONNECT_TIMEOUT_SECONDS` at 10 or more.

### 3. Add your Gemini key (optional)

In `backend/.env` set `AI_PROVIDER=gemini`, `GEMINI_API_KEY` and `GEMINI_MODEL`. Pick a current Flash model and check its free-tier limits. To run with no key at all, set `AI_PROVIDER=rule_based`.

`AI_TIMEOUT_SECONDS` is how long the server waits for Gemini before falling back. The example value (1000) is for testing. Use something much smaller for demos, and see the note in `backend/.env.example` about the browser limit in `frontend/src/api/aiClient.ts`.

### 4. Run the stack with Docker Compose

```powershell
docker compose up --build
```

This starts Postgres and the API at http://localhost:8000 (health check: `/api/v1/health`). The API reads `backend/.env` and uses your Supabase `DATABASE_URL`. To use the Compose Postgres instead:

```powershell
docker compose -f docker-compose.yml -f docker-compose.local-db.yml up --build
```

If port 5432 is already taken on your computer, set `POSTGRES_PORT` in the root `.env` (this repo's setup uses `POSTGRES_PORT=5433`). More Compose details: [README-docker.md](README-docker.md).

Create the tables (run once, and again after each new migration):

```powershell
docker compose run --rm --no-deps api alembic upgrade head
```

Or from a backend virtual environment:

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1          # macOS/Linux: source .venv/bin/activate
pip install -r requirements-dev.txt
alembic upgrade head
```

The migrations also turn on Row Level Security for each table. After migrating to Supabase you can confirm it in **Table Editor**: every table shows RLS enabled and no policies.

### 5. Run the frontend

```powershell
cd frontend
npm install
npm run dev
```

Open http://localhost:5173. (`docker compose --profile frontend up` also works.) If the backend API changed, regenerate the typed client with `npm run gen:api` while the API is running. Do not edit `frontend/src/api/generated/` by hand.

### Seed the demo project

The **Try the demo** and **Open demo** buttons copy the bundled demo into your account. The seed command does the same from the command line, for one chosen user. Run it from the repo checkout with the backend venv (the Docker image does not contain the `shared/` folder). It needs the user's id: sign in once, then copy the user UUID from Supabase **Authentication > Users**.

```powershell
cd backend
.\.venv\Scripts\Activate.ps1          # macOS/Linux: source .venv/bin/activate
python -m app.seed --owner <user-uuid>
```

### Clean up old guests

Deletes the projects, decisions and AI request logs of guests with no activity for `ANON_CLEANUP_AGE_DAYS` (default 30). Without `--yes` it only reports what it would delete. It reads Supabase's `auth.users` to tell guests apart, so a guest who used **Keep my work** is never touched, and it refuses to run against a database without Supabase Auth. It does not delete the empty guest accounts in Supabase Auth (that needs the service-role key, which this app does not use).

```powershell
docker compose run --rm --no-deps api python -m app.cleanup_guests          # report only
docker compose run --rm --no-deps api python -m app.cleanup_guests --yes    # delete
```

Run it by hand or from a scheduler. It prints counts only, never user ids.

## Tests

From the repo root, run everything:

```powershell
npm install --prefix frontend
npm test
```

It needs Docker running and `backend\.venv` created. It starts the Compose Postgres on `POSTGRES_PORT` (default 5433), then runs backend `pytest`, frontend Vitest, the layering check and the API contract check. Details: [TESTING.md](TESTING.md).

Single parts:

```powershell
docker compose up -d postgres
cd backend;  pytest                      # set $env:POSTGRES_PORT first if not 5432
cd frontend; npx vitest --run
cd frontend; npx tsc --noEmit
cd frontend; npm run lint:deps
```

Tests never call the real Gemini API or a real Supabase project. They use a mock AI provider and a mock token verifier, and the backend test run blocks network sockets.

## Measuring the AI (evaluation harness)

`python -m app.eval` sends a fixed set of 12 sample songs (`backend/app/eval/corpus.json`: an empty song, drums only, the demo, a minor key, 70 and 174 BPM, 1-bar and 8-bar loops, an almost complete and a complete song, and more) through the same input building, provider call and validator the app uses. It makes one call per song with no retry and no cache, writes nothing to the database, and prints a report.

```powershell
cd backend
.\.venv\Scripts\python.exe -m app.eval --provider mock                         # dry run, no network
.\.venv\Scripts\python.exe -m app.eval --env-file .env --yes                   # real Gemini, current prompt
.\.venv\Scripts\python.exe -m app.eval --env-file .env --compare v1 v2 --yes   # two prompt folders side by side
.\.venv\Scripts\python.exe -m app.eval --env-file .env --yes --repeats 2 --out eval-results.json
.\.venv\Scripts\python.exe -m app.eval --list-samples
```

Inside Docker, where `backend/.env` is already loaded: `docker compose run --rm --no-deps api python -m app.eval --yes`.

| Metric | Meaning |
| --- | --- |
| Answered | Calls that got any reply (not an outage, timeout or rate limit). |
| Schema-valid rate | Replies with the right JSON shape. |
| Validator pass rate | Share of returned ideas that passed the music checks (in key, in range, word limits and so on). |
| Fallback rate | Calls that gave nothing usable, so the app would use the rule-based helper. |
| Latency | Mean, median and max time per call, for calls that got a reply. |
| Ideas per answer, answers with 3 ideas | How many ideas a reply holds after validation. |
| Feature difference | Share of density, span, register and rhythm that differ between two ideas in one reply. Higher means more varied. |
| Pattern overlap | Shared notes or drum hits between two ideas. Lower means more varied. |

The report also lists the most common validator rejection reasons, which tell you what to fix in the prompt, and one row per song.

**Cost.** A real run makes one Gemini request per song, per repeat and per prompt version, so it uses your free-tier quota. It asks before starting unless you pass `--yes`, waits 6 seconds between calls, and stops early (marking the numbers as incomplete) after two rate-limited calls in a row. Gemini answers vary from call to call (temperature 0.9), so `--repeats 2` or `3` gives steadier numbers. The app retries once in some cases, so its real fallback rate can be a little lower than the measured one.

**Latest results.** No complete Gemini run yet: the first attempt (prompt `v1`, `gemini-3.5-flash`, 10 December 2026) ran into the free-tier quota after 4 answers, so its numbers are not representative. Add a table here, with the date, model and prompt version, after a full run.
## Deploying

The backend image installs exact dependency versions: `backend/requirements.txt` pins the direct packages with `==`, and `backend/constraints.txt` pins every transitive package. The Dockerfile runs `pip install -r requirements.txt -c constraints.txt`, so a rebuild on Render gets the same versions you tested. (Unpinned ranges once pulled a newer OpenTelemetry that broke FastAPI's built-in telemetry and made every request return 500.)

To update a dependency:

1. Change the version in `backend/requirements.txt`.
2. Regenerate the lock in a clean Linux container: `docker run --rm -v "${PWD}/backend:/w" python:3.12-slim sh -c "pip install -q -r /w/requirements.txt && pip freeze --exclude pip"`, then copy the result into `backend/constraints.txt` (keep the two comment lines at the top).
3. Run `cd backend; pytest`, then `docker compose build --no-cache api` and check `/api/v1/health` before deploying.

## Good to know

- **Free-tier pause.** A free Supabase project pauses after about a week without activity. While paused, sign-in and saving fail (the studio shows a message and your open project stays editable and playable). Open the Supabase dashboard and press **Restore project**, then wait a few minutes.
- **Cold start.** If you deploy the API on a free host, the first request after idle can take 30 to 60 seconds while the container wakes up. Open the health URL a minute before a demo.
- **Deploying.** The deployed API reads all settings and secrets from the host's environment variables. Set `ALLOWED_ORIGINS` to your frontend's exact address (`*` is rejected), and run `alembic upgrade head` once against the Supabase session pooler string.
- **Time units.** Time is stored in ticks (480 per quarter note). Seconds appear only at the audio boundary.

## Built with Kiro

The project was built spec-first with [Kiro](https://kiro.dev):

1. **Spec.** `.kiro/specs/ai-music-co-producer/` holds `requirements.md` (numbered requirements with acceptance criteria and P0/P1/P2 priorities), `design.md` (architecture, interfaces and numbered correctness properties) and `tasks.md` (a day-by-day plan where each task links back to requirements).
2. **Steering files.** `.kiro/steering/` holds standing rules the agent follows in every session: product scope, tech rules (ticks, layering, ownership, secrets), testing rules, and the rule that the user owns the prompt files.
3. **Sub-agent task execution.** Each task was run by a sub-agent against the spec, one task at a time, with tests written alongside and property tests named after the design's correctness properties. Tasks marked `[USER]` (Supabase setup, prompt wording, model choice, demo rehearsal) were left to the human.

## Links

- [docs/PROJECT_OVERVIEW.md](docs/PROJECT_OVERVIEW.md): product vision, users, features and scope
- [docs/ARCHITECTURE_OVERVIEW.md](docs/ARCHITECTURE_OVERVIEW.md): architecture in more depth
- [docs/glossary.md](docs/glossary.md): terms used in the code and docs
- [TESTING.md](TESTING.md): how to run all tests
- [backend/prompts/v1/README.md](backend/prompts/v1/README.md): the AI prompts and their parameters
- [README-docker.md](README-docker.md): Docker Compose details
- Spec: [.kiro/specs/ai-music-co-producer/](.kiro/specs/ai-music-co-producer/)
