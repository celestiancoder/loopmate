# Implementation Plan: AI Music Co-Producer

## Overview

This plan implements the approved design as vertical slices for one student developer working with AI coding assistance over about 15 to 20 days. The sequence follows the design: studio basics first, then backend and auth, then the AI loop with the Rule_Based_Provider (working by about day 11), then Suggestion_Card and Pattern_Thumbnail (about day 11.5), then decision memory, Gemini, polish, and P1 items last.

Implementation languages: TypeScript (React, Vite, Zustand, Immer, Tone.js, Vitest, fast-check) for the frontend, and Python (FastAPI, SQLAlchemy 2, Alembic, Pydantic v2, pytest, Hypothesis) for the backend.

Conventions used in this plan:

- **P0** tasks are required. **P1** tasks are labelled "(P1)" and every P1 sub-task is optional. P2 items (Requirement 19) are not built.
- **[USER]** marks work the user does personally (prompt wording, model choice, Supabase dashboard settings). The agent must not write these.
- Property tests carry the number of the Correctness Property from the design. Property tests for core correctness are required (not starred): generation in scale (7), determinism (9), snapshot round trip (11), project round trip (19), validator rules (12, 34), ownership isolation (23), rejection-avoidance enforcement (15), tick and time conversion (3), thumbnail mark count (32), and authentication (24).
- Day labels are targets. If day 11 is not reached by day 13, cut work using the design's "Scope risks and cuts" list.
- All Python property tests use at least 100 Hypothesis examples. All fast-check tests use `numRuns` of at least 100.

## Tasks

### Phase 1 (Day 1): Scaffolding, domain math, Supabase setup

- [x] 1. Repository scaffolding and tooling
  - [x] 1.1 Scaffold the frontend (Vite, React, TypeScript)
    - Create `frontend/` with the folder layout from the design (`domain`, `theory`, `store`, `audio`, `api`, `auth`, `features`, `app`)
    - Add dependencies: zustand, immer, tone, @supabase/supabase-js, openapi-typescript, openapi-fetch; dev: vitest, fast-check, @testing-library/react, eslint
    - Configure Vitest, ESLint (include a rule banning `dangerouslySetInnerHTML`), strict TypeScript
    - _Requirements: 14.9, 17.5, 18.13, 24.1_
  - [x] 1.2 Scaffold the backend (FastAPI)
    - Create `backend/app` with `main.py` (app factory, CORS from config, request-id middleware, body size limit with 413, error handlers for the one error envelope), `config.py` (pydantic-settings, env only), `api/v1/health.py`
    - Add pytest, hypothesis, pytest-socket, httpx; configure pytest to fail any real network request and name the test
    - Implement the error envelope (`code`, `message`, `requestId`, `details`) and the 422 handler listing field names
    - _Requirements: 20.1, 20.13, 20.14, 20.17, 20.18, 20.19, 22.6, 18.11_
  - [x] 1.3 Docker Compose with Postgres
    - Add `docker-compose.yml` with `postgres` and `api` services (and optional frontend dev server), a backend Dockerfile, and a healthcheck
    - Document the single command to start the stack
    - _Requirements: 18.15, 20.6, 24.1_
  - [x] 1.4 Create `.env.example`
    - List every variable with a description and no real values: AI_PROVIDER, GEMINI_MODEL, GEMINI_API_KEY, AI_TIMEOUT_SECONDS, PROMPT_VERSION, AI_CACHE_TTL_SECONDS, quota limits (registered and anonymous), DATABASE_URL, pool settings, connection mode, SUPABASE_URL, SUPABASE_ANON_KEY (frontend, as `VITE_` variables), JWT_VERIFY_MODE, SUPABASE_JWT_SECRET, ALLOWED_ORIGINS, MAX_BODY_BYTES, anonymous cleanup age
    - State that the Supabase service-role key is optional, server-only, and left empty
    - Add a startup check that refuses to start if a service-role key is exposed through a `VITE_` variable
    - _Requirements: 24.2, 24.3, 21.22, 21.23, 20.9, 10.5_
  - [x] 1.5 Create `shared/test-vectors/` and loader helpers
    - Create the directory with a short README describing the vector file format (`name`, `input`, `expected`)
    - Add a small loader in the Vitest setup and in the pytest `conftest.py` that reads these JSON files
    - _Requirements: 9.11_
  - [x] 1.6 Add the dependency-rule lint
    - Configure dependency-cruiser (or ESLint `no-restricted-imports`) to enforce the module table in the design (`domain` imports nothing, `theory` imports only `domain`, `audio` reads store selectors only, `api` does not import `store` or `audio`)
    - Add an npm script `lint:deps` that fails on a violation
    - _Requirements: 14.9, 14.10_
  - [x] 1.7 Create placeholder prompt template files (headings and TODO comments only)
    - Create `backend/prompts/v1/system.md`, `recommend.md`, `refine.md`, `params.yaml`, `README.md` and an empty `fewshot/` folder
    - Each file contains only a heading and a `TODO` comment for the user. Do NOT write any prompt wording, parameters or examples
    - _Requirements: 10.12, 22.12_

- [x] 2. Domain math (ticks and snapping)
  - [x] 2.1 Implement `domain/types.ts`, `domain/ticks.ts`, `domain/snap.ts`
    - Define the shared TypeScript types from the design (Note, Track, ProjectDocument, DrumLane, Layer, CandidatePattern and others that are store-only)
    - Implement `PPQ = 480`, `ticksToSeconds`, `secondsToTicks`, `barTicks`, `stepTicks`, and snap functions (`snapDown`, `snapNearest`, `clamp`, `moveNote`, `resizeNote`)
    - _Requirements: 14.2, 14.3, 14.13, 3.2, 3.3, 3.4, 3.5_
  - [x] 2.2 Write property test for tick and time conversion
    - **Property 3: Tick and time conversion is invertible and tempo independent**
    - **Validates: Requirements 14.3, 14.13**
  - [x]* 2.3 Write property test for snapping and clamping
    - **Property 4: Snapping and clamping stay on the grid and inside bounds**
    - **Validates: Requirements 3.2, 3.3, 3.4, 3.5**

- [x] 3. [USER] Supabase project setup
  - [x] 3.1 [USER] Create the Supabase project and enable anonymous sign-ins
    - Create a Supabase project, copy the project URL and publishable (anon) key into a local `.env`, copy the Postgres connection string (direct connection) into `DATABASE_URL`
    - Enable anonymous sign-ins in Authentication settings. Consider raising the per-IP anonymous limit before a live demo
    - This task is done by the user, not the agent
    - _Requirements: 21.15, 21.24, 20.7, 20.8_
  - [x] 3.2 [USER] Check the Supabase JWT signing-key type
    - In the dashboard (Authentication, JWT signing keys), check whether the project uses an asymmetric key (use `JWT_VERIFY_MODE=jwks`) or only the legacy shared secret (use `hs256` with `SUPABASE_JWT_SECRET`, or migrate to an asymmetric key)
    - Record the result in the local `.env`. This task is done by the user, not the agent
    - _Requirements: 21.8, 21.22_

- [x] 4. Checkpoint - Day 1 complete
  - Run the frontend and backend test suites. Ensure all tests pass, ask the user if questions arise.

### Phase 2 (Day 2): Project_Store and project controls

- [x] 5. Project_Store with named actions
  - [x] 5.1 Implement `domain/validation.ts`
    - Pure validators for BPM (integer 40 to 240), Project name (1 to 100), Track name (1 to 50), Velocity (integer 1 to 127), refinement text (1 to 200), Note fields, document structure (1 to 16 Tracks)
    - Return typed errors that name the invalid field
    - _Requirements: 1.4, 1.8, 3.7, 3.8, 4.1, 4.6, 8.8, 14.2, 14.6_
  - [x] 5.2 Implement `store/projectStore.ts` and `store/actions.ts` (Zustand + Immer)
    - Implement the `act` wrapper: Immer `produceWithPatches`, validate the next document, reject on error without changing state, increment `version`, keep `savedVersion` for dirty tracking
    - Export read-only `getState` and named actions only (never `set`): `setBpm, setKey, setScale, setLoopBars, newProject, loadProject, addTrack, renameTrack, deleteTrack, setVolume, setMute, setSolo, addNote, moveNotes, resizeNote, setVelocity, deleteNotes, toggleStep`
    - Enforce the 16-Track limit, unique Track and Note ids, new Project defaults (BPM 120, key C, major, four empty Tracks)
    - _Requirements: 1.1, 1.2, 1.7, 4.1, 4.2, 4.5, 4.8, 14.1, 14.4, 14.5, 14.6, 14.8_
  - [x] 5.3 Implement selectors, `uiStore` and `suggestionsStore` skeleton
    - `selectAudibleTrackIds` (pure mute and solo rules), `selectBpm`, `resolveTargetTrack`
    - `uiStore`: playback position, selection, grid division, selected track, tool (not persisted)
    - `suggestionsStore`: suggestions list, selected id, loading and error state (skeleton only)
    - _Requirements: 5.2, 5.9, 5.10, 14.8_
  - [x]* 5.4 Write property test for input validation
    - **Property 1: Input validation accepts exactly the valid range**
    - **Validates: Requirements 1.4, 1.8, 3.7, 3.8, 4.6, 8.8, 22.8**
  - [x]* 5.5 Write property test for store note validation
    - **Property 2: Store actions reject invalid notes and keep the project unchanged**
    - **Validates: Requirements 14.2, 14.4, 14.6**
  - [x]* 5.6 Write property test for audible track selection
    - **Property 5: Audible track selection follows mute and solo rules**
    - **Validates: Requirements 5.2, 5.9, 5.10**

- [x] 6. Project controls and Track list UI
  - [x] 6.1 Build `features/studio` layout shell and project controls
    - `StudioLayout` with regions for transport, project controls, track list, editor, and co-producer panel (later tasks mount their components in these regions)
    - BPM, Key, Scale, Loop_Region (1 to 8 Bars), Project name controls with inline error messages that show the allowed range and keep the previous value
    - _Requirements: 1.1, 1.2, 1.4, 1.8, 5.6, 15.1_
  - [x] 6.2 Build `features/tracks` Track list
    - Add Track (with limit message at 16), rename (1 to 50), delete with a confirmation naming the Track, cancel keeps the Track
    - Select Track
    - _Requirements: 4.1, 4.2, 4.3, 4.5, 4.6, 4.7, 4.8, 4.9_
  - [x]* 6.3 Write unit tests for the store actions and controls
    - Cover the 16-Track limit, delete confirm and cancel, key and scale change leaving notes unchanged, new Project defaults
    - _Requirements: 1.6, 1.7, 4.2, 4.8, 4.9_

- [ ] 7. Checkpoint - Day 2 complete
  - Run the full test suite. Ensure all tests pass, ask the user if questions arise.

### Phase 3 (Day 3): Audio_Engine spike

- [x] 8. Audio engine, voices and scheduler
  - [x] 8.1 Implement `audio/engine.ts` core
    - `start()` resumes the AudioContext on the first gesture with a 3-second timeout and a visible failure message; `play`, `pause`, `stop`, `getPositionTicks`
    - Set `Tone.getTransport().PPQ = 480`, loop points from Loop_Region, stop sets position to loop start, pause retains position
    - _Requirements: 5.2, 5.3, 5.4, 5.6, 5.11, 16.1_
  - [x] 8.2 Implement `audio/voices.ts`
    - Default Synth_Voice per Track type, four drum voices (kick, snare, closed hat, open hat as a dedicated mono voice), closed-hat choke that releases the open hat within 20 ms
    - _Requirements: 2.6, 2.7, 4.3_
  - [x] 8.3 Implement the pull-per-16th scheduler and window index
    - `audio/scheduler.ts` using `scheduleRepeat` every 120 ticks, reading notes and drum steps from the store (no note copy), pure `hitsInWindow` function with a lazy `WeakMap` index keyed by the Track notes array reference, hits only in `[0, loopTicks)`, empty Project runs silently
    - Add a short spike script or log that prints the window for 3 loops to confirm loop wrapping
    - _Requirements: 5.5, 5.7, 5.12, 5.13, 2.4, 2.5, 14.7, 16.1_
  - [x] 8.4 Build the transport bar and a hard-coded drum loop check
    - Play, pause and stop controls with active states, Space bar toggle when no text field has focus, audio-could-not-start message
    - _Requirements: 5.1, 5.2, 5.11, 15.4_
  - [x]* 8.5 Write property test for scheduling
    - **Property 6: Each hit is scheduled exactly once per loop pass**
    - **Validates: Requirements 2.4, 2.5, 5.5, 5.12**

- [ ] 9. Checkpoint - Day 3 complete
  - Run the full test suite. Ensure all tests pass, ask the user if questions arise.

### Phase 4 (Day 4): Drum grid, playhead, mixer

- [x] 10. Drum sequencer, playhead and mixer
  - [x] 10.1 Implement `audio/mixer.ts` and store subscribers
    - Per-Track `Tone.Channel`, volume 0..1 with a 10 ms ramp, mute, solo, master limiter, `store.subscribe` for BPM (`rampTo` within 100 ms), loop length, mixer changes
    - _Requirements: 1.3, 5.8, 5.9, 5.10, 14.7_
  - [x] 10.2 Implement `audio/clock.ts` and the playhead rAF loop
    - Imperative playhead and step highlight (not React state), subtract output latency, 1-second watchdog that resyncs when the offset exceeds 50 ms for 500 ms
    - _Requirements: 2.3, 16.2, 16.8_
  - [x] 10.3 Build `features/drums/DrumGrid.tsx`
    - 16 steps by 4 lanes (Kick, Snare, Closed_Hi_Hat, Open_Hi_Hat), toggle through `toggleStep`, revert and show an error if the action returns `ok: false`, current step highlight from the rAF loop
    - _Requirements: 2.1, 2.2, 2.3, 2.8_
  - [x] 10.4 Build the mixer strip in the Track list
    - Volume, mute and solo controls per Track
    - _Requirements: 5.8, 5.9, 5.10, 15.1_
  - [x]* 10.5 Write tests for mixer and BPM wiring
    - Mock Tone to assert `rampTo` on BPM change, channel mute on solo, stored volume unchanged on mute
    - _Requirements: 1.3, 5.9, 5.10_

- [ ] 11. Checkpoint - Day 4 complete
  - Run the full test suite. Ensure all tests pass, ask the user if questions arise.

### Phase 5 (Day 5): Piano roll

- [x] 12. Canvas piano roll
  - [x] 12.1 Implement `theory/scales.ts` (`isInScale`) and piano roll rendering
    - Scale interval table (major, natural minor) and `isInScale`
    - `features/pianoroll/render.ts`: three stacked canvases (grid and in-scale shading, notes, overlay with playhead), viewport-only drawing, `devicePixelRatio` capped at 2, beat and Bar grid lines
    - _Requirements: 3.1, 1.5, 6.1, 16.6_
  - [x] 12.2 Implement `hit.ts` and the interaction state machine
    - `idle -> pressing -> dragging -> commit`; draw (velocity 100, snapDown), move (snapNearest, clamp), resize (grid multiples, minimum one division), delete with Delete or Backspace, velocity entry with range rejection; one store action per gesture
    - _Requirements: 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8_
  - [x] 12.3 Add click preview and grid division selector
    - `engine.previewNote(pitch, trackType, maxMs)` (starts within 100 ms, ends on release or 1 second), grid divisions 1/4, 1/8, 1/16 with 1/16 as default
    - _Requirements: 3.9, 3.10_
  - [x] 12.4 Build `PianoRoll.tsx` and the editor switch
    - Show only the selected Track's notes (within 100 ms), show the Drum_Sequencer for a drums Track and the Piano_Roll for others, scroll and playhead overlay
    - _Requirements: 3.1, 4.4, 16.4, 16.6_
  - [x]* 12.5 Write unit tests for piano roll geometry and interactions
    - Coordinate conversion, hit testing (resize handle), gesture-to-action mapping using a recording fake canvas context
    - _Requirements: 3.2, 3.3, 3.5_

- [ ] 13. Checkpoint - Day 5 complete
  - Run the full test suite. Ensure all tests pass, ask the user if questions arise.

### Phase 6 (Day 6): Backend foundation and authentication

- [x] 14. Database, Alembic and JWT verification
  - [x] 14.1 SQLAlchemy models and Alembic migration 0001
    - Models and one Alembic environment (`DATABASE_URL` from env, SSL option, pool settings from config)
    - Revision 0001 creates `projects`, `decision_records`, `ai_request_logs`, `ai_response_cache` in `public`, the unique `(owner_id, lower(name))` index, other indexes, `ENABLE ROW LEVEL SECURITY` on all four tables with no policies, and the guarded `REVOKE` for the Supabase `anon` and `authenticated` roles
    - `owner_id` is a UUID with no foreign key into `auth`
    - _Requirements: 20.5, 20.6, 20.7, 20.8, 20.9, 20.10, 20.11, 22.5_
  - [x] 14.2 Implement the token verifier package
    - `TokenVerifier` Protocol, `supabase_jwks.py` (fixed algorithm list ES256 and RS256, checks signature, exp, `aud == authenticated`, issuer, `sub` as UUID, refresh on unknown `kid`), `supabase_hs256.py` (only when `JWT_VERIFY_MODE=hs256`), `mock.py` (`MockVerifier` with configurable user id, `is_anonymous`, expiry, audience)
    - JWKS unreachable with no cached key raises an `auth_unavailable` error (503)
    - _Requirements: 21.8, 21.9, 21.10, 21.13, 21.14, 18.17_
  - [x] 14.3 Implement `deps.py`, `/me` and the DB-aware `/health`
    - `get_db`, `get_current_user` (replaceable through `dependency_overrides`), `GET /me` returning `{userId, isAnonymous}`, `/health` with `database: up|down` and no auth, 503 `db_unavailable` handling
    - No endpoint creates guest sessions or issues tokens
    - _Requirements: 20.2, 20.3, 20.4, 20.19, 21.9, 21.16_
  - [x] 14.4 Backend test infrastructure on Docker Postgres
    - `conftest.py`: run Alembic migrations against the Compose Postgres once per session, truncate between tests, TestClient fixtures for user A and user B with `MockVerifier`, socket blocking
    - _Requirements: 18.9, 18.10, 18.11, 20.5, 21.14_
  - [x] 14.5 Write authentication tests
    - **Property 24: Authentication accepts only valid tokens and trusts only `sub`**
    - HTTP 401 for missing, malformed, tampered, expired and wrong-audience or wrong-issuer tokens; the user id equals `sub` even when the body, query or headers carry another id
    - **Validates: Requirements 21.8, 21.9, 21.10, 18.18**
  - [x] 14.6 Write the migration and RLS test
    - Migrate an empty database through Alembic only, assert `relrowsecurity` is true for every application table and that no policies exist
    - _Requirements: 20.5, 20.10_

- [x] 15. Frontend authentication
  - [x] 15.1 Build `auth/` (Supabase client, session hook, sign-in screen, guest banner)
    - Email and password sign-up and sign-in with plain-language errors, sign-out, password reset, session restore on reload, "Try as guest" with anonymous sign-in, guest banner, privacy notice link, only the public anon key in the bundle
    - _Requirements: 21.1, 21.2, 21.3, 21.4, 21.5, 21.6, 21.15, 21.17, 21.23, 17.10, 17.11_
  - [x] 15.2 Build `api/client.ts` and the OpenAPI type generation script
    - `openapi-fetch` client that obtains the current token from Supabase on every request (no own token copy), one refresh retry on 401 then redirect to sign-in with the in-memory Project unchanged, an `npm run gen:api` script that fetches `/openapi.json` and writes `api/generated/schema.d.ts`
    - _Requirements: 21.7, 21.11, 12.19, 18.12_
  - [x] 15.3 [USER] Verify a real sign-in to `/me` round trip
    - Run the stack, use "Try as guest" in the browser, and confirm `/me` returns your user id with `isAnonymous` true. Do this before moving on, because auth mistakes are security bugs
    - This task is done by the user, not the agent
    - _Requirements: 21.8, 21.15, 20.3_

- [ ] 16. Checkpoint - Day 6 complete
  - Run the full test suite. Ensure all tests pass, ask the user if questions arise.

### Phase 7 (Day 7): Project persistence

- [x] 17. Project API with ownership and revisions
  - [x] 17.1 Pydantic project schemas and document migration registry
    - `schemas/project.py` mirroring the TypeScript types (camelCase aliases, `extra='forbid'`), unique track and note id validators, `schemas/errors.py`, a migration registry `{n: migrate}` with a fake v0 fixture, `document_invalid` error naming the failing field
    - _Requirements: 20.11, 12.10, 12.11, 12.12, 14.13_
  - [x] 17.2 Implement `db/repos/projects.py`
    - Every function takes `owner_id` and filters by it, optimistic update with `WHERE revision = :expected RETURNING`, 404 versus 409 disambiguation under the same owner, unique-name handling, duplicate naming ("X (copy)", "X (copy 2)"), paging with total
    - _Requirements: 20.12, 20.15, 20.16, 12.5, 12.6, 12.7_
  - [x] 17.3 Implement project routes
    - `GET/POST /projects`, `GET/PUT/PATCH/DELETE /projects/{id}`, `POST /projects/{id}/duplicate`, pagination (default 20, max 100), 404 for foreign projects, 409 `revision_conflict` and `name_conflict`
    - _Requirements: 20.2, 20.12, 20.15, 20.16, 12.3, 12.4, 12.5, 12.6, 12.7, 21.12_
  - [x] 17.4 Write property test for project round trip
    - **Property 19: Project save and load round trip**
    - Generate valid documents with Hypothesis, save and load through the API on Docker Postgres, assert equality of settings, tracks, notes, drum steps and mixer, schema version present, no UI-only fields
    - **Validates: Requirements 12.8, 12.10, 12.13, 14.8, 14.12**
  - [x] 17.5 Write ownership isolation tests for project routes
    - **Property 23: Ownership isolation**
    - User B calling read, update, rename, delete and duplicate on user A's Project gets 404 and nothing changes; B's list never contains A's Projects
    - **Validates: Requirements 18.10, 20.15, 21.12**
  - [x]* 17.6 Write property tests for concurrency, duplication and pagination
    - **Property 20: Optimistic concurrency**
    - **Property 22: Duplicate copies content with a unique name**
    - **Property 27: Errors use one envelope and pagination is consistent**
    - **Validates: Requirements 12.18, 20.12, 12.7, 20.13, 20.14, 20.16**
  - [x]* 17.7 Write API tests for project endpoints and errors
    - Happy paths, 413 for oversized bodies, 422 field names, migration of the fake v0 document, invalid stored document returns 500 without overwriting
    - _Requirements: 18.9, 20.13, 20.18, 12.11, 12.12_
  - [x]* 17.8 Write the OpenAPI-to-TypeScript contract test
    - Regenerate types from `/openapi.json` and fail if the committed `schema.d.ts` differs
    - _Requirements: 18.12_

- [x] 18. Frontend persistence
  - [x] 18.1 Implement `StorageAdapter` and `ApiStorageAdapter`
    - Interface (`list, get, create, save, rename, duplicate, remove`), `ConflictError` on 409, document validation on load, refusal of newer schema versions, regenerate `schema.d.ts`
    - _Requirements: 12.1, 12.13, 12.17, 12.18, 12.19, 14.12_
  - [x] 18.2 Build save status, project list and conflict dialog
    - Save status (saved, unsaved changes, saving, save failed, saving unavailable), project list with open, rename, duplicate, delete with confirmation, conflict dialog (Save as copy or Reload server version), `beforeunload` warning while dirty, load errors shown without loading the Project
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.9, 12.12, 12.18, 15.9, 17.6, 17.11_
  - [x]* 18.3 Write Vitest tests for `ApiStorageAdapter`
    - Mock fetch for success, 409, network failure and auth failure; assert the Project is unchanged on failure
    - _Requirements: 12.2, 12.18, 12.19, 18.13_

- [ ] 19. Checkpoint - Day 7 complete
  - Run the full test suite. Ensure all tests pass, ask the user if questions arise.

### Phase 8 (Day 8): TypeScript music theory and generation

- [x] 20. TypeScript Music_Theory_Library and generation UI
  - [x] 20.1 Implement `theory/prng.ts` (mulberry32) and `theory/chords.ts`
    - Seeded PRNG with `Math.imul` and `>>> 0`, diatonic triad construction by scale degree, pure functions only
    - _Requirements: 6.1, 6.7, 14.10_
  - [x] 20.2 Implement `theory/progression.ts` and `theory/bass.ts`
    - Degree pattern library, one chord per Bar, tiled or truncated to any Bar count (tested to 32), chord blocks at octave 4; bassline following chord roots on beat 1 or root and fifth without chords; `regenerate` with a new seed and a different variant index
    - _Requirements: 6.2, 6.3, 6.4, 6.8, 6.9_
  - [x] 20.3 Add `insertGenerated` and the generation UI
    - `insertGenerated(trackId, notes, mode)` as one named action, replace, add or cancel choice for non-empty Tracks, error message and unchanged Track on failure or zero-length loop, regenerate button
    - _Requirements: 6.2, 6.5, 6.6, 6.9, 6.12_
  - [x] 20.4 Write property test for chord generation
    - **Property 7: Generated chords are diatonic, in scale and cover the loop**
    - Run for all 12 Keys, both Scales, 1 to 32 Bars; check completion within 500 ms for 32 Bars
    - **Validates: Requirements 6.1, 6.2, 6.7**
  - [x]* 20.5 Write property test for bassline generation
    - **Property 8: Bassline follows chord roots, or root and fifth without chords**
    - **Validates: Requirements 6.3, 6.4**
  - [x] 20.6 Write property test for determinism
    - **Property 9: Generators are deterministic and regenerate changes the result**
    - **Validates: Requirements 6.8, 6.9, 18.1**
  - [ ]* 20.7 Write unit tests for theory
    - Scale membership, chord construction examples, generator determinism across 2 consecutive runs
    - _Requirements: 18.1, 18.13_
  - [x] 20.8 Create shared test vectors and the TypeScript parity test
    - Vectors for PRNG sequences (first 20 outputs for several seeds), `isInScale` for all key, scale and pitch combinations, chord construction for all degrees
    - Vitest test loading the vectors
    - **Property 28: TypeScript and Python agree on shared test vectors** (TypeScript side)
    - **Validates: Requirements 9.11**

- [ ] 21. Checkpoint - Day 8 complete
  - Run the full test suite. Ensure all tests pass, ask the user if questions arise.

### Phase 9 (Day 9): Snapshot and Python theory

- [x] 22. Composition_Snapshot
  - [x] 22.1 Implement `domain/snapshot.ts` and `theory/detect.ts`
    - `buildSnapshot(state)` with BPM, key, scale, loop bars, per-Track statistics (null values for empty Tracks, average velocity rounded, notes per Bar to 2 decimals), `chordsPerBar` via chord detection, drum steps expanded across the loop, missing layers, no names or free text
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.10_
  - [x] 22.2 Add snapshot schema validation
    - Structural validator for the snapshot; on failure do not send, show an "invalid snapshot" error, leave the store unchanged
    - _Requirements: 7.7, 7.8, 7.11_
  - [x] 22.3 Write property test for snapshot round trip
    - **Property 11: Snapshot serialization round trip**
    - **Validates: Requirements 7.9**
  - [x]* 22.4 Write property test for snapshot statistics
    - **Property 10: Snapshot statistics are consistent with the Project**
    - Include a check that no Project or Track name appears in the serialized snapshot and that building takes under 200 ms for 8 Tracks and 4 Bars
    - **Validates: Requirements 7.1, 7.2, 7.3, 7.5, 7.6, 7.7, 7.10**

- [ ] 23. Python Music_Theory_Library
  - [x] 23.1 Port `prng.py`, `scales.py`, `chords.py`, `detect.py` to Python
    - Same algorithms as the TypeScript versions (masking with `& 0xFFFFFFFF`), pure functions, no I/O
    - _Requirements: 6.1, 9.11_
  - [x] 23.2 Write the Python parity test
    - **Property 28: TypeScript and Python agree on shared test vectors** (Python side)
    - Load the same vector files; add chord detection example vectors that both languages must satisfy
    - **Validates: Requirements 9.11**
  - [x] 23.3 Write Hypothesis property tests for the Python library
    - Scale membership, chord construction and generator determinism (identical output on 2 consecutive runs), at least one unit test per behavior
    - _Requirements: 18.1, 18.8_

- [ ] 24. Checkpoint - Day 9 complete
  - Run the full test suite. Ensure all tests pass, ask the user if questions arise.

### Phase 10 (Day 10): Server-side AI core with the Rule_Based_Provider

- [x] 25. Validator, providers, orchestrator and recommend route
  - [x] 25.1 Define AI Pydantic schemas
    - `CompositionSnapshot` (server re-validation), `LlmInput`, `Constraints`, `MemoryForLlm`, `LlmOutput`, `LlmSuggestion`, `LlmNote`, `LlmDrumSteps`, `Suggestion`, `AiRecommendRequest`, `AiRecommendResponse` with notices, `FallbackCause`, all exposed in OpenAPI with `title` (1 to 8 words) and `plain_description` (1 to 20 words) documented
    - _Requirements: 7.7, 10.11, 8.15, 22.8_
  - [x] 25.2 Implement `ai/validator.py` (Suggestion_Validator)
    - Reason codes in order: `schema`, `too_many_suggestions`, `layer_mismatch`, `pattern_shape`, `pitch_range`, `velocity_range`, `start_negative`, `duration_not_positive`, `outside_loop`, `scale_fit` (90 percent, bass and melody, scale or sounding chord), `rationale_length`, `title_length`, `plain_description_length`, `forbidden_term` (`(?i)\b(midi|tick)\b`), `rationale_no_reference`, `bad_citation`, `duplicate_pattern`, `blocked_feature`
    - One shared word counter (`len(s.split())`), per-suggestion reasons returned for logging
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.12, 8.3, 8.15, 8.16, 8.19_
  - [x] 25.3 Implement `ai/features.py` and `ai/mapping.py`
    - Pattern features (density, span, register, rhythm) from a Candidate_Pattern with thresholds in one config table; mapping from 16th-step units to ticks (1 step = 120 ticks), server-assigned suggestion ids
    - _Requirements: 11.1, 10.11_
  - [x] 25.4 Implement `theory/patterns.py` and the Rule_Based_Provider
    - Pattern library of drum grooves and bass and chord patterns transposed to the key; each has `title` and `plain_description` templates and a rationale that cites a snapshot value (BPM, key, scale or a track type); scoring with seeded tie-break; 1 to 10 outputs; no network
    - _Requirements: 10.3, 10.13, 8.3, 11.5_
  - [x] 25.5 Implement the provider interface, registry and mock provider
    - `AiProvider` Protocol with `ProviderError(cause)`, registry selected by `AI_PROVIDER`, `MockProvider` with configurable canned responses, errors and timeouts
    - _Requirements: 10.1, 10.9, 10.10, 18.4_
  - [x] 25.6 Implement quota, in-flight guard and AI log repo
    - Per-minute and per-day counts computed from `ai_request_logs` (`counts_toward_quota`), separate anonymous limits (defaults 3 per minute and 20 per day, registered 10 per minute), `Retry-After` seconds, in-memory per-project in-flight guard returning `request_in_progress`, log row writer with the fields in the design
    - _Requirements: 22.1, 22.2, 22.3, 22.5, 17.8, 17.9, 21.18_
  - [x] 25.7 Implement `ai/orchestrator.py`
    - Pipeline: quota, in-flight guard, build `LlmInput` (no names, user ids, emails), provider call, parse, validate, retry once only for unusable output, fall back to the Rule_Based_Provider with the machine-readable cause, truncate to 3, notices (`fallback`, `suggestion_discarded`), log write
    - Route handlers never call providers directly
    - _Requirements: 8.1, 8.2, 9.6, 9.8, 10.1, 10.6, 10.7, 10.9, 17.1, 17.2, 22.5, 22.7_
  - [x] 25.8 Implement `POST /projects/{id}/ai/recommend`
    - Owner-filtered project load first (404), Bearer auth, 429 envelopes, response within 30 seconds in default configuration
    - _Requirements: 20.2, 8.1, 16.10, 17.8, 17.9, 20.15_
  - [x] 25.9 Write validator tests and shared validator vectors
    - **Property 12: Validator accepts exactly the valid Suggestions, on server and client**
    - **Property 34: Title and plain description limits and the forbidden-word rule**
    - One test per rejection rule where the suggestion violates only that rule, plus a valid-suggestion acceptance test, Hypothesis generators for violation of exactly one rule, cases such as "MIDI", "midi", "Tick", "ticket" (accepted) and "tick." (rejected), a 9-word title, an empty description
    - Write validator and word-limit vectors to `shared/test-vectors/` for the TypeScript client check
    - **Validates: Requirements 9.1, 9.2, 9.3, 9.4, 9.5, 9.10, 9.12, 8.15, 8.16, 8.19, 10.13, 18.2**
  - [x]* 25.10 Write property test for the orchestrator contract
    - **Property 13: Orchestrator output contract holds for any provider behavior**
    - Use `MockProvider` for valid, partly invalid, malformed JSON, schema-invalid, network error, 429, timeout, safety block and empty candidates; the real provider is called at most twice
    - **Validates: Requirements 8.2, 8.3, 9.6, 9.8, 10.6, 10.7, 10.9**
  - [x]* 25.11 Write property test for the Rule_Based_Provider
    - **Property 14: Rule-based provider always yields valid Suggestions offline**
    - Block sockets during the test
    - **Validates: Requirements 10.3, 10.13**
  - [x]* 25.12 Write quota tests
    - **Property 25: Quota limits depend on the anonymous flag**
    - **Validates: Requirements 22.1, 22.2, 17.9, 18.19**

- [ ] 26. Checkpoint - Day 10 complete
  - Run the full test suite. Ensure all tests pass, ask the user if questions arise.

### Phase 11 (Day 11): Full demo loop with the Rule_Based_Provider

- [x] 27. Decisions API and co-producer integration
  - [x] 27.1 Implement the decisions API
    - Schemas, repo (owner and project filtered), `GET/POST/DELETE /projects/{id}/decisions`, server-computed features from the pattern, ordering by `createdAt` then `id`, 409 on an existing id, stored within 500 ms
    - _Requirements: 11.1, 11.3, 11.8, 11.9, 11.10, 20.2, 20.15_
  - [x] 27.2 Implement `api/aiClient.ts` and `api/decisionsClient.ts`
    - AbortController cancel, 30-second timeout with retry action, 429 handling that exposes retry seconds and `request_in_progress`, regenerate `schema.d.ts`
    - _Requirements: 8.10, 8.11, 8.13, 17.8, 17.9, 16.10_
  - [x] 27.3 Implement client structural checks and `applyCandidate`
    - Client check of pitch, velocity, start, duration and loop bounds, word-count and forbidden-term rules using the shared vectors, discard with a notice
    - `applyCandidate(suggestion)` as one named action (notes via `insertGenerated` add mode, drums via step logic, creating a Track within the 16-Track limit when none exists), returns `{ok, trackId, trackName}`
    - _Requirements: 9.7, 9.9, 9.10, 8.5, 8.19, 14.4_
  - [x] 27.4 Implement `audio/preview.ts`
    - Separate preview scheduler and voices on the same Transport, reading only `suggestionsStore.previewCandidate`, `startPreview` and `stopPreview`, never calling a store action
    - _Requirements: 8.4, 8.24_
  - [x] 27.5 Build the co-producer panel
    - First-use data disclosure with a confirm control (AI disabled until confirmed, nothing sent if dismissed), "Help me" button, loading indicator with cancel, error with retry, provider label ("Gemini" or "Rule-based"), fallback and discard notices within 1 second, error boundary around the panel only, playback and editing stay responsive, plain-text rendering
    - Lazy-load the panel
    - _Requirements: 8.1, 8.9, 8.10, 8.11, 8.12, 8.14, 10.7, 10.8, 17.3, 17.4, 17.5, 17.7, 15.9_
  - [x] 27.6 Build the accept, reject and decision flow and the decision memory view
    - Accept calls `applyCandidate`, removes the card, selects the target Track and posts a Decision_Record; reject leaves the Project unchanged and posts a record; view of the current Project's records with a "clear all" confirmation showing a count of 0
    - _Requirements: 8.5, 8.6, 11.1, 11.8, 11.9, 9.7_
  - [x] 27.7 Extend ownership isolation tests to decisions and AI routes
    - **Property 23: Ownership isolation** (decisions, AI recommend, feedback when added)
    - User B cannot read, create, clear or request AI for user A's Project, and cannot read A's Decision_Records
    - **Validates: Requirements 18.10, 20.15, 21.12**
  - [x]* 27.8 Write property test for decision records round trip
    - **Property 18: Decision records round trip through the API and clear completely**
    - **Validates: Requirements 11.1, 11.3, 11.9, 11.10**
  - [ ]* 27.9 Write property test for preview and accept
    - **Property 29: Preview never changes the Project, accept inserts exactly the candidate**
    - **Validates: Requirements 8.4, 8.5, 9.7**

- [x] 28. Checkpoint - Day 11 complete: the AI loop works with the Rule_Based_Provider
  - Run the full test suite. Ensure all tests pass, ask the user if questions arise.

### Phase 11.5 (Half day): Suggestion_Card and Pattern_Thumbnail

- [x] 29. Beginner-friendly Suggestion_Card
  - [x] 29.1 Implement `thumbnailGeometry.ts` and `describePattern`
    - Pure geometry: one mark per Note (note patterns) or per distinct active Step (drum patterns), scaling rules from the design, marks inside the thumbnail, `background` for bar lines and inactive cells, text alternative stating layer, count (singular and plural) and Bars
    - _Requirements: 8.20, 8.21, 8.22_
  - [x] 29.2 Build `PatternThumbnail.tsx` (inline SVG)
    - `role="img"`, `aria-label` from `describePattern`, `rect[data-mark]` per mark, colour per layer (drums orange, bass blue, chords purple, melody green), readable without colour alone
    - _Requirements: 8.20, 8.21_
  - [x] 29.3 Build `SuggestionCard.tsx`
    - Title, plain description, rationale, thumbnail, target Track name ("Adds to: {name}" or "New {Layer} track") via `resolveTargetTrack`, citation lines, Play/Audition (one click selects and starts preview), Accept, Reject, Refine buttons, all visible without extra clicks, no raw pitch or tick values in the primary description
    - _Requirements: 8.17, 8.18, 8.23, 8.24, 15.6, 15.11, 10.8_
  - [x] 29.4 Update the accept flow to select the target Track and confirm
    - Select the target Track, scroll the first inserted note into view, `aria-live` confirmation naming the Track ("Click and drag the notes to change them", or "Click any step to turn it on or off" for drums)
    - _Requirements: 8.25_
  - [x] 29.5 Add `features/studio/hintSteps.ts`
    - Four hint steps, each at most 100 characters, one step explaining that coloured blocks are notes, higher blocks are higher sounds and left to right is time
    - _Requirements: 15.2, 15.10_
  - [x] 29.6 Write property test for the thumbnail mark count
    - **Property 32: Thumbnail mark count equals pattern size**
    - **Validates: Requirements 8.20, 8.22**
  - [ ]* 29.7 Write property test for thumbnail bounds and text alternative
    - **Property 33: Thumbnail geometry stays in bounds and the text alternative is accurate**
    - **Validates: Requirements 8.20, 8.21**
  - [ ]* 29.8 Write component tests for the card and accept flow
    - **Property 36: Accepting a Suggestion selects its target Track**
    - Testing Library tests: literal rendering of a title containing `<img src=x onerror=...>`, one `rect[data-mark]` per note, `img` role and label, one click on Play selects and starts preview (engine mocked), Accept selects the target Track and shows the confirmation naming it, hint steps count and length
    - **Validates: Requirements 8.17, 8.21, 8.24, 8.25, 15.2, 15.10**

- [x] 30. Checkpoint - Day 11.5 complete
  - Run the full test suite. Ensure all tests pass, ask the user if questions arise.

### Phase 12 (Day 12): Decision memory enforcement

- [x] 31. Memory summary, rejection avoidance and citations
  - [x] 31.1 Implement `ai/memory.py`
    - SQL summary (counts by layer and outcome, per feature stats via `jsonb_each_text`, last 10 records), `blocked_features` for features rejected at least 2 times, `refined` neutral, owner and project filtered
    - _Requirements: 11.4, 11.6_
  - [x] 31.2 Implement `memory_rules.enforce`
    - Compute each suggestion's features from its own pattern, drop any that intersect blocked features, explicit-request override from a keyword map (for example "busier" maps to `density=high`), `memory_exhausted` notice and try other candidate layers, never break the rule silently
    - _Requirements: 11.6_
  - [x] 31.3 Integrate memory into the orchestrator and Rule_Based_Provider
    - Add the summary, blocked features and `allowed_citation_ids` to `LlmInput` and the cache inputs, scoring (+0.5 per accepted feature, -2.0 per rejected feature, extra -5.0 at 2 or more rejections), structured `cited_decision_ids`
    - _Requirements: 11.4, 11.5, 11.6, 11.7, 22.4_
  - [x] 31.4 Show citations on the card
    - "Influenced by: {outcome} {layer} on {date}" lines built from stored records, not from the model's prose
    - _Requirements: 11.7_
  - [x] 31.5 Write property test for rejection avoidance
    - **Property 15: Rejection avoidance is enforced after generation**
    - Use outputs from `MockProvider` that deliberately contain blocked features and refinement text that does and does not request them
    - **Validates: Requirements 11.6**
  - [x]* 31.6 Write property test for rule-based scoring
    - **Property 16: Repeated rejection lowers the rule-based score**
    - **Validates: Requirements 11.5**
  - [x]* 31.7 Write property test for the memory summary
    - **Property 17: Decision memory summary matches the records**
    - **Validates: Requirements 11.4**

- [x] 32. Checkpoint - Day 12 complete
  - Run the full test suite. Ensure all tests pass, ask the user if questions arise.

### Phase 13 (Day 13): Gemini provider, prompts, cache

- [x] 33. Gemini integration
  - [x] 33.1 [USER] Write the prompt templates and tune parameters in `backend/prompts/v1/`
    - Fill in `system.md`, `recommend.md`, `refine.md`, `params.yaml` (temperature, top_p, max output tokens), optional `fewshot/` examples and `README.md`
    - Use the validator reason codes in the AI_Request_Log to tune the wording. Present refinement text to the model as data, not instructions
    - The user asked the agent to draft the prompt wording; the user reviews and approves it
    - _Requirements: 10.12, 22.9, 22.12_
  - [x] 33.2 [USER] Choose the Gemini model name and set the API key
    - Pick a current Gemini Flash model, set `GEMINI_MODEL` and `GEMINI_API_KEY` in the local `.env`, and re-check free-tier limits and data-use terms on the day
    - This task is done by the user, not the agent
    - _Requirements: 10.5, 17.3_
  - [x] 33.3 Implement `ai/prompts.py`
    - Load versioned template files from `prompts/<PROMPT_VERSION>/`, render with Jinja2 strict mode (variables `input_json`, `schema_hint`, `max_suggestions`, `loop_steps`), read `params.yaml`, expose the prompt version for logs and cache keys
    - _Requirements: 10.12, 22.9_
  - [x] 33.4 Implement `ai/providers/gemini.py`
    - Use the `google-genai` SDK pinned in `requirements.txt`, structured output with the `LlmOutput` schema (confirm the current parameter name in the docs), timeout from config, map errors to `FallbackCause` (`network_error`, `rate_limited`, `timeout`, `schema_invalid`, `safety_block`, `empty_candidates`), key sent only as the credential
    - _Requirements: 10.2, 10.4, 10.5, 10.6, 17.2_
  - [x] 33.5 Implement the Response_Cache and wire it into the orchestrator
    - `cache.py` keyed by a hash of snapshot, memory summary, refinement text and prompt version (plus model), configurable TTL, hit returns without calling a provider and with a `cache_hit` notice, `bypassCache`; apply the retry-within-5-seconds rule and log prompt version, model, latency and token counts
    - _Requirements: 22.4, 22.5, 9.6_
  - [x] 33.6 Implement structured logging with redaction
    - JSON logs with request id, route, status, latency and hashed user id; never log API keys, tokens, database passwords, service-role key or full Project contents
    - _Requirements: 22.6, 10.5_
  - [x]* 33.7 Write tests with the mocked Gemini provider
    - **Property 26: Cache key identifies the request inputs**
    - Assert the LLM input contains only the snapshot, memory summary and refinement text (no names, user ids or emails), and that a real Gemini request fails the test
    - **Validates: Requirements 22.4, 17.1, 17.2, 22.7, 18.11**

- [x] 34. Checkpoint - Day 13 complete
  - Run the full test suite. Ensure all tests pass, ask the user if questions arise.

### Phase 14 (Day 14): Refine, notices, error handling

- [x] 35. Refine flow and resilience
  - [x] 35.1 Implement `POST /projects/{id}/ai/refine`
    - `AiRefineRequest` with instruction 1 to 200 chars (422 otherwise), `forced_layer` from the base Suggestion unless the instruction names another layer, same validation, enforcement, retry, fallback, cache and log; Rule_Based_Provider refine with simple verbs (busier, simpler, higher, lower) or a seeded variation
    - _Requirements: 8.7, 8.8, 22.8, 20.2, 10.3_
  - [x] 35.2 Implement `POST /projects/{id}/ai/feedback`
    - Rating `up` or `down` stored on the owner's log row, 204, 404 for rows not owned
    - _Requirements: 20.2, 20.15_
  - [x] 35.3 Build the refine UI and request-state UX
    - Inline refine field with 1 to 200 validation that keeps the entered text, replace the base card with the result, fallback cause notice, 429 seconds display, `request_in_progress` message
    - _Requirements: 8.7, 8.8, 8.10, 8.11, 10.7, 17.8, 17.9_
  - [x] 35.4 Add error boundaries and unreachable-service messages
    - Boundaries around the co-producer panel and the audio module, "saving unavailable" within 2 seconds when the API is unreachable, sign-in or saving unavailable within 5 seconds when Supabase is paused, privacy notice reachable from sign-in and settings
    - _Requirements: 17.6, 17.7, 17.10, 17.11, 15.5_
  - [x]* 35.5 Write tests for refine and notices
    - API tests for 200-character limit, forced layer, ownership; component tests for refine validation, notices and 429 display
    - _Requirements: 8.7, 8.8, 17.9, 22.8_

- [x] 36. Checkpoint - Day 14 complete
  - Run the full test suite. Ensure all tests pass, ask the user if questions arise.

### Phase 15 (Day 15): Test consolidation

- [ ] 37. Single-command test run and guards
  - [x] 37.1 Add the single test command
    - One documented root command that runs backend pytest (on Docker Postgres), frontend Vitest, `lint:deps`, and the contract test, and reports pass or fail per test
    - _Requirements: 18.7_
  - [x] 37.2 Block network access in Vitest
    - Fail any test that calls fetch to a real Gemini or Supabase host and report which test did
    - _Requirements: 18.6, 18.20_
  - [ ]* 37.3 Fill API test gaps
    - Every endpoint in Requirement 20 (decisions, AI, feedback, health, me), CORS allow list, 413, 422, 429 paths
    - _Requirements: 18.9, 20.2, 20.17, 20.18_
  - [ ]* 37.4 Fill frontend test gaps
    - Project_Store, TypeScript theory, client structural checks, ApiStorageAdapter, hint limits, error boundary behavior
    - _Requirements: 18.3, 18.13, 17.7_
  - [ ]* 37.5 Add bundle size and API latency checks
    - Script that fails when the gzipped production bundle exceeds 1 MB excluding Tone.js; local-Docker timing test for fetching and saving a 5,000-note Project at the 95th percentile under 200 ms
    - _Requirements: 16.7, 16.9_

- [x] 38. Checkpoint - Day 15 complete
  - Run the full test suite with the single command. Ensure all tests pass, ask the user if questions arise.

### Phase 16 (Day 16): Demo, documentation and polish

- [ ] 39. Demo project, README and UX polish
  - [x] 39.1 Create the demo Project and the seed command
    - Bundled demo JSON with a drum Track and a chords Track and no bass Track, `python -m app.seed` storing it for a chosen dev user, an "Open demo" button that copies the bundled demo into the signed-in user's account through `POST /projects`
    - _Requirements: 15.7, 18.15_
  - [x] 39.2 Create the starter Project and the guided hint
    - When no Projects exist, create and open a starter Project and show the 4-step hint, dismissible, not shown again until a new session with no Projects
    - _Requirements: 15.2, 15.3, 15.10_
  - [x] 39.3 Finish single-screen layout and error messaging
    - Fit transport, controls, Track list with mixer, editor and co-producer panel on one screen at 1280 by 720, plain-language errors within 1 second that keep Project data unchanged, supported browsers noted
    - _Requirements: 15.1, 15.5, 15.8, 16.5, 16.11_
  - [x] 39.4 Write `docs/glossary.md`
    - Include every term of the audio glossary in the design (tick, Transport, lookahead scheduling, pitch class, diatonic) and the requirements glossary terms, each with its definition
    - _Requirements: 18.5_
  - [x] 39.5 Write the README
    - Setup steps for Docker Compose, creating and configuring the Supabase project (including enabling anonymous sign-ins and the note that CAPTCHA is P1 and the AI daily cap protects the Gemini quota), the seed command, test commands, Supabase pooler versus direct connection guidance for migrations, free-tier pause and resume note, cold-start note, architecture summary (frontend, Backend_API, Database, Supabase_Auth, AI_Orchestrator, fallback behavior), and a pointer to `.env.example`
    - _Requirements: 24.1, 24.4, 20.9, 21.24, 17.10, 23.2_
  - [ ] 39.6 [USER] Rehearse the demo and record performance
    - Run the 3-minute demo flow with the demo Project, listen to a drum loop plus bass for sync, record a 500-note playback on your laptop to check frame rate and playhead accuracy, and wake the Supabase project before a live demo
    - This task is done by the user, not the agent
    - _Requirements: 15.7, 16.2, 16.3, 5.7_
  - [x] 39.7 Build the app shell and home page (user request)
    - Branded home page shown after sign-in, collapsible sidebar, top navbar with profile menu, studio reachable from home
    - Basic tests only
    - _Requirements: 15.1, 15.2, 15.5_

- [ ] 40. Checkpoint - Day 16 complete (all P0 work done)
  - Run the full test suite. Ensure all tests pass, ask the user if questions arise.

### Phase 17 (Days 17 to 18): P1 items, only after every P0 item works

- [x] 41. (P1) Undo, redo and multi-select
  - [x]* 41.1 (P1) Implement `store/history.ts` and undo and redo UI
    - Push `{name, patches, inverse}` from the action wrapper, keep at least 50 entries, one entry per gesture, generation and accepted Suggestion
    - _Requirements: 3.11, 6.5, 8.9_
  - [x]* 41.2 (P1) Implement multi-select in the piano roll
    - Select several notes, move or delete together as one history entry, preserve relative positions
    - _Requirements: 3.12_
  - [x] 41.3 (P1) Write property test for undo
    - **Property 30: Undo restores the previous Project**
    - **Validates: Requirements 3.11, 3.12, 6.5, 8.9**

- [x] 42. (P1) Ghost_Preview and plain-language glossary tooltip
  - [x]* 42.1 (P1) Implement the `selectGhost` selector and ghost drawing
    - Ghost notes at about 35 percent opacity with a dashed outline in the notes canvas layer (not hit-testable), `step--ghost` class for drum cells, selecting a Suggestion also selects the target Track in `uiStore`, ghost removed on switch, accept, reject or dismiss, never written to the Project_Store
    - _Requirements: 8.26, 8.27, 8.28_
  - [x]* 42.2 (P1) Implement `glossary.json`, `findTerms` and the "What is this?" popover
    - Case-insensitive whole-word matching, popover with Escape to close, button shown only when a term matches
    - _Requirements: 8.29_
  - [x]* 42.3 (P1) Write tests for ghost and glossary
    - **Property 35: Ghost preview never changes the Project_Store**
    - Assert every explanation is at most 25 words, ghost note style via a recording fake canvas context
    - **Validates: Requirements 8.26, 8.27, 8.28, 8.29**

- [x] 43. (P1) Melody generation
  - [x]* 43.1 (P1) Implement `theory/melody.ts`
    - Seeded random walk over scale degrees within the register range (default 60 to 84, user setting 0 to 127), beat 1 chord tone when a chords Track exists
    - _Requirements: 6.10, 6.11_
  - [x]* 43.2 (P1) Add the melody generation and register controls to the generation UI
    - _Requirements: 6.10, 6.5, 6.6_
  - [x]* 43.3 (P1) Write tests for melody
    - At least 90 percent of pitches in scale, all pitches in the register range, beat 1 chord tone
    - _Requirements: 6.10, 6.11_

- [x] 44. (P1) MIDI export
  - [x]* 44.1 (P1) Implement the MIDI export module
    - Format 1 file, one MIDI track per Studio Track, tempo and 4/4 events, drum lanes on channel 10 with General MIDI numbers 36, 38, 42, 46, no file for empty Projects, no partial file on failure
    - _Requirements: 13.1, 13.2, 13.4, 13.5_
  - [x]* 44.2 (P1) Add the export button and messages
    - "Nothing to export" and "export failed" messages, Project unchanged
    - _Requirements: 13.1, 13.4, 13.5_
  - [x]* 44.3 (P1) Write property test for MIDI round trip
    - **Property 31: MIDI export round trip**
    - **Validates: Requirements 13.1, 13.2, 13.3**

- [x] 45. (P1) Autosave and JSON export and import
  - [x]* 45.1 (P1) Implement debounced autosave
    - 30 seconds after the last change, skipped while saving or in conflict
    - _Requirements: 12.14_
  - [x]* 45.2 (P1) Implement JSON export and import
    - Download in the browser, import with schema validation, errors that name the problem and add or change nothing, export offered when the API is unreachable
    - _Requirements: 12.15, 12.16, 17.6_

- [x] 46. (P1) Modified detection and Taste_Profile
  - [x]* 46.1 (P1) Implement modified detection and `PATCH /decisions/{did}`
    - Track inserted note ids (UI only), compute added, removed and average pitch shift on save or after 60 seconds idle, patch the outcome to `modified`
    - _Requirements: 11.2_
  - [x]* 46.2 (P1) Implement the Taste_Profile aggregation
    - Cross-project query with `0.5 ^ (age_days / 14)` weights, used by the orchestrator when a Project has fewer than 5 records
    - _Requirements: 11.11_

- [x] 47. (P1) Evaluation_Harness
  - [x]* 47.1 (P1) Implement `python -m app.eval`
    - Corpus of at least 10 snapshots, real or mock provider, report schema-valid rate, validator pass rate, fallback rate, mean latency
    - _Requirements: 22.10_
  - [x]* 47.2 (P1) Add two-prompt-version comparison
    - Side-by-side metrics for two prompt versions
    - _Requirements: 22.11_

- [ ] 48. (P1) 32-step patterns and voice presets
  - [ ]* 48.1 (P1) Implement the 32-step drum option
    - Two groups of 16 steps, preserve the first 16 steps
    - _Requirements: 2.9_
  - [ ]* 48.2 (P1) Implement selectable Synth_Voice presets per Track
    - Applies to that Track only, from the next Note played
    - _Requirements: 4.10_

- [ ] 49. (P1) OAuth, guest linking and anonymous cleanup
  - [ ]* 49.1 (P1) Add Google or GitHub sign-in
    - Use the provider the user chooses, backend treats the token like any other
    - _Requirements: 21.19_
  - [x]* 49.2 (P1) Add guest-to-account linking
    - Convert an Anonymous_User with email and password, projects and records remain
    - _Requirements: 21.20_
  - [x]* 49.3 (P1) Implement the anonymous cleanup command
    - Delete Projects, Decision_Records and log entries of Anonymous_Users older than the configured age (default 30 days), report counts
    - _Requirements: 21.21_

- [ ] 50. (P1) Playwright smoke test and CI
  - [ ]* 50.1 (P1) Write the Playwright smoke test
    - Open the demo Project, request Suggestions with the mocked provider, accept one, save, reload and find the result
    - _Requirements: 18.14_
  - [ ]* 50.2 (P1) Add the GitHub Actions workflow
    - Lint and all tests on every push and pull request
    - _Requirements: 18.16_

- [ ] 51. (P1) Demo deployment
  - [ ]* 51.1 (P1) Add deployment configuration and documentation
    - Static host for the frontend, container host for the API, CORS for the deployed origin, migration steps against Supabase, RLS check after migration, demo URL placeholder, pause and resume note
    - _Requirements: 23.1, 23.2, 23.3, 23.4, 23.5_

- [ ] 52. Checkpoint - P1 work complete
  - Run the full test suite. Ensure all tests pass, ask the user if questions arise.

### Final documentation

- [x] 53. Project documentation requested by the user
  - [x] 53.1 Write `docs/PROJECT_OVERVIEW.md`
    - Cover product vision, target users, the problem, features, MVP boundaries (what is out of scope), and future direction
    - _Requirements: 19.1, 19.2, 19.3, 19.4, 19.5, 19.6, 19.7, 19.8, 19.9, 19.10_
  - [x] 53.2 Write `docs/ARCHITECTURE_OVERVIEW.md`
    - Concise developer reference: frontend module boundaries and dependency rules, Backend_API layers, data model and RLS, auth flow, AI pipeline and fallback, testing approach and shared vectors
    - _Requirements: 14.9, 24.4_

- [ ] 54. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

### Phase 18 (P2, documented only): Listening history taste hints

Do not start these until the user says so. The feature is described in Requirement 25 and in the design section "Listening history taste hints". Every sub-task is optional.

- [ ] 55. (P2) Listening history taste hints with ListenBrainz
  - [ ]* 55.1 (P2) Add the ListenBrainz client and profile builder
    - `backend/app/listening/client.py` using `httpx` with a fixed host, a descriptive `User-Agent`, 5-second timeout, no cross-host redirects, a response size cap and at most one call per second; `profile.py` that turns the `artists` and `genre-activity` responses into a `ListeningTaste` (top 5 each, trimmed to 60 characters, control characters removed)
    - Verify against the live docs whether the stats endpoints work without a token for a public profile and whether `genre-activity` accepts `range`
    - _Requirements: 25.1, 25.2, 25.3, 25.5_
  - [ ]* 55.2 (P2) Add migration 0002 and repository
    - `listening_profiles` table (RLS on, no policies), `projects.use_listening_history` column (default false), owner-filtered repo functions
    - _Requirements: 25.4, 25.6, 25.13_
  - [ ]* 55.3 (P2) Add the `/me/listening` routes and project setting
    - `PUT`, `GET`, `POST /refresh`, `DELETE`; `useListeningHistory` on project `PATCH`; errors `listening_unavailable` and `not_found`; regenerate `schema.d.ts`
    - _Requirements: 25.1, 25.4, 25.12, 25.13_
  - [ ]* 55.4 (P2) Wire the profile into the orchestrator
    - Add `taste: ListeningTaste | None` to `LlmInput` (**ask the user to approve this schema change first**), include it in the cache key, skip it when the setting is off or the profile is older than 30 days, add the `taste_unavailable` notice, add a placeholder section to the prompt templates that the user fills in (`[USER]`)
    - _Requirements: 25.6, 25.8, 25.9, 25.10, 25.11_
  - [ ]* 55.5 (P2) Build the settings UI and per-Project toggle
    - Connect, refresh, disconnect, display of stored genres and artists, first-use notice before the toggle can be turned on
    - _Requirements: 25.7, 25.12, 25.14_
  - [ ]* 55.6 (P2) Write tests
    - **Property 37: Listening_Profile is bounded, clean and off by default**
    - Fake HTTP transport only, ownership isolation, 429 and timeout fallback, cache key changes with the profile
    - **Validates: Requirements 25.5, 25.6, 25.8, 25.13, 25.15**
  - [ ]* 55.7 (P2) Update the privacy notice and README
    - Describe what is sent, how to turn it off, and how to disconnect
    - _Requirements: 25.7, 25.14_

### Phase 19 (P1, added after the MVP): Publishing, discovery, likes and bookmarks

Built BEFORE Phase 18 (ListenBrainz). The user builds these tasks; the agent points to the files to copy and change, explains errors, and reviews each step. If the user runs out of time, the agent builds the remaining tasks. Each task ends with its tests passing. Suggested plan for 5 days: day 1 tasks 56.1 and 56.2, day 2 tasks 56.3 and 56.4, day 3 tasks 56.5 and 56.6, day 4 tasks 56.7 and 56.8, day 5 task 56.10 plus fixes. Task 56.9 is optional.

- [ ] 56. (P1) Publishing, discovery, likes and bookmarks
  - [ ] 56.1 (P1) Migration 0002 and models
    - `backend/alembic/versions/0002_publishing.py` (copy the style of 0001): `published_songs`, `song_likes`, `song_bookmarks` with the columns, checks, keys, indexes and cascades in the design, RLS enabled with no policies, the guarded `REVOKE`, and a `downgrade()`
    - Matching SQLAlchemy models in `backend/app/db/models.py`
    - Extend `backend/tests/test_migrations_rls.py` so the new tables are covered
    - _Requirements: 26.1, 26.5, 26.6, 26.12, 26.14_
  - [ ] 56.2 (P1) Publish, republish, unpublish and status
    - Schemas in `backend/app/schemas/song.py` (copy the `Model` base from `schemas/project.py`): `PublishRequest`, `PublishedStatus`, `SongSummary`, `SongDetail`
    - Repo `backend/app/db/repos/songs.py`: `publish(session, owner_id, project_id, ...)` reads the stored project through the owner filter (404 otherwise), copies its document and settings, inserts or updates the row; `unpublish`; `get_status`; the 50-song limit (409 `publish_limit`)
    - Routes in `backend/app/api/v1/songs.py`, registered next to the others in `backend/app/main.py` (`app.include_router(...)`): `GET`, `PUT`, `DELETE /projects/{id}/published`; 403 `account_required` for guests (`user.is_anonymous`)
    - Add the new paths to the allow-list test in `tests/test_me_and_deps.py`
    - _Requirements: 26.1, 26.2, 26.3, 26.4, 26.5, 26.6, 26.7, 26.9, 26.18_
  - [ ] 56.3 (P1) Feed and song detail
    - `GET /songs` (newest and popular, paginated, stable order) and `GET /songs/{id}`, with `likedByMe`, `bookmarkedByMe` and `isMine` computed for the caller; never the owner id, project id or project name
    - _Requirements: 26.8, 26.9, 26.10, 26.11_
  - [ ] 56.4 (P1) Likes, bookmarks and copy
    - Idempotent `PUT` and `DELETE` for `/songs/{id}/like` and `/songs/{id}/bookmark` using the primary keys (`INSERT ... ON CONFLICT DO NOTHING`), guests may not like, `GET /me/bookmarks`, `POST /songs/{id}/copy` reusing `projects_repo.create_project` and `copy_name`
    - Add `song_likes` and `song_bookmarks` to the guest cleanup command (`app/cleanup_guests.py`) and its tests
    - _Requirements: 26.7, 26.12, 26.13, 26.14, 26.15_
  - [ ] 56.5 (P1) Backend property and isolation tests
    - **Property 38: Publishing never exposes private data**
    - **Property 39: Like and bookmark counts are exact**
    - **Property 40: Ownership isolation for publishing** (extends Property 23)
    - API tests per endpoint: 401, 403 for guests, 404 foreign or missing, 409 limit, 422 bad bodies, cascade on unpublish and on project delete
    - **Validates: Requirements 26.1 to 26.14, 26.20**
  - [ ] 56.6 (P1) Frontend client and routes
    - Regenerate `frontend/src/api/generated/schema.d.ts` (`npm run gen:api`, see README) and check `npm run test:contract`
    - `frontend/src/api/songsClient.ts` (copy the shape of `decisionsClient.ts`) with tests using a mocked client
    - `useHashRoute`: `#/discover`, `#/song/{id}`, `#/bookmarks`, with tests for `parseView`; a "Discover" link in `app/Sidebar.tsx`
    - _Requirements: 26.8, 26.10, 26.14_
  - [ ] 56.7 (P1) Discover feed and song page
    - `frontend/src/features/discover/`: feed with newest and popular, "Load more", song cards (title, credit, BPM, key, layer chips, like count), song page with description, "Listen" (opens through `importProject` with the discard question), "Copy to my projects", bookmarks page
    - Like and bookmark buttons with an optimistic update and rollback on failure; guest message for like
    - All text rendered as plain text
    - _Requirements: 26.11, 26.12, 26.14, 26.15, 26.16, 26.17_
  - [ ] 56.8 (P1) Publish panel in the studio
    - Status, title, description and credit form, "Publish" or "Update public version", "Unpublish" with confirmation; disabled with an explanation for guests and while the project has no id or has unsaved changes
    - Component tests
    - _Requirements: 26.1, 26.3, 26.5, 26.7, 26.18_
  - [ ]* 56.9 (P1) Rate limits for publishing and likes
    - `social_actions` table (in migration 0003), counts per user per day and minute, HTTP 429 with `Retry-After`
    - _Requirements: 26.19_
  - [ ] 56.10 (P1) Docs
    - README feature list and API section, PROJECT_OVERVIEW and ARCHITECTURE_OVERVIEW (the new public-read rule), privacy notice text (what becomes public when you publish)
    - _Requirements: 26.9, 26.17_

## Notes

- Tasks marked with `*` are optional. All P1 sub-tasks are optional. Optional tests cover properties that are not in the core correctness list.
- Required property tests: Properties 3, 7, 9, 11, 12, 15, 19, 23, 24, 28, 32 and 34. Starred property tests can be skipped for a faster MVP, but run them if time allows.
- [USER] tasks (3.1, 3.2, 15.3, 33.1, 33.2, 39.6) are done by the user personally. The agent creates only the placeholder prompt files in task 1.7.
- Requirement 19 (P2) is not built. The design keeps the seams (named actions, provider interface, `owner_id` ownership rule) so it is not blocked.
- Each task references specific requirements for traceability. Checkpoints ensure incremental validation.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "1.7", "3.1"] },
    { "id": 1, "tasks": ["1.3", "1.4", "1.5", "1.6", "2.1", "3.2"] },
    { "id": 2, "tasks": ["2.2", "2.3", "5.1", "14.1", "14.2"] },
    { "id": 3, "tasks": ["5.2", "5.4", "14.3", "14.4", "17.1"] },
    { "id": 4, "tasks": ["5.3", "5.5", "6.1", "14.5", "14.6", "17.2"] },
    { "id": 5, "tasks": ["5.6", "6.2", "8.1", "12.1", "15.1", "17.3"] },
    { "id": 6, "tasks": ["6.3", "8.2", "12.2", "15.2", "17.4", "17.5", "17.6", "17.7", "20.1"] },
    { "id": 7, "tasks": ["8.3", "15.3", "17.8", "18.1", "20.2", "22.1"] },
    { "id": 8, "tasks": ["8.4", "8.5", "10.1", "18.3", "20.4", "20.5", "20.6", "20.7", "20.8", "22.2"] },
    { "id": 9, "tasks": ["10.2", "10.4", "10.5", "18.2", "22.3", "22.4", "23.1"] },
    { "id": 10, "tasks": ["10.3", "12.3", "23.2", "23.3", "25.1"] },
    { "id": 11, "tasks": ["12.4", "25.2", "25.3", "25.5", "25.6"] },
    { "id": 12, "tasks": ["12.5", "20.3", "25.4", "25.9", "27.1"] },
    { "id": 13, "tasks": ["25.7", "25.11", "27.3", "27.8", "31.1", "33.2", "33.3"] },
    { "id": 14, "tasks": ["25.8", "25.10", "27.4", "29.1", "31.2", "33.1", "33.4"] },
    { "id": 15, "tasks": ["25.12", "27.2", "27.7", "27.9", "29.2", "29.5", "29.6", "29.7", "31.3"] },
    { "id": 16, "tasks": ["27.5", "31.5", "31.6", "31.7", "33.5"] },
    { "id": 17, "tasks": ["27.6", "33.6", "33.7", "35.1"] },
    { "id": 18, "tasks": ["29.3", "35.2"] },
    { "id": 19, "tasks": ["29.4", "31.4", "37.3", "39.1"] },
    { "id": 20, "tasks": ["29.8", "35.3", "37.2", "37.4", "39.2", "39.4"] },
    { "id": 21, "tasks": ["35.4", "35.5", "37.1", "37.5"] },
    { "id": 22, "tasks": ["39.3", "39.5"] },
    { "id": 23, "tasks": ["39.6"] },
    { "id": 24, "tasks": ["41.1", "42.2", "43.1", "44.1", "46.1", "47.1", "48.2", "49.1", "49.3", "50.2"] },
    { "id": 25, "tasks": ["41.2", "43.2", "43.3", "44.2", "44.3", "45.1", "46.2", "47.2", "49.2", "51.1"] },
    { "id": 26, "tasks": ["41.3", "42.1", "45.2"] },
    { "id": 27, "tasks": ["42.3", "48.1", "50.1"] },
    { "id": 28, "tasks": ["53.1", "53.2"] }
  ]
}
```
