# Design Document: AI Music Co-Producer

## Overview

This document turns the approved requirements into a buildable design for one developer working 15 to 20 days with AI coding help. It explains each decision in plain words and marks what is essential for the MVP and what is only a future direction.

### How to read this document

- **MVP** means "needed for the demo" (requirements marked P0). **P1** means "only after every P0 item works". **Future** means "documented so we do not block it, not built".
- Audio words are explained where they first appear. A short list:
  - **Tick**: the smallest time unit in our data. We use 480 ticks per quarter note (a beat). A 16th note is 120 ticks. A bar of 4/4 is 1920 ticks. Ticks do not change when the tempo changes, which is why we store ticks and never seconds.
  - **Transport**: the Tone.js master clock. Everything that makes sound is scheduled on it, so everything stays in sync.
  - **Lookahead scheduling**: browsers cannot fire sounds exactly on time from timers. Instead we tell the audio hardware clock "play this at time X" a short moment before X. The hardware then plays it precisely.
  - **Pitch class**: a note name ignoring the octave (C, C#, ... B), numbered 0 to 11.
  - **Diatonic**: using only notes that belong to the chosen key and scale.

### Honest assessment: ambition versus 15 to 20 days

The requirements are large. A realistic reading:

| Area | Rough size for one student with AI help | Risk |
|---|---|---|
| Audio engine + transport + playhead | 2 to 3 days | High. Timing bugs are subtle and hard to see. |
| Piano roll on canvas + drum grid | 3 to 4 days | High. Interaction code (drag, resize, snap) has many edge cases. |
| Store, actions, project controls, tracks, mixer | 1.5 days | Low |
| Music theory TS + Python + shared vectors | 2 days | Medium |
| FastAPI, DB, Alembic, Supabase auth, ownership | 3 days | Medium. Auth and RLS mistakes are security bugs. |
| AI orchestrator, validator, rule-based provider, Gemini, memory | 3 to 4 days | Medium to high |
| Suggestion_Card, Pattern_Thumbnail, accept flow (P0); Ghost_Preview and glossary (P1) | 0.5 day (P0), plus 0.5 day (P1) | Low to medium |
| Tests, Docker, README, polish | 2 to 3 days | Medium. Always grows. |

That sums to about 17.5 to 22.5 days of focused work. It fits only if you protect a **vertical slice first** (one thing working end to end before breadth) and accept the cuts listed in "Scope risks and cuts". The single biggest scheduling risk is building all of the piano roll polish before the AI loop exists. The AI loop (snapshot, recommend, validate, preview, accept, remember) is the product, so it must work by about day 11 even with an ugly UI.

### Requirement tensions found while designing

These small conflicts exist in the requirements. The design resolves each as follows, and they are repeated in "Items you must decide".

| # | Tension | Resolution in this design |
|---|---|---|
| 1 | Req 7.10 forbids Track names in the snapshot, but Req 8.3 lets a rationale cite "the name of an existing Track". | The snapshot carries track type and index only. Rationales cite BPM, key, scale or a track type ("your chords track"). |
| 2 | Req 8.2 returns 1 to 3 Suggestions, Req 10.3 lets the Rule_Based_Provider return up to 10. | The orchestrator validates, then truncates to the best 3 before responding. |
| 3 | Req 3.11 makes undo P1, but Req 9.7 wants accept to be one undoable action. | Every change goes through a named-action wrapper from day one, so one accept equals one action. The undo and redo UI is P1. |
| 4 | Loop_Region is 1 to 8 bars (Req 5.6), but generation must finish for 32 bars (Req 6.2). | The UI limits 1 to 8. The generators are written for any bar count and tested at 32. |
| 5 | Req 15.7 wants a server-stored demo Project, Req 18.15 wants a seed command. | A seed command stores the demo for a chosen dev user. The "Open demo" button copies the bundled demo JSON into the signed-in user's account through POST /projects. |
| 6 | Req 14.1 puts Decision_Records in the Project_Store, Req 14.12 saves them through separate endpoints. | The store holds a read-only mirror (`decisions` slice) fetched from the API. They are not part of the Project document. |
| 7 | Req 7.5 lists drum step indices "to the last step of the Loop_Region". | The pattern repeats each bar, so the snapshot expands it across the loop (step 0 to 16 x bars - 1). |

## Architecture

### High-level architecture

Rules that shape everything: playback never waits on the network, the browser never sees the Gemini key, and the server is the authority on what counts as a valid Suggestion.

```mermaid
flowchart LR
  subgraph Browser["Browser: Studio (React + TypeScript + Vite)"]
    UI["UI features<br/>drum grid, piano roll, tracks, co-producer panel"]
    PS["Project_Store<br/>(Zustand, named actions)"]
    AE["Audio_Engine<br/>(Tone.js, MVP)"]
    MT["Music_Theory_Library TS<br/>(pure, MVP)"]
    SA["ApiStorageAdapter + aiClient<br/>(generated OpenAPI types)"]
    SB["Supabase JS<br/>(auth only)"]
    UI --> PS
    UI --> AE
    UI --> MT
    AE -->|reads notes| PS
    UI --> SA
    SA --> SB
  end

  subgraph Backend["Backend_API (FastAPI, one process, MVP)"]
    AUTH["JWT verifier<br/>(JWKS, mockable)"]
    RT["Routes /api/v1<br/>projects, decisions, ai, me, health"]
    RL["Rate limiter + in-flight guard"]
    ORCH["AI_Orchestrator"]
    GP["Gemini_Provider"]
    RP["Rule_Based_Provider"]
    VAL["Suggestion_Validator"]
    PMT["Python Music_Theory_Library"]
    CACHE["Response_Cache"]
    LOG["AI_Request_Log"]
    MEM["Decision memory summary"]
    RT --> AUTH
    RT --> RL
    RT --> ORCH
    ORCH --> CACHE
    ORCH --> MEM
    ORCH --> GP
    ORCH --> RP
    ORCH --> VAL
    VAL --> PMT
    RP --> PMT
    ORCH --> LOG
  end

  subgraph Supa["Supabase (hosted)"]
    SAUTH["Supabase Auth"]
    PG[("Postgres<br/>public schema, RLS on")]
  end

  GEM["Gemini API"]

  SB -->|sign in, sign up, guest| SAUTH
  SA -->|"Bearer access token"| RT
  AUTH -.->|"fetch public keys (JWKS)"| SAUTH
  RT --> PG
  CACHE --> PG
  LOG --> PG
  MEM --> PG
  GP -->|"server-side API key"| GEM

  subgraph Future["Future only (not built)"]
    Q["Job queue / worker"]
    TP["Taste_Profile learning"]
    OA["Other providers"]
  end
  ORCH -.-> Q
  ORCH -.-> OA
  MEM -.-> TP
```

### MVP versus future components

| Component | Status | Note |
|---|---|---|
| React studio, Project_Store, Audio_Engine, TS Music_Theory_Library | MVP | |
| FastAPI, JWT verifier, project and decision routes | MVP | |
| AI_Orchestrator, Gemini_Provider, Rule_Based_Provider, Suggestion_Validator | MVP | |
| Response_Cache, AI_Request_Log, DB-backed quota counts | MVP | Plain Postgres tables. No Redis. |
| Undo/redo, multi-select, autosave, melody generation, MIDI export | P1 | The store wrapper makes undo cheap. |
| Evaluation_Harness, Taste_Profile, Playwright, CI, deployment | P1 | |
| OAuth, guest-to-account linking, anonymous cleanup | P1 | |
| Job queue, other LLM providers, multiple clips, collaboration, sample audio | Future | Seams exist only as interfaces. We do not build them. |

### Request lifecycle in one paragraph

The user signs in with Supabase in the browser. The browser keeps the Supabase session and attaches the current access token to each API call. FastAPI verifies the token, reads the user id from `sub`, and every database query filters by `owner_id`. The browser edits a Project in memory and saves it with an expected revision. For AI help, the browser sends a Composition_Snapshot. The server adds decision memory from the database, asks Gemini (or the rule-based provider), validates, caches, logs and returns up to 3 Suggestions.

### Key design decisions and rationale

| Decision | Why | Cost |
|---|---|---|
| Tick-based data model (480 per beat), never seconds | Tempo changes need no data change. MIDI export maps one to one. | Convert ticks to seconds at the audio boundary only. |
| One shared Transport, notes read from the store when scheduled | Satisfies Req 5.7 and 5.12. No sync bugs between "audio copy" and "UI copy". | The scheduler must be efficient (see Audio design). |
| Synchronous SQLAlchemy 2 + psycopg 3 in FastAPI | Simpler to write, debug and test than async for a first backend. FastAPI runs sync routes in a thread pool. | Lower peak concurrency. Irrelevant for a demo. |
| JWKS verification as the default | Supabase recommends public-key verification and discourages local HS256 verification. See "Auth design". | Requires the project to use an asymmetric signing key, otherwise use the HS256 fallback. |
| LLM output uses 16th-step units, server converts to ticks | LLMs are poor at arithmetic with 480 PPQ. Fewer invalid outputs. | One mapping function, tested. |
| The validator and memory enforcement run after the LLM | Never trust a prompt to enforce a rule. | Some LLM outputs are discarded. That is intended. |
| Wire types generated from OpenAPI (openapi-typescript) | One source of truth for request and response shapes. | A generation step in the dev loop. |
| In-process pieces (cache, quotas) backed by Postgres tables | No Redis, no queue (Req scope control #5). | Slightly slower than memory. Acceptable at demo scale. |

## Components and Interfaces

### Repository layout

```
repo/
  frontend/                 # React + Vite
  backend/                  # FastAPI
  shared/test-vectors/      # JSON vectors used by BOTH test suites
  docker-compose.yml        # api + postgres (+ frontend dev server optional)
  .env.example
  docs/                     # glossary of audio terms (Req 18.5), later docs
```

### Frontend folder layout and module boundaries

```
frontend/src/
  domain/        # pure types + math: types.ts, ticks.ts, snap.ts, validation.ts, snapshot.ts
  theory/        # Music_Theory_Library: prng.ts, scales.ts, chords.ts, progression.ts, bass.ts, melody.ts(P1), detect.ts
  store/         # projectStore.ts (Zustand), actions.ts, history.ts(P1), selectors.ts, uiStore.ts, suggestionsStore.ts
  audio/         # engine.ts, scheduler.ts, voices.ts, mixer.ts, preview.ts, clock.ts
  api/           # generated/schema.d.ts, client.ts, storageAdapter.ts, aiClient.ts, decisionsClient.ts
  auth/          # supabaseClient.ts, useSession.ts, SignIn.tsx, GuestBanner.tsx
  features/
    studio/      # layout, transport bar, project controls, hint
    drums/       # DrumGrid.tsx
    pianoroll/   # PianoRoll.tsx, render.ts, hit.ts, interactions.ts
    tracks/      # TrackList, mixer strip
    coproducer/  # panel, SuggestionCard.tsx, PatternThumbnail.tsx, thumbnailGeometry.ts, glossary.ts + glossary.json (P1), disclosure, decision memory view
    projects/    # project list, save status, conflict dialog
  app/           # App.tsx, providers, routes
```

**Dependency rules** (enforced with an ESLint `no-restricted-imports` rule or `dependency-cruiser`, a tool that fails the build on forbidden imports):

```mermaid
flowchart TD
  domain --> theory
  domain --> store
  theory --> store
  domain --> audio
  store -.->|"read-only selectors"| audio
  domain --> api
  store --> features
  audio --> features
  api --> features
  theory --> features
  auth --> api
```

| Module | May import | Must not import |
|---|---|---|
| `domain` | nothing in the app | everything else |
| `theory` | `domain` types only | React, Tone.js, `fetch`, Supabase, `store`, `audio`, `api` (Req 14.10) |
| `store` | `domain`, `theory` | React components, `audio`, `api` |
| `audio` | `domain`, store selectors (read-only) | store actions, React, `api` |
| `api` | `domain`, `auth` (token only) | `store`, `audio`, React |
| `features` | all of the above | other features' internals |

The Audio_Engine can read the store but cannot change it, and it owns no note list. A small derived lookup cache (see the scheduler) is allowed because it is rebuilt from the store and never edited.

### Public interfaces of the frontend modules (Req 14.9)

```ts
// domain/ticks.ts (pure)
export const PPQ = 480;
export const ticksToSeconds: (ticks: number, bpm: number) => number; // ticks/PPQ * 60/bpm
export const secondsToTicks: (sec: number, bpm: number) => number;   // Math.round(sec*bpm/60*PPQ)
export const barTicks = 4 * PPQ;           // 1920
export const stepTicks = PPQ / 4;          // 120 (one 16th note)

// theory (pure, seeded)
generateProgression(p: {key; scale; bars; seed}): NoteDraft[]
generateBassline(p: {key; scale; bars; seed; chords?: NoteDraft[]}): NoteDraft[]
generateMelody(p: {...; register: [number, number]}): NoteDraft[]   // P1
isInScale(pitch: number, key: PitchClass, scale: ScaleId): boolean
detectChordsPerBar(notes: Note[], bars: number, key, scale): ChordName[][]

// store (all writes are named actions; see Data Models)
useProjectStore: state + actions
selectAudibleTrackIds(state): string[]    // pure; mute and solo rules

// audio
interface AudioEngine {
  start(): Promise<void>;                 // resume AudioContext on first gesture, 3 s timeout (Req 5.11)
  play(): void; pause(): void; stop(): void;
  getPositionTicks(): number;             // used by the playhead
  previewNote(pitch: number, trackType: TrackType, maxMs: number): void;
  startPreview(c: CandidatePattern): void; stopPreview(): void;  // never touches the store
}

// api
interface StorageAdapter {
  list(page: number, pageSize: number): Promise<Page<ProjectSummary>>;
  get(id: string): Promise<StoredProject>;
  create(name: string, doc: ProjectDocument): Promise<StoredProject>;
  save(id: string, doc: ProjectDocument, expectedRevision: number): Promise<StoredProject>; // 409 -> ConflictError
  rename(id: string, name: string, expectedRevision: number): Promise<StoredProject>;
  duplicate(id: string): Promise<StoredProject>;
  remove(id: string): Promise<void>;
}
```

### Backend folder layout and module boundaries

```
backend/
  app/
    main.py              # app factory, CORS, size limit, request-id middleware, error handlers
    config.py            # pydantic-settings, reads env only
    deps.py              # get_db, get_current_user, get_orchestrator
    auth/                # verifier.py (Protocol), supabase_jwks.py, supabase_hs256.py, mock.py
    api/v1/              # health.py, me.py, projects.py, decisions.py, ai.py
    schemas/             # project.py, decision.py, ai.py, errors.py   (Pydantic v2, camelCase aliases)
    db/                  # models.py (SQLAlchemy 2), session.py, repos/ (projects.py, decisions.py, ai_logs.py, cache.py)
    theory/              # prng.py, scales.py, chords.py, detect.py, patterns.py (rule-based pattern library)
    ai/
      orchestrator.py    # the pipeline
      providers/         # base.py (Protocol), gemini.py, rule_based.py, mock.py, registry.py
      validator.py       # Suggestion_Validator
      features.py        # pattern feature extraction
      memory.py          # summary + blocked-feature computation + enforcement
      prompts.py         # loads versioned template files, renders them
      cache.py, quota.py, mapping.py (LLM steps -> ticks)
  prompts/v1/            # YOU own these files (see "What you will own")
  migrations/            # Alembic
  tests/
```

| Module | Rule |
|---|---|
| `api/v1/*` | Thin. Parse, call a service or repo, return. No LLM calls (Req 10.1). Never read a user id from a body. |
| `db/repos/*` | Every function takes `owner_id` and filters by it. There is no query without it (Req 20.15). |
| `ai/orchestrator.py` | The only caller of providers. Route handlers call the orchestrator only. |
| `ai/providers/*` | Implement `AiProvider.generate(input) -> list[RawSuggestion]`. Know nothing about HTTP routes or the database. |
| `ai/validator.py`, `theory/*` | Pure Python, no I/O, easy to test with Hypothesis. |

```python
class AiProvider(Protocol):
    name: str                                   # "gemini" | "rule_based" | "mock"
    def generate(self, inp: LlmInput, *, timeout_s: float) -> ProviderResult: ...
    # raises ProviderError(cause: FallbackCause) for the machine-readable causes
```

`FallbackCause = network_error | rate_limited | timeout | schema_invalid | safety_block | empty_candidates`. Providers are registered by name in `registry.py` from `AI_PROVIDER` (Req 10.10).

## Data Models

### What is persisted and what is UI-only

| Data | Where it lives | Persisted? |
|---|---|---|
| Name, BPM, key, scale, loop bars, tracks, notes, drum patterns, mixer (volume, mute, solo), schema version | Project_Store, then `projects.document` JSONB | Yes |
| Decision_Records | `decision_records` table, mirrored read-only in the store | Yes, separately |
| Playhead and playback position, selection, zoom, scroll, grid division, selected track, tool | `uiStore` | No (Req 14.8) |
| Suggestions list, selected suggestion (drives preview and Ghost_Preview), loading and error state | `suggestionsStore` | No |
| Undo history (P1) | `history.ts` | No |
| Dirty flag, save status, last known revision | `projectStore.meta` (outside the document) | No |
| AI disclosure confirmation | `localStorage` per user id | Yes, browser only |
| Access token | Supabase client storage | Managed by Supabase |

Mute and solo are stored in the Project (they are Mixer_Controls, Req 12.8). Playback position is not.

### TypeScript interfaces (frontend)

Wire types (requests, responses, project document) are **generated** from the backend OpenAPI file, so the shapes below are what the generator should produce. Hand-write only the store-only types.

```ts
export const PPQ = 480;
export type PitchClass = 0|1|2|3|4|5|6|7|8|9|10|11;       // 0=C ... 11=B
export type ScaleId = 'major' | 'natural_minor';           // add rows to a table to add scales
export type Layer = 'drums' | 'bass' | 'chords' | 'melody';
export type TrackType = Layer | 'lead';
export type DrumLane = 'kick' | 'snare' | 'closed_hat' | 'open_hat';

export interface Note {
  id: string;            // uuid, unique in the project
  pitch: number;         // integer 0..127
  startTick: number;     // integer >= 0
  durationTick: number;  // integer >= 1
  velocity: number;      // integer 1..127
}
export type NoteDraft = Omit<Note, 'id'>;

export interface DrumPattern {
  stepCount: 16 | 32;                                // 32 is P1
  steps: Record<DrumLane, boolean[]>;                // each length === stepCount; repeats every stepCount steps
}

export interface MixerSettings { volume: number; /* 0..1 */ mute: boolean; solo: boolean; }

export interface Track {
  id: string;
  name: string;              // 1..50 chars
  type: TrackType;
  voicePreset: string;       // default per type; selectable is P1
  mixer: MixerSettings;
  notes: Note[];             // empty for drums
  drumPattern?: DrumPattern; // only when type === 'drums'
}

export interface LoopRegion { bars: number; /* 1..8 */ enabled: boolean; }

export interface ProjectSettings { bpm: number; /* 40..240 */ key: PitchClass; scale: ScaleId; loop: LoopRegion; }

export interface ProjectDocument {
  schemaVersion: number;    // current = 1
  settings: ProjectSettings;
  tracks: Track[];          // 1..16
}
// The name is NOT in the document. It is a database column (unique per owner).
export interface StoredProject { id: string; name: string; revision: number; createdAt: string; updatedAt: string; document: ProjectDocument; }

export interface CompositionSnapshot {
  snapshotVersion: 1;
  bpm: number; key: PitchClass; scale: ScaleId; loopBars: number;
  tracks: Array<{ type: TrackType; noteCount: number; lowestPitch: number|null; highestPitch: number|null;
                  avgVelocity: number|null; notesPerBar: number; }>;   // NO names or free text (Req 7.10)
  chordsPerBar: string[][];                               // [] for bars with no detected chord
  drumSteps: Record<DrumLane, number[]>;                  // active step indices expanded across the loop
  missingLayers: Layer[];
}

export type CandidatePattern =
  | { kind: 'notes'; notes: NoteDraft[] }                                   // ticks, inside the loop
  | { kind: 'drums'; stepCount: 16 | 32; steps: Record<DrumLane, number[]> }; // active step indices

export interface Suggestion {
  id: string; layer: Layer;
  title: string;                                          // 1..8 words, plain text, no "MIDI" or "tick" (Req 8.15, 8.19)
  plainDescription: string;                               // 1..20 words, plain text, no "MIDI" or "tick"
  rationale: string;                                      // 1..60 words, plain text
  citedDecisionIds: string[]; pattern: CandidatePattern;
  provider: 'gemini' | 'rule_based';
}
// Example (wire JSON):
// { "id": "5b1c...", "layer": "bass",
//   "title": "Bass that follows your chords",
//   "plainDescription": "A low line that plays the root note of each chord, one per bar.",
//   "rationale": "Your chords track has four chords at 120 BPM in C major but no bass, so roots will anchor it.",
//   "citedDecisionIds": [], "pattern": { "kind": "notes", "notes": [ ... ] }, "provider": "rule_based" }

export type Outcome = 'accepted' | 'rejected' | 'refined' | 'modified';
export interface PatternFeatures { density: 'low'|'medium'|'high'; span: 'none'|'narrow'|'medium'|'wide';
  register: 'none'|'low'|'mid'|'high'; rhythm: 'sustained'|'straight'|'syncopated'|'four_on_floor'; }

export interface DecisionRecord {
  id: string; projectId: string; suggestionId: string; layer: Layer; outcome: Outcome;
  provider: string; features: PatternFeatures; editSummary: EditSummary | null; createdAt: string;
}
export interface EditSummary { notesAdded: number; notesRemoved: number; avgPitchShift: number; }   // P1

export interface DecisionMemorySummary {
  countsByLayer: Record<Layer, Record<Outcome, number>>;
  featureStats: Record<Layer, Record<string, Record<Outcome, number>>>;  // key "density=high"
  blockedFeatures: Record<Layer, string[]>;                              // >= 2 rejections
  recent: Array<{ id: string; layer: Layer; outcome: Outcome; features: PatternFeatures; createdAt: string }>; // max 10
}

export interface AiRecommendRequest { snapshot: CompositionSnapshot; bypassCache?: boolean; }
export interface AiRefineRequest { snapshot: CompositionSnapshot; baseSuggestion: Suggestion; instruction: string; /* 1..200 */ }
export interface AiRecommendResponse {
  requestId: string; provider: 'gemini'|'rule_based'; model: string|null; promptVersion: string|null;
  targetLayer: Layer; suggestions: Suggestion[];           // 1..3
  notices: Array<{ code: 'fallback'|'suggestion_discarded'|'cache_hit'|'memory_exhausted'; cause?: FallbackCause; message: string }>;
}
export interface ApiError { error: { code: string; message: string; requestId: string; details?: Array<{ field: string; message: string }>; retryAfterSeconds?: number } }
```

### Store design and named actions

Choice: **Zustand + Immer**.

| Option | Pros | Cons |
|---|---|---|
| Zustand + Immer (recommended) | Tiny, no boilerplate, selectors avoid re-renders, `subscribe` works outside React (the audio engine needs this), Immer gives patches for undo | Rules about "only through named actions" are by convention plus tooling |
| Redux Toolkit | Strong action log, devtools, middleware | More boilerplate, slower to write solo |
| React Context + useReducer | No dependency | Re-renders everything, no outside-React subscribe |

How Req 14.4 and 14.5 are met: the store module exports a read-only `getState` and the action functions. It never exports `set`. Every action runs through one wrapper:

```ts
// store/actions.ts (pseudocode)
function act<A extends unknown[]>(name: ActionName, fn: (draft: ProjectDraft, ...a: A) => void) {
  return (...args: A): Result => {
    const [next, patches, inverse] = produceWithPatches(state.doc, d => fn(d, ...args)); // Immer
    const err = validateDocument(next);             // note ranges, track count, names (domain/validation.ts)
    if (err) return { ok: false, error: err };      // state untouched (Req 14.6)
    set({ doc: next, version: state.version + 1 });
    history.push({ name, patches, inverse });       // P1 reads this; P0 can keep it empty
    return { ok: true };
  };
}
```

Immer auto-freezes state, so any direct mutation outside an action throws an error. That gives Req 14.5 for free.

Named actions (P0): `setBpm, setKey, setScale, setLoopBars, newProject/loadProject (not undoable), addTrack, renameTrack, deleteTrack, setVoicePreset(P1), setVolume, setMute, setSolo, addNote, moveNotes, resizeNote, setVelocity, deleteNotes, toggleStep, insertGenerated(trackId, notes, mode: replace|add), applyCandidate(suggestion)`. `applyCandidate` is implemented by calling `insertGenerated` or `toggleStep` logic inside one wrapper call, so one accept is one history entry (Req 9.7).

Dirty tracking: the store counts `version` (increments on each action) and keeps `savedVersion`. `dirty = version !== savedVersion`. No deep comparison is needed. On save success set `savedVersion` to the version that was sent. The `beforeunload` handler checks `dirty` (Req 12.9).

### Pydantic models (backend)

The Pydantic models mirror the TypeScript wire types. Use `ConfigDict(alias_generator=to_camel, populate_by_name=True, extra='forbid')` so JSON is camelCase and unknown fields are rejected.

```python
class Note(Model):         id: UUID; pitch: conint(ge=0, le=127); start_tick: conint(ge=0)
                           duration_tick: conint(ge=1); velocity: conint(ge=1, le=127)
class DrumPattern(Model):  step_count: Literal[16, 32]; steps: dict[DrumLane, list[bool]]   # validator: lengths == step_count
class Mixer(Model):        volume: confloat(ge=0, le=1); mute: bool; solo: bool
class Track(Model):        id: str; name: constr(min_length=1, max_length=50); type: TrackType
                           voice_preset: str; mixer: Mixer; notes: list[Note] = []; drum_pattern: DrumPattern | None
class ProjectSettings(Model): bpm: conint(ge=40, le=240); key: conint(ge=0, le=11); scale: ScaleId; loop: LoopRegion
class ProjectDocument(Model): schema_version: int; settings: ProjectSettings; tracks: conlist(Track, min_length=1, max_length=16)
                           # validators: unique track ids, unique note ids, note end <= loop end is NOT enforced on save
class ProjectCreate(Model): name: constr(min_length=1, max_length=100); document: ProjectDocument
class ProjectUpdate(Model): document: ProjectDocument; expected_revision: int
class ProjectRename(Model): name: constr(min_length=1, max_length=100); expected_revision: int
class Page(Model, Generic[T]): items: list[T]; total: int; page: int; page_size: int

class DecisionCreate(Model): id: UUID; suggestion_id: str; layer: Layer; outcome: Literal['accepted','rejected','refined']
                           provider: str; pattern: CandidatePattern; cited_decision_ids: list[UUID] = []
                           request_id: UUID | None; created_at: datetime
class DecisionRecordOut(Model): id; project_id; suggestion_id; layer; outcome; provider
                           features: PatternFeatures     # computed by the server from `pattern`
                           edit_summary: EditSummary | None; created_at: datetime
class Suggestion(Model):    id: str; layer: Layer
                           title: str                 # 1..8 words; checked by the Suggestion_Validator, not by a Pydantic length rule
                           plain_description: str     # 1..20 words; same
                           rationale: str             # 1..60 words
                           cited_decision_ids: list[UUID] = []; pattern: CandidatePattern; provider: Literal['gemini','rule_based']
                           # Word limits are validator checks (not Field constraints) so an over-long string yields a
                           # per-suggestion rejection reason in the AI_Request_Log instead of a 422 for the whole response.
class AiRecommendRequest(Model): snapshot: CompositionSnapshot; bypass_cache: bool = False
class AiRefineRequest(Model):   snapshot: CompositionSnapshot; base_suggestion: Suggestion
                                instruction: constr(min_length=1, max_length=200)
class AiFeedbackRequest(Model): request_id: UUID; suggestion_id: str; rating: Literal['up','down']
class ErrorEnvelope(Model): error: ErrorBody
```

Decisions keep the pattern out of the table. The server computes `features` from the pattern in the request (so the client cannot send inconsistent features) and stores only the features.

### PostgreSQL schema (SQLAlchemy models + Alembic)

```mermaid
erDiagram
  projects ||--o{ decision_records : "has"
  projects {
    uuid id PK
    uuid owner_id "from token sub, no FK"
    text name "1..100, unique per owner (case-insensitive)"
    jsonb document
    int schema_version
    int revision
    timestamptz created_at
    timestamptz updated_at
  }
  decision_records {
    uuid id PK "client generated"
    uuid project_id FK
    uuid owner_id
    text suggestion_id
    text layer
    text outcome
    text provider
    jsonb features
    jsonb cited_decision_ids
    jsonb edit_summary
    timestamptz created_at
  }
  ai_request_logs {
    uuid id PK
    uuid owner_id
    uuid project_id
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
    text cache_key PK
    jsonb response
    timestamptz expires_at
    timestamptz created_at
  }
```

```sql
-- Alembic revision 0001 (excerpt, written via op.execute or SQLAlchemy models)
CREATE TABLE projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,                       -- no FK to auth.users on purpose (portable, Req 20.11)
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  document jsonb NOT NULL,
  schema_version int NOT NULL,
  revision int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX projects_owner_name_uq ON projects (owner_id, lower(name));
CREATE INDEX projects_owner_updated_idx ON projects (owner_id, updated_at DESC);

CREATE TABLE decision_records (
  id uuid PRIMARY KEY, project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL, suggestion_id text NOT NULL, layer text NOT NULL, outcome text NOT NULL,
  provider text NOT NULL, features jsonb NOT NULL, cited_decision_ids jsonb NOT NULL DEFAULT '[]',
  edit_summary jsonb, created_at timestamptz NOT NULL
);
CREATE INDEX decisions_project_idx ON decision_records (owner_id, project_id, created_at DESC);

CREATE TABLE ai_request_logs ( ... see ER diagram ... );
CREATE INDEX ai_logs_owner_time_idx ON ai_request_logs (owner_id, created_at DESC);

CREATE TABLE ai_response_cache (cache_key text PRIMARY KEY, response jsonb NOT NULL,
  expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX ai_cache_expiry_idx ON ai_response_cache (expires_at);

-- Row Level Security: on, with NO policies (Req 20.10)
ALTER TABLE projects          ENABLE ROW LEVEL SECURITY;
ALTER TABLE decision_records  ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_request_logs   ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_response_cache ENABLE ROW LEVEL SECURITY;
-- Supabase-only roles. Guarded so the same migration runs on plain Postgres:
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON projects, decision_records, ai_request_logs, ai_response_cache FROM anon, authenticated;
  END IF;
END $$;
```

**Quota counting without an extra table.** Instead of a separate `ai_usage` counter table, quotas are computed from `ai_request_logs` (`counts_toward_quota = true` rows for the owner in the last minute or since UTC midnight). It is always consistent with the log, works across processes, and needs one index (`owner_id, created_at`). Cache hits and quota rejections have `counts_toward_quota = false`.

**Why RLS with no policies.** Supabase auto-exposes `public` tables through its REST API. With RLS on and no policy, the `anon` and `authenticated` roles can read nothing, so that side door is closed. Our backend connects with a server-side role. The default `postgres` role in Supabase bypasses RLS, so RLS does **not** protect the backend path. Ownership checks in every query do (see "Auth design"). Treat RLS as a safety net against the auto-generated API, not as the main access control.

**Alembic notes.**

- One Alembic environment, `DATABASE_URL` from the environment, models imported in `env.py`. Use `alembic revision --autogenerate`, then read the generated file and add the RLS and index statements by hand.
- Run migrations with the **direct** or **session-mode** Supabase connection. The transaction-mode pooler (port 6543) does not support prepared statements. With psycopg 3 set `prepare_threshold=None` when using the pooler for the app.
- Enable SSL for Supabase (`?sslmode=require`).
- `gen_random_uuid()` is built in to Postgres 13 and later.
- The stored `document` is validated with the Pydantic `ProjectDocument` model on write and on read.

### Schema migration of Project documents (Req 12.10 to 12.12)

`schema_version` lives in the column and inside the document. A registry `{1: migrate_1_to_2, ...}` runs on read until the current version. Migration happens in memory before returning; the stored row is rewritten on the next save. If migration or validation fails, return 500 `document_invalid` naming the failing field and do not write. At MVP there is only version 1, so this is a tested stub plus one fake v0 fixture proving the mechanism works.

## REST API contract

Base path `/api/v1`. All paths except `/health` require `Authorization: Bearer <access token>`. JSON uses camelCase. Every error uses the envelope in "Data Models".

| Method | Path | Auth | Request | Success response | Errors |
|---|---|---|---|---|---|
| GET | `/health` | none | none | 200 `{status, database: "up"\|"down"}` | none (reports `down`, still 200) |
| GET | `/me` | Bearer | none | 200 `{userId, isAnonymous}` | 401 |
| GET | `/projects?page=1&pageSize=20` | Bearer | query only | 200 `Page<ProjectSummary>` (id, name, revision, updatedAt), `pageSize` max 100, default 20, includes `total` | 401, 422 |
| POST | `/projects` | Bearer | `ProjectCreate` | 201 `StoredProject` (revision 1) | 401, 409 `name_conflict`, 413, 422 |
| GET | `/projects/{id}` | Bearer | none | 200 `StoredProject` (migrated) | 401, 404, 500 `document_invalid` |
| PUT | `/projects/{id}` | Bearer | `ProjectUpdate` | 200 `StoredProject`, revision +1 | 401, 404, 409 `revision_conflict`, 413, 422 |
| PATCH | `/projects/{id}` | Bearer | `ProjectRename` | 200 `StoredProject` | 401, 404, 409 `revision_conflict` or `name_conflict`, 422 |
| DELETE | `/projects/{id}` | Bearer | none | 204 | 401, 404 |
| POST | `/projects/{id}/duplicate` | Bearer | none | 201 `StoredProject` named "X (copy)", "X (copy 2)" ... | 401, 404 |
| GET | `/projects/{id}/decisions` | Bearer | none | 200 `DecisionRecordOut[]` ordered by `createdAt`, then `id` | 401, 404 |
| POST | `/projects/{id}/decisions` | Bearer | `DecisionCreate` | 201 `DecisionRecordOut` | 401, 404, 409 if `id` exists, 422 |
| PATCH | `/projects/{id}/decisions/{did}` (P1) | Bearer | `{outcome: "modified", editSummary}` | 200 `DecisionRecordOut` | 401, 404, 422 |
| DELETE | `/projects/{id}/decisions` | Bearer | none | 204 (clears all) | 401, 404 |
| POST | `/projects/{id}/ai/recommend` | Bearer | `AiRecommendRequest` | 200 `AiRecommendResponse` | 401, 404, 422, 429 `rate_limited` or `request_in_progress` |
| POST | `/projects/{id}/ai/refine` | Bearer | `AiRefineRequest` | 200 `AiRecommendResponse` | same as recommend |
| POST | `/projects/{id}/ai/feedback` | Bearer | `AiFeedbackRequest` | 204 (sets `user_feedback` on that log row, owner checked) | 401, 404, 422 |

Notes:

- **Optimistic concurrency.** `PUT` runs `UPDATE projects SET ..., revision = revision + 1 WHERE id=:id AND owner_id=:owner AND revision=:expected RETURNING *`. Zero rows means either "not yours or missing" (404) or "stale revision" (409). A second query that checks the row under the same `owner_id` tells them apart. Only a row owned by the caller can ever produce 409.
- **404 for foreign projects, never 403**, so ids of other users' projects are not confirmed to exist (Req 20.15).
- `AI feedback` is small and cuttable. It records a thumbs rating against the log row so you can compare prompt versions later. Decisions already drive memory.
- AI endpoints are scoped to a project so the server can load that project's decisions and apply the one-request-per-project guard.
- Pagination returns `{items, total, page, pageSize}`; `page` starts at 1; `pageSize > 100` is a 422.
- Errors: `unauthorized` 401, `not_found` 404, `validation_error` 422 (with `details[].field`), `revision_conflict` and `name_conflict` 409, `payload_too_large` 413, `rate_limited` and `request_in_progress` 429 (with `retryAfterSeconds` for rate limits, header `Retry-After` too), `db_unavailable` 503, `internal_error` 500.

## Auth design

### Findings from current Supabase documentation

Content was rephrased for compliance with licensing restrictions. Sources: [JWT guide](https://supabase.com/docs/guides/auth/jwts), [JWT signing keys](https://supabase.com/docs/guides/auth/signing-keys), [JWT claims reference](https://supabase.com/docs/guides/auth/jwt-fields), [anonymous sign-ins](https://supabase.com/docs/guides/auth/auth-anonymous).

- The `iss` claim is the auth server URL (`https://<project-ref>.supabase.co/auth/v1`). Appending `/.well-known/jwks.json` returns the public keys. The JWKS endpoint returns keys only if the project uses asymmetric signing keys. It is cached at Supabase's edge for 10 minutes, so the docs advise not to cache it in your app for longer, and to wait about 20 minutes after creating or revoking a key.
- For projects using the legacy shared-secret (HS256) signing key, the docs say local verification with the secret is strongly discouraged. They recommend asking the Auth server to validate the token, or switching to an asymmetric signing key.
- The docs advise using a well-tested JWT library for verification and not writing the algorithm yourself.
- Required claims include `iss`, `aud` (value `authenticated` for signed-in users, `anon` for anonymous API keys), `exp`, `sub` and `role`. The claims reference also lists `is_anonymous`.
- Anonymous users get the `authenticated` role like normal users, and policies can tell them apart with the `is_anonymous` claim.
- Anonymous sign-ins have an IP-based limit (30 per hour by default, adjustable), the docs strongly recommend CAPTCHA or Turnstile, and automatic cleanup of anonymous users is not available (they suggest running SQL to delete them).
- The Supabase JS client has `getClaims()`, which verifies against JWKS when the project uses an asymmetric key, otherwise it asks the Auth server.

### Decision: JWKS (asymmetric) by default, HS256 secret as configured fallback

| Option | Pros | Cons |
|---|---|---|
| **JWKS with ES256 or RS256 (default)** | No secret on our server. Key rotation works. Matches Supabase guidance. | Needs a project with asymmetric signing keys. First request fetches the key set (cache it, refresh on unknown `kid`, never cache an empty set). |
| HS256 shared secret | Works on legacy projects, no network call | Docs discourage it. The secret is high value: anyone holding it can mint valid tokens. |
| Ask the Auth server per request | Always correct | One extra network call per API call, and fails when Supabase is paused. |

Config: `JWT_VERIFY_MODE=jwks|hs256`, `SUPABASE_URL`, optional `SUPABASE_JWT_SECRET` (only read in `hs256` mode). **You must verify in the Supabase dashboard (Authentication, JWT signing keys) which kind of key your project uses.** If it shows only the legacy secret, either migrate to an asymmetric key (preferred) or set `hs256` mode.

### Verifier behavior

```python
class TokenVerifier(Protocol):
    def verify(self, token: str) -> AuthUser: ...        # raises AuthError -> 401

@dataclass(frozen=True) class AuthUser: id: UUID; is_anonymous: bool
```

- Library: PyJWT with `PyJWKClient` (or `jose`). Allowed algorithms are a fixed list (`ES256`, `RS256`), never taken from the token header. `HS256` is only allowed in `hs256` mode. The "alg: none" and algorithm confusion attacks are blocked by this fixed list.
- Checks: signature, `exp`, `aud == "authenticated"`, `iss == f"{SUPABASE_URL}/auth/v1"`, `sub` is a valid UUID. Missing, malformed, tampered, expired, wrong audience or wrong issuer gives 401 `unauthorized`.
- If the JWKS endpoint cannot be reached and no key is cached, return 503 `auth_unavailable`, not 401, so the UI says "sign-in unavailable" and does not sign the user out.
- `is_anonymous = bool(claims.get("is_anonymous", False))`. The claim is inside the signed token, so a client cannot forge it.
- `get_current_user` is a FastAPI dependency. Tests replace it using `app.dependency_overrides` with `MockVerifier`, which accepts tokens like `test:<uuid>:anon=true:exp=...:aud=...` so every 401 case and the quota split run with no network (Req 18.17, 18.18).

### Ownership enforcement

- Every repo function takes `owner_id` as a required parameter. SQL always has `WHERE owner_id = :owner_id`. Never `get(id)` alone.
- `owner_id` comes only from `AuthUser.id`. Pydantic models use `extra='forbid'`, so a body containing `ownerId` gives 422, and the value is never read anyway.
- AI endpoints load the project with the owner filter first (404 if not owned) before touching decisions or the LLM.
- Ownership isolation tests (user A and user B) cover every route, including decisions and AI feedback.

### Guest mode and quotas

Guests are normal Supabase users with `is_anonymous: true`. The only code difference is the quota table (`ANON_AI_PER_MINUTE=2`, `ANON_AI_PER_DAY=5`, registered `10` and a configurable daily number). Be aware: Supabase limits anonymous sign-ins to 30 per hour per IP by default. A room of judges on one network could hit that, so raise it in the dashboard before a live demo.

## Audio playback and synchronization design

### Concepts for beginners

1. **Why not `setInterval`?** JavaScript timers wobble by tens of milliseconds when the browser is busy (a repaint, a garbage collection). Music needs about 5 ms accuracy to feel tight. The Web Audio API has its own high-precision clock (`AudioContext.currentTime`) that runs on the audio hardware. We ask it to play sounds at exact future times.
2. **Lookahead.** A scheduler wakes up slightly early and says "play this at exactly time T". Tone.js's Transport does this for us. It also handles loop points and tempo changes.
3. **Ticks versus seconds.** The Transport counts ticks. We set `Tone.getTransport().PPQ = 480` so Transport ticks equal our data ticks. Changing BPM changes how fast ticks pass, not the tick numbers in our data.

### Scheduler design: "pull per 16th window"

Two ways to schedule notes on the Transport:

| Option | How it works | Pros | Cons |
|---|---|---|---|
| **A. Tone.Part per track** | Build an array of events from the store, rebuild when a track changes | Familiar Tone pattern, Tone handles loops | You keep a copy of the notes (against the spirit of Req 5.12). Rebuild logic during playback is where double triggers and missed notes happen. |
| **B. One repeating callback that reads the store (recommended)** | `Transport.scheduleRepeat(cb, "120i")` fires once per 16th step. The callback reads the notes that start in that window from the store and schedules them at exact times. | Edits are heard on the next pass automatically (Req 5.12, 2.4, 2.5). No rebuild code. The loop point cannot double trigger because each window belongs to exactly one slot. | The callback runs 8 times per second at 120 BPM. It must be cheap, so we use an index (below). |

Recommendation: **Option B.**

```ts
// audio/scheduler.ts (pseudocode)
Tone.getTransport().PPQ = 480;
transport.scheduleRepeat((time) => {
  const loopTicks = loopBars * barTicks;
  const windowStart = Math.round(transport.getTicksAtTime(time)) % loopTicks;   // wraps at the loop point
  const state = store.getState();
  const audible = selectAudibleTrackIds(state);
  for (const track of state.doc.tracks) {
    if (!audible.has(track.id)) continue;                                        // mute/solo (see below)
    for (const hit of index.hitsInWindow(track, windowStart, stepTicks)) {       // note or drum hit
      const t = time + ticksToSeconds(hit.offsetTicks, bpm);
      voices.play(track, hit, t);                                                // sample-accurate start time
    }
  }
}, "120i", 0);
transport.loop = true; transport.setLoopPoints(0, `${loopTicks}i`);
```

- **Derived index.** `index.hitsInWindow` uses a `WeakMap<Track notes array, Map<windowIndex, Note[]>>`. When a track's `notes` array changes (Immer produces a new array reference), the index for that track is rebuilt lazily on next use. This is a cache, not a second source of truth. With 500 to 5,000 notes the rebuild is under 1 ms.
- **Drums** work the same way. Step `s` of lane `l` is a hit at tick `(s % stepCount) * 120` of each pattern repetition, so a 16-step pattern repeats every bar.
- **Notes shorter than a window or starting off-grid** are handled by `offsetTicks` inside the window. Notes whose start is exactly the loop end tick are excluded (windows cover `[0, loopTicks)`), which is what prevents a double trigger at the loop point (Req 5.5).
- **Note length.** `triggerAttackRelease(freq, ticksToSeconds(durationTick, bpm), t, velocity / 127)`. The duration uses the BPM at scheduling time. If BPM changes mid-note the note keeps its old length, which is fine for a prototype.
- **Verify early.** `getTicksAtTime` behavior around loops should be checked with a quick spike on day 3 (log the window for 3 loops). If it does not wrap as expected, the modulo above handles it.

### Edits during playback (Req 2.4, 2.5, 5.12, 14.7)

Because the scheduler reads the store on each window, an edit is heard the next time its window comes around, with no extra sync step. Worst case delay is one window (125 ms at 120 BPM) for a note that starts in the very next window, well inside the usual expectation of "next pass". Edits that change the mixer (volume, mute, solo) and BPM are applied immediately by a `store.subscribe` listener (see below).

### Mixer, mute, solo, choke, BPM

- Each track has `Tone.Channel` (volume + pan + mute). Volume 0..1 maps to dB with `Tone.gainToDb`; set it with a 10 ms ramp to avoid clicks. All channels go to a master `Tone.Limiter` to stop clipping.
- `selectAudibleTrackIds` is a pure function: if any track has solo, audible = tracks with solo and not mute. Otherwise audible = tracks not muted. A muted track is silent even when soloed. Mute never changes the stored volume (Req 5.9).
- Mute and solo changes are applied two ways: the scheduler skips inactive tracks for future windows, and a store subscriber sets `channel.mute` so already-scheduled releasing notes go quiet within 50 ms.
- **Hi-hat choke (Req 2.7).** The open hat uses a dedicated mono `NoiseSynth`. When a closed-hat hit is scheduled at time `t`, call `openHat.triggerRelease(t)` with a short release (about 10 ms). One synth per lane means only one open hat sounds at a time.
- **BPM at runtime (Req 1.3).** `store.subscribe(selectBpm, bpm => transport.bpm.rampTo(bpm, 0.05))`. The Transport is tick-based, so the position stays correct and nothing restarts.
- **Loop length change.** On `setLoopBars`, update `transport.setLoopPoints` in the subscriber. If the current position is beyond the new end it wraps on the next loop.

### Playhead

The playhead is drawn in a `requestAnimationFrame` loop that reads `engine.getPositionTicks()` (from the Transport) and converts it to an x position. A rAF loop runs when the screen repaints and is smooth. It reads the clock instead of keeping its own counter, so it cannot drift (Req 16.1, 16.2). The playhead and the drum step highlight are drawn imperatively (moving a canvas overlay or a CSS transform) and are **not** React state, so playback does not re-render React 60 times a second. The audible position runs about `outputLatency` behind the Transport clock, so the engine subtracts `context.outputLatency` (or `baseLatency` when unavailable) from the position used for drawing. Every second a watchdog compares the drawn position and the clock. If it is off by more than 50 ms for 500 ms, it snaps back (Req 16.8).

### AudioContext start

Browsers block audio until a user gesture. The first Play click calls `await Tone.start()`. If the context state is not `running` after 3 seconds, the engine stays stopped and the UI shows "Audio could not start" (Req 5.11). Nothing in the app creates the context before that gesture.

### Preview layer for Suggestions (Req 8.4)

Preview is a second, separate scheduler instance (`audio/preview.ts`). It has its own voices and its own channel into the master bus, and reads from `suggestionsStore.previewCandidate` (not from the Project_Store). When the user selects a Suggestion, `startPreview(candidate)` starts the preview scheduler on the same Transport, so it plays in time with the existing tracks, and starts the Transport if it is stopped. `stopPreview()` is called on select-other, accept, reject or stop. Accepting copies the candidate into the real store through `applyCandidate`, and then stops the preview. The preview never calls a store action, which makes "preview does not change the Project" true by construction.

### Sequence diagram: playback and live editing

```mermaid
sequenceDiagram
  actor U as User
  participant UI as UI (drum grid, piano roll)
  participant S as Project_Store
  participant A as Audio_Engine
  participant T as Tone.js Transport
  participant V as Synth voices

  U->>UI: first click on Play
  UI->>A: start()
  A->>T: Tone.start() resume AudioContext
  UI->>A: play()
  A->>T: scheduleRepeat every 120 ticks, loop 0..N bars
  loop every 16th step window
    T->>A: callback(time)
    A->>S: getState() read notes in window
    A->>V: trigger(note, time + offset)
  end
  U->>UI: click a drum step during playback
  UI->>S: toggleStep(trackId, lane, step)
  S-->>UI: new state (grid redraws within 100 ms)
  S-->>A: subscribe fires (mixer, bpm, loop only)
  Note over A,S: Next window reads the new step. No rebuild, no double trigger.
  U->>UI: change BPM
  UI->>S: setBpm(140)
  S-->>A: subscribe fires
  A->>T: bpm.rampTo(140, 0.05)
  loop every animation frame
    UI->>A: getPositionTicks()
    A->>T: ticks
    UI->>UI: draw playhead and step highlight
  end
```

## Piano roll and drum grid design

### Piano roll (canvas)

- **Layers.** Three stacked `<canvas>` elements: (1) background grid and in-scale row shading, redrawn only on zoom, scroll, key, scale or resize; (2) notes, redrawn when the track's notes or the selection change; (3) a thin overlay for playhead and drag rectangle, redrawn each frame. Splitting layers keeps frame time low with 500 notes (Req 16.3, 16.6).
- **Coordinates.** `x = (tick - scrollTick) * pxPerTick`, `y = (127 - pitch - scrollRow) * rowHeight`. Only rows and ticks inside the viewport are drawn (virtualized drawing). Use `devicePixelRatio` scaling for sharp lines.
- **Hit testing.** Pointer position converts back to `(tick, pitch)`. Notes are tested with a linear scan, newest first, using rectangle checks. With 5,000 notes a scan is well under 1 ms, so no spatial index is needed. The right 6 px of a note counts as the resize handle.
- **Snapping math** (pure functions in `domain/snap.ts`, the first thing to unit and property test):

```ts
const gridTicks = (div: '1/4' | '1/8' | '1/16') => ({ '1/4': 480, '1/8': 240, '1/16': 120 })[div];
snapDown(tick, g)  = Math.floor(tick / g) * g;                   // draw tool: start at or before the click
snapNearest(tick, g) = Math.round(tick / g) * g;                 // drag: nearest division
clamp(v, lo, hi) = Math.min(hi, Math.max(lo, v));
moveNote(n, dxTicks, dRows, g) = { startTick: max(0, snapNearest(n.startTick + dxTicks, g)),
                                   pitch: clamp(n.pitch - dRows, 0, 127) }
resizeNote(n, dxTicks, g) = durationTick: max(g, round((n.durationTick + dxTicks) / g) * g)
```

- **Interaction state machine:** `idle -> pressing(note|empty) -> dragging(move|resize|marquee) -> commit`. During a drag the piano roll draws a local "ghost" and does not write to the store. On pointer-up it dispatches exactly one action (`moveNotes`, `resizeNote`, `addNote`). This gives one undo entry per gesture and avoids hundreds of store updates per drag.
- **Click preview** (Req 3.9): pointer-down on a note calls `engine.previewNote(pitch, trackType, 1000)`, and pointer-up releases it.
- **In-scale highlighting** is a background-layer pass using `isInScale` from the theory library.

### Drum grid

DOM-based (16 x 4 buttons), not canvas. It has only 64 cells, DOM gives easy accessibility and click handling, and the current-step highlight is applied by toggling a class on one column from the same rAF loop (not by React state). Click calls `toggleStep(trackId, lane, step)`. If the action returns `ok: false` the cell keeps its previous state and an error toast appears (Req 2.8). For 32 steps (P1) render two groups of 16.

### Event flow between piano roll, sequencer, audio engine and AI panel

```mermaid
flowchart LR
  PR[Piano roll] -- "addNote, moveNotes, resizeNote, deleteNotes" --> ST[Project_Store]
  DG[Drum grid] -- "toggleStep" --> ST
  AP[AI panel] -- "applyCandidate on accept" --> ST
  AP -- "startPreview / stopPreview" --> AE[Audio_Engine]
  PR -- "previewNote" --> AE
  ST -- "state via selectors" --> PR
  ST -- "state via selectors" --> DG
  ST -- "read in scheduler window" --> AE
  AE -- "getPositionTicks per frame" --> PR
  AE -- "getPositionTicks per frame" --> DG
  ST -- "buildSnapshot(state)" --> AP
```

Nothing talks sideways. Components communicate only through typed store actions, selectors, and the three engine methods above. The AI panel never touches a note array directly.

## Suggestion card, thumbnail and ghost preview design

These parts make a Suggestion understandable to a first-time beginner who has never seen a piano roll (Req 8.15 to 8.29, 15.6, 15.10, 15.11). Everything here is frontend-only and reads the `Suggestion` already returned by the API. The Suggestion_Card and Pattern_Thumbnail are P0. The Ghost_Preview and the "What is this?" glossary are P1.

### Suggestion_Card (P0)

Location: `features/coproducer/SuggestionCard.tsx`. One card per Suggestion, up to 3 in the panel. Everything in the layout below is visible at once, with no expand or collapse step (Req 15.6).

```
+--------------------------------------------------------------+
| [layer colour bar]                                           |
| Bass that follows your chords                  <- title      |
| A low line that plays the root note of each chord, one per   |
| bar.                                    <- plain description |
|  +--------------------------+   Adds to: Bass                |
|  |  Pattern_Thumbnail       |   (or "New Bass track")        |
|  |  240 x 64                |                                |
|  +--------------------------+                                |
| Why: Your chords track has four chords at 120 BPM ... <- rationale
| Influenced by: rejected bass on 12 Oct 14:02  <- citations   |
| [ > Play ]  [ Accept ]  [ Reject ]  [ Refine ]  What is this?|
+--------------------------------------------------------------+
```

| Element | Behavior |
|---|---|
| Title | Heading, plain text node (React text child, never HTML). |
| Plain description | Primary description, plain text node. The card shows no MIDI pitch numbers and no tick values in the title or description (Req 8.18). |
| Pattern_Thumbnail | `PatternThumbnail` component (next section), 240 x 64 px by default. |
| Target Track name | "Adds to: {name}" when a Track of the layer's type exists. "New {Layer} track" when `resolveTargetTrack(project, layer)` returns null, because accept would create one (Req 8.23). |
| Rationale | Plain text, 1 to 60 words. Shown in full. |
| Citations | One "Influenced by" line per `citedDecisionIds` entry, built from the stored Decision_Record (existing behavior, see Decision memory). |
| Play/Audition | One click calls `suggestionsStore.select(id)` and `engine.startPreview(candidate)`. The card is then marked selected (border and a "Playing" label). No second click is needed (Req 8.24). Clicking it again stops the preview. |
| Accept | Runs the accept flow below. |
| Reject | Records a rejected Decision_Record, removes the card, clears the preview and any ghost. |
| Refine | Opens an inline text field (1 to 200 characters, validated as in Req 8.8), then calls the refine endpoint. |
| What is this? (P1) | Button that opens the glossary popover (see "Glossary tooltip"). |

`resolveTargetTrack(project, layer)` is a small pure function: the first Track, in list order, whose type equals the layer, or `null`. The accept action uses the same function, so the name on the card and the Track that receives the notes never disagree.

**Accept flow (Req 8.25).** A controller function `acceptSuggestion(suggestion)` in `features/coproducer/acceptFlow.ts` does the following, in order:

1. Call the single named action `applyCandidate(suggestion)`. It returns `{ ok: true, trackId, trackName }` (creating the Track first when none exists, within the 16-Track limit) or `{ ok: false, error }`. On failure the Project is unchanged and the existing error toast shows.
2. Call `uiStore.selectTrack(trackId)`. The editor then shows the Drum_Sequencer for a drums Track or the Piano_Roll for any other type, and the Piano_Roll scrolls so the first inserted note is in view.
3. Clear the preview and the Ghost_Preview (`suggestionsStore.clearSelection()`, `engine.stopPreview()`).
4. Post the Decision_Record, then show a confirmation in an `aria-live="polite"` status region: `Added to "{trackName}". Click and drag the notes to change them.` For a drums Track the second sentence is `Click any step to turn it on or off.` because drum steps are toggled, not dragged. Track names are rendered as text, so a name containing markup shows as literal characters.

**First-time hint text (Req 15.2, 15.10).** The guided hint has 4 steps in `features/studio/hintSteps.ts`. Each is at most 100 characters, and a unit test asserts both the count and the lengths.

| Step | Text |
|---|---|
| 1 | Press Play to hear your song loop. Click the grid to add drum steps. |
| 2 | Coloured blocks are notes. Higher blocks are higher sounds. Left to right is time. |
| 3 | Click Ask the co-producer and it suggests a new part and tells you why. |
| 4 | Press Play on a suggestion to hear it. Press Accept to add it to your song. |

Step 2 is the Req 15.10 step. The hint stays within 4 steps in total.

### Pattern_Thumbnail (P0)

Location: `features/coproducer/PatternThumbnail.tsx` plus the pure module `thumbnailGeometry.ts`.

```ts
interface PatternThumbnailProps {
  pattern: CandidatePattern;
  layer: Layer;
  loopBars: number;                         // from the current Project loop length
  size?: { width: number; height: number }; // default 240 x 64
}
```

**Rendering choice: inline SVG.** The component calls `thumbnailGeometry` and maps each rectangle to one `<rect>`. The requirement allows canvas or SVG. SVG is chosen because a thumbnail has at most a few hundred marks, it scales crisply, each mark is a DOM node that a component test can count (`rect[data-mark]`), and `role="img"` with `aria-label` gives the accessible alternative with no extra work. Canvas would need pixel inspection to test the mark count.

**Pure geometry function.** All layout logic lives in one function with no React and no DOM, so it is unit-testable and property-testable.

```ts
export interface ThumbRect { x: number; y: number; w: number; h: number }
export interface ThumbnailGeometry {
  kind: 'notes' | 'drums';
  width: number; height: number;
  marks: ThumbRect[];       // one per Note, or one per active Step. This is what the requirement counts.
  background: ThumbRect[];  // inactive drum cells and bar lines. Never counted as marks.
}
export function thumbnailGeometry(
  pattern: CandidatePattern,
  loopBars: number,
  size: { width: number; height: number },
): ThumbnailGeometry;

export function describePattern(layer: Layer, pattern: CandidatePattern, loopBars: number): string;
// "Bass pattern, 8 notes across 4 bars"; "Drums pattern, 7 active steps across 4 bars"; singular for 1.
```

**Scaling rules for note patterns (piano-roll style).**

| Rule | Definition |
|---|---|
| Loop length | `loopTicks = loopBars * 1920`. `x = startTick / loopTicks * width`. `w = max(2, durationTick / loopTicks * width)`, then cut so `x + w <= width`. |
| Pitch range | `lo` and `hi` are the lowest and highest pitch in the pattern. `span = max(12, hi - lo + 1)`, so a one-note or very narrow pattern does not stretch to the full height. When `span` is larger than `hi - lo + 1`, the extra rows are split evenly above and below. |
| Row height | `rowH = height / span`. `y = (topPitch - pitch) * rowH`, where `topPitch` is the highest row after padding. `h = max(3, rowH - 1)`, and `y` is clamped so `y + h <= height`. |
| Mark count | Exactly one rectangle per Note. Overlapping notes overlap on screen but still produce separate rectangles. |
| Background | One thin vertical rectangle at each Bar boundary, so loop length is readable without text. |

**Scaling rules for drum patterns (step-grid style).** Columns are the pattern's `stepCount` (16 or 32) and rows are the four lanes, from top to bottom: open hat, closed hat, snare, kick. `cellW = width / stepCount`, `cellH = height / 4`. Each active step becomes one inset rectangle in `marks`. Each inactive cell goes to `background`. The pattern repeats every bar, so one repetition is drawn and the alt text states the loop length in Bars. A lane that lists the same step index twice counts once, and an index at or beyond `stepCount` is skipped (the validator already rejects such patterns, so this only protects the renderer).

**Colour per layer.** A fixed token map `layerColour` in the coproducer feature: drums orange, bass blue, chords purple, melody green. Marks use the layer colour, the background uses a neutral grey, and the card's colour bar uses the same token. Shape also carries meaning (wide low blocks versus a grid of squares), so the thumbnail is readable without labels and without relying on colour alone (Req 8.21).

**Accessible text alternative.** The `<svg>` has `role="img"` and `aria-label={describePattern(...)}`, for example "Bass pattern, 8 notes across 4 bars". The label states layer, count and length in Bars (Req 8.21).

### Ghost_Preview (P1)

Goal: when a Suggestion is selected, the user sees where its notes or steps would land on the real Track, before accepting.

**Source of truth.** The ghost is derived only from `suggestionsStore`: `selectedId`, and from the selected Suggestion its `pattern` and `layer`. A selector `selectGhost(suggestionsState, projectState)` returns `{ trackId, pattern } | null`, using `resolveTargetTrack`. The ghost is never written to the Project_Store, so it has no action, no undo entry and no `version` change. The Piano_Roll and Drum_Sequencer import only the read-only selector, and none of the code that draws a ghost imports a store action. When no Track of the layer exists, there is no ghost and the card says "New {Layer} track".

Selecting a Suggestion also calls `uiStore.selectTrack(targetTrackId)` (UI-only state, no Project_Store version change), so the editor shows the target Track and the ghost is visible.

**Piano_Roll.** The existing notes layer (layer 2 of the three canvases) draws in one render pass: real notes first, then ghost notes from `selectGhost`. That layer's dirty flag already depends on the Track's `notes` array reference and the selection. It now also depends on the ghost object reference, so selecting, clearing or accepting repaints it in the same frame, with no extra canvas.

| Aspect | Real note | Ghost note |
|---|---|---|
| Fill | Layer colour at full opacity, shaded by velocity | Layer colour at about 35 percent opacity |
| Outline | Solid | 1 px dashed in the layer colour |
| Hit testing | Yes | No. Ghost notes cannot be clicked, selected or dragged. |

**Drum_Sequencer.** The grid is DOM, so a cell whose step is active in the ghost and not active in the real pattern gets the class `step--ghost` (faded fill, dashed border). Steps already active stay normal. Only a narrow selector (`selectGhost`) triggers a re-render, and playback never changes it.

**Lifecycle.**

| Event | Result |
|---|---|
| Select a Suggestion (Play/Audition) | Ghost appears for that Suggestion |
| Select another Suggestion | Previous ghost removed, new ghost shown |
| Accept | `applyCandidate` (the normal named action) inserts real Notes or Steps, then the selection clears. The ghost cells become normal notes in the same repaint (Req 8.28). |
| Reject, dismiss, or refine replacing the card | `clearSelection()`, ghost removed |
| Target Track deleted or Project replaced | Selector returns null, nothing drawn |

**Guarantee.** Showing, switching and clearing a ghost leaves `projectStore.version` and the document identical. A test reads the version before and after each of those steps.

### Glossary tooltip: "What is this?" (P1)

A small static data file `features/coproducer/glossary.json` holds the terms. There is no network call and no LLM involved.

```json
[
  { "term": "bass line", "aliases": ["bass", "bassline"],
    "explanation": "A low, steady part that sits under the other sounds and gives the song its weight." },
  { "term": "chords", "aliases": ["chord"],
    "explanation": "Several notes played together. A row of chords forms the harmony behind a song." },
  { "term": "hi-hat", "aliases": ["hat", "hi hat", "hihat"],
    "explanation": "A small, bright cymbal sound, usually played in a steady fast pattern to keep time." },
  { "term": "melody", "aliases": ["tune"],
    "explanation": "The part you would hum: one note at a time, moving up and down." }
]
```

`glossary.ts` exports `findTerms(text: string): GlossaryEntry[]`, a case-insensitive whole-word match over the card's title, plain description and rationale. The "What is this?" button appears only when at least one term matches. It opens a popover (`aria-expanded`, `role="tooltip"` content, closable with Escape) that lists each matched term and its explanation as plain text. A unit test asserts every explanation is at most 25 words (Req 8.29). The shipped file also covers kick, snare, loop, key and scale. More terms are added by editing the JSON only.

## Music theory design

Pure functions, no I/O, one seeded random generator.

**Seeded PRNG.** Use `mulberry32`, a 10-line 32-bit generator. The same algorithm is written in TypeScript (using `Math.imul` and `>>> 0`) and Python (masking with `& 0xFFFFFFFF`). The shared vectors include the first 20 outputs for several seeds, so any difference in the two copies fails a test (Req 9.11).

**Scales.** A table of semitone intervals: major `[0,2,4,5,7,9,11]`, natural minor `[0,2,3,5,7,8,10]`. `isInScale(pitch, key, scale)` is `((pitch - key) mod 12)` in the interval set. Adding a scale is adding a row (Req 19.4).

**Chords.** A diatonic triad on degree `d` stacks scale degrees `d, d+2, d+4` (wrapping with octave carry). That is the definition of "diatonic chord". Because every note is picked from the scale, chord notes are always in scale (Req 6.7).

**Progression.** A small library of degree patterns per scale (for example major: `I V vi IV`, `vi IV I V`, `I vi IV V`, `I IV V IV`; minor: `i VI III VII`, `i iv v i`, `i VII VI VII`). The seed picks a pattern, then the pattern tiles or truncates to the loop's bar count, one chord per bar by default. Each chord is a block of 3 notes at the bar start, duration one bar, around octave 4 (MIDI 48 to 71), velocity 90 (varied slightly by seed).

**Bassline.**
- With chords: for each bar, find the chord sounding at the bar start, take its root pitch class, and place the root in MIDI 36 to 47 on beat 1 (tick `bar * 1920`). Seed picks a rhythm variant: whole note, root and fifth, or eighth-note pulse. Extra notes use only the chord root or fifth.
- Without chords: only the key's root and fifth pitch classes (Req 6.4).

**Regenerate.** `regenerate(prevSeed)` uses the next seed **and** a variant index that differs from the previous result's variant. This guarantees "differs in at least one note" (Req 6.9) instead of hoping two seeds differ.

**Melody (P1).** Per bar: beat 1 is a chord tone of that bar's chord, other notes are a seeded random walk over scale degrees within the register range (default 60 to 84), steps of -2..+2 degrees, rhythm from a few patterns. All pitches are in scale by construction, which satisfies the 90 percent rule with margin.

**Chord detection for the snapshot.** For each bar, take the pitch classes of notes sounding at the bar start, and match them against diatonic triads of the current key and scale (and a few common others). If nothing matches, the list for that bar is empty (Req 7.4).

**Where code runs.**

| Capability | Client TS | Server Python |
|---|---|---|
| Scale and chord functions, in-scale check | Yes | Yes (same vectors) |
| User-triggered chord and bass generation (and melody P1) | **Yes, only here** (instant, offline, Req 6) | No |
| Snapshot building and client structural checks | Yes | Re-validates the snapshot with Pydantic |
| Suggestion_Validator | Range checks only (Req 9.10) | **Authoritative** |
| Rule_Based_Provider pattern library | No | Yes (a small library of drum grooves and bass or chord patterns transposed to the key, plus the same scale functions) |
| Pattern feature extraction | No | Yes |

**Parity strategy.** The two languages must **agree on definitions, not on every generated note.** Shared JSON vectors in `shared/test-vectors/` cover: PRNG sequences, `isInScale` for all key and scale and pitch combinations, chord construction for all degrees, chord detection examples, and validator accept or reject cases. Both suites load the same files. The two generators (TS user-facing, Python rule-based) are different programs that both satisfy the same property tests. This avoids the big cost of making two generators match note for note.

## AI recommendation architecture

### End-to-end flow

```mermaid
sequenceDiagram
  actor U as User
  participant C as Studio (client)
  participant API as FastAPI route
  participant AU as Auth + limiter
  participant O as AI_Orchestrator
  participant DB as Postgres
  participant G as Gemini_Provider
  participant R as Rule_Based_Provider
  participant V as Suggestion_Validator

  U->>C: click "Help me" (disclosure already confirmed)
  C->>C: buildSnapshot(store), validate schema
  C->>API: POST /projects/id/ai/recommend (Bearer token, snapshot)
  API->>AU: verify JWT, check quota, check not in flight
  AU-->>API: user id, is_anonymous
  API->>DB: load project (owner filter)
  API->>O: recommend(snapshot, user, project)
  O->>DB: look up cache by hash
  alt cache hit
    DB-->>O: cached response
    O-->>API: response (notice cache_hit)
  else cache miss
    O->>DB: decision memory summary (SQL group by) + last 10
    O->>O: render prompt from prompts/v1 + input JSON
    O->>G: generate(LlmInput) with response schema
    alt Gemini ok
      G-->>O: JSON text
      O->>O: parse to LlmOutput, map steps to ticks
      O->>V: validate each suggestion
      V-->>O: valid list + per-suggestion reasons
      O->>O: enforce memory rules (blocked features)
    end
    opt none valid (or provider error)
      O->>G: one retry (only for invalid output, within 5 s)
      G-->>O: JSON text
      O->>V: validate again
    end
    opt still none valid or error cause
      O->>R: generate(LlmInput)
      R-->>O: suggestions (validated the same way)
    end
    O->>O: truncate to 3, attach notices
    O->>DB: write ai_request_logs, write cache
  end
  O-->>API: AiRecommendResponse
  API-->>C: 200 (suggestions, provider, notices)
  C->>C: client structural checks, show cards with provider label
```

### Orchestrator pipeline (pseudocode)

```python
def recommend(snapshot, user, project) -> AiRecommendResponse:
    quota.check_and_reserve(user)                       # 429 rate_limited
    with inflight.guard(project.id):                    # 429 request_in_progress
        memory = memory_service.summary(user.id, project.id)           # DB
        inp = LlmInput.build(snapshot, memory, refinement=None)        # no names, no user ids
        key = cache_key(inp, prompt_version, model)
        if not bypass and (hit := cache.get(key)): return hit.with_notice("cache_hit")
        result = run_with_fallback(inp)                 # steps below
        log.write(...); cache.put(key, result)
        return result

def run_with_fallback(inp):
    for attempt in (1, 2):                              # at most one retry (Req 9.6)
        try:
            raw = provider.generate(inp, timeout_s=cfg.timeout)         # Gemini (or configured provider)
            parsed = parse_llm_output(raw)              # JSON error or schema error -> schema_invalid
            valid, reasons = validator.filter(parsed, inp)
            valid = memory_rules.enforce(valid, inp.constraints)        # ENFORCEMENT (see Decision memory)
            if valid: return finish(valid, reasons)
        except ProviderError as e:
            if e.cause in (network_error, rate_limited, timeout, safety_block): break   # no retry for these
    return finish(rule_based.generate(inp), cause=last_cause)
```

Retry is used for "got an answer but it was unusable". For network errors, 429, timeouts and safety blocks, retrying within the 30-second budget is usually wasted time, so the orchestrator falls back directly. Worst-case latency is `timeout (20 s)` for one Gemini call plus rule-based (milliseconds), which is under 30 seconds. Because the first call can use the full timeout, a retry after a slow response is only taken if the elapsed time is under 5 seconds into the budget (the retry then fits in 30 s); otherwise go straight to fallback.

### Defining the LLM interface (what you prompt against)

The **server** builds `LlmInput` from the client's snapshot and the database. The Pydantic models below are the contract between code and prompt. They are documented in OpenAPI (Req 10.11). Time in this interface is in **16th-note steps** (1 step = 120 ticks). The mapping to ticks is code, not the model's job.

```python
class LlmInput(BaseModel):                 # schema_version = 1
    schema_version: Literal[1]
    task: Literal["recommend", "refine"]
    snapshot: CompositionSnapshot                       # as in the wire type, no free text
    memory: MemoryForLlm                                 # compact summary, see below
    constraints: Constraints
    refinement: Refinement | None                        # only for task == "refine"

class Constraints(BaseModel):
    loop_steps: int                                      # loop length in 16th steps (e.g. 64 for 4 bars)
    steps_per_bar: Literal[16]
    pitch_range: tuple[int, int]                         # (0, 127)
    velocity_range: tuple[int, int]                      # (1, 127)
    candidate_layers: list[Layer]                        # layers the model may pick (missing first)
    forced_layer: Layer | None                           # set on refine unless instruction names another
    max_suggestions: Literal[3]
    max_rationale_words: Literal[60]
    max_title_words: Literal[8]
    max_plain_description_words: Literal[20]
    blocked_features: dict[Layer, list[str]]             # e.g. {"bass": ["density=high"]}
    allowed_citation_ids: list[UUID]                     # ids of recent decisions the model may cite

class MemoryForLlm(BaseModel):
    counts_by_layer: dict[Layer, dict[Outcome, int]]
    feature_stats: dict[Layer, dict[str, dict[Outcome, int]]]
    recent: list[RecentDecision]                         # max 10: id, layer, outcome, features, created_at

class Refinement(BaseModel):
    instruction: str                                     # <= 200 chars, USER DATA, delimited by the template
    base_suggestion: LlmSuggestion                       # the pattern being refined, steps format
```

```python
class LlmOutput(BaseModel):               # this is passed as Gemini's response schema
    schema_version: Literal[1]
    target_layer: Layer                                  # exactly one layer for the whole response
    suggestions: list[LlmSuggestion]                     # 1..3 expected, validator tolerates up to 10 then rejects

class LlmSuggestion(BaseModel):
    layer: Layer                                         # must equal target_layer
    title: str                                           # 1..8 words, plain language, no "MIDI" or "tick"
    plain_description: str                               # 1..20 words, what the pattern does for the song, no "MIDI" or "tick"
    rationale: str                                       # 1..60 words, must cite a value from the snapshot
    cited_decision_ids: list[UUID]                       # subset of constraints.allowed_citation_ids
    notes: list[LlmNote] | None                          # for bass, chords, melody
    drum_steps: LlmDrumSteps | None                      # for drums. Exactly one of notes / drum_steps is set

class LlmNote(BaseModel):
    pitch: int                                           # MIDI 0..127
    start_step: int                                      # 16th steps from loop start, 0 .. loop_steps-1
    length_steps: int                                    # >= 1
    velocity: int                                        # 1..127

class LlmDrumSteps(BaseModel):
    kick: list[int]; snare: list[int]; closed_hat: list[int]; open_hat: list[int]
    # step indices within ONE pattern repetition, 0..15
```

Gemini's structured output accepts a subset of JSON Schema, so the schema deliberately avoids unions and uses `Optional` fields plus enums. The validator, not the schema, enforces "exactly one of notes or drum_steps" and the numeric ranges, since the model's schema cannot be trusted for range enforcement.

**Mapping.** `mapping.py` converts `LlmSuggestion` to the wire `Suggestion`: ticks = steps x 120; candidate notes clamp nothing (out-of-range values are rejected, not fixed). The server assigns the suggestion `id` (UUID).

**Candidate pattern representation.** Notes: list of `{pitch, startTick, durationTick, velocity}` inside `[0, loopTicks)`. Drums: `{stepCount, steps: {lane: [indices]}}` meaning those steps repeat every bar. Accepting a drum candidate writes the pattern into the drums track with `toggleStep`-equivalent logic. Accepting a notes candidate calls `insertGenerated(trackId, notes, 'add')` with fresh note ids. If no Track of the target type exists, accept creates one using the standard "add Track" rule (including the 16-track limit).

### Output validation rules (Suggestion_Validator)

In order, each failure produces a reason code logged per suggestion (Req 9.12): `schema`, `too_many_suggestions`, `layer_mismatch`, `pattern_shape` (not exactly one of notes or drums, or wrong for the layer), `pitch_range`, `velocity_range`, `start_negative`, `duration_not_positive`, `outside_loop`, `scale_fit` (below 90 percent of pitch classes in scale or in the chord at the note's start; bass and melody only), `rationale_length`, `title_length`, `plain_description_length`, `forbidden_term`, `rationale_no_reference` (contains none of the snapshot values: the BPM number, key name, scale name or a track type word), `bad_citation` (cites an id that is not in `allowed_citation_ids`), `duplicate_pattern` (identical to another suggestion in the response), `blocked_feature` (from memory enforcement).

**Beginner-text checks (Req 8.15, 8.16, 8.19, 10.13).**

| Reason code | Rule | Notes |
|---|---|---|
| `title_length` | `title` is missing, or has 0 or more than 8 words | Words are counted with `len(s.split())` after `strip()`. An empty or whitespace-only string has 0 words and fails. |
| `plain_description_length` | `plain_description` is missing, or has 0 or more than 20 words | Same word counter as the rationale check, one shared function. |
| `forbidden_term` | `title` or `plain_description` matches the regex `(?i)\b(midi\|tick)\b` | Case-insensitive, word-boundary match. "Midi dress" would also match, and that is accepted as a rare false positive. |

`forbidden_term` is a **crude, testable proxy** for "no raw MIDI or tick values" in the primary description. It cannot detect a number such as "note 60" or "480 beats", and it does not try to. It only catches the two jargon words named in the requirements, which makes it a simple pure function with exact test cases. Because of the word boundary, "ticket" and "domidi" do not match, while "MIDI", "midi", "Tick" and "tick." do. The same checks apply to the Rule_Based_Provider output (Req 10.13): its pattern library carries `title` and `plain_description` templates that are tested against this validator, so the fallback can never emit a Suggestion the validator would discard. The client structural check repeats the word-count and forbidden-term rules (cheap and pure) and shares the same shared test vectors. The `rationale` limit stays at 1 to 60 words.

**Prompt-side contract (your wording, code-side guarantee).** The `LlmOutput` schema above carries `title` and `plain_description` as required strings. Your prompt should ask for plain wording ("Bass line that follows the root notes of your chords"). The validator is what guarantees the limits, so a model that ignores them only costs a rejected suggestion and a log line with the reason code.

### Refine flow

`POST /ai/refine` carries the snapshot, the base Suggestion (its pattern and layer) and the instruction (1 to 200 chars, checked at both ends). The orchestrator builds `LlmInput(task="refine", forced_layer=base.layer)`. If the instruction names a different layer (simple keyword check: "drums", "bass", "chords", "melody"), `forced_layer` is changed to that layer. The result replaces the base Suggestion in the list. The same validation, enforcement, retry, fallback, logging and caching apply. The Rule_Based_Provider handles refine with simple verbs ("busier", "simpler", "higher", "lower"), and otherwise returns a variation of the base pattern with a different seed.

### Prompt templates, versioning and configuration

```
backend/prompts/
  v1/
    system.md              # role, rules, tone (YOUR wording)
    recommend.md           # task instructions for recommend
    refine.md              # task instructions for refine
    fewshot/               # optional example input/output pairs as .json
    params.yaml            # temperature, top_p, max_output_tokens, response mime type
    README.md              # change log: what changed and why
  v2/ ...                  # copy v1, edit, switch with an env var
```

- `PROMPT_VERSION=v1` chooses the folder. Each log row stores the version, and the cache key includes it, so old cached answers never leak into a new version.
- Templates are rendered with Jinja2 in strict mode (an undefined variable raises an error). Variables available: `{{ input_json }}` (the serialized `LlmInput`), `{{ schema_hint }}` (a short field description), `{{ max_suggestions }}`, `{{ loop_steps }}`. The user-supplied refinement text is only ever inserted inside the `input_json` block, which your template should present to the model as data, not instructions.
- Env configuration: `AI_PROVIDER=gemini|rule_based`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `AI_TIMEOUT_SECONDS=20`, `PROMPT_VERSION`, `AI_CACHE_TTL_SECONDS`, quota limits, `MAX_BODY_BYTES`.
- **Token budget guidance.** The snapshot limit is 4,000 tokens (Req 7.11), but a real 8-track, 4-bar snapshot should be roughly 600 to 1,200 tokens because it has no note lists. Memory is about 200 to 500 tokens. The output is the expensive part: a 4-bar bass candidate of 20 notes is about 300 tokens, three suggestions about 1,000 tokens. Set `max_output_tokens` to about 2,000. Measure with the SDK's token counting during development rather than guessing. Free-tier limits are per minute and per day, so fewer, shorter outputs also protect the quota.

### Gemini integration notes (verify at implementation)

- SDK: the current official package is **`google-genai`** (import `from google import genai`). The older `google-generativeai` is the previous SDK. Source: [PyPI google-genai](https://pypi.org/project/google-genai/1.53.0/).
- Structured output: Gemini can be configured to return JSON that follows a supplied schema, and the Python SDK accepts a Pydantic model for that. The usual call sets `response_mime_type="application/json"` and passes the Pydantic class as the schema in `GenerateContentConfig`. Source: [Gemini structured output docs](https://ai.google.dev/gemini-api/docs/structured-output) and search results quoting the SDK usage.
- **Caveat.** The structured-output documentation page redirected during research, so the exact current parameter name (`response_schema` versus `response_json_schema`) and the supported schema subset must be confirmed in the docs when you write `gemini.py`. The provider is isolated behind `AiProvider`, so this is a one-file change.
- Pin the SDK version in `requirements.txt` and read the free-tier limits and data-use terms on the day you build (they change).

### What you (the prompt engineer) will own

| You own | The code owns (do not rely on prompts for these) |
|---|---|
| All wording in `prompts/<version>/*.md` | Schema validation, ranges, loop bounds |
| `params.yaml` values: temperature, top_p, max output tokens | Key, scale and chord checks (90 percent rule) |
| Few-shot examples in `fewshot/` | Blocked-feature enforcement after the model answers |
| How the model is told to pick a target layer, explain in 60 words, and cite decision ids | Retry, fallback, caching, quotas, logging |
| How memory is presented ("the user rejected busy basslines twice") | Mapping steps to ticks |
| Choosing the Gemini model name | Plain-text rendering of every returned string |
| Comparing versions using the Evaluation_Harness (P1) | Rate limits and the one-request-per-project guard |

Practical advice: keep prompts short, give 1 or 2 few-shot examples in the steps format, and start from the validator's reason codes. The log tells you which rule each failed suggestion broke, which is exactly what to fix in the prompt.

## Decision memory architecture

### Pattern features

A small, enumerated set computed on the server (`ai/features.py`) from a Candidate_Pattern. Thresholds live in one config table so you can tune them.

| Feature | Values | Definition |
|---|---|---|
| `density` | low, medium, high | Notes per bar (pitched) or hits per bar (drums, all lanes), compared to per-layer thresholds. Example for bass: up to 4 is low, up to 8 is medium, more is high. |
| `span` | none, narrow, medium, wide | Highest minus lowest pitch in semitones. narrow up to 7, medium up to 14, wide above. `none` for drums. |
| `register` | none, low, mid, high | Median pitch. low below 48, mid 48 to 71, high 72 and up. `none` for drums. |
| `rhythm` | sustained, straight, syncopated, four_on_floor | sustained: mean duration is at least a half note (960 ticks). syncopated: at least 40 percent of onsets are off quarter-note boundaries. four_on_floor (drums): kick on every beat. Otherwise straight. |

A "feature" is a pair like `density=high`. The same function is used for decision records (so memory counts and blocking agree with what is later generated) and for the Rule_Based_Provider's scoring.

### Summary computation

```sql
-- counts per layer and outcome
SELECT layer, outcome, count(*) FROM decision_records
WHERE owner_id = :o AND project_id = :p GROUP BY layer, outcome;

-- per feature (feature column is jsonb like {"density":"high","span":"narrow",...})
SELECT layer, f.key || '=' || f.value AS feature, outcome, count(*)
FROM decision_records, jsonb_each_text(features) AS f
WHERE owner_id = :o AND project_id = :p
GROUP BY layer, feature, outcome;

-- last 10
SELECT id, layer, outcome, features, created_at FROM decision_records
WHERE owner_id = :o AND project_id = :p ORDER BY created_at DESC, id DESC LIMIT 10;
```

`blocked_features[layer] = { feature : rejected_count >= 2 }`. `refined` is neutral. `modified` (P1) counts toward acceptance. The summary is computed on the server for every request, so the client never sends it (Req 11.4). Python assembles the result into `DecisionMemorySummary`.

### Using the memory: tell the model, then enforce

1. **Tell (soft).** The summary and `constraints.blocked_features` are in the LLM input so the model can avoid them and can cite recent decisions by id.
2. **Enforce (hard).** After parsing, `memory_rules.enforce(suggestions, blocked, refinement_text)` computes each suggestion's features itself (the model's claim is irrelevant) and drops any whose features intersect `blocked_features[layer]`. This is the only way the guarantee in Req 11.6 holds, because prompts are not guarantees.
3. **Explicit request override.** If the refinement text clearly asks for a blocked feature, that feature is allowed for this call only. Detection is a small keyword map in code (for example "busier" or "more notes" maps to `density=high`, "higher" maps to `register=high`). If a refinement is ambiguous, the block stays.
4. **Exhaustion edge case.** If blocking removes every candidate, the response carries a `memory_exhausted` notice ("Your past rejections rule out every option I can offer for this layer. Clear decision memory or pick another layer") and the orchestrator tries the other candidate layers before giving up. It never breaks the rule silently.

### Rule-based provider scoring

The provider enumerates a library of patterns per layer. Each pattern has a feature set. Score = `base_fit` (key, scale, chord match, layer need) + `+0.5` per feature with at least one acceptance, `-2.0` per feature rejected at least once, and an extra `-5.0` for features rejected at least 2 times (those are also blocked, so the score matters when blocking is relaxed in tests of Req 11.5). Higher scores come first, and a seeded tie-break keeps results deterministic. Requirement 11.5 (lower score at 2 or more rejections than at zero for otherwise identical inputs) is a direct property of this formula.

### Rationale cites past decisions

The model cites by returning `cited_decision_ids` (validated against `allowed_citation_ids`). The UI does **not** trust the prose. For each cited id it renders a line from the stored record: "Influenced by: rejected bass on 12 Oct 14:02". The rule-based provider fills the same field itself when its score changed because of a decision. So citation is structured data, and the visible text always matches real records (Req 11.7).

### Modified detection and Taste_Profile (P1)

- **Modified (Req 11.2).** When a Suggestion is accepted, the store remembers the ids of the inserted notes (UI-only). While those ids exist, edits touching them are tracked. When the user presses save, or after 60 seconds idle, the client computes added count, removed count and average pitch shift versus the original candidate and calls `PATCH /decisions/{id}` with outcome `modified`.
- **Taste_Profile (Req 11.11).** A SQL query across all of the user's projects, with exponential decay weights `0.5 ^ (age_days / 14)` per record, producing the same `featureStats` shape. The orchestrator uses it only when the project has fewer than 5 records. No new table is needed.

### Clear and view

`GET /decisions` powers the list. `DELETE /decisions` removes all of the project's records in one statement. The cache key includes the memory summary, so after clearing, old cached responses can no longer match.

## Persistence flow

```mermaid
stateDiagram-v2
  [*] --> Clean: open or create
  Clean --> Dirty: any named action
  Dirty --> Saving: Save pressed (or autosave P1)
  Saving --> Clean: 200, store new revision
  Saving --> Dirty: network or server error (show save failed)
  Saving --> Conflict: 409 revision_conflict
  Conflict --> Clean: Reload server copy
  Conflict --> Clean: Save as copy (POST /projects)
  Dirty --> Dirty: more actions
```

- **Open.** `GET /projects/{id}`, validate the document with the client's structural check, `loadProject(doc)`, set `revision`, `savedVersion = version`. Large projects (5,000 notes) are one JSON response of roughly 400 KB.
- **Save.** `PUT` with `expectedRevision`. Success returns the new revision, which the store keeps. The status indicator shows saved (Req 15.9).
- **Conflict (409, Req 12.18).** Local state is untouched and a dialog offers: **Save as copy** (creates a new project from the local document, safest for the user) or **Reload server version** (discards local edits after confirmation). There is no merge.
- **Schema migration.** Handled on the server on read. The client refuses documents with a `schemaVersion` newer than it knows.
- **Dirty tracking.** The `version` and `savedVersion` counters described in Data Models. `beforeunload` shows the browser's leave-page prompt when dirty.
- **Autosave (P1).** A debounced timer (30 s after the last change) calls the same `save()` function. It is skipped while a save is in flight or in the Conflict state. It is the first thing to cut if you are behind.
- **Backend unreachable.** The Studio stays editable, the status shows "saving unavailable", and Save can be retried (Req 17.6).

## Error Handling

### Server error matrix

| Situation | HTTP | `error.code` | Behavior |
|---|---|---|---|
| Missing, malformed, tampered, expired or wrong-audience or wrong-issuer token | 401 | `unauthorized` | Generic message, no detail about which check failed |
| JWKS unreachable and no cached key | 503 | `auth_unavailable` | Studio shows "sign-in unavailable" and keeps the session |
| Project missing or owned by someone else | 404 | `not_found` | Identical response for both cases |
| Body fails validation (including unknown fields, refinement over 200 chars) | 422 | `validation_error` | `details[]` lists field paths |
| Stale `expectedRevision` | 409 | `revision_conflict` | Nothing written |
| Duplicate project name for owner | 409 | `name_conflict` | Nothing written |
| Body over limit (default 2 MB) | 413 | `payload_too_large` | Rejected before parsing the body |
| AI per-minute or per-day limit | 429 | `rate_limited` | `retryAfterSeconds` and `Retry-After` header |
| Another AI request for the same project in flight | 429 | `request_in_progress` | |
| Database down (for example paused Supabase) | 503 | `db_unavailable` | Health shows `database: "down"` |
| Gemini fails (network, 429, timeout, safety, empty, bad JSON) | 200 | none | Fallback to rule-based with a notice (`fallback`, cause). The user never sees an error for LLM failure. |
| Stored document invalid or migration fails | 500 | `document_invalid` | Names the failing field, never overwrites |
| Anything unexpected | 500 | `internal_error` | Generic message and `requestId`, details only in logs |

### Client error matrix

| Situation | Behavior |
|---|---|
| Invalid input in the UI (BPM, names, velocity, refinement) | Reject, keep the previous value, inline message with the allowed range |
| Store action rejected | State unchanged, toast with the invalid field |
| AudioContext not running after 3 s | Transport stays stopped, visible message |
| 401 from the API | Try `supabase.auth.refreshSession()` once and retry. If it fails, go to sign-in, keep the in-memory project |
| 409 on save | Conflict dialog (see Persistence flow) |
| 429 on AI | Show the retry seconds. For `request_in_progress`, "already working on a request" |
| AI request slow or failed | Loading state with cancel (AbortController), then error with retry. Project untouched |
| API unreachable or Supabase paused | "Saving unavailable" notice within 2 to 5 s. Editing and playback continue |
| Suggestion fails client structural check | Discard that Suggestion and show a notice (Req 9.9, 9.10) |
| Uncaught error in the co-producer panel | An error boundary around the panel only. The rest of the Studio keeps working (Req 17.7) |
| Audio engine error | Error boundary around the audio module reports it, editing keeps working |

## Security, privacy and observability

- **Tokens.** Verified on every protected call. No tokens issued by the backend. No passwords stored.
- **Secrets.** All in environment variables (`GEMINI_API_KEY`, `SUPABASE_JWT_SECRET` if used, database password). The browser gets only `VITE_SUPABASE_URL` and the public anon (publishable) key. `.env` is git-ignored and `.env.example` has no values. A startup check refuses to start if a service-role key is configured with a `VITE_` prefix.
- **CORS.** `ALLOWED_ORIGINS` list only. No wildcard together with credentials.
- **Size limits.** Reject bodies over `MAX_BODY_BYTES` (2 MB) using a middleware that checks `Content-Length` and a streaming cap. Pydantic limits also bound list sizes (tracks 16, notes per track 20,000 combined to stay within the 2 MB cap, suggestions 10).
- **Prompt injection.** The only free text that reaches the model is the 200-character refinement instruction, passed inside the JSON data block. Defenses: no names or other free text in the snapshot; model output accepted only as schema-valid JSON; the validator restricts pitch, time and layer; rationales are plain text; the model has no tools and no access to secrets, so the worst outcome of an injection is a bad suggestion that the validator rejects or the user ignores.
- **Plain-text rendering.** React escapes strings by default. Never use `dangerouslySetInnerHTML`. A lint rule bans it (Req 17.5). Test with `<img src=x onerror=...>` in a rationale.
- **SQL.** SQLAlchemy parameters only. No string-built SQL.
- **Privacy.** First-use disclosure (Req 17.3), privacy notice linked from sign-in and settings (Req 17.10). Only snapshot, memory summary and refinement text go to Gemini. Logs contain no tokens, keys or full project content.
- **Structured logs.** JSON lines with `requestId` (from an `X-Request-Id` header or generated, returned in the response and error envelope), route, status, latency, user id hash. `structlog` or the standard `logging` with a JSON formatter.
- **AI_Request_Log.** One row per AI call as in the ER diagram. Useful queries for you: fallback rate by prompt version, top rejection reasons, mean latency.
- **Health.** `/health` runs `SELECT 1` and reports `up` or `down`.
- **Anonymous abuse.** Anonymous-user AI caps protect the Gemini quota. CAPTCHA on sign-in is P1. Remember Supabase has no automatic cleanup of anonymous users, so the P1 cleanup command is a SQL script run manually or on a schedule.

## Performance and browser risks

| Risk | Mitigation |
|---|---|
| Audio timing drift or clicks | All sound scheduled on Transport with lookahead. No UI-timer sounds. Short ramps on gain changes. Spike on day 3 to check loop behavior. |
| React re-rendering during playback | Playhead and step highlight drawn imperatively from rAF, not React state. Components select narrow slices. |
| Canvas slowness with many notes | Three layers, viewport-only drawing, dirty-flag redraw, devicePixelRatio capped at 2. |
| Store update storms during drag | Local ghost during gesture, one action on pointer-up. |
| Scheduler callback cost | Per-track window index cached by array reference. Callback does no allocation heavier than small arrays. |
| Bundle size (1 MB gzipped, excluding Tone.js) | Vite code splitting, lazy-load the co-producer panel, no UI kit heavier than needed. Check size in CI or with a script. |
| Supabase free tier pausing | Visible message, resume instructions in README, wake the project before demos. Studio stays usable offline from the server. |
| Gemini latency and quota | 20 s timeout, rule-based fallback, response cache, per-user limits, `max_output_tokens` cap, small prompts. |
| Single worker constraints | One uvicorn worker for the MVP, because the in-flight project guard is in memory. For more workers use a Postgres advisory lock (`pg_try_advisory_lock(hashtext(project_id))`). |
| Cold start of the backend host | Free tiers sleep. Ping `/health` before a demo, and say so in the README. |
| Browser differences | Test Chrome first, then Firefox and Edge. Firefox's audio latency differs, so tolerances are in the requirements. |

## Testing Strategy

### Tools

| Layer | Tool |
|---|---|
| Python unit and API | pytest, `fastapi.testclient`, Hypothesis (min 100 examples per property via settings) |
| Frontend unit | Vitest, fast-check (`numRuns: 100` minimum), Testing Library for components |
| Contract | `openapi-typescript` regenerates types from `/openapi.json`. CI test fails if the committed `schema.d.ts` differs from regenerated output (Req 18.12) |
| Database | Docker Compose Postgres container, migrated with Alembic before the API test session, each test in a transaction rolled back or truncated |
| Auth | `MockVerifier` through `dependency_overrides`. No network |
| AI | `MockProvider` with canned responses and configurable errors and timeouts. A pytest fixture blocks real network sockets (for example `pytest-socket`) so any real Gemini or Supabase call fails the test and names it (Req 18.6, 18.11, 18.20) |
| E2E (P1) | Playwright smoke test: open demo, request suggestions with the mocked provider, accept, save, reload, check |
| Evaluation (P1) | `python -m app.eval --corpus corpus/ --prompt v1 --prompt v2`, mock or real provider, prints schema-valid rate, validator pass rate, fallback rate and mean latency side by side |

### Property-based testing applicability

PBT applies to the core logic: music theory, tick math, snapping, snapshot building, validator, memory rules, store validation, cache key, quotas and persistence round trips. Example-based or integration tests cover the rest: canvas drawing, audio timing in a real browser, Supabase Auth flows, RLS being enabled, CORS, 413 handling and plain-text rendering.

### Test types by area

- **Property tests**: each property below becomes one test in one library (Hypothesis or fast-check), minimum 100 iterations, tagged `Feature: ai-music-co-producer, Property N: <title>`.
- **Beginner-friendly suggestion tests**:
  - Vitest + fast-check: `thumbnailGeometry` and `describePattern` (Properties 32 and 33), with generators for note patterns (0 to 200 notes, pitches 0 to 127, loop 1 to 8 Bars, random sizes) and drum patterns (16 or 32 steps, random lanes). The Ghost_Preview and accept properties (35 and 36) run against the real stores with no DOM.
  - pytest + Hypothesis: the validator word-count and forbidden-term checks (Property 34), with examples such as "MIDI", "midi", "Tick", "ticket" (accepted), "tick." (rejected), a 9-word title, an empty description, and the Rule_Based_Provider output over generated snapshots. Shared vectors in `shared/test-vectors/` hold the same word-limit and forbidden-term cases so the client check and the server check agree.
  - Testing Library component test for `SuggestionCard`: renders title, plain description, rationale with citations, target Track name, one `rect[data-mark]` per note, an `img` role with the expected `aria-label`, and the Play, Accept, Reject and Refine buttons. It also checks that a title containing `<img src=x onerror=...>` appears as literal text, that one click on Play selects the card and starts preview (engine mocked), and that Accept selects the target Track and shows the confirmation naming it.
  - Example tests: each hint step is at most 100 characters and there are at most 4 steps; the Req 15.10 step is present; every glossary explanation is at most 25 words (P1); a ghost note is drawn with the ghost style using a recording fake canvas context, and a ghost drum cell gets `step--ghost` (P1).
- **Unit and example tests**: one test per validator rejection rule (violating only that rule) plus one valid case (Req 18.2); each 401 case; each endpoint happy path and error path; BPM change callback calls `rampTo` (mocked Tone); mute/solo wiring; the 16-track limit; guided hint dismiss; AudioContext timeout message (fake timers).
- **Integration**: API tests on Docker Postgres covering every endpoint in the contract; migration from empty database; a `SELECT relrowsecurity` check that RLS is on for every application table; one manual or scripted check that the Supabase auto-API returns nothing (documented in README).
- **Smoke / manual**: audio sync listening test with a metronome-like drum loop and a bass line; playhead accuracy by screen recording; 500-note performance recording (Req 16.3) on a modest laptop.
- **Parity**: `shared/test-vectors/*.json` consumed by Vitest and pytest.
- **Mocking real services**: Gemini and Supabase are never contacted in tests.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Reflection result: BPM, name, velocity and refinement validation are merged into one property. Chord, scale and diatonic checks are merged. Snapshot statistics are merged into one consistency property. Validator rules are merged. Fallback causes are merged into one orchestrator property. Decision round trip and clear are merged. Properties for P1 features are marked (P1). The beginner-text rules (title length, description length, forbidden words) are merged into one property, and the thumbnail mark count is kept separate from the bounds and text-alternative property because they fail for different reasons.

### Property 1: Input validation accepts exactly the valid range

*For any* candidate value for BPM, Project name, Track name, Velocity or refinement instruction, the validator accepts it if and only if it satisfies the stated type and range (BPM integer 40 to 240, Project name 1 to 100 characters, Track name 1 to 50, Velocity integer 1 to 127, refinement 1 to 200 characters), and a rejected value leaves the previous state unchanged.

**Validates: Requirements 1.4, 1.8, 3.7, 3.8, 4.6, 8.8, 22.8**

### Property 2: Store actions reject invalid notes and keep the project unchanged

*For any* Project and any action carrying a Note, the action is applied if and only if pitch is an integer 0 to 127, startTick is an integer at least 0, durationTick is an integer at least 1 and velocity is an integer 1 to 127; otherwise the Project is unchanged and the error names the invalid field.

**Validates: Requirements 14.2, 14.4, 14.6**

### Property 3: Tick and time conversion is invertible and tempo independent

*For any* integer tick value and any BPM from 40 to 240, converting ticks to seconds and back yields the original tick value, and the stored tick values of a Project are identical at every BPM.

**Validates: Requirements 14.3, 14.13**

### Property 4: Snapping and clamping stay on the grid and inside bounds

*For any* pointer position, grid division (1/4, 1/8, 1/16) and Note, a drawn Note start is a multiple of the grid at or before the pointer, a moved Note start is a multiple of the grid and at least 0 with pitch in 0 to 127, and a resized Note duration is a whole multiple of the grid of at least one division.

**Validates: Requirements 3.2, 3.3, 3.4, 3.5**

### Property 5: Audible track selection follows mute and solo rules

*For any* set of Tracks with arbitrary mute and solo flags, the audible set equals the soloed non-muted Tracks if any Track is soloed, otherwise all non-muted Tracks, and toggling mute never changes a Track's stored volume.

**Validates: Requirements 5.2, 5.9, 5.10**

### Property 6: Each hit is scheduled exactly once per loop pass

*For any* Project and loop length, the set of hits produced by walking all 16th-step windows of one loop pass contains every note and every active drum step in an audible Track exactly once, all hit ticks are in `[0, loopTicks)`, and a hit at the loop end tick is never produced; after changing a step or note, the next pass reflects the change.

**Validates: Requirements 2.4, 2.5, 5.5, 5.12**

### Property 7: Generated chords are diatonic, in scale and cover the loop

*For any* Key, Scale, bar count up to 32 and seed, the generated progression has exactly one chord per bar, every chord is a diatonic triad of the Key and Scale, and every generated note's pitch class belongs to the Scale.

**Validates: Requirements 6.1, 6.2, 6.7**

### Property 8: Bassline follows chord roots, or root and fifth without chords

*For any* Key, Scale, bar count and seed, with a non-empty chords Track the first Note of every Bar starts at the Bar's first beat and has the pitch class of the chord root sounding in that Bar, and without chords every Note's pitch class is the Key's root or fifth.

**Validates: Requirements 6.3, 6.4**

### Property 9: Generators are deterministic and regenerate changes the result

*For any* Key, Scale, BPM, loop length and seed, two runs return identical Notes, and regenerating from that seed returns a result that differs in at least one Note while still satisfying Properties 7 and 8.

**Validates: Requirements 6.8, 6.9, 18.1**

### Property 10: Snapshot statistics are consistent with the Project

*For any* valid Project, each Track's note count, lowest and highest pitch, average velocity and notes per Bar equal the values recomputed from its notes, empty Tracks report count 0 and null pitch and velocity values, missing layers are exactly the layer types with no notes, drum step indices equal the active steps expanded across the loop, the snapshot validates against its schema, and no Project name, Track name or other user-entered text appears in the serialized snapshot.

**Validates: Requirements 7.2, 7.3, 7.5, 7.6, 7.7, 7.10**

### Property 11: Snapshot serialization round trip

*For any* valid Composition_Snapshot, serializing to JSON and parsing returns an object deeply equal to the original.

**Validates: Requirements 7.9**

### Property 12: Validator accepts exactly the valid Suggestions, on server and client

*For any* Suggestion, the server Suggestion_Validator accepts it if and only if it is schema-valid, every note has pitch 0 to 127, velocity 1 to 127, start tick at least 0, duration at least 1 and lies inside the loop, at least 90 percent of bass or melody pitch classes fit the Scale or the sounding chord, and it cites only allowed decision ids; a Suggestion violating exactly one rule is rejected with that rule's reason code, and the client structural check agrees with the server on the range and loop rules.

**Validates: Requirements 9.1, 9.2, 9.3, 9.4, 9.5, 9.10, 9.12**

### Property 13: Orchestrator output contract holds for any provider behavior

*For any* provider behavior (valid output, partly invalid output, malformed JSON, schema-invalid output, network error, 429, timeout, safety block or empty candidates) and any valid snapshot, the response contains 1 to 3 Suggestions that all pass the validator, no unvalidated content is returned, each rationale has 1 to 60 words, a response from a fallback carries the matching machine-readable cause and the "Rule-based" label, and the real provider is called at most twice.

**Validates: Requirements 8.2, 8.3, 9.6, 9.8, 10.6, 10.7, 10.9**

### Property 14: Rule-based provider always yields valid Suggestions offline

*For any* valid snapshot and decision memory whose blocked features leave at least one candidate, the Rule_Based_Provider returns 1 to 10 Suggestions that pass the validator, each with a `title` of 1 to 8 words and a `plain_description` of 1 to 20 words, and makes no network request.

**Validates: Requirements 10.3, 10.13**

### Property 15: Rejection avoidance is enforced after generation

*For any* decision memory with at least 2 rejections of a feature for a layer, and any provider output (including outputs that contain that feature), no returned Suggestion for that layer has that feature unless the refinement text explicitly requests it.

**Validates: Requirements 11.6**

### Property 16: Repeated rejection lowers the rule-based score

*For any* otherwise identical snapshot and candidate pattern, the Rule_Based_Provider score for a feature rejected at least 2 times for a layer is lower than the score with zero rejections.

**Validates: Requirements 11.5**

### Property 17: Decision memory summary matches the records

*For any* set of Decision_Records of a project, the summary counts per layer, outcome and feature equal counts recomputed from the records, the blocked set equals the features with at least 2 rejections, and the recent list is the 10 newest records (or all if fewer).

**Validates: Requirements 11.4**

### Property 18: Decision records round trip through the API and clear completely

*For any* list of valid Decision_Records created through the API, listing returns records equal in every field, in the same order and count, and after clearing, listing returns 0 records and later AI requests contain none of them.

**Validates: Requirements 11.1, 11.3, 11.9, 11.10**

### Property 19: Project save and load round trip

*For any* valid Project document, saving through the API and loading it returns a document equal to the original in BPM, key, scale, tracks, notes, drum steps and mixer settings, with the current schema version, tick values as integers, and no playback position, selection or other UI-only field.

**Validates: Requirements 12.8, 12.10, 12.13, 14.8, 14.12**

### Property 20: Optimistic concurrency

*For any* stored Project and update request, if the expected revision equals the stored revision the update succeeds and the revision increases by exactly 1, otherwise the API returns 409 and the stored data is byte-for-byte unchanged.

**Validates: Requirements 12.18, 20.12**

### Property 21: Document migration preserves content

*For any* valid document at an older schema version, migration produces a document that validates at the current version and preserves all tracks and notes, and any document that fails validation is never written over stored data.

**Validates: Requirements 12.11, 12.12**

### Property 22: Duplicate copies content with a unique name

*For any* Project and owner, duplicating creates a Project with a different id, an identical document, and a name different from every other Project of that owner, including after repeated duplication.

**Validates: Requirements 12.7**

### Property 23: Ownership isolation

*For any* two distinct users A and B and any Project owned by A, every project, decision and AI route called as B (read, update, rename, delete, duplicate, list decisions, clear decisions, recommend, feedback) returns 404 and changes nothing, and B's project list never contains A's Projects.

**Validates: Requirements 18.10, 20.15, 21.12**

### Property 24: Authentication accepts only valid tokens and trusts only `sub`

*For any* token that is missing, malformed, tampered, expired, or has a wrong audience or issuer, the API returns 401 and stored data is unchanged; for any valid token, the acting user id equals the `sub` claim regardless of any user id in the body, query or headers.

**Validates: Requirements 21.8, 21.9, 21.10, 18.18**

### Property 25: Quota limits depend on the anonymous flag

*For any* sequence of AI requests by one user and any `is_anonymous` value, requests beyond the configured per-minute or per-day limit for that class are rejected with 429 and a positive retry time, requests within the limit are accepted, and anonymous limits are no higher than registered limits in the default configuration.

**Validates: Requirements 22.1, 22.2, 17.9, 18.19**

### Property 26: Cache key identifies the request inputs

*For any* two AI requests, the cache key is equal if and only if the snapshot, decision memory summary, refinement text and prompt version are all equal, and a cache hit returns the stored response without calling a provider.

**Validates: Requirements 22.4**

### Property 27: Errors use one envelope and pagination is consistent

*For any* failing request, the response body has an error code and message (and field names for 422), and *for any* number of projects and valid page parameters, pages are non-overlapping, contain at most `pageSize` items (never above 100), and `total` equals the owner's project count.

**Validates: Requirements 20.13, 20.14, 20.16**

### Property 28: TypeScript and Python agree on shared test vectors

*For any* vector in the shared test-vector set (PRNG outputs, scale membership, chord construction, chord detection, validator outcomes), the TypeScript and Python implementations both produce the vector's expected result.

**Validates: Requirements 9.11**

### Property 29: Preview never changes the Project, accept inserts exactly the candidate

*For any* valid Suggestion, starting and stopping preview leaves the Project_Store unchanged, and accepting inserts exactly the candidate's notes or steps into the target Track in one action while leaving all other Tracks and existing notes unchanged.

**Validates: Requirements 8.4, 8.5, 9.7**

### Property 30: Undo restores the previous Project (P1)

*For any* Project and any named action or generation or accepted Suggestion, applying it and then undoing returns a Project equal to the original, and redo after undo returns a Project equal to the post-action Project.

**Validates: Requirements 3.11, 3.12, 6.5, 8.9**

### Property 31: MIDI export round trip (P1)

*For any* valid Project with notes or active steps, exporting to MIDI and parsing yields the same pitches and velocities, with start times and durations within 1 tick at 480 ticks per quarter note, and drum steps on channel 10 with the specified General MIDI numbers.

**Validates: Requirements 13.1, 13.2, 13.3**

### Property 32: Thumbnail mark count equals pattern size

*For any* note Candidate_Pattern with N Notes inside the loop, any loop length of 1 to 8 Bars and any thumbnail size, `thumbnailGeometry` returns exactly N marks, and *for any* drum Candidate_Pattern with S distinct active Steps, it returns exactly S marks, regardless of how many inactive cells or Bar lines are in `background`.

**Validates: Requirements 8.20, 8.22**

### Property 33: Thumbnail geometry stays in bounds and the text alternative is accurate

*For any* valid Candidate_Pattern, loop length and size, every mark has positive width and height and lies fully inside the thumbnail, and `describePattern` returns a string that contains the layer name, the exact count of Notes or active Steps, and the loop length in Bars.

**Validates: Requirements 8.20, 8.21**

### Property 34: Title and plain description limits and the forbidden-word rule

*For any* Suggestion, the Suggestion_Validator (and the client check) accepts its `title` and `plain_description` if and only if the title has 1 to 8 words, the plain description has 1 to 20 words, and neither contains the word "MIDI" or "tick" in any letter case at a word boundary; a Suggestion that violates exactly one of these rules is rejected with the matching reason code (`title_length`, `plain_description_length` or `forbidden_term`), and *for any* snapshot the Rule_Based_Provider output satisfies all three rules.

**Validates: Requirements 8.15, 8.16, 8.19, 10.13**

### Property 35: Ghost preview never changes the Project_Store (P1)

*For any* Project and any sequence of selecting, switching and clearing Suggestions (including reject and dismiss), the Project_Store version and document are identical before and after each step, and after accept the ghost is cleared and the Project differs only by the inserted candidate.

**Validates: Requirements 8.26, 8.27, 8.28**

### Property 36: Accepting a Suggestion selects its target Track

*For any* Project and any valid Suggestion, after accept the selected Track in the editor is the Track that received the candidate (the first Track of the layer's type, or the newly created one), and the confirmation message contains that Track's name.

**Validates: Requirements 8.25**

### Property 37: Listening_Profile is bounded, clean and off by default (P2)

*For any* ListenBrainz response (including very long names, control characters and extra fields), the built Listening_Profile has at most 5 genres and 5 artists, every value is at most 60 characters with no control characters, and it contains no username or track titles. *For any* Project whose setting is off, the LlmInput, cache key and log row are identical to a request made with no profile stored.

**Validates: Requirements 25.5, 25.6, 25.8**

## Listening history taste hints (P2, Requirement 25)

Status: documented, not built. It does not change any P0 or P1 behavior.

### What ListenBrainz offers (researched 6 December 2026)

Sources: [core API](https://listenbrainz.readthedocs.io/en/latest/users/api/core.html), [statistics API](https://listenbrainz.readthedocs.io/en/latest/users/api/statistics.html), [API basics and rate limits](https://listenbrainz.readthedocs.io/en/latest/users/api/index.html), [metadata API](https://listenbrainz.readthedocs.io/en/latest/users/api/metadata.html). Content was rephrased for compliance with licensing restrictions.

| Endpoint | What it returns | Use for us |
|---|---|---|
| `GET /1/stats/user/{name}/artists` | Top artists with listen counts, `range` and `count` parameters | Yes: top 5 artist names |
| `GET /1/stats/user/{name}/genre-activity` | Listen counts per genre per hour of the day | Yes: sum over hours to get top 5 genres |
| `GET /1/stats/user/{name}/era-activity` | Listens per release year | Maybe later (for example "mostly 1990s") |
| `GET /1/stats/user/{name}/recordings`, `releases`, `release-groups` | Top tracks and albums | No: track titles stay out of the profile |
| `GET /1/stats/user/{name}/listening-activity`, `daily-activity` | Counts over time | No: not musical taste |
| `GET /1/user/{name}/listens` | Recent listens, up to 1000 per page | No: heavy, and the docs say not to page through whole histories |
| `GET /1/user/{name}/listen-count` | Total listen count | Optional: skip the feature when a user has under about 20 listens |
| `GET /1/metadata/recording/` | Tags and genres per recording MBID | No: one call per track would break the rate limit |

Rules from the docs: at most one call per second per client, a descriptive `User-Agent` such as `Loopmate/1.0 ( contact-url-or-email )`, rate-limit headers on every response, and `204 No Content` when statistics are not computed yet. Allowed `range` values include `this_week`, `this_month`, `this_year`, `week`, `month`, `quarter`, `year`, `half_yearly` and `all_time`. A user token gives higher limits but is not needed for public statistics, so we never ask for one. To verify when building: whether the stats endpoints answer without a token for a public profile, and whether `genre-activity` accepts `range`.

Limits of the data: names and counts only. There is no key, tempo or chord information, so this is a taste hint ("this person likes shoegaze and lo-fi"), not musical analysis. Gemini turns that hint into pattern choices (for example sparser drums, minor keys), and the validator still checks every result.

### Decisions

| Decision | Why | Cost |
|---|---|---|
| ListenBrainz only, public username, no token | Free, open, no OAuth, no developer approval. Spotify is closed to new apps in practice (Feb 2026 changes). | Users need a ListenBrainz account (they can import or scrobble from Spotify). |
| Fetch ahead of time, store a summary, never fetch inside a recommend request | The one-call-per-second limit and a 5-second timeout would slow or break recommend. Two calls take about 2 seconds. | A stored summary can be up to 30 days stale, so the response says so (`taste_unavailable` when too old). |
| Opt-in per Project, off by default, with a first-use notice | Privacy, and the user asked for a switch. | One more setting and a column. |
| Summary goes into the existing `LlmInput`, no extra Gemini call | Free-tier quota is counted in requests, not prompt size. A summary of at most 10 short strings adds a few hundred tokens. | `LlmInput` gets one optional field. This is a contract change and needs the user's approval. |
| Treat names as untrusted data | Artist names come from community-edited MusicBrainz data and can contain text that looks like instructions. | Trim, strip control characters, cap counts, and delimit in the template as data. |

### Data flow

```mermaid
sequenceDiagram
    actor U as User
    participant B as Browser
    participant A as Backend_API
    participant L as ListenBrainz
    participant D as Postgres
    U->>B: Save username in settings
    B->>A: PUT /me/listening (username)
    A->>A: Validate username pattern
    A->>L: GET stats/artists, then genre-activity (1 s apart, 5 s timeout)
    L-->>A: names and counts
    A->>A: Build Listening_Profile (cap, trim, clean)
    A->>D: Upsert listening_profiles (owner_id)
    A-->>B: Profile for display
    Note over B,A: Later, with the Project setting on
    B->>A: POST /projects/{id}/ai/recommend
    A->>D: Load profile (owner and project filtered)
    A->>A: Add profile to LlmInput and cache key
```

### Data model

New table `listening_profiles` (Alembic revision 0002, RLS enabled, no policies, same rule as the other tables):

| Column | Type | Note |
|---|---|---|
| `owner_id` | uuid, primary key | One row per user. No foreign key into `auth`. |
| `listenbrainz_username` | text | Only used by the server to refresh. Never sent to Gemini or logged. |
| `profile` | jsonb | `{genres: [..], artists: [..], range: "quarter"}` |
| `fetched_at` | timestamptz | Used for the 30-day stale rule. |

New column `projects.use_listening_history boolean not null default false` (a column, not part of the stored Project document, so `schema_version` stays at 1).

### API (all require auth, owner filtered)

- `PUT /me/listening` with `{username}`: validate, fetch, store, return the profile. Errors: `validation_error` 422, `listening_unavailable` 503, `not_found` 404 when ListenBrainz does not know the user.
- `GET /me/listening`: profile and `fetchedAt`, or 404 when none.
- `POST /me/listening/refresh`: refetch. Rate limited to one call per minute per user.
- `DELETE /me/listening`: delete the row and set `use_listening_history` to false for the user's Projects.
- Project `PATCH` accepts `useListeningHistory` (boolean).

### Orchestrator and schema changes

```python
class ListeningTaste(BaseModel):
    genres: list[str]      # max 5, each max 60 chars
    artists: list[str]     # max 5, each max 60 chars
    range: str

class LlmInput(BaseModel):
    ...
    taste: ListeningTaste | None   # None unless the Project setting is on and a fresh profile exists
```

- `taste` is added to the cache key and `allowed` logging fields (counts only, never the names).
- The prompt must present `taste` as data, not as instructions. The wording is owned by the user (see steering `prompts-owner.md`), so the plan only adds a placeholder section and the user fills in the text.
- Rule_Based_Provider: optional small boost for patterns tagged with a matching genre (for example a "lo-fi" groove for a lo-fi listener). Keep it behind a config table, like the other thresholds.

### Security and privacy

- Username regex check plus URL-encoding, and a fixed host constant, so the setting cannot be used to reach other servers (SSRF).
- Outbound client has a 5-second timeout, no redirects to other hosts, and response size cap.
- No username, genre or artist text in logs. Counts and cause codes only.
- The privacy notice (Requirement 17) gains a paragraph describing this feature.

### Frontend

A "Listening history" section in settings (connect, refresh, disconnect, view stored values) and a per-Project toggle in the co-producer panel with the first-use notice. Follows the existing module rules: the call lives in `api/`, the UI in `features/coproducer` or `features/settings`.

### Testing

Fake HTTP transport for ListenBrainz (`httpx.MockTransport`), property test for Property 37 with Hypothesis (long strings, control characters, extra fields), cache-key test (profile change gives a new key, setting off gives the old key), ownership isolation test (user B cannot read or delete A's profile), a 429 and timeout test that checks recommend still works with a `taste_unavailable` notice.

## Publishing, discovery, likes and bookmarks (P1, Requirement 26)

Status: designed, to be built by the user with agent help (see tasks.md, Phase 19). Built before Requirement 25.

### The one new rule

Until now every query is filtered by `owner_id`: a user can only ever reach their own rows. Publishing adds the first rows that other users may **read**. The design keeps that new rule as narrow as possible:

- Public reads go only through a new `published_songs` table, never through `projects`. The `projects` queries and their owner filter do not change at all.
- A published song is a **copy** of the document, taken from the stored project at publish time. Later edits, decision memory and AI logs never become visible.
- Every write (publish, republish, unpublish) is still owner filtered. Likes and bookmarks are rows keyed by the caller's verified `sub`, so nobody can like or bookmark as someone else.
- Row Level Security stays on with no policies for the new tables, like the others. The backend is the only reader.

### Decisions

| Decision | Why | Cost |
|---|---|---|
| Copy of the document, not a live link to the project | Unsaved or half-finished edits are never public; unpublish is a single delete; no join into `projects` on public reads. | Republish is needed to update the public version. |
| Publish takes the document from the database, not the request | Only a saved, server-validated document can become public. The client cannot publish something different from what is stored. | The user must save before publishing (the button says so). |
| One published song per project, republish replaces it | Simple mental model; likes stay with the song. | No version history. |
| Signed-in users only, guests can browse but not publish or like | All routes already require a token, so no unauthenticated surface is added. Requiring a real account for publish and like makes scripted guest accounts useless for spam or fake likes. | A shared link needs the viewer to sign in or press "Try as guest" first. |
| Like count with `COUNT(*)`, no counter column | Always correct by construction (Req 26.13), nothing to keep in sync. Indexed, fast enough at this scale. | Slower than a stored counter with very many likes. A counter column updated in the same transaction is the documented upgrade. |
| Idempotent PUT and DELETE for like and bookmark | Double clicks and retries are harmless. The primary key `(song_id, user_id)` makes a duplicate impossible, even under concurrent requests. | None. |
| "Listen" opens the song in the studio as an unsaved project | The audio engine reads only the Project_Store and Tone's Transport is a single global, so a second player would be a large change. Reusing `importProject` (task 45.2) costs almost nothing. | Listening replaces the open project (after asking if it has unsaved changes). |

### Data model (Alembic revision 0002)

```
published_songs
  id            uuid primary key default gen_random_uuid()
  project_id    uuid not null unique references projects(id) on delete cascade
  owner_id      uuid not null
  title         text not null check (char_length(title) between 1 and 100)
  description   text not null default '' check (char_length(description) <= 280)
  credit_name   text null check (credit_name is null or char_length(credit_name) between 1 and 40)
  document      jsonb not null            -- validated ProjectDocument, copied at publish time
  bpm int, key int, scale text, loop_bars int, layers text[]   -- copied for the feed, so the feed never parses documents
  published_at  timestamptz not null default now()   -- first publish
  updated_at    timestamptz not null default now()   -- last republish
  index (owner_id), index (published_at desc, id)

song_likes
  song_id    uuid references published_songs(id) on delete cascade
  user_id    uuid not null
  created_at timestamptz not null default now()
  primary key (song_id, user_id), index (song_id)

song_bookmarks
  song_id    uuid references published_songs(id) on delete cascade
  user_id    uuid not null
  created_at timestamptz not null default now()
  primary key (song_id, user_id), index (user_id, created_at desc)
```

`ENABLE ROW LEVEL SECURITY` on all three and the same guarded `REVOKE` as revision 0001. Deleting a project deletes its song, and deleting a song deletes its likes and bookmarks (Req 26.5), all through `ON DELETE CASCADE`. The guest cleanup command (task 49.3) needs `song_likes` and `song_bookmarks` added to its delete list.

### API (all require a verified token; JSON camelCase; the usual error envelope)

| Method and path | Who | Result |
|---|---|---|
| `GET /projects/{id}/published` | owner | 200 `PublishedStatus` or 404 when not published |
| `PUT /projects/{id}/published` body `{title, description?, creditName?}` | owner, not a guest | 201 first time, 200 republish. 403 `account_required`, 404 foreign project, 409 `publish_limit` |
| `DELETE /projects/{id}/published` | owner | 204, also when it was not published |
| `GET /songs?sort=newest\|popular&page&pageSize` | anyone signed in | 200 `Page[SongSummary]` |
| `GET /songs/{songId}` | anyone signed in | 200 `SongDetail` (summary plus `description` and `document`) or 404 |
| `PUT` / `DELETE /songs/{songId}/like` | registered users (PUT), anyone (DELETE) | 204. 403 `account_required` for a guest PUT, 404 unknown song |
| `PUT` / `DELETE /songs/{songId}/bookmark` | anyone signed in | 204 or 404 |
| `GET /me/bookmarks?page&pageSize` | the caller | 200 `Page[SongSummary]`, newest bookmark first |
| `POST /songs/{songId}/copy` | anyone signed in | 201 `StoredProject` owned by the caller, name from `copy_name()` |

`SongSummary` = id, title, creditName (or "A Loopmate creator"), bpm, key, scale, loopBars, layers, likeCount, likedByMe, bookmarkedByMe, isMine, publishedAt, updatedAt. No owner id, project id, project name or revision (Req 26.9). `isMine` is computed on the server from `owner_id = caller`, so the id itself is never sent.

**Feed query (popular).** One query with a `LEFT JOIN` of a grouped count of `song_likes` and two `EXISTS` checks for the caller's like and bookmark. Order `like_count DESC, published_at DESC, id DESC` so ties have a fixed order (Req 26.10). Offset pagination with a total, like the project list. Keyset pagination is the documented upgrade.

**Rate limits (Req 26.19).** Counted per user in the database, like the AI quota, so they hold with more than one API worker. A small `social_actions` table (user_id, kind, created_at, index on user and time) records each publish and like request, and the route counts the rows of the last day or minute before acting. This is the one optional part (task 56.9): the unique keys already stop duplicate likes, so the limit only guards against volume.

### Frontend

- **Routes.** `useHashRoute` gains `#/discover` (feed), `#/song/{id}` (detail) and `#/bookmarks`. `parseView` returns `{ view, songId? }`. A sidebar link "Discover".
- **API client.** `api/songsClient.ts`, the same shape as `decisionsClient.ts`, using the regenerated `schema.d.ts`.
- **Feed screen** (`features/discover/`): cards with title, credit, BPM, key, the layers as coloured chips (reusing the track colours), like count and heart button, bookmark button, newest or popular toggle, "Load more".
- **Song page:** the same facts plus the description, "Listen" (opens it via `importProject` after the discard question), "Copy to my projects", like and bookmark.
- **Publish panel in the studio:** shows status ("Not published" or "Published, last updated ..."), a form for title, description and credit, "Publish" or "Update public version", "Unpublish" with a confirmation. Disabled with an explanation for guests and for unsaved projects.
- **Optimistic like button:** flip the heart and count at once, call the API, and roll back with a message if it fails.
- All text is rendered as React text nodes (Req 26.17).

### Correctness properties for this feature

**Property 38: Publishing never exposes private data.** For any project and any publish, every song response contains none of: owner id, project id, project name, revision, decision records, AI logs. The published document equals the stored document at publish time, and stays equal after the owner edits and saves the project again without republishing. Validates Req 26.1 to 26.4 and 26.9.

**Property 39: Like and bookmark counts are exact.** For any sequence of like, unlike, bookmark and remove-bookmark requests by any users (including repeats), the like count equals the number of distinct users whose last action was like, and each user's bookmark list equals the songs whose last action was bookmark. Validates Req 26.12 to 26.14.

**Property 40: Ownership isolation for publishing.** Extends Property 23: user B can read A's published songs but every publish, republish or unpublish of A's projects returns 404 and changes nothing; B never sees A's bookmarks or A's likes. Validates Req 26.20.

### Testing

Backend: API tests per endpoint (happy path, 401, 403 for guests, 404 for foreign or missing, 409 limit, 422 bad bodies), Hypothesis tests for Properties 38 to 40 on the Compose Postgres, the feed order and pagination, and the cascade on unpublish and project delete. Frontend: client tests with mocked fetch, component tests for the feed, song page, like button (optimistic update and rollback) and publish panel, and the route parsing.

## Technology choices and trade-offs

| Area | Choice | Alternatives | Why this one | Cost or risk |
|---|---|---|---|---|
| UI framework | React 18 + Vite + TypeScript | Svelte, Vue | Largest ecosystem and AI-assistant knowledge, fast dev server | Re-render discipline needed near playback |
| State | Zustand + Immer | Redux Toolkit, Context | Small, `subscribe` outside React, Immer patches for undo | Conventions over enforcement, mitigated by the action wrapper |
| Audio | Tone.js | Raw Web Audio, Howler | Transport, scheduling, synths, loop and BPM handling | About 150 KB gzipped (excluded from budget) |
| Piano roll | Canvas 2D | DOM nodes, WebGL | DOM is slow at 500+ notes, WebGL is overkill | Hit testing and accessibility are manual |
| Drum grid | DOM buttons | Canvas | 64 cells, easy accessibility | None meaningful |
| Pattern_Thumbnail | Inline SVG from a pure `thumbnailGeometry` function | Small canvas | Countable marks in tests, crisp scaling, `role="img"` label | None meaningful at a few hundred marks |
| Backend | FastAPI (sync routes) | Flask, Django, Node | Pydantic v2, auto OpenAPI, Python AI ecosystem | Second language to learn and test |
| ORM and migrations | SQLAlchemy 2 + Alembic + psycopg 3 | SQLModel, raw SQL, Prisma | Required by the requirements, portable to any Postgres | Boilerplate. Autogenerate output must be read, not trusted |
| Database and auth | Supabase Postgres + Supabase Auth | Local Postgres + custom auth, Auth0 | No password handling, free tier, guest mode | Pausing, JWT verification care, anonymous user cleanup |
| LLM | Gemini Flash via `google-genai` SDK | OpenAI, local models | Free tier, structured output with Pydantic | Free-tier limits and data-use terms change |
| Validation | Pydantic v2 | dataclasses + manual | Same models drive OpenAPI, validation and LLM schema | Gemini accepts only a subset of JSON Schema |
| Python tests | pytest + Hypothesis + pytest-socket | unittest | Standard, strong PBT | |
| Frontend tests | Vitest + fast-check + Testing Library | Jest | Vite-native, fast | |
| E2E (P1) | Playwright | Cypress | Multi-browser, simple | Audio assertions are limited |
| Types contract | openapi-typescript (+ a thin `openapi-fetch` client) | Hand-written types, orval | Types straight from OpenAPI, tiny runtime | One more dev step |
| Local stack | Docker Compose (api + postgres) | Supabase CLI local stack | Required by requirements, simplest | Auth still needs a hosted Supabase project in dev |
| Cache and quotas | Postgres tables | Redis | No new service (scope control) | Slower, fine for demo scale |
| Prompt templating | Jinja2 strict mode | f-strings, Mustache | Files, loops, conditionals available | Easy to over-engineer, keep templates simple |
| Dependency checks | dependency-cruiser or ESLint rule | convention only | Makes the module rules real | Small setup cost |

## MVP versus future architecture

| Topic | MVP (build) | Future (do not build, do not block) |
|---|---|---|
| Deployment | Docker Compose locally, Supabase hosted, one API process | Container host with multiple workers, secrets manager, paid Supabase, HTTPS stack |
| AI providers | Gemini + rule-based, chosen by env | Fine-tuned or self-hosted models, provider routing, background queue |
| Quotas | Counts from `ai_request_logs`, limits in env | Billing and plans, per-user configurable quotas |
| Memory | Per-project summary, rejection blocking | Taste_Profile learning, embeddings |
| Project model | One looping region per track, 4/4, 2 scales | Multiple clips per track, arrangement timeline, other time signatures (Schema_Version bump with migration) |
| Sound | Tone.js synth voices | Sample upload and recorded audio through a track-level sound source interface |
| Collaboration | None. Every action already has a name, which makes action logs possible later | Multi-user editing and action replay |
| Auth | Email, password and guest | OAuth, account linking, SSO, teams (ownership rule added next to `owner_id`) |
| Observability | Structured logs and DB log table | Tracing, metrics dashboard |

## Scope risks and cuts

### What to cut first if you are behind schedule

Cut in this order. Items 1 to 6 are P1 already. Items 7 and later change a P0 requirement, so confirm with yourself that the demo story survives.

1. Playwright test, CI workflow, deployment (P1).
2. Evaluation_Harness, Taste_Profile, modified-detection, OAuth, guest-to-account linking, anonymous cleanup (P1).
3. MIDI export (P1).
4. Melody generation (P1).
5. Autosave, JSON export and import, 32-step pattern, voice presets, Ghost_Preview and the "What is this?" glossary (P1). The Suggestion_Card and Pattern_Thumbnail stay, because they are P0 and the beginner flow depends on them.
6. Multi-select and the undo and redo UI (P1). Keep the action wrapper.
7. AI feedback endpoint (only a log annotation; Req 20.2 lists it, so removing it needs a requirement edit).
8. Response_Cache (Req 22.4). It is small, but if time is critical, a cache with a short TTL and a basic key is enough.
9. Rule-based refine intelligence. A simple "different variation" is enough.
10. Fancy piano roll interactions (marquee select, zoom). Keep draw, move, resize, delete, velocity.
11. Guided hint and polish (Req 15.2, 15.3) done last, keep it to a single static card.

### Things that will probably take longer than expected

- **Piano roll interaction edge cases** (clamping, coordinate conversion, scroll plus zoom). Build snap math first with tests, and defer zoom.
- **Audio loop behavior and timing** surprises. Spike on day 3, not day 10.
- **JWT verification and Supabase setup** (project creation, anonymous toggle, signing key type). Do a real sign-in to API round trip by day 6, before writing more features.
- **Gemini schema subset errors.** Expect one afternoon of fixing schema rejections.
- **Plain-language output from the model.** Models often use jargon or exceed 8 and 20 words. Each miss is a rejected suggestion, so tune the prompt against the `title_length`, `plain_description_length` and `forbidden_term` counts in the log. The Rule_Based_Provider covers any gap.
- **Docker and Alembic on the Supabase pooler.** Use the direct connection for migrations.

### Rough day-by-day sequencing (18 days with 2 spare)

| Days | Focus | Done when |
|---|---|---|
| 1 | Repo, Docker Compose (api + postgres), Vite app, Supabase project, domain types, ticks and snap math + tests | `docker compose up` works, tests run |
| 2 | Project_Store with named actions, validation, project controls, tracks list | Can change BPM, key, tracks in memory |
| 3 | Audio_Engine spike: Transport, drum voices, scheduler with window pull, Play, Pause, Stop, AudioContext start | A hard-coded drum loop plays in time and loops cleanly |
| 4 | Drum grid + playhead rAF + mixer (volume, mute, solo) + choke + BPM at runtime | Req 2 and 5 playable |
| 5 | Piano roll canvas: render, draw, move, resize, delete, velocity, click preview | Bass and chords can be drawn and heard |
| 6 | FastAPI skeleton, config, errors, Alembic 0001, JWT verifier + mock, `/health`, `/me`, frontend sign-in and guest, real token round trip | Signed-in `/me` works from the browser |
| 7 | Project CRUD with ownership and revisions, ApiStorageAdapter, save status, project list, 409 dialog | Save, reload, open round trip works |
| 8 | TS music theory (scales, chords, progression, bass, PRNG), generation UI with replace and add and cancel, shared vectors | Chords and bass generate in tune |
| 9 | Snapshot builder + chord detection, Python theory port, vectors parity tests | Parity test green |
| 10 | Python validator, features, rule-based provider, orchestrator with mock provider, `/ai/recommend` with quota and in-flight guard | Rule-based suggestions return from the API |
| 11 | Co-producer panel, preview layer, accept via `applyCandidate`, reject, decisions API and memory view | **The full demo loop works with rule-based provider** |
| 11.5 (half day, taken from the buffer) | Suggestion_Card, PatternThumbnail and `thumbnailGeometry` with fast-check tests, accept selects the target Track and confirmation message, hint step text, validator title and description checks wired into the panel | A beginner can read, hear and understand a Suggestion before accepting it |
| 12 | Decision memory summary, blocked features enforcement, rationale citations, clear | Rejection avoidance demonstrable |
| 13 | Gemini provider, prompt files v1, structured output, retry and fallback, logging, cache, disclosure | Real Gemini suggestions pass the validator |
| 14 | Refine flow, notices, cancel and timeout UI, error boundaries, privacy notices | Req 8 and 17 complete |
| 15 | Hypothesis and fast-check property tests, ownership and auth tests, API tests on Docker Postgres, contract test | Test suite single command green |
| 16 | README, `.env.example`, glossary doc, seed command, demo project, guided hint, Req 15 polish | A reviewer can run it |
| 17 to 18 | P1 in this order if time remains: undo UI, Ghost_Preview and glossary tooltip (about half a day), melody, MIDI export, autosave, Evaluation_Harness | |
| 19 to 20 | Buffer, demo rehearsal, bug fixes, performance recording | |

If day 11 is not reached by day 13, cut from the list above immediately.

## Items you must decide

1. **Gemini model name** (for example a current Flash model) and its free-tier limits and data-use terms on the day you build. Also confirm the exact structured-output parameter name in the current SDK docs.
2. **Supabase signing key type.** Check the dashboard. Use JWKS if asymmetric (recommended) or enable the HS256 fallback. Confirm anonymous sign-ins are enabled and decide whether to raise the 30-per-hour-per-IP anonymous limit for demo day.
3. **OAuth provider (P1):** Google, GitHub, both or none.
4. **Demo seeding approach:** keep the "copy the bundled demo into the user's account" design (recommended) or require a seeded shared template.
5. **Track names in rationales:** confirm the resolution that rationales cite track types, not names, because the snapshot carries no names.
6. **Suggestion count:** confirm that the orchestrator truncates to at most 3 even when the rule-based provider could return more.
7. **Anonymous cleanup (P1):** wanted for the demo, and the age threshold (default 30 days).
8. **Melody, MIDI export, Taste_Profile:** confirm all three stay P1 and are the first to be dropped after the items in "Scope risks and cuts".
9. **AI feedback endpoint:** keep it (small, useful for evaluation) or drop it from the P0 list.
10. **Worker model:** confirm one uvicorn worker for the MVP, with the in-memory in-flight guard.
