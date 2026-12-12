# Architecture overview

A developer reference for AI Music Co-Producer. It explains how the system is put together and why the key rules exist. Every number below was read from the code. Where a value is configurable, the file that owns it is named, so you can check the current value there.

Related documents:

- [README](../README.md): setup and how to run.
- [Project overview](PROJECT_OVERVIEW.md): product vision, users, features, scope.
- [Glossary](glossary.md): plain-language definitions of the audio terms used here.
- [Shared test vectors](../shared/test-vectors/README.md): the files that keep the TypeScript and Python music theory identical.
- Spec (source of truth): `.kiro/specs/ai-music-co-producer/` (`requirements.md`, `design.md`, `tasks.md`).

Contents: [1 System context](#1-system-context) · [2 Frontend](#2-frontend-modules-and-dependency-rules) · [3 Backend](#3-backend-modules) · [4 AI pipeline](#4-ai-request-sequence) · [5 Data model](#5-data-model) · [6 Audio pipeline](#6-audio-pipeline) · [7 Auth](#7-authentication-flow) · [8 Design rules and why](#8-key-design-rules-and-why) · [9 Timeouts, fallbacks, pooling](#9-timeouts-fallbacks-and-connection-pooling) · [10 Testing](#10-testing-approach)

---

## 1. System context

The browser holds the composition and plays it. The backend stores projects, remembers the user's decisions, and is the only component that talks to Gemini. Supabase provides sign-in and the PostgreSQL database. There is one backend service and one database, with no queue or cache server.

```mermaid
flowchart LR
    User(["User in a browser"])

    subgraph Browser["Browser: React + TypeScript + Tone.js"]
        UI["UI and Project_Store"]
        Audio["Audio_Engine on Tone.js Transport"]
    end

    subgraph Server["Backend: one FastAPI service, one worker"]
        API["REST API /api/v1"]
    end

    SupaAuth["Supabase Auth<br/>email and anonymous guest"]
    PG[("PostgreSQL on Supabase")]
    Gemini["Google Gemini<br/>google-genai SDK"]

    User --> UI
    UI --> Audio
    UI -- "sign in / refresh token<br/>(Supabase JS, auth only)" --> SupaAuth
    UI -- "HTTPS + Bearer JWT<br/>openapi-fetch" --> API
    API -- "fetch public keys (JWKS)" --> SupaAuth
    API -- "SQLAlchemy + psycopg 3<br/>pooled" --> PG
    API -- "server-side only,<br/>API key never leaves server" --> Gemini
```

What each side may and may not do:

| Component | Does | Never does |
| --- | --- | --- |
| Browser | Edits, plays and previews the song. Builds a `CompositionSnapshot`. Signs in with Supabase. | Calls Gemini. Reads or writes the database directly. Holds any secret except the public Supabase publishable key. |
| Backend | Verifies the JWT, stores projects and decisions, runs the AI pipeline, validates every AI answer. | Trusts a user id from the request body, query or headers. Returns unvalidated AI output. |
| Gemini | Returns schema-shaped JSON suggestions. | Touches the database or runs anything. |
| Supabase | Issues JWTs, hosts Postgres. | Is queried by the browser for project data (Supabase JS is used for auth only). |

---

## 2. Frontend modules and dependency rules

Source is under `frontend/src/`. The layering is enforced by `npm run lint:deps`, which runs dependency-cruiser with `frontend/.dependency-cruiser.cjs`. A violation exits non-zero.

```mermaid
flowchart TB
    app["app/<br/>shell, routing, wiring"]
    features["features/*<br/>coproducer, drums, pianoroll, projects,<br/>studio, tracks, home"]
    ui["ui/<br/>shared components, theme"]
    api["api/<br/>openapi-fetch client, AI client,<br/>storage adapter, generated types"]
    auth["auth/<br/>Supabase client, session, sign-in UI"]
    audio["audio/<br/>engine, scheduler, mixer, voices,<br/>preview, playhead clock"]
    store["store/<br/>Project_Store, actions, selectors,<br/>snapshot, suggestions and UI stores"]
    theory["theory/<br/>scales, chords, bass, detect, prng"]
    domain["domain/<br/>types, ticks, snap, validation,<br/>snapshot schema, suggestion checks"]

    app --> features
    app --> store
    app --> audio
    features --> store
    features --> api
    features --> audio
    features --> theory
    features --> ui
    api --> auth
    api --> domain
    audio --> selectors["store/selectors.ts only"]
    selectors --> store
    store --> theory
    store --> domain
    theory --> domain
    audio --> domain
```

The `ui/` folder has no rule of its own in the config. The rules below are the ones that exist.

| Rule (name in the config) | Meaning | Why |
| --- | --- | --- |
| `domain-imports-nothing-in-app`, `domain-no-ui-audio-network` | `domain/` imports nothing else in the app, and no React, Tone, Supabase or openapi-fetch at runtime (type-only imports are allowed). | It holds pure types and math, so everything can depend on it safely. |
| `theory-only-domain`, `theory-no-react-tone-fetch-supabase` | `theory/` imports only `domain/`, and no UI, audio, network or Supabase code. | The music theory must be portable. A Python port exists, and both are checked against the same vectors. |
| `store-imports-domain-theory-only`, `store-no-react-components` | `store/` may import `domain/` and `theory/`, not `audio/`, `api/`, `auth/`, `features/` or `app/`, and not React. | The store is the single source of truth and must not depend on its consumers. |
| `audio-no-other-layers`, `audio-no-react` | `audio/` does not import `api/`, `auth/`, `features/`, `app/` or React. | Playback must work without UI or network. |
| `audio-store-selectors-only` | `audio/` may import from `store/` only `selectors.ts` (test files excepted). | The engine reads the Project through selectors and cannot call store actions. It keeps no copy of the notes. |
| `api-imports-domain-auth-only`, `api-no-react` | `api/` may import `domain/` and `auth/`, not `store/`, `audio/`, `theory/`, `features/`, `app/`, and not React. | Network code stays free of UI state. `auth/` is allowed because every request needs the current token. |
| `auth-no-store-audio` | `auth/` does not import `store/`, `audio/`, `features/` or `app/`. | Auth only feeds `api/`. |
| `features-no-other-feature-internals` | A feature folder cannot import another feature folder's files. | Features stay independent. Shared code goes down into a lower layer. |
| `lower-layers-not-import-features-or-app` | `domain`, `theory`, `store`, `audio`, `api` and `auth` never import `features/` or `app/`. | Dependencies only point downward. |

### State handling

- **Project_Store** (`store/projectStore.ts`) is a Zustand vanilla store holding `{ doc, meta }`. State is deep-frozen with Immer's `freeze`, so a direct mutation throws. The raw `set` is not exported. The only writer is `commit`, and only `store/actions.ts` calls it. Every change to a project therefore goes through a named action.
- **Selectors** (`store/selectors.ts`) are pure, read-only functions such as `selectAudibleTrackIds`, `selectBpm` and `selectLoopBars`. They are the only part of `store/` that `audio/` may import.
- **Wire types** come from the backend OpenAPI schema. `npm run gen:api` runs `openapi-typescript` and writes `src/api/generated/schema.d.ts`. They are never written by hand.
- **Saving** (`features/projects/saveController.ts`) is plain TypeScript with no React. It uses a `StorageAdapter` and named store actions, and never overwrites a newer server version silently. A revision conflict opens a choice between saving a copy and reloading the server version.

---

## 3. Backend modules

Source is under `backend/app/`. Routes are synchronous FastAPI functions. Each layer talks only to the one below it.

```mermaid
flowchart TB
    subgraph Edge["Edge: app/main.py"]
        MW["Middleware: request id, access log,<br/>CORS, body size limit"]
        EH["Exception handlers: one error envelope"]
    end

    subgraph Api["api/v1"]
        R_proj["projects"]
        R_dec["decisions"]
        R_ai["ai: recommend, refine, feedback"]
        R_me["me"]
        R_health["health"]
    end

    deps["deps.py<br/>get_current_user, get_db,<br/>get_orchestrator, get_engine"]

    subgraph Auth["auth/"]
        verifier["verifier.py<br/>TokenVerifier protocol, AuthUser"]
        jwks["supabase_jwks.py<br/>default: ES256 / RS256"]
        hs["supabase_hs256.py<br/>legacy mode"]
        mockv["mock.py<br/>tests only"]
    end

    subgraph AI["ai/"]
        orch["orchestrator.py"]
        quota["quota.py"]
        inflight["inflight.py"]
        cache["cache.py"]
        memory["memory.py + memory_rules.py<br/>+ features.py"]
        validator["validator.py"]
        prompts["prompts.py<br/>loads backend/prompts/v1"]
        subgraph Prov["providers/"]
            gemini["gemini.py + gemini_schema.py"]
            rule["rule_based.py"]
            mockp["mock.py (tests)"]
            reg["registry.py"]
        end
    end

    subgraph DB["db/"]
        repos["repos/: projects, decisions,<br/>ai_logs, ai_cache"]
        models["models.py"]
        engine["engine.py: pooled engine"]
    end

    theory["theory/<br/>scales, chords, patterns, detect, prng"]
    schemas["schemas/<br/>Pydantic models, migrations, errors"]
    PG[("PostgreSQL")]

    MW --> Api
    Api --> deps
    deps --> Auth
    deps --> orch
    deps --> engine
    Api --> repos
    orch --> quota & inflight & cache & memory & validator
    orch --> Prov
    gemini --> prompts
    rule --> theory
    memory --> repos
    quota --> repos
    cache --> repos
    repos --> models --> engine --> PG
    Api -.-> schemas
    orch -.-> schemas
```

| Module | Responsibility |
| --- | --- |
| `main.py` | App factory. Middleware order, outermost first: request id, access log, CORS, body size limit (default 2 MB, `MAX_BODY_BYTES`). Registers handlers so every error uses one envelope. Starts a background connection prewarm and disposes the engine on shutdown. |
| `api/v1/` | Thin routes: `projects` (list, create, get, PUT, PATCH rename, delete, duplicate), `decisions` (create, list, clear), `ai` (recommend, refine, feedback), `me`, `health`. Routes take the user from `get_current_user` and pass `user.id` to repositories. |
| `deps.py` | Dependencies. `get_current_user` reads `Authorization: Bearer <token>` and returns the verified user or 401. `get_db` gives one session per request. `get_orchestrator` builds the provider once per app and caches it on `app.state`. Tests replace `get_token_verifier` through `dependency_overrides`. |
| `auth/` | `TokenVerifier` protocol, JWKS verifier (default), HS256 verifier (legacy, `JWT_VERIFY_MODE=hs256`), and `MockVerifier` for tests. |
| `db/repos/` | Data access. Every function takes `owner_id` and filters by it. `ai_cache` has no owner column (see section 5). |
| `db/engine.py` | Pooled engine with an idle-only ping and keepalives (section 9). |
| `ai/orchestrator.py` | The only caller of AI providers. Runs the pipeline in section 4. |
| `ai/providers/` | `AiProvider` protocol plus `gemini`, `rule_based` and `mock`. `registry.py` picks one from `AI_PROVIDER`. Providers know nothing about HTTP or the database. |
| `ai/validator.py` | `Suggestion_Validator`. Pure, no I/O. Works in 16th-step units. |
| `ai/memory.py`, `memory_rules.py`, `features.py` | Summarises decisions, derives pattern features, and enforces rejection-avoidance in code. |
| `ai/cache.py`, `quota.py`, `inflight.py` | Response cache, per-user quota, one-request-per-project guard. |
| `ai/prompts.py` | Loads the versioned templates in `backend/prompts/<version>/` and renders them with Jinja2 in strict mode. It never writes to them. The user owns those files. |
| `theory/` | Python port of the frontend theory (`scales`, `chords`, `patterns`, `detect`, `prng`). It imports no UI, network or database code. |
| `schemas/` | Pydantic v2 models with camelCase aliases, document migrations, the error envelope. |

### API surface (prefix `/api/v1`)

| Method and path | Purpose |
| --- | --- |
| `GET /health` | No auth. Reports `status` and `database` (`up` or `down`). |
| `GET /me` | Returns `userId` and `isAnonymous` from the verified token. |
| `GET /projects`, `POST /projects` | List with pagination, create. |
| `GET`, `PUT`, `PATCH`, `DELETE /projects/{id}` | Read, replace document with expected revision, rename with expected revision, delete. |
| `POST /projects/{id}/duplicate` | Copy with a free "(copy)" name. |
| `GET`, `POST`, `DELETE /projects/{id}/decisions` | List (newest first, at most 500), record, clear. |
| `POST /projects/{id}/ai/recommend`, `/ai/refine`, `/ai/feedback` | AI suggestions and a thumbs rating. |

---

## 4. AI request sequence

`recommend` and `refine` share one pipeline in `AiOrchestrator._run`. The difference: `refine` carries the user's short instruction and the base suggestion, and keeps the base suggestion's layer unless the instruction names another layer. `refine` never uses `bypassCache`.

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser
    participant R as Route (api/v1/ai)
    participant O as AiOrchestrator
    participant DB as PostgreSQL
    participant G as Gemini provider
    participant RB as Rule-based provider
    participant V as Suggestion_Validator

    B->>B: build and validate CompositionSnapshot (no names, no free text)
    B->>R: POST /projects/{id}/ai/recommend (or /refine) + Bearer JWT
    R->>R: verify JWT, user id = sub
    R->>DB: get_project(owner_id, project_id)
    Note over R,DB: foreign or missing project: 404 not_found
    R->>O: recommend(user, project_id, body)
    O->>DB: quota check from ai_request_logs
    Note over O: limit reached: 429 rate_limited + Retry-After
    O->>O: inflight guard for (user, project)
    Note over O: second concurrent request: 429 request_in_progress
    O->>DB: load decisions, summarise memory (blocked features, recent 10)
    O->>O: build LlmInput (16th-step units) and SHA-256 cache key
    O->>DB: ai_response_cache lookup (skipped when bypassCache)
    alt cache hit
        O->>DB: write log row (outcome cache_hit)
        O-->>B: cached response + cache_hit notice
    else cache miss
        O->>DB: COMMIT (return the connection to the pool before the long call)
        O->>G: generate(input, timeout_s) with schema-constrained JSON
        G-->>O: LlmOutput or ProviderError(cause)
        O->>V: validate each suggestion, then memory rules
        V-->>O: verdicts with reason codes
        opt nothing valid
            Note over O,G: retry the same provider once, only if the first call<br/>finished within 5 s and the cause is not network, rate limit,<br/>timeout or safety block
        end
        opt still nothing valid or provider error
            O->>RB: generate(input) offline
            RB-->>O: LlmOutput
            O->>V: validate again
        end
        alt at least one valid suggestion
            O->>O: keep at most 3, convert steps to ticks, assign server ids
            O->>DB: write ai_request_logs row (its id is the requestId)
            O->>DB: cache the response (only when outcome is ok, not a fallback)
            O-->>B: 200 suggestions + notices
        else none valid
            O->>DB: write log row (outcome failed)
            O-->>B: 502 ai_unavailable, or 409 memory_exhausted
        end
    end
    B->>B: client structural check, preview, accept or reject
    B->>R: POST /projects/{id}/decisions (outcome, pattern features)
```

Steps that matter:

1. **Quota first, then the in-flight guard.** Quota counts `ai_request_logs` rows with `counts_toward_quota`. Cache hits and fallback-only requests are free. Guests get the stricter `AI_ANON_QUOTA_*` limits.
2. **The connection is released before the model call.** The orchestrator commits so the pooled DB connection is not held during a call that can last up to `AI_TIMEOUT_SECONDS`.
3. **Validation gates everything.** A suggestion that fails any check is discarded entirely, with reason codes recorded in the log row. Nothing from a provider reaches the client unless the validator accepted it.
4. **Memory rules run after the validator**, in code (section 8).
5. **Fallbacks are not cached**, so the next request tries the real provider again.
6. **Failure causes are machine-readable**: `network_error`, `rate_limited`, `timeout`, `schema_invalid`, `safety_block`, `empty_candidates`. They appear in the `fallback` notice and in the log row.
7. **Logs hold ids, names and numbers only.** Never keys, tokens or project contents.

### Validator reason codes

Checked in this fixed order (`REASON_ORDER` in `validator.py`): `schema`, `too_many_suggestions`, `layer_mismatch`, `pattern_shape`, `pitch_range`, `velocity_range`, `start_negative`, `duration_not_positive`, `outside_loop`, `scale_fit`, `rationale_length`, `title_length`, `plain_description_length`, `forbidden_term`, `rationale_no_reference`, `bad_citation`, `duplicate_pattern`, `blocked_feature`.

Thresholds: at least 90% of bass or melody pitches must fit the scale or the sounding chord. Rationale at most 60 words, title at most 8, plain description at most 20. The words "midi" and "tick" are forbidden in beginner text. Up to 10 suggestions are tolerated from the model, more is rejected, and the response is cut to 3.

### Structured output

Gemini is called with `response_mime_type="application/json"` and a `response_json_schema` built from the `LlmOutput` model (`gemini_schema.py`, which also narrows the allowed layers and citation ids per request). The reply is still parsed with Pydantic, because a model can ignore a schema. Prompt templates live in `backend/prompts/v1/` (`system.md`, `recommend.md`, `refine.md`, `params.yaml`, few-shot files). The prompt version is part of the cache key and the log row.

---

## 5. Data model

Created by the single Alembic migration `0001_initial_schema.py`. SQLAlchemy models are in `db/models.py`.

```mermaid
erDiagram
    projects ||--o{ decision_records : "project_id, ON DELETE CASCADE"
    projects {
        uuid id PK
        uuid owner_id "token sub, no FK to auth schema"
        text name "1 to 100 chars, unique per owner ignoring case"
        jsonb document "ProjectDocument, camelCase"
        int schema_version
        int revision "optimistic concurrency, starts at 1"
        timestamptz created_at
        timestamptz updated_at
    }
    decision_records {
        uuid id PK
        uuid project_id FK
        uuid owner_id
        text suggestion_id
        text layer
        text outcome "accepted, rejected, refined, modified"
        text provider
        jsonb features "pattern features only, not the raw pattern"
        jsonb cited_decision_ids
        jsonb edit_summary
        timestamptz created_at
    }
    ai_request_logs {
        uuid id PK "also the response requestId"
        uuid owner_id
        uuid project_id "no FK"
        text kind "recommend or refine"
        text prompt_version
        text provider
        text model
        int latency_ms
        int input_tokens
        int output_tokens
        text outcome
        text fallback_cause
        jsonb rejection_reasons
        bool cache_hit
        bool counts_toward_quota
        text user_feedback
        timestamptz created_at
    }
    ai_response_cache {
        text cache_key PK "SHA-256, no user or project id"
        jsonb response
        timestamptz expires_at
        timestamptz created_at
    }
```

### Isolation: owner_id and RLS

- **`owner_id` is a plain uuid** with no foreign key into Supabase's `auth` schema, so the same schema runs on any Postgres. It always holds the `sub` claim of the verified token.
- **Every repository function takes `owner_id` and filters by it.** A project that is missing and a project that belongs to someone else return the same 404 `not_found`, so a caller cannot probe for other users' ids. `decisions` also checks that the project belongs to the owner before reading or writing.
- **Row Level Security is enabled on all four tables with no policies**, and the migration revokes access from the Supabase `anon` and `authenticated` roles when they exist. Direct database access with a user's own Supabase token therefore gets nothing. The backend connects with its own `DATABASE_URL`. Its isolation comes from the `owner_id` filters in the repositories, and the ownership tests cover them.
- **`ai_response_cache` has no owner.** The key is a SHA-256 over the task, snapshot, decision memory summary, refinement, forced layer, prompt version and model, so identical inputs share an entry. The stored value is model output only. The snapshot contains no names or free text, so nothing personal can reach the cache.

Indexes: `projects_owner_name_uq` (unique on `owner_id, lower(name)`), `projects_owner_updated_idx`, `decisions_project_idx`, `ai_logs_owner_time_idx`, `ai_cache_expiry_idx`.

### Optimistic concurrency

`PUT` and `PATCH` on a project carry the revision the client last saw. The update is a single `UPDATE ... WHERE id AND owner_id AND revision = expected` that sets `revision = revision + 1`. Zero rows updated means either the project is not this owner's (404) or the revision is stale (409 `revision_conflict`). The repository checks which one, so the client gets the right answer and the stored data is untouched. A revision outside the int4 range is treated as a plain mismatch instead of causing a database error.

### Documents and migration

`ProjectDocument` has `schemaVersion` (currently 1), `settings` (bpm, key, scale, loop) and 1 to 16 tracks. Older stored documents are migrated to the current version on read (`schemas/migrations.py`). A document that fails validation is never written over stored data.

---

## 6. Audio pipeline

The audio side is read-only with respect to the song. The store is the only owner of notes.

```mermaid
flowchart LR
    subgraph Store["store/"]
        PS[("Project_Store<br/>doc: ticks, 480 per quarter")]
        SEL["selectors.ts<br/>selectAudibleTrackIds, selectBpm,<br/>selectLoopBars, selectLoopEnabled"]
    end

    subgraph Audio["audio/"]
        ENG["engine.ts<br/>start, play, pause, stop, loop points"]
        SCH["scheduler.ts<br/>scheduleRepeat every 120 ticks"]
        T{{"Tone.js Transport<br/>PPQ 480"}}
        MIX["mixer.ts<br/>per-track Channel"]
        VOI["voices.ts<br/>synths and drum voices"]
        LIM["master Limiter -1 dB"]
        OUT(["Speakers"])
        CLK["clock.ts<br/>one requestAnimationFrame loop"]
    end

    DRAW["Drum grid and piano roll<br/>imperative canvas drawing"]

    PS --> SEL
    SEL -- "read only" --> ENG
    SEL -- "read at each step" --> SCH
    SEL -- "mixer.sync on tracks change" --> MIX
    ENG -- "start / pause / stop, loop points" --> T
    T -- "callback with audio time, ahead of playback" --> SCH
    SCH -- "ticks to seconds at the last step" --> VOI
    SCH --> MIX
    VOI --> MIX --> LIM --> OUT
    ENG -- "getPositionTicks minus output latency" --> CLK
    CLK -- "each frame while playing" --> DRAW
```

How it works:

1. **Time is ticks.** `domain/ticks.ts` defines `PPQ = 480`, `barTicks = 1920` and `stepTicks = 120` (one 16th). Seconds exist only at the audio boundary: `ticksToSeconds(ticks, bpm) = ticks / PPQ * 60 / bpm`.
2. **Pull-per-16th scheduling.** `scheduler.ts` registers one `Transport.scheduleRepeat` callback every 120 ticks. Tone calls it slightly ahead of the audible time, using its lookahead (Tone's default, not overridden in this repo), and passes the exact audio time. The callback reads the current store state, finds the notes and drum steps that start in that 16th, and triggers voices at `time + ticksToSeconds(offset, bpm)`. The only cache is an index keyed by the track's `notes` array reference. Immer produces a new array on every edit, so the index rebuilds lazily.
3. **Why pull, not pre-build.** Edits made during playback are heard on the next pass with no rebuild step. The engine holds no copy of the song, so there is no second source of truth to drift out of sync.
4. **Loop boundary.** Only ticks in `[0, loopTicks)` count, so a note at exactly `loopTicks` never sounds, and a window that crosses the end continues at tick 0. This is Correctness Property 6.
5. **Mixer.** Each track owns a voice set and a `Tone.Channel`, routed to a master `Limiter(-1)` and then the destination. Mute and solo are applied on the channel and never change the stored volume (Property 5). Volume changes ramp over 0.01 s to avoid clicks.
6. **Runtime wiring** (`audioRuntime.ts`) subscribes to the store. A loop length or loop on/off change calls `syncLoop`. A BPM change ramps the Transport tempo over 0.05 s without stopping. A change to `doc.tracks` runs `mixer.sync`.
7. **Playhead.** `clock.ts` runs one `requestAnimationFrame` loop only while playing. Views subscribe and draw imperatively, so React state is not involved. The position is `getPositionTicks()`, which subtracts the output latency so the line matches what is heard. A watchdog re-anchors if the playhead is more than 50 ms off for more than 500 ms, without touching the Transport.
8. **Starting audio.** `engine.start()` must run from a user gesture. It resumes the AudioContext and gives up after 3 seconds with the message "Audio could not start". Nothing plays before a successful start.
9. **Suggestion preview** (`preview.ts`) is a second scheduler on the same Transport, so a candidate plays in time with the tracks. It never writes to the store, so previewing cannot change the project (Property 29).

---

## 7. Authentication flow

Sign-in is handled by Supabase in the browser. The backend never issues tokens. It only verifies them.

```mermaid
sequenceDiagram
    autonumber
    participant U as User
    participant B as Browser (Supabase JS)
    participant S as Supabase Auth
    participant A as Backend API
    participant K as JWKS endpoint

    alt Email account
        U->>B: email and password (sign in or sign up)
        B->>S: signInWithPassword / signUp
    else Guest
        U->>B: Continue as guest
        B->>S: signInAnonymously()
    end
    S-->>B: session with access token (JWT) and refresh token
    Note over B: token has sub, aud=authenticated, iss, exp<br/>and is_anonymous for guests

    B->>A: request + Authorization: Bearer token
    A->>A: read unverified header: alg must be ES256 or RS256, kid present
    opt kid not cached and not in refresh cooldown
        A->>K: fetch public keys (3 s timeout)
        K-->>A: JWKS
    end
    A->>A: verify signature, aud, iss, and require exp, iss, aud, sub
    A->>A: owner id = UUID(sub), isAnonymous = is_anonymous claim
    A-->>B: response scoped to that owner id

    Note over B,A: On 401 the browser refreshes the session once and retries once.<br/>If that fails it signs out and shows "sign in again".<br/>The in-memory project is kept.
```

Details from the code:

- **The browser** (`auth/supabaseClient.ts`) uses the public publishable key only, with `persistSession` and `autoRefreshToken`. `api/client.ts` reads the current token from Supabase on every request and keeps no copy. `useSession` reports `unavailable` if Supabase does not answer within 5 seconds.
- **The verifier** (`auth/supabase_jwks.py`) accepts only the algorithms `ES256` and `RS256`. The list is fixed in code and never taken from the token header. It requires `exp`, `iss`, `aud` and `sub`, checks the audience `authenticated` and the issuer `<SUPABASE_URL>/auth/v1`, and returns a generic `unauthorized` message that never says which check failed.
- **Key handling.** Public keys are cached by `kid`. An unknown `kid` triggers a refresh at most once per 10 seconds. If the key set can never be fetched, the answer is 503 `auth_unavailable`, not 401. An empty key set is never stored.
- **Legacy mode.** `JWT_VERIFY_MODE=hs256` switches to a shared-secret verifier for older Supabase projects. JWKS is the default.
- **The owner id is `sub`.** `user_from_claims` parses it as a UUID. `get_current_user` also records it for the access log, where it is stored only as a salted hash. No route reads a user id from a body, query or header.
- **Tests** replace the verifier with `MockVerifier` (token form `test:<uuid>[:anon=true][:exp=...][:aud=...]`). No test uses a real Supabase.
- **Guests** are real Supabase users with `is_anonymous=true`. They get the stricter AI quota. `ANON_CLEANUP_AGE_DAYS` (default 30) is defined in `config.py` for removing inactive guests, but no cleanup command exists in the backend yet.

---

## 8. Key design rules and why

| Rule | Where it lives | Why |
| --- | --- | --- |
| **Time is stored in ticks, 480 per quarter note (PPQ).** Seconds only at the audio boundary. | `domain/ticks.ts`, Tone Transport PPQ set in `engine.ts`, backend `TICKS_PER_STEP = 120` | A tick is an integer, so a saved project is identical at every tempo and conversions round-trip (Property 3). Changing BPM never rewrites notes. 480 divides evenly into 16ths (120), 8th triplets and 16th triplets. |
| **The LLM works in 16th steps. The server converts to ticks.** | `schemas/ai.py` (`STEPS_PER_BAR = 16`), `ai/mapping.py` | Small integers on a 16-per-bar grid are far easier for a model to get right than 1920-tick bars. It also keeps tick math out of the prompt and in tested server code. |
| **Schema-constrained output plus a validator.** | `gemini.py`, `gemini_schema.py`, `validator.py` | The schema reduces bad output. It does not guarantee good output. The validator checks ranges, scale fit, text limits and citations in code. The client repeats the structural checks (`domain/suggestionChecks.ts`) and agrees with the server on shared vectors (Property 12). |
| **The LLM never touches the database or executes anything.** | `ai/providers/` know nothing about HTTP or DB | A model's output is untrusted data. It is accepted only as schema-valid structured output, then checked. |
| **Rejection-avoidance is enforced in code after generation.** At least 2 rejections of a feature for a layer blocks it. | `ai/memory.py` (`BLOCK_AFTER_REJECTIONS = 2`), `ai/memory_rules.py` | A prompt is a request, not a guarantee. `enforce` drops any suggestion whose own computed features are blocked. The only exception is a refinement text that explicitly asks for that feature (for example "busier" allows `density=high`) (Property 15). |
| **Never trust a user id from the request.** | `deps.py`, `auth/verifier.py` | The id comes only from the verified token's `sub`. A body or header id would let a user act as someone else. Another user's project returns 404, not 403, so ids cannot be probed. |
| **One error envelope.** | `schemas/errors.py`, handlers in `main.py` | Every failure is `{"error": {"code", "message", "requestId", "details?", "retryAfterSeconds?"}}`. The client branches on the machine-readable `code`. Validation errors list field names and messages and never echo submitted values. Unhandled errors return a generic message and log details with the request id. |
| **Optimistic concurrency with a revision number.** | `db/repos/projects.py` | Two tabs or devices cannot silently overwrite each other. A stale save gets 409 and the user chooses to save a copy or reload (Property 20). |
| **Store changes only through named actions.** | `store/projectStore.ts`, `store/actions.ts` | Validation lives in one place (Property 2), state is frozen against accidental mutation, and undo and save tracking have one choke point. |
| **Sounds are scheduled on the Transport, never from timers or React effects.** | `audio/scheduler.ts` | Timers drift and are throttled in background tabs. The Transport runs on the audio clock. |
| **The playhead uses requestAnimationFrame with imperative drawing.** | `audio/clock.ts` | Re-rendering React sixty times a second would cost frames and add jitter. |
| **AI text is never rendered as HTML.** | UI components | Model output is untrusted. React text nodes escape it. `dangerouslySetInnerHTML` is not used. |
| **Secrets stay on the server.** | `config.py`, `startup_checks.py`, `logging_config.py` | The Gemini key, database password and any Supabase service key are server environment variables. Logs redact secrets. The service key is deliberately not a setting. `create_app` runs `assert_no_exposed_secrets()` at startup. |
| **Wire types come from the OpenAPI schema.** | `npm run gen:api`, `npm run test:contract` | One definition of the API prevents the two sides drifting apart. |
| **One request in flight per project.** | `ai/inflight.py` | Stops double-clicks and repeated tabs from spending quota twice. The guard is in process memory, so it is correct for one uvicorn worker only. For more workers, replace it with a Postgres advisory lock (noted in the module). |

---

## 9. Timeouts, fallbacks and connection pooling

Values below are the defaults in `backend/app/config.py` at the time of writing. All are environment variables, so read the file for the current value.

### AI timeouts and fallback chain

| Setting | Default | Role |
| --- | --- | --- |
| `AI_TIMEOUT_SECONDS` | 1000 (a testing value, see the comment in `config.py`) | Total budget for the Gemini call and its retry. |
| Browser `AI_TIMEOUT_MS` | 1,010,000 (`frontend/src/api/aiClient.ts`) | Must stay at least 10 s above the server budget so the server answers first, including the rule-based fallback. |
| Retry window | 5 s (`RETRY_WINDOW_SECONDS` in `orchestrator.py`) | The same provider is retried once only if the first call finished within this time. |
| No-retry causes | `network_error`, `rate_limited`, `timeout`, `safety_block` | A retry would only waste the budget. The retry gets the time that is left. |
| Gemini 503 retry | 2 s pause, once, if at least 5 s remain | `gemini.py`. Google answered "busy". |
| Gemini 400 recovery | Retry once in "plain mode" (same schema, no thinking config, deadline capped at 120 s) | `gemini.py`. Kept for the provider instance if it works. An invalid API key is not retried. |
| Deadline sent to Google | Capped at 600 s | Our own conservative cap in `gemini.py`. |
| `GEMINI_THINKING` | `low` | Thinking effort. |
| `AI_CACHE_TTL_SECONDS` | 3600 | Response cache lifetime. |
| `AI_QUOTA_PER_MINUTE` / `PER_DAY` | 10 / 100 | Per verified user. |
| `AI_ANON_QUOTA_PER_MINUTE` / `PER_DAY` | 2 / 5 | Guests. |

The chain is: Gemini, one retry of Gemini if useful, then the offline `RuleBasedProvider`, which uses the same theory code and the decision memory and makes no network request. If the configured provider is already `rule_based`, or Gemini is selected but its key or model is missing, the app uses the rule-based provider directly and logs a warning at startup. If the rule-based provider also yields nothing, the API returns 502 `ai_unavailable`. If the user's past rejections rule out every option, it returns 409 `memory_exhausted` with a plain message.

### Database pooling and health

`db/engine.py` documents measurements taken against a far-away pooler (about 400 ms per round trip). A new connection costs about 6 round trips, and the first one adds SQLAlchemy's one-time setup. So connections are opened once, reused, and pre-opened in the background.

| Setting | Default | Meaning |
| --- | --- | --- |
| `DB_POOL_SIZE` / `DB_MAX_OVERFLOW` | 5 / 5 | Pool size and extra connections. |
| `DB_POOL_TIMEOUT_SECONDS` | 10 | Wait for a free connection. |
| `DB_CONNECT_TIMEOUT_SECONDS` | 10 | Time to open one connection. |
| `DB_POOL_RECYCLE_SECONDS` | 1800 | Replace old connections. |
| `DB_PING_AFTER_IDLE_SECONDS` | 30 | Ping a pooled connection only if it sat idle at least this long. `pool_pre_ping` is off because it would add a round trip to every request. A failed ping drops the pool and reconnects. |
| `DB_PREWARM_CONNECTIONS` | 2 | Opened in a background thread at startup. Startup never waits for or fails on it. |
| `DB_CONNECTION_MODE` | `direct` | `transaction` turns off prepared statements for the Supabase transaction pooler. |

Other pool choices: LIFO reuse keeps the busiest connection warm, and TCP keepalives every 30 s help with NAT and detect a dead peer. A database failure becomes a 503 `db_unavailable` envelope, and the log holds the error class names only, never the URL.

`GET /health` runs `SELECT 1` on the shared engine in a daemon thread with a 3.5 s budget (`HEALTH_DB_BUDGET_SECONDS`). Only one probe runs at a time and concurrent calls wait on it. A slow database gives `database: "down"` quickly instead of hanging, and the endpoint still answers 200. The Docker healthcheck calls it every 30 s, which also keeps a pooled connection warm.

---

## 10. Testing approach

Rules, from the project's testing guidelines:

- **No test calls the real Gemini API or a real Supabase.** Tests use `MockProvider` and `MockVerifier`. `backend/pytest.ini` blocks every socket except loopback, so an accidental real call fails and the report names the test.
- **Backend tests need the Docker Compose Postgres** (`docker compose up -d postgres`). Tests never read `backend/.env` and refuse a non-local `TEST_DATABASE_URL`. The session applies Alembic migrations once and truncates tables between tests.
- **Property tests run at least 100 cases** (Hypothesis `max_examples >= 100`, fast-check `numRuns >= 100`).
- **Each property test cites its design property number** in its name or a comment.
- **A failing test is reported, not weakened.**

Commands:

| Area | Command |
| --- | --- |
| Frontend tests | `cd frontend; npx vitest --run` (never watch mode) |
| Frontend types | `cd frontend; npx tsc --noEmit` |
| Dependency layering | `cd frontend; npm run lint:deps` |
| Backend tests | `cd backend; pytest` |

### Shared test vectors

`shared/test-vectors/*.json` are read by both Vitest and pytest, so the TypeScript and Python music theory cannot drift apart (Property 28).

| File | Content | Generated from |
| --- | --- | --- |
| `prng.json`, `in_scale.json`, `chords.json`, `detect.json` | Required parity data. | TypeScript (`npm run gen:vectors`) |
| `progression.json`, `bass.json` | Informational, not required to match. | TypeScript |
| `validator.json` | Validator verdicts per suggestion, in fixed reason order. Each vector has a scope: `both` (client-checkable reasons) or `server`. | Python (`backend/scripts/gen_validator_vectors.py`) |

The numbers are never hand-edited. The seeded random generator is `mulberry32` in both languages, which is why the same seed produces the same music.

### Required properties

| Property (design.md) | What it protects | Mainly tested in |
| --- | --- | --- |
| 3 Tick and time conversion | Ticks to seconds and back is lossless for BPM 40 to 240. | `frontend/src/domain/ticks.test.ts` |
| 6 Scheduling once per loop pass | No double or missed hits, no hit at the loop end. | `frontend/src/audio/scheduler.property.test.ts` |
| 7, 9 Generation in scale, determinism | Same seed gives the same notes, all in scale. | `theory` tests and `backend/tests/test_theory_properties.py` |
| 11 Snapshot round trip | Serialising and parsing a snapshot is lossless. | `frontend/src/store/snapshot.roundtrip.test.ts` |
| 12 Validator rules | Accepts exactly the valid suggestions. | `backend/tests/test_validator_properties.py`, `test_validator_vectors.py` |
| 15 Rejection avoidance | Blocked features never come back. | `backend/tests/test_rejection_avoidance_properties.py` |
| 19 Project round trip | Save then load returns the same document. | `backend/tests/test_project_roundtrip.py` |
| 20 Optimistic concurrency | Stale revision gives 409 and no change. | `backend/tests/test_projects_properties.py` |
| 23 Ownership isolation | Another user's data returns 404. | `backend/tests/test_ownership_isolation.py`, `test_ownership_isolation_ai.py` |
| 24 Authentication | Only valid tokens, and only `sub` is trusted. | `backend/tests/test_authentication.py`, `test_token_verifiers.py` |
| 28 Shared vectors | TypeScript and Python agree. | `frontend/src/theory/vectors.parity.test.ts`, `backend/tests/test_vectors_parity.py` |
| 32 Thumbnail mark count | Mini visual marks equal pattern size. | `frontend/src/features/coproducer/PatternThumbnail.test.tsx`, `thumbnailGeometry.property.test.ts` |

The mapping column names the area to look in. The authoritative list, with the requirement links each property validates, is in `design.md` under "Correctness Properties".
