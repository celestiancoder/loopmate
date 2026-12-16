# Requirements Document

## Introduction

AI Music Co-Producer is a browser-based composition studio for beginner and intermediate music creators. It combines a small studio (drum sequencer, piano roll, synthesized playback) with an AI co-producer. The co-producer reads the structured composition (tempo, key, scale, drums, bass, chords, melody) and the user's earlier decisions, then recommends which layer to add or improve next, offers up to three explained alternatives, and learns from accepted, rejected and modified suggestions.

It is not a DAW. The target is one coherent end-to-end workflow that a solo developer can finish in 15 to 20 days.

### Priority Classification

Every requirement carries one priority. Priorities apply to the whole requirement unless an individual acceptance criterion is tagged otherwise.

- **P0**: Essential for the demo. The prototype is incomplete without it.
- **P1**: Important. Build only after all P0 items work.
- **P2**: Future. Documented so the architecture does not block it. Not built in the MVP.

### Critical Assessment of the Proposed Direction

These points are assumptions the requirements are built on. Items marked "Decision needed" materially change scope and are listed for user confirmation after this document is reviewed.

1. **Client-server architecture.** The frontend is React, TypeScript and Vite. Audio, editing and playback run entirely in the browser, and the server is never in the playback path. The backend is a Python FastAPI service (Pydantic v2 schemas, OpenAPI contract) with PostgreSQL through SQLAlchemy 2 and Alembic migrations. The deployed and demo database is a Supabase-hosted PostgreSQL. Docker Compose runs the api and a local postgres container for development and tests. Authentication is provided by Supabase Auth. Python is chosen because the AI and LLM ecosystem is Python-first and FastAPI generates the OpenAPI contract the frontend types come from. Go is no longer proposed.
2. **LLM key handling.** The Google Gemini API key lives only on the server, in an environment variable. The key is never sent to the browser, stored in a Project, or written to logs. The user supplies a free-tier key for a Gemini Flash model.
3. **The LLM does the main work, with a fallback.** The AI_Orchestrator calls the Gemini_Provider for recommendations and rationales. The deterministic Rule_Based_Provider makes the demo survive LLM outages, rate limits and missing keys. Training a custom model is out of scope.
4. **Honest trade-offs of the backend.** The backend adds deployment surface, two languages (TypeScript and Python), and a second copy of the music-theory checks, because the authoritative validation must run on the server. Shared JSON test vectors keep both copies in agreement. Free-tier Gemini has tight rate limits and data-use terms that can change, so the system keeps the Rule_Based_Provider fallback, caches responses and limits requests per user.
5. **Scope control.** The MVP is one FastAPI service, one PostgreSQL database (Supabase-hosted) and Supabase Auth. It has no microservices, no queues, no Redis and no Kubernetes.
6. **Prompt engineering is done by the user.** These requirements fix the LLM boundary (inputs, outputs, schemas, limits, failure behavior and evaluation metrics). They do not dictate prompt wording.
7. **Melody generation is P1.** Chord and bass generation are P0. Melody generation is the highest-risk generation feature and only needs to be attempted after the rest works.
8. **MIDI export is P1.** It is small once the internal model is MIDI-compatible, but it is not needed for the demo.
9. **Timing risk.** Audio must be scheduled on the Tone.js transport clock, not by UI timers. Piano roll rendering of many notes needs a canvas or similarly efficient approach. These risks are covered by the non-functional requirements.
10. **Supabase for database and authentication.** The Backend_API reaches the database with a standard Postgres connection string through SQLAlchemy 2 and Alembic. It does not use a Supabase client library for data access, so the code stays portable to any Postgres. Alembic is the only schema migration mechanism. Docker Postgres may be used for local development and tests. Supabase is used for the deployed and demo environment.
11. **Authentication with Supabase Auth (P0).** The React frontend signs in with the Supabase JS client and sends the Supabase Access_Token as a Bearer token to the Backend_API. The Backend_API verifies the token on every protected call (signature, expiry, audience, issuer) and reads the user id from the `sub` claim. It never trusts a user id from the request body, stores no passwords and issues no tokens of its own. Token refresh is handled by the Supabase client.
12. **Guest mode for demos (P0).** A "Try as guest" button uses Supabase anonymous sign-in. Guests are real Supabase users on the same Bearer-token path with the same ownership isolation. The only difference is an optional `is_anonymous` claim that the Backend_API reads to apply stricter AI limits.
13. **Where data lives.** Alembic-managed application tables live in the `public` schema. Users live in Supabase's `auth` schema. Application tables store `owner_id` as a UUID column taken from the token's `sub` claim, with no cross-schema foreign key into the `auth` schema. This keeps migrations and tests portable to plain Postgres. The cost is that deleting a user does not cascade, so a cleanup command (Requirement 21) removes orphaned data.
14. **Row Level Security.** Supabase exposes tables through its auto-generated API. Row_Level_Security is therefore enabled on every application table with no public policies. The Backend_API connects with a server-side database role and enforces ownership itself. The Supabase service-role key and the database password are server-side secrets only.
15. **Honest trade-offs of Supabase.** Auth during development needs internet access and a Supabase project. Free-tier projects may pause after a period of inactivity, which would break sign-in and saving until the project is resumed. JWT verification must be implemented correctly, because a mistake there is a security hole. Anonymous users can accumulate in the project, so cleanup and abuse protection are needed. Row_Level_Security must be configured correctly, or the auto-generated API could expose data. The Supabase dependency is accepted for the extra security and account features it provides without writing password handling.

### Decisions Confirmed by the User

- The MVP has a real backend (FastAPI) with a Supabase-hosted PostgreSQL database. Local-only storage is not acceptable. Docker Postgres is allowed for local development and tests.
- Authentication uses Supabase Auth from the start (P0): email and password sign-up and sign-in, and a "Try as guest" mode through Supabase anonymous sign-in. Google or GitHub OAuth is P1.
- The Backend_API verifies the Supabase Access_Token and does not issue its own tokens or store passwords.
- Guests get stricter AI quotas than registered users and see a banner that their projects are tied to this browser and can be lost.
- Row_Level_Security is enabled on all application tables with no public policies. The Backend_API enforces ownership.
- The LLM is Google Gemini (free tier, Flash model), called only from the server.
- Training a custom model is out of scope.
- The user writes and tunes the Prompt_Templates and model parameters.

Open questions are listed in the Open Decisions section at the end of this document.

### Explicit MVP Boundaries

Out of scope for every priority level of the MVP: professional mixing (EQ, compression, sends, automation), audio recording, VST or plugin support, mastering, collaboration, AI vocals, waveform editing and sample uploads. User accounts (Supabase Auth, email and password) and guest mode (Supabase anonymous sign-in) are in scope (P0). Collaboration remains out of scope.

## Glossary

- **Studio**: The React and TypeScript web application as a whole.
- **Project**: The saved composition, including settings, tracks, notes and decision history.
- **Project_Store**: The single in-memory source of truth for the current Project. All UI, audio and AI components read from it and change it only through defined actions.
- **BPM**: Beats per minute, the tempo of the composition.
- **Key**: The tonal centre of the music, for example C or F sharp.
- **Scale**: The set of notes that sound "in tune" with the Key, for example major or natural minor.
- **Step**: One cell of the Drum_Sequencer grid. A 16-step bar divides one bar of 4 beats into sixteenth notes.
- **Drum_Sequencer**: The 16-step grid for the drum lanes Kick, Snare, Closed_Hi_Hat and Open_Hi_Hat.
- **Piano_Roll**: The note editor where pitch runs vertically and time runs horizontally.
- **Note**: A single sound event with a pitch, start time, duration and Velocity.
- **MIDI_Pitch**: A whole number from 0 to 127 identifying a pitch. 60 is middle C.
- **Velocity**: How hard a note is played, from 1 to 127. Higher values sound louder.
- **Track**: One instrument layer. Types are drums, bass, chords, melody and lead.
- **Clip**: A block of Notes or drum Steps on a Track. The MVP uses one looping region per Track.
- **Bar**: One measure of music. The MVP uses 4/4 time, so one Bar has 4 beats.
- **Loop_Region**: The range of Bars that repeats during playback.
- **Synth_Voice**: A sound created by code (Tone.js synthesizer) instead of a recorded sample.
- **Audio_Engine**: The component that turns Project data into sound using Tone.js and the Web Audio API.
- **Transport**: The Tone.js master clock that starts, pauses, stops and loops playback and schedules sounds ahead of time.
- **Playhead**: The moving marker that shows the current playback position.
- **Mixer_Controls**: Per-Track volume, mute and solo. This is not a full mixing console.
- **Mute**: Silences one Track.
- **Solo**: Plays only the Solo-marked Tracks.
- **Music_Theory_Library**: Deterministic code for scales, chords, note generation and compatibility checks. A TypeScript version runs in the browser and a Python version runs on the server. Neither calls an LLM.
- **Chord_Progression**: A sequence of chords, usually one per Bar, for example C, Am, F, G.
- **Bassline**: A low-pitched Track that usually follows the chord roots.
- **Melody**: A single-note-at-a-time tune that sits on top of the chords.
- **Composition_Snapshot**: A structured JSON summary of the Project (BPM, Key, Scale, per-Track statistics, chord list, density, register range, layers present). It is the only music description sent to the AI.
- **Co_Producer**: The feature that analyses the Composition_Snapshot and produces Suggestions.
- **Suggestion**: One structured proposal from the Co_Producer: target layer, a plain-language title (1 to 8 words), a plain-language description (at most 20 words), a rationale, and a Candidate_Pattern.
- **Suggestion_Card**: The visual block that shows one Suggestion in the Co_Producer panel: title, plain description, rationale, Pattern_Thumbnail, target Track name, and the Play/Audition, accept, reject and refine actions.
- **Pattern_Thumbnail**: A small picture of a Candidate_Pattern drawn from the pattern data on a canvas or SVG: a piano-roll-style view for note patterns and a step-grid view for drum patterns. It is colour-coded by layer and does not need the main editor.
- **Ghost_Preview**: A faded, translucent display of a selected Suggestion's Candidate_Pattern on its target Track in the Piano_Roll or Drum_Sequencer. It is drawn from the Suggestion and is not stored in the Project_Store.
- **Candidate_Pattern**: Notes or drum Steps proposed by a Suggestion, not yet applied to the Project.
- **Suggestion_Validator**: The deterministic server-side component, part of the AI_Orchestrator, that checks a Suggestion against the schema and music-theory rules before it is returned to the client. The client performs additional structural sanity checks.
- **AI_Provider**: A server-side interface (Python Protocol or abstract base class) with interchangeable implementations that turns a Composition_Snapshot and Decision_Memory summary into raw Suggestions.
- **LLM_Provider**: An AI_Provider implementation that calls a hosted language model.
- **Gemini_Provider**: The first LLM_Provider. It calls Google Gemini from the server.
- **Rule_Based_Provider**: A Python AI_Provider implementation that works with deterministic rules and needs no network.
- **Backend_API**: The FastAPI service that exposes the REST/JSON API under /api/v1.
- **Database**: The PostgreSQL database used by the Backend_API. It is Supabase-hosted PostgreSQL in the deployed and demo environment and a Docker Compose Postgres container in local development and tests.
- **Supabase_Project**: The hosted Supabase project that provides the Database and Supabase_Auth.
- **Supabase_Auth**: The Supabase authentication service. It handles sign-up, sign-in, password hashing, verification emails, password resets, anonymous sign-in and token refresh.
- **Access_Token**: The Supabase-issued JWT that the frontend sends as a Bearer token to the Backend_API. The `sub` claim holds the user id (UUID).
- **User_Account**: A Supabase_Auth identity registered with email and password (P0) that can own Projects. The identity may also come from an OAuth provider (P1).
- **Anonymous_User**: A guest identity created by Supabase anonymous sign-in. It is a real Supabase_Auth user whose Access_Token carries `is_anonymous` set to true.
- **Row_Level_Security**: The PostgreSQL feature that restricts table rows by policy. It is enabled on all application tables with no public policies, so the Supabase auto-generated API exposes no application data.
- **AI_Orchestrator**: The server-side component that builds prompts, calls the AI_Provider, validates output, retries, falls back, and logs each AI call.
- **Prompt_Template**: Versioned prompt text stored as a file separate from code. The user owns and edits it.
- **Structured_Output**: JSON output from the LLM that is constrained by a schema.
- **AI_Request_Log**: The stored record of each AI call: prompt version, provider, model, latency, token counts, outcome, fallback cause and validation rejection reasons. It contains no secrets.
- **Evaluation_Harness**: An offline script (P1) that runs a fixed set of Composition_Snapshots through the AI_Orchestrator and reports validity metrics.
- **Response_Cache**: A server-side store of AI responses keyed by a hash of the request inputs, with a time-to-live.
- **Decision_Record**: A stored entry describing one user response to a Suggestion: accepted, rejected, refined or modified, with the layer, pattern features and optional edit summary.
- **Decision_Memory**: The persisted collection of Decision_Records for a Project, plus derived preference summaries.
- **Taste_Profile**: A derived user-level preference summary across all of a user's Projects (P1).
- **Published_Song**: A read-only copy of a saved Project that its owner made public, with a title, an optional description and an optional credit name (P1, Requirement 26).
- **Song_Feed**: The list of all Published_Songs, ordered by newest or by most likes (P1, Requirement 26).
- **Like**: A public mark by one signed-in user on one Published_Song. At most one per user and song.
- **Bookmark**: A private mark by one user on one Published_Song, so that the user can find it again. Only that user sees it.
- **Listening_Profile**: A short summary (up to 5 genres and 5 artist names) built from a user's public ListenBrainz statistics, used as an opt-in style hint (P2, Requirement 25).
- **Storage_Adapter**: A frontend interface for saving and loading Projects. The MVP implementation is ApiStorageAdapter, a REST API client for the Backend_API.
- **Schema_Version**: An integer stored in each saved Project so older documents can be migrated.
- **Optimistic_Concurrency**: A revision number on each stored Project that lets the server detect a save based on an outdated copy.
- **Latency_Compensation**: Scheduling audio slightly ahead of the current time so playback stays steady even when the browser is busy.

## Requirements

### Requirement 1: Project Controls (P0)

**User Story:** As a beginner creator, I want to set tempo, key and scale for my song, so that every tool works in the same musical context.

#### Acceptance Criteria

1. THE Studio SHALL provide controls to set BPM to an integer from 40 to 240 inclusive, with a default of 120.
2. THE Studio SHALL provide controls to select a Key from the 12 chromatic pitch classes (C, C#, D, D#, E, F, F#, G, G#, A, A#, B) and a Scale from at least major and natural minor, with defaults of C and major.
3. WHEN the user changes BPM during playback, THE Audio_Engine SHALL apply the new BPM to the Transport within 100 ms and without stopping or restarting playback.
4. IF the user enters a BPM that is outside 40 to 240, is non-integer, or is non-numeric, THEN THE Studio SHALL reject the value, keep the previous BPM, and display an error message indicating the valid range of 40 to 240.
5. WHEN the user changes the Key or Scale, THE Piano_Roll SHALL update its in-scale note highlighting within 100 ms.
6. WHEN the user changes the Key or Scale, THE Studio SHALL leave the pitch, start position, and duration of all existing Notes unchanged.
7. WHEN the user creates a new Project, THE Studio SHALL create it with a user-editable name of 1 to 100 characters, a BPM of 120, a Key of C, a Scale of major, and four empty Tracks of types drums, bass, chords and melody.
8. IF the user submits a Project name that is empty or longer than 100 characters, THEN THE Studio SHALL reject the name, keep the previous name, and display an error message indicating the allowed length of 1 to 100 characters.

### Requirement 2: Drum Sequencer (P0)

**User Story:** As a beginner creator, I want to click a grid to build a drum beat, so that I can lay down rhythm without music-reading skills.

#### Acceptance Criteria

1. THE Drum_Sequencer SHALL display a grid of 16 Steps per lane, with exactly four lanes labeled Kick, Snare, Closed_Hi_Hat and Open_Hi_Hat, and with every Step initially inactive in a new Project.
2. WHEN the user clicks a Step, THE Drum_Sequencer SHALL toggle that Step between active and inactive, show the new state visually within 100 ms, and update the Project_Store within 100 ms.
3. WHILE the Transport is playing, THE Drum_Sequencer SHALL highlight the current Step so that the highlight changes to a Step no more than 50 ms before or after that Step's audible onset, and SHALL remove the highlight from the previous Step.
4. WHEN a Step becomes active during playback, THE Audio_Engine SHALL play that Step on its next occurrence in the loop without stopping or restarting the Transport and without changing the tempo or position of the Transport.
5. WHEN a Step becomes inactive during playback, THE Audio_Engine SHALL NOT play that Step on its next occurrence in the loop and SHALL NOT stop or restart the Transport.
6. WHEN an active Step is triggered, THE Audio_Engine SHALL play the Synth_Voice assigned to that Step's lane.
7. WHEN a Closed_Hi_Hat Step is triggered while an Open_Hi_Hat sound is still sounding, THE Audio_Engine SHALL stop the Open_Hi_Hat sound within 20 ms of the Closed_Hi_Hat onset.
8. IF the Project_Store update fails after a Step click, THEN THE Drum_Sequencer SHALL revert that Step to its previous state and display an error indication to the user.
9. WHERE the user selects a 32-step pattern length, THE Drum_Sequencer SHALL display 32 Steps per lane, grouped as two Bars of 16 Steps, and SHALL preserve the active and inactive state of the existing first 16 Steps. (P1)

### Requirement 3: Piano Roll Note Editing (P0)

**User Story:** As an intermediate creator, I want to draw and edit notes on a piano roll, so that I can write basslines, chords and melodies by hand.

#### Acceptance Criteria

1. THE Piano_Roll SHALL display MIDI_Pitch values 0 to 127 on the vertical axis, time on the horizontal axis, grid lines at every beat, a heavier grid line at every Bar boundary, and a Playhead marking the current playback position.
2. WHEN the user clicks an empty grid cell with the draw tool, THE Piano_Roll SHALL add one Note whose start time is snapped to the nearest grid division at or before the click position, whose MIDI_Pitch is the integer pitch row clicked, whose length is one grid division, and whose Velocity is 100.
3. WHEN the user drags a Note and releases it, THE Piano_Roll SHALL move the Note so that its start time is snapped to the nearest grid division and its MIDI_Pitch is an integer from 0 to 127.
4. IF a Note drag would place the Note's start time before 0 or its MIDI_Pitch outside 0 to 127, THEN THE Piano_Roll SHALL clamp the Note to the nearest valid start time and MIDI_Pitch.
5. WHEN the user drags the right edge of a Note and releases it, THE Piano_Roll SHALL set the Note length to a whole multiple of the current grid division, with a minimum of one grid division.
6. WHEN the user selects a Note and presses Delete or Backspace, THE Piano_Roll SHALL remove the selected Note.
7. WHEN the user enters a Velocity for a selected Note, THE Piano_Roll SHALL store the value if it is an integer from 1 to 127.
8. IF the entered Velocity is not an integer from 1 to 127, THEN THE Piano_Roll SHALL reject the entry, keep the previous Velocity, and display an indication that the value is out of range.
9. WHEN the user clicks a Note, THE Piano_Roll SHALL play a preview of the Note's MIDI_Pitch through the Audio_Engine, starting within 100 ms of the click and lasting until the mouse button is released or 1 second has elapsed, whichever is first.
10. THE Piano_Roll SHALL provide selectable grid divisions of 1/4, 1/8 and 1/16 of a beat-based bar, with 1/16 as the default.
11. WHEN the user performs an edit to a Note or Step, THE Studio SHALL record the edit as one undo history entry, and WHEN the user triggers undo or redo, THE Studio SHALL revert or reapply the most recent entry, retaining at least 50 history entries. (P1)
12. WHEN the user selects multiple Notes and drags or presses Delete or Backspace, THE Piano_Roll SHALL move or remove all selected Notes together as one undo history entry, preserving their relative positions when moving. (P1)

### Requirement 4: Multiple Instrument Tracks (P0)

**User Story:** As a creator, I want separate tracks for different instruments, so that I can build a layered arrangement.

#### Acceptance Criteria

1. THE Studio SHALL support from 1 to 16 Tracks in one Project.
2. IF the Project already contains 16 Tracks and the user adds a Track, THEN THE Studio SHALL reject the addition, keep the existing Tracks unchanged, and display a message indicating the 16-Track limit has been reached.
3. THE Studio SHALL provide Track types drums, bass, chords, melody and lead, each with a default Synth_Voice.
4. WHEN the user selects a Track, THE Piano_Roll SHALL show the Notes of that Track within 100 ms and SHALL show no Notes from any other Track.
5. WHEN the user adds a Track, THE Studio SHALL create it with an identifier unique within the Project and a default name that the user can edit.
6. IF the user enters a Track name that is empty or longer than 50 characters, THEN THE Studio SHALL reject the name, keep the previous name, and display a message indicating the valid length of 1 to 50 characters.
7. WHEN the user requests deletion of a Track, THE Studio SHALL display a confirmation prompt that identifies the Track by name before any change is made.
8. WHEN the user confirms deletion of a Track, THE Studio SHALL remove the Track and all of its Notes from the Project.
9. IF the user cancels the deletion confirmation, THEN THE Studio SHALL keep the Track and its Notes unchanged.
10. WHERE the user selects a different Synth_Voice preset for a Track, THE Audio_Engine SHALL use that preset for that Track only, starting with the next Note played. (P1)

### Requirement 5: Arrangement Playback (P0)

**User Story:** As a creator, I want to hear all tracks together in sync, so that I can judge how the layers fit.

#### Acceptance Criteria

1. THE Studio SHALL provide play, pause and stop controls, each operable by pointer click and each showing its active state (play highlighted while playing, pause highlighted while paused).
2. WHEN the user presses play, THE Audio_Engine SHALL start the Transport within 100 ms and play all audible Tracks from the current position, where audible means not muted and, if any Track is soloed, soloed.
3. WHEN the user presses pause while the Transport is playing, THE Audio_Engine SHALL silence all output within 100 ms and retain the current position, so that the next play resumes from that position.
4. WHEN the user presses stop, THE Audio_Engine SHALL silence all output within 100 ms and set the position to the start of the Loop_Region.
5. WHILE looping is enabled and the Transport is playing, THE Audio_Engine SHALL return from the end of the Loop_Region to its start with no silent gap longer than 10 ms and without triggering any Note or Drum_Sequencer step more than once at the loop point.
6. THE Studio SHALL provide a Loop_Region length selectable in whole Bars from 1 to 8, with a default of 4 Bars.
7. THE Audio_Engine SHALL schedule the Drum_Sequencer and all Piano_Roll Tracks on one shared Transport, so that simultaneous events start with a timing offset of no more than 10 ms between Tracks.
8. WHEN the user sets a Track volume, THE Audio_Engine SHALL apply the new value within 50 ms, without stopping playback, over a range from 0 (silent) to 1 (full scale).
9. WHEN the user mutes a Track, THE Audio_Engine SHALL silence that Track within 50 ms and keep its stored volume value unchanged, so that unmuting restores the previous volume.
10. WHEN the user solos one or more Tracks, THE Audio_Engine SHALL play only the soloed Tracks and silence all other Tracks, including unmuted ones, until all solos are cleared.
11. IF the browser blocks audio until a user gesture, THEN THE Studio SHALL start the audio context on the first play action, and IF the audio context is not running within 3 seconds, THEN THE Studio SHALL leave the Transport stopped, keep Project data unchanged, and display a visible message indicating that audio could not start.
12. THE Audio_Engine SHALL read Project data from the Project_Store and SHALL NOT own a separate copy of Notes, so that a Note edited in the Project_Store is heard on the next playback pass without any additional sync action.
13. IF the user presses play while the Project contains no Notes or Drum_Sequencer steps in any audible Track, THEN THE Studio SHALL run the Transport silently and without error, with the position advancing through the Loop_Region.

### Requirement 6: Music Theory Library and Generation (P0)

**User Story:** As a beginner creator, I want the app to generate chords and basslines that fit my song, so that I get musical starting points that I can edit.

#### Acceptance Criteria

1. THE Music_Theory_Library SHALL provide pure functions (no side effects, same output for same input) for scale note sets, diatonic chords, chord construction and in-scale checks for each of the 12 Keys and each supported Scale.
2. WHEN the user requests a Chord_Progression, THE Studio SHALL generate a progression that spans the full Loop_Region, with exactly one chord per Bar by default, using only diatonic chords of the current Key and Scale, and SHALL complete generation within 500 ms for a Loop_Region of up to 32 Bars.
3. WHEN the user requests a Bassline and the Project contains a chords Track that contains at least one Note, THE Studio SHALL generate a Bassline in which the first Note of every Bar starts at beat 1 of that Bar and has the root pitch class of the chord sounding in that Bar.
4. WHEN the user requests a Bassline and the Project contains no chords Track or no chords Track contains Notes, THE Studio SHALL generate a Bassline using only the root and fifth pitch classes of the current Key.
5. WHEN generation completes, THE Studio SHALL insert the generated Notes into the target Track as ordinary Notes that the user can move, resize, delete and change the velocity of, and SHALL make the insertion undoable as a single undo step.
6. WHEN the user requests generation for a Track that already contains at least one Note, THE Studio SHALL present a choice of replace, add or cancel before changing the Track, and SHALL leave the Track unchanged if the user selects cancel or dismisses the choice.
7. FOR ALL 12 Keys and all supported Scales, THE Music_Theory_Library SHALL generate chord Notes whose pitch classes all belong to the chosen Scale.
8. WHEN generation is requested twice with the same seed, Key, Scale, BPM and Loop_Region, THE Music_Theory_Library SHALL return identical output (same Notes, same pitches, start positions, durations and velocities).
9. WHERE the user selects a random seed or presses regenerate, THE Music_Theory_Library SHALL use a new seed different from the previous one and SHALL return a result that differs from the previous result in at least one Note while satisfying criteria 2, 3, 4 and 7. (P0)
10. WHEN the user requests a Melody, THE Studio SHALL generate a Melody in which at least 90 percent of Note pitches are in the current Scale and every Note pitch falls within the configured register range, which defaults to MIDI notes 60 to 84 and can be set by the user within MIDI notes 0 to 127. (P1)
11. WHEN the user requests a Melody and a chords Track that contains Notes exists, THE Music_Theory_Library SHALL place a Note on beat 1 of each Bar whose pitch class is a chord tone of the chord sounding in that Bar. (P1)
12. IF generation fails or the Loop_Region has zero length, THEN THE Studio SHALL leave the target Track unchanged and SHALL display an error message indicating that generation could not be completed and the reason.

### Requirement 7: Composition Snapshot (P0)

**User Story:** As a creator, I want the co-producer to understand what I have already written, so that its advice is specific to my song.

#### Acceptance Criteria

1. WHEN the Co_Producer is invoked, THE Studio SHALL build a Composition_Snapshot from the current state of the Project_Store within 200 ms for a Project with up to 8 Tracks and 4 Bars.
2. THE Composition_Snapshot SHALL include BPM, Key, Scale, Loop_Region length in Bars, and for each Track: type, Note count, lowest MIDI_Pitch, highest MIDI_Pitch, average Velocity (rounded to the nearest integer from 1 to 127), and note density per Bar (Notes per Bar, rounded to 2 decimal places).
3. IF a Track contains zero Notes, THEN THE Composition_Snapshot SHALL report a Note count of 0 for that Track and SHALL set its lowest MIDI_Pitch, highest MIDI_Pitch, and average Velocity to null.
4. WHERE a chords Track contains at least one Note, THE Composition_Snapshot SHALL include the detected chord list for each Bar, with an empty list for any Bar in which no chord is detected.
5. THE Composition_Snapshot SHALL include the active-step pattern of each drum lane as an ordered list of step indices, from 0 to the last step of the Loop_Region, that contain a hit.
6. THE Composition_Snapshot SHALL include a list of missing layers, where each entry is one of drums, bass, chords or melody and a layer is missing when no Track of that type contains at least one Note.
7. THE Composition_Snapshot SHALL be serializable to JSON and SHALL pass validation against the Composition_Snapshot schema.
8. IF a Composition_Snapshot fails schema validation, THEN THE Studio SHALL NOT send it to the Co_Producer, SHALL display an error message indicating that the snapshot is invalid, and SHALL leave the Project_Store unchanged.
9. FOR ALL valid Projects, serializing a Composition_Snapshot to JSON then parsing it SHALL produce an object deeply equal to the original (round-trip property).
10. THE Composition_Snapshot SHALL contain no free-text description of the music written by the user or by the model, including Track names, Project titles, and user-entered labels.
11. THE Composition_Snapshot SHALL be 4,000 tokens or fewer, as counted by the tokenizer of the model used by the Co_Producer, for a Project with 8 Tracks and 4 Bars.

### Requirement 8: AI Co-Producer Recommendations (P0)

**User Story:** As a beginner creator, I want the co-producer to tell me what to add next and show me options, so that I can develop my idea without being stuck.

#### Acceptance Criteria

1. WHEN the user requests co-producer help, THE Co_Producer SHALL analyze the Composition_Snapshot and identify exactly one target layer to add or improve, and return Suggestions within 30 seconds, because the server may retry or fall back before it responds.
2. WHEN the Co_Producer returns recommendations, THE Co_Producer SHALL return between 1 and 3 Suggestions, each with a distinct Candidate_Pattern.
3. THE Co_Producer SHALL give each Suggestion a target layer, a Candidate_Pattern, and a rationale of 1 to 60 words that refers to at least one concrete value from the Composition_Snapshot (such as tempo in BPM, key, scale, or the name of an existing Track).
4. WHEN the user selects a Suggestion, THE Studio SHALL play a preview of the Candidate_Pattern together with the existing Tracks without changing the Project, and SHALL stop the preview when the user selects another Suggestion, accepts, rejects, or stops playback.
5. WHEN the user accepts a Suggestion, THE Studio SHALL insert the Candidate_Pattern into the target Track as editable Notes or Steps, and SHALL remove the accepted Suggestion from the list.
6. WHEN the user rejects a Suggestion, THE Studio SHALL leave the Project unchanged and remove the Suggestion from the list.
7. WHEN the user chooses to refine a Suggestion and enters an instruction of 1 to 200 characters, THE Co_Producer SHALL return a new Suggestion that preserves the Suggestion's target layer unless the instruction names a different layer.
8. IF the user enters a refinement instruction that is empty or longer than 200 characters, THEN THE Studio SHALL reject the instruction, show an error indicating the allowed length of 1 to 200 characters, and keep the original Suggestion and the entered text unchanged.
9. WHEN the user requests undo after accepting a Suggestion, THE Studio SHALL remove the inserted Candidate_Pattern and restore the Project to its state before the insertion (P1 if undo is not P0-ready).
10. WHILE a Suggestion request is in progress, THE Studio SHALL display a loading indicator and a cancel action, and WHEN the user cancels, THE Studio SHALL abort the HTTP request, the Backend_API SHALL discard the result, and the Studio SHALL leave the Project and existing Suggestions unchanged.
11. IF a Suggestion request fails or does not complete within 30 seconds, THEN THE Studio SHALL remove the loading state, show an error indicating the request failed with a retry action, and leave the Project unchanged.
12. THE Co_Producer SHALL NOT be invoked for individual note edits, drum toggles or playback events.
13. WHEN the user requests co-producer help or refinement, THE Studio SHALL send the request to the Backend_API (Requirement 20) and SHALL NOT call any LLM directly.
14. WHILE a Suggestion request is in progress, THE Studio SHALL keep playback and editing responsive and SHALL NOT make either wait on the network.
15. THE Co_Producer SHALL give each Suggestion a structured `title` of 1 to 8 words and a structured `plain_description` of 1 to 20 words, written in plain language that describes what the pattern does for the song (for example "Bass line that follows the root notes of your chords"), using music jargon only where no plain wording exists.
16. WHEN the Suggestion_Validator checks a Suggestion, THE Suggestion_Validator SHALL discard the Suggestion if `title` is missing or outside 1 to 8 words, or if `plain_description` is missing or outside 1 to 20 words, and SHALL record the rejection reason in the AI_Request_Log, in the same way as for the rationale.
17. THE Studio SHALL render `title` and `plain_description` as plain text, so that any markup or HTML in these fields is shown as literal characters and is never interpreted.
18. THE Suggestion_Card SHALL show the `title` and the `plain_description` as its primary description, and SHALL NOT show raw MIDI_Pitch numbers or tick values in that primary description.
19. IF `title` or `plain_description` contains the text "MIDI" or "tick" (case-insensitive), THEN THE Suggestion_Validator SHALL discard the Suggestion.
20. THE Suggestion_Card SHALL show a Pattern_Thumbnail of the Candidate_Pattern, drawn from the pattern data without the main editor, with the pitch range and loop length scaled to fit the thumbnail, a piano-roll-style view for note patterns and a step-grid view for drum patterns.
21. THE Pattern_Thumbnail SHALL be colour-coded by layer, SHALL be understandable without text labels, and SHALL have an accessible text alternative that states the layer, the number of notes or active steps, and the length in Bars.
22. FOR ALL note Candidate_Patterns with N Notes, THE Pattern_Thumbnail SHALL show N distinct marks, and FOR ALL drum Candidate_Patterns with S active Steps, THE Pattern_Thumbnail SHALL show S distinct highlighted cells.
23. THE Suggestion_Card SHALL show a visible Play/Audition button and the name of the Track to which the Suggestion will be added.
24. WHEN the user clicks the Play/Audition button once, THE Studio SHALL start the preview in criterion 4 and mark that Suggestion as selected, with no further click needed.
25. WHEN the user accepts a Suggestion, THE Studio SHALL select the target Track in the editor so that the inserted Notes or Steps are visible, and SHALL display a confirmation that names the Track and tells the user that the notes can be clicked and dragged to edit.
26. WHERE Ghost_Preview is built, WHEN the user selects a Suggestion, THE Studio SHALL show its Notes or Steps as a faded, translucent Ghost_Preview in a style distinct from normal Notes on the target Track in the Piano_Roll or Drum_Sequencer. (P1)
27. WHERE Ghost_Preview is built, THE Studio SHALL leave the Project_Store unchanged while a Ghost_Preview is shown, so that the Project_Store version before and after showing or removing a Ghost_Preview is identical. (P1)
28. WHERE Ghost_Preview is built, WHEN the user accepts the Suggestion, THE Studio SHALL convert the Ghost_Preview into normal Notes or Steps, and WHEN the user selects another Suggestion, rejects the Suggestion or dismisses it, THE Studio SHALL remove the Ghost_Preview. (P1)
29. WHERE plain-language help is built, THE Suggestion_Card SHALL provide a "What is this?" tooltip or link for music terms used on the card, such as bass line, chords and hi-hat, each explained in at most 25 words of plain language. (P1)

### Requirement 9: Suggestion Validation and Safe Application (P0)

**User Story:** As a creator, I want AI suggestions to always be playable and musically valid, so that an AI mistake never breaks my song.

#### Acceptance Criteria

1. WHEN an AI_Provider returns a response, THE Suggestion_Validator, running on the server in the AI_Orchestrator, SHALL validate the response against the defined Structured_Output schema and SHALL treat a response as schema-invalid if any required field is missing, has the wrong type, or if the response contains more than 10 Suggestions.
2. WHEN a response is schema-valid, THE Suggestion_Validator SHALL check that every Candidate_Pattern Note has an integer MIDI_Pitch from 0 to 127 inclusive, an integer Velocity from 1 to 127 inclusive, a start time greater than or equal to 0 and a duration greater than 0.
3. WHEN a response is schema-valid, THE Suggestion_Validator SHALL check that every Candidate_Pattern Note starts at or after the Loop_Region start and ends at or before the Loop_Region end.
4. WHEN a bass or melody Suggestion is validated, THE Suggestion_Validator SHALL check that at least 90 percent of its Candidate_Pattern Note pitches, compared by pitch class, belong to the current Scale or to the chord sounding at the start time of that Note.
5. IF a Suggestion fails any validation check, THEN THE Suggestion_Validator SHALL discard that Suggestion, SHALL NOT display it to the user, and SHALL leave the Project_Store unchanged.
6. IF all Suggestions in a response fail validation, THEN THE AI_Orchestrator SHALL send one retry request to the same AI_Provider within 5 seconds, and IF the retry response also has no valid Suggestion, THEN THE AI_Orchestrator SHALL request Suggestions from the Rule_Based_Provider and return them to the client with the fallback cause.
7. WHEN a user accepts a Suggestion that passed validation, THE Studio SHALL change the Project_Store only through the same actions used for manual edits, so that the change can be undone with a single undo action.
8. IF the AI_Provider returns text that cannot be parsed as JSON, THEN THE AI_Orchestrator SHALL treat the response as a failed request, SHALL NOT return any part of it to the client, and SHALL follow the retry and fallback behavior in criterion 6.
9. IF the Suggestion_Validator discards a Suggestion or the AI_Orchestrator falls back to the Rule_Based_Provider, THEN THE Studio SHALL display a notice within 1 second of receiving the response indicating that an AI Suggestion was rejected or replaced.
10. WHEN the client receives Suggestions, THE Studio SHALL check that every Candidate_Pattern Note has MIDI_Pitch 0 to 127, Velocity 1 to 127, a start tick of 0 or more, a duration of 1 tick or more, and lies inside the Loop_Region, and SHALL discard any Suggestion that fails and leave the Project_Store unchanged.
11. THE Studio SHALL use a shared set of language-neutral JSON test vectors to check that the TypeScript and Python Music_Theory_Library implementations agree on scale membership, chord construction and validation outcomes.
12. WHEN the Suggestion_Validator discards a Suggestion, THE AI_Orchestrator SHALL record a per-Suggestion rejection reason in the AI_Request_Log.

### Requirement 10: AI Provider Abstraction and Fallback (P0)

**User Story:** As a developer, I want the LLM provider to be replaceable and optional, so that the demo survives LLM outages and the provider can change later.

#### Acceptance Criteria

1. THE AI_Orchestrator SHALL route every AI generation request through the AI_Provider interface, with zero direct calls to any LLM_Provider from the API route handlers, the Suggestion_Validator or the frontend.
2. THE Gemini_Provider SHALL be the first LLM_Provider and SHALL use Gemini structured output (a response schema) where the configured model supports it.
3. WHEN the AI_Orchestrator requests Suggestions, THE Rule_Based_Provider SHALL return at least 1 and at most 10 Suggestions that pass the Suggestion_Validator, using only the Composition_Snapshot and the Decision_Memory summary as input and making zero network requests.
4. THE browser SHALL NOT call any LLM and SHALL NOT hold, receive or send an LLM API key.
5. THE Backend_API SHALL read the provider name, model name, API key and timeouts from environment variables, and SHALL exclude these values from Project data, logs and API responses.
6. IF an LLM_Provider call returns a network error, returns HTTP status 429, receives no response within the configured timeout (default 20 seconds), returns schema-invalid output, returns a safety block, or returns empty candidates, THEN THE AI_Orchestrator SHALL cancel the call, return Suggestions from the Rule_Based_Provider, and leave the Project and Composition_Snapshot unchanged.
7. WHEN the AI_Orchestrator falls back, THE Backend_API SHALL report the fallback to the client with a machine-readable cause (one of network_error, rate_limited, timeout, schema_invalid, safety_block, empty_candidates), and THE Studio SHALL display a notification that identifies the fallback and its cause.
8. WHEN Suggestions are displayed, THE Studio SHALL display the provider that produced them, using the label "Gemini" for the Gemini_Provider and "Rule-based" for the Rule_Based_Provider.
9. IF no LLM_Provider is configured or the API key is missing, THEN THE AI_Orchestrator SHALL use the Rule_Based_Provider and THE Studio SHALL display the label "Rule-based".
10. THE Backend_API SHALL allow a new LLM_Provider to be added by implementing the AI_Provider interface and registering it by configuration only, with zero changes to the API route handlers, the Suggestion_Validator or the frontend.
11. THE Backend_API SHALL document a versioned prompt input schema and a versioned response schema as Pydantic models exposed in the OpenAPI contract, including required fields, field types and the error cases in criterion 6, and including the Suggestion fields `title` (1 to 8 words) and `plain_description` (1 to 20 words) as part of the versioned response schema.
12. THE AI_Orchestrator SHALL load Prompt_Templates from versioned files stored separately from application code, so that the user can change a template without changing code, and SHALL record the template version used for each call.
13. THE Rule_Based_Provider SHALL include a `title` of 1 to 8 words and a `plain_description` of 1 to 20 words in every Suggestion it returns, and each of these SHALL pass the Suggestion_Validator.

### Requirement 11: Decision Memory (P0)

**User Story:** As a creator, I want the co-producer to remember what I accepted, rejected or changed, so that its later suggestions match my taste.

#### Acceptance Criteria

1. WHEN the user accepts, rejects or refines a Suggestion, THE Studio SHALL send a Decision_Record to the Backend_API, and THE Backend_API SHALL store it within 500 ms of receipt, containing a timestamp, Suggestion identifier, target layer, outcome (accepted, rejected or refined), provider name, and a summary of Candidate_Pattern features (note density in Notes per bar, register range in semitones, rhythm type).
2. WHEN the user edits Notes inserted by an accepted Suggestion, THE Studio SHALL change the outcome of the matching Decision_Record to modified and store a summary of the changes (count of Notes added, count of Notes removed, average pitch shift in semitones). (P1 for automatic edit detection; P0 for the accepted, rejected and refined outcomes)
3. THE Backend_API SHALL persist Decision_Records in a Database table keyed by project and owner_id (the verified user id), separate from the Project document.
4. WHEN the AI_Orchestrator handles an AI request, THE AI_Orchestrator SHALL build the Decision_Memory summary on the server, containing counts of accepted, rejected and modified outcomes per layer and per pattern feature, and the 10 most recent Decision_Records (or all Decision_Records if fewer than 10 exist), so that the client does not send it.
5. WHERE a pattern feature was rejected at least 2 times for a layer, THE Rule_Based_Provider SHALL assign that feature a lower score for that layer than the score it would receive with zero rejections, given otherwise identical inputs.
6. WHILE the Decision_Memory summary shows at least 2 rejections of a feature for a layer, THE AI_Orchestrator SHALL NOT return a Suggestion that proposes that feature for that layer, unless the user's current refinement text explicitly requests that feature.
7. WHEN the Co_Producer shows a Suggestion whose generation was influenced by Decision_Memory, THE Studio SHALL display in the rationale the identifier or timestamp, and the outcome, of each past Decision_Record that influenced it.
8. THE Studio SHALL provide a control that displays the Decision_Records of the current Project and a control that deletes all of them.
9. IF the user confirms clearing the Decision_Memory, THEN THE Backend_API SHALL delete all Decision_Records of that Project, THE Studio SHALL show a count of 0 records, and the AI_Orchestrator SHALL exclude them from all later requests.
10. FOR ALL Decision_Records, creating them through the API and then listing them SHALL return Decision_Records equal to the originals in every field, with the same order and count (round-trip property across client, API and Database).
11. WHERE a Taste_Profile is enabled, THE Backend_API SHALL aggregate a user's Decision_Records across all of that user's Projects with a weighting that favours recent decisions, and THE AI_Orchestrator SHALL use the Taste_Profile when a Project has fewer than 5 Decision_Records. (P1)

### Requirement 12: Project Persistence (P0)

**User Story:** As a creator, I want my projects saved and reopened later, so that I can keep working across sessions.

#### Acceptance Criteria

1. WHEN the user presses save, THE Studio SHALL store the Project through the ApiStorageAdapter and show a save-confirmation indicator within 1 second of the Backend_API reporting success.
2. IF the ApiStorageAdapter reports a failure while saving, THEN THE Studio SHALL show an error indicating the save failed, SHALL keep the Project open with its unsaved-changes state unchanged, and SHALL NOT modify previously stored data for that Project.
3. THE Studio SHALL provide a project list showing the name and last-modified date and time of each stored Project, with open, rename, duplicate and delete actions, each performed through the ApiStorageAdapter.
4. WHEN the user confirms deletion of a Project in the project list, THE Studio SHALL remove that Project through the Backend_API and from the list within 1 second of the Backend_API reporting success.
5. WHEN the user renames a Project to a name of 1 to 100 characters that is not used by another Project of the same owner, THE Studio SHALL store the new name and update the project list within 1 second.
6. IF the user submits a Project name that is empty, longer than 100 characters, or already used by another Project of the same owner, THEN THE Studio SHALL reject the name, show an error indicating the reason, and keep the existing name.
7. WHEN the user duplicates a Project, THE Backend_API SHALL create a new stored Project with identical content to the source and a name different from every other Project of the same owner.
8. WHEN the user opens a Project, THE Studio SHALL restore BPM, Key, Scale, Tracks, Notes, drum Steps and Mixer_Controls exactly as saved, and SHALL display the Project within 2 seconds for a Project of up to 16 Tracks and 5,000 Notes on the reference setup in Requirement 16.
9. WHILE a Project has unsaved changes, WHEN the user closes or reloads the page, THE Studio SHALL show a warning prompting the user to confirm leaving the page.
10. THE Backend_API SHALL store a Schema_Version in every saved Project document.
11. IF a saved Project has a Schema_Version lower than the current Schema_Version, THEN THE Backend_API SHALL migrate the Project document to the current Schema_Version before returning it.
12. IF a saved Project fails schema validation or migration, THEN THE Backend_API SHALL return an error naming the failing field or rule and SHALL NOT overwrite the stored data, and THE Studio SHALL show that error and SHALL NOT load the Project.
13. FOR ALL valid Projects, saving then loading through client, API, Database, API and client SHALL produce an equivalent Project in which BPM, Key, Scale, Tracks, Notes, drum Steps and Mixer_Controls are equal to the original values (round-trip property).
14. WHILE a Project has unsaved changes, THE Studio SHALL autosave the Project through the ApiStorageAdapter 30 seconds after the most recent change, debounced so that each new change restarts the 30-second wait. (P1)
15. WHERE the user selects export, THE Studio SHALL download the Project as a JSON file in the browser and SHALL provide an import action that accepts such files. (P1)
16. IF an imported file is not valid JSON or fails schema validation, THEN THE Studio SHALL show an error naming the problem and SHALL NOT add or modify any stored Project. (P1)
17. THE Storage_Adapter interface SHALL keep Project storage independent of the Backend_API, so that ApiStorageAdapter is replaceable by another implementation without changes to Studio code outside the adapter.
18. IF a save is rejected because the expected revision does not match (HTTP 409), THEN THE Studio SHALL show a conflict message, SHALL keep the local Project unchanged, and SHALL NOT overwrite the stored Project.
19. THE ApiStorageAdapter SHALL obtain the current Access_Token from the Supabase client for each request, SHALL NOT keep its own copy of the token, and SHALL pass authentication failures (Requirement 21) to the Studio without changing the Project.

### Requirement 13: MIDI Export (P1)

**User Story:** As a creator, I want to export my song as a MIDI file, so that I can continue in a full DAW.

#### Acceptance Criteria

1. WHEN the user selects MIDI export for a Project that contains at least one Note or active Step, THE Studio SHALL generate a standard MIDI file (format 1) containing one MIDI track per Studio Track, the Project BPM as a tempo event, and a 4/4 time signature event, and SHALL make the file available for download within 5 seconds for Projects of up to 16 Studio Tracks and 10,000 Notes.
2. WHEN a MIDI file is exported, THE Studio SHALL write each drum lane Step as a note-on and note-off pair on MIDI channel 10 using these General MIDI percussion note numbers: Kick 36, Snare 38, Closed_Hi_Hat 42, Open_Hi_Hat 46.
3. FOR ALL valid Projects, exporting to MIDI and parsing the file SHALL yield the same Note pitches, start times, durations and Velocities as the Project, with start times and durations each differing by at most 1 tick at a resolution of 480 ticks per quarter note, and with pitches and Velocities (0 to 127) identical.
4. IF the Project contains no Notes and no active Steps, THEN THE Studio SHALL NOT generate a MIDI file and SHALL display a message indicating there is nothing to export, leaving the Project unchanged.
5. IF MIDI file generation fails, THEN THE Studio SHALL display an error message indicating the export failed, SHALL NOT provide a partial file for download, and SHALL leave the Project unchanged.

### Requirement 14: Project State Management (P0)

**User Story:** As a developer, I want one clear source of truth for project data, so that the UI, audio and AI never disagree.

#### Acceptance Criteria

1. THE Project_Store SHALL hold the complete Project in the central data model: project settings, Tracks, Notes, drum patterns, Mixer_Controls and Decision_Records.
2. THE Project_Store SHALL assign every Note a unique identifier, a MIDI_Pitch (integer 0 to 127), a start time (integer ticks, minimum 0), a duration (integer ticks, minimum 1), and a Velocity (integer 1 to 127).
3. THE Project_Store SHALL represent time in ticks at a resolution of 480 ticks per quarter note, so that Note start times and durations have the same tick values at any BPM.
4. WHEN a change to the Project is requested, THE Project_Store SHALL apply the change only through a named action.
5. IF a change to the Project is requested outside a named action, THEN THE Project_Store SHALL reject the change, leave the Project unchanged, and return an error indicating the change was not made through a named action.
6. IF a named action receives a Note with a missing or out-of-range field (MIDI_Pitch, start time, duration or Velocity), THEN THE Project_Store SHALL reject the action, leave the Project unchanged, and return an error identifying the invalid field.
7. WHEN the Project_Store changes, THE Audio_Engine SHALL update scheduled events for the changed Track within 50 ms of the change.
8. THE Studio SHALL keep playback position, Playhead position and UI selection outside the persisted Project, so that a saved and reloaded Project contains none of these values.
9. THE Studio SHALL keep UI components, Project_Store, Audio_Engine, Music_Theory_Library, AI orchestration and Storage_Adapter in separate modules, each with a documented interface listing its public functions, inputs and outputs.
10. THE Music_Theory_Library SHALL NOT import UI, audio or network code.
11. WHILE the user is editing, THE Project_Store SHALL be the in-browser source of truth, and THE Backend_API SHALL be the source of truth for saved data.
12. WHEN the Studio saves a Project, THE saved Project document SHALL equal the Project_Store contents (settings, Tracks, Notes in ticks, drum patterns, Mixer_Controls and Schema_Version), with Decision_Records stored through the decision endpoints instead.
13. THE Studio SHALL keep all time values in the saved Project document as integer ticks at 480 ticks per quarter note.

### Requirement 15: Studio User Experience (P0)

**User Story:** As a beginner creator, I want a clear single-screen studio, so that I can find every tool without training.

#### Acceptance Criteria

1. WHILE the viewport is 1280 px wide or more and 720 px high or more, THE Studio SHALL show the transport controls, project controls, Track list with Mixer_Controls, editor area (Drum_Sequencer or Piano_Roll) and Co_Producer panel together on one screen without page-level scrolling.
2. WHEN the user opens the Studio and no Projects exist, THE Studio SHALL create and open a starter Project and display a guided hint that explains the main workflow in 4 steps or fewer, with each step at most 100 characters.
3. WHEN the user dismisses the guided hint, THE Studio SHALL hide the hint and SHALL NOT show it again for that user until a new session starts with no Projects.
4. WHEN the user presses the Space bar and no text field has focus, THE Studio SHALL toggle playback between playing and paused within 100 ms.
5. IF a user action fails, THEN THE Studio SHALL display an error message in plain language that states what failed and what the user can do next, within 1 second of the failure, and SHALL keep the Project data unchanged from before the action.
6. WHEN the Co_Producer presents a Suggestion, THE Studio SHALL display the Suggestion_Card with the Co_Producer's rationale (1 to 300 characters), the title, the plain description and the Pattern_Thumbnail (Requirement 8), all visible without additional clicks.
7. WHEN the user selects the demo Project, THE Studio SHALL open a server-stored Project that contains at least one drum Track and at least one chord Track and no bass Track, so that the co-producer workflow can be completed in 3 minutes or less.
8. THE Studio SHALL support the latest stable desktop versions of Chrome, Edge and Firefox. (Safari and mobile layouts are P2.)
9. THE Studio SHALL display a visible indicator of the provider that produced the current Suggestions ("Gemini" or "Rule-based") and a visible save status (saved, unsaved changes, saving, save failed or saving unavailable).
10. THE guided hint in criterion 2 SHALL include one step that explains that coloured blocks are notes, that higher blocks are higher sounds and that left to right is time, in at most 100 characters, and the guided hint SHALL still have at most 4 steps in total.
11. WHEN the Studio shows the Suggestion_Card for a first-time user, THE Studio SHALL describe the Suggestion in plain language through the title, plain description and Pattern_Thumbnail, so that the user needs no knowledge of the Piano_Roll or of notes to understand the Suggestion.

### Requirement 16: Performance and Timing (P0)

**User Story:** As a creator, I want playback to feel tight and the editor to feel responsive, so that the studio is pleasant to use.

#### Acceptance Criteria

1. THE Audio_Engine SHALL schedule every sound event using Tone.js Transport timing with Latency_Compensation applied, and SHALL NOT trigger sounds from UI timers.
2. WHILE the Transport is playing, THE Studio SHALL keep the Playhead within 50 ms of the audible position, measured at each rendered frame.
3. WHILE the Transport is playing a Project with 8 Tracks and 500 Notes in total, THE Studio SHALL render the editor at an average of 30 frames per second or higher over a 60-second playback, with no single frame interval exceeding 100 ms, on a reference laptop with a 4-core CPU, 8 GB RAM, and no dedicated GPU.
4. WHEN the user edits a Note or Step during playback, THE Studio SHALL show the edit in the editor display within 100 ms of the input event.
5. WHEN the application is loaded on a connection of at least 10 Mbps download with 50 ms or lower round-trip latency and an empty cache, THE Studio SHALL reach an interactive state, meaning the Transport play control accepts input, within 3 seconds, excluding the first audio context start.
6. WHILE the Piano_Roll displays 500 Notes, THE Piano_Roll SHALL render on a canvas element and SHALL meet the frame rate stated in criterion 3 during scrolling, zooming, and playback.
7. THE Studio SHALL keep the production bundle at or below 1 MB gzipped, excluding the Tone.js library.
8. IF the measured Playhead offset exceeds 50 ms for more than 500 consecutive ms during playback, THEN THE Studio SHALL resynchronize the Playhead to the audible position within 100 ms and SHALL continue playback without stopping the Transport.
9. WHEN a Project with 5,000 Notes is fetched or saved through the Backend_API running on local Docker, THE Backend_API SHALL respond within 200 ms at the 95th percentile, excluding AI calls.
10. WHEN an AI endpoint is called, THE Backend_API SHALL respond within the configured AI timeout plus the time for one retry and one fallback, and SHALL respond within 30 seconds in the default configuration.
11. WHILE a save or AI request is in flight, THE Studio SHALL keep the playback and editing frame rate stated in criterion 3.

### Requirement 17: Privacy, Security and Reliability (P0)

**User Story:** As a user, I want to know what leaves my browser, so that I can trust the application with my music.

#### Acceptance Criteria

1. WHEN the Backend_API sends a request to an LLM_Provider, THE AI_Orchestrator SHALL include in the request only the Composition_Snapshot, the Decision_Memory summary and the user's refinement text (maximum 200 characters).
2. THE AI_Orchestrator SHALL exclude Project names, user identifiers, email addresses and file paths from the LLM request content, and SHALL send the API key only as the authentication credential to Google Gemini.
3. WHEN the user first uses an AI feature, THE Studio SHALL display a disclosure stating that the listed data is sent to the application server and then to Google Gemini, that lists the data categories sent (Composition_Snapshot, Decision_Memory summary, refinement text) and never sent (Project names, user identifiers, emails), and that notes free-tier Gemini data-use terms may allow the provider to use submitted data, and SHALL keep AI features disabled until the user selects a confirm control.
4. IF the user dismisses the data disclosure without confirming, THEN THE Studio SHALL keep AI features disabled and send no AI requests to the Backend_API.
5. THE Studio SHALL render all AI-provided text as plain text, with HTML markup and script content in that text displayed as literal characters and never executed or interpreted.
6. IF the Backend_API is unreachable, THEN THE Studio SHALL display a notification within 2 seconds stating that saving is unavailable, keep the in-memory Project editable and playable, retry saving when the user requests it, and offer a JSON export of the current Project (P1 for the export), and playback and editing SHALL NOT wait on the network.
7. IF an uncaught runtime error occurs in the Co_Producer, THEN THE Studio SHALL display an error indication in the Co_Producer panel, keep the Project data unchanged, and keep playback and editing usable without a page reload.
8. WHILE an AI request is in flight for a Project, THE Backend_API SHALL reject any additional AI request for that Project with HTTP 429 and an error code of request_in_progress, and THE Studio SHALL display an indication that a request is already in progress.
9. IF a user's AI request limit in Requirement 22 is reached, THEN THE Backend_API SHALL reject further AI requests with HTTP 429 and the number of seconds until the next request is allowed, and THE Studio SHALL display that number of seconds.
10. THE Studio SHALL display a privacy notice, reachable from the sign-in screen and from the settings menu, stating that authentication and the Database are provided by Supabase, that Projects and Decision_Records are stored in the Supabase_Project, and that the email address of a User_Account is stored by Supabase_Auth.
11. IF the Supabase_Project is unreachable or paused, THEN THE Studio SHALL display a message within 5 seconds stating that sign-in or saving is unavailable, and SHALL keep the in-memory Project editable and playable.

### Requirement 18: Testability and Documentation (P0)

**User Story:** As a student developer using AI assistance, I want tests and clear documentation for the risky parts, so that I can trust and explain my own code.

#### Acceptance Criteria

1. THE Music_Theory_Library SHALL have at least one unit test and at least one property-based test, each run with at least 100 generated cases, for each of the following behaviors: scale membership, chord construction and generator determinism (the same seed and inputs produce identical output across 2 consecutive runs).
2. THE Suggestion_Validator SHALL have at least one test per rejection rule in Requirement 9, where each test supplies a suggestion that violates only that rule and asserts the suggestion is rejected, and at least one test with a valid suggestion that asserts it is accepted.
3. THE Studio SHALL have round-trip tests for Project persistence, Composition_Snapshot serialization and Decision_Memory (Requirements 7, 11 and 12), where each test saves and reloads a populated object and asserts the reloaded object equals the original in all persisted fields.
4. THE AI_Provider interface SHALL have a mock implementation that returns configurable canned responses and configurable failures (error and timeout), so that no test calls a real LLM.
5. THE Studio SHALL include documentation containing every term defined in the glossary of audio terms in this document, each with its definition.
6. IF a test run attempts a network request to a real LLM endpoint, THEN THE Studio test suite SHALL fail that test and report which test made the request.
7. WHEN the full test suite is run with a single command, THE Studio SHALL execute all tests required by criteria 1 to 4, 8 to 14 and 17 to 20 and report a pass or fail result for each test.
8. THE Backend_API SHALL have pytest unit tests for the Python Music_Theory_Library and the Suggestion_Validator, including Hypothesis property-based tests run with at least 100 generated cases, for scale membership, chord construction, generator determinism and validator acceptance of valid patterns.
9. THE Backend_API SHALL have API tests that use an in-process FastAPI test client against a test PostgreSQL database (the Docker Compose Postgres container), covering each endpoint listed in Requirement 20.
10. THE Backend_API SHALL have ownership-isolation tests that use a mocked JWT verifier to act as two different users (user A and user B), and that assert user B cannot read, update, delete or duplicate user A's Project and cannot read user A's Decision_Records.
11. THE Backend_API test suite SHALL use a mocked Gemini_Provider, and IF a test attempts a network request to the real Gemini API, THEN THE test suite SHALL fail that test.
12. THE Studio SHALL have a contract test that asserts the OpenAPI schema generated by the Backend_API matches the TypeScript client types used by the frontend.
13. THE Studio SHALL have Vitest frontend tests for the Project_Store, the TypeScript Music_Theory_Library, the client-side structural checks and the ApiStorageAdapter.
14. WHERE end-to-end testing is enabled, THE Studio SHALL have one Playwright smoke test that opens the demo Project, requests Suggestions with the mocked provider, accepts one Suggestion, saves, reloads and finds the saved result. (P1)
15. WHEN a developer runs one documented command, THE Studio SHALL start the full stack (frontend, api and postgres) with Docker Compose, and WHEN the developer runs one further documented command, THE Studio SHALL seed the demo Project into the Database.
16. WHERE continuous integration is enabled, THE repository SHALL provide a GitHub Actions workflow that runs lint and all tests on every push and pull request. (P1)
17. THE Backend_API SHALL provide a mock JWT verifier that accepts test-defined tokens with configurable user id, `is_anonymous` value, expiry and audience, so that authentication tests need no Supabase_Project and no network.
18. THE Backend_API SHALL have authentication tests that assert HTTP 401 for a missing, malformed, tampered, expired or wrong-audience Access_Token, and that assert the user id is taken from the `sub` claim and not from the request body.
19. THE Backend_API SHALL have quota tests that assert an Anonymous_User reaches the AI request limit at the configured anonymous limit and a registered user at the configured registered limit.
20. THE Studio test suite SHALL pass with no network access to a real Supabase_Project and no network access to the real Gemini API, and IF a test attempts a network request to either service, THEN THE test suite SHALL fail that test and report which test made the request.

### Requirement 19: Future Capabilities (P2, Not Built in the MVP)

**User Story:** As the product owner, I want future capabilities listed, so that the architecture avoids blocking them.

#### Acceptance Criteria

1. WHERE multi-user collaboration is added, THE Project_Store SHALL represent every change to a Project as a discrete action that records the action type, the target item, the new value, and a timestamp, so that replaying the recorded actions in order on an empty Project reproduces the resulting Project.
2. WHERE multiple Clips per Track and a song arrangement timeline are added, THE Project data model SHALL represent 0 to N Clips per Track and SHALL increment the Schema_Version by 1 with a migration that loads every Project saved under the previous Schema_Version without loss of Tracks, Clips, or Notes.
3. WHERE sample uploads or recorded audio are added, THE Audio_Engine SHALL accept a new sound source type by registering it through the Track-level sound source interface, with zero source changes to the existing sound source implementations.
4. WHERE additional time signatures, Scales, or Safari and mobile support are added, THE Studio SHALL enable each addition by adding or changing configuration entries only, with zero source changes to the core modules.
5. WHERE hosted deployment hardening is added (a secrets manager, a paid Supabase plan or another managed PostgreSQL, HTTPS and an observability stack), THE Backend_API SHALL need configuration changes only, with zero changes to application source code.
6. WHERE single sign-on, teams or organization accounts are added, THE Backend_API SHALL continue to identify users by the `sub` claim of the verified Access_Token and SHALL add team membership as a separate ownership rule without changing the stored user id.
7. WHERE a background job queue is added, THE AI_Orchestrator SHALL be callable from a queue worker through the same interface used by the API route handlers.
8. WHERE fine-tuned or self-hosted models are added, THE AI_Orchestrator SHALL accept each as a new AI_Provider implementation registered by configuration only.
9. WHERE per-user quotas and billing are added, THE Backend_API SHALL read quota limits from configuration and SHALL keep the AI_Request_Log fields needed to compute usage per user.
10. WHERE Taste_Profile model learning is added, THE Backend_API SHALL keep the Decision_Records and the Taste_Profile inputs available in the Database so that the learning component can be added without changing stored data.

### Requirement 20: Backend API and Data Persistence (P0)

**User Story:** As a developer, I want a documented REST API backed by PostgreSQL, so that projects and decisions persist on a real server and the frontend has a typed contract.

#### Acceptance Criteria

1. THE Backend_API SHALL expose a REST/JSON API under the path prefix /api/v1 and SHALL publish an OpenAPI contract generated from its Pydantic v2 models.
2. THE Backend_API SHALL provide these endpoints: health; GET /me; Project list, create, get, update, delete and duplicate; Decision_Record create, list and clear; AI recommendation create and refine; AI feedback.
3. WHEN an authenticated client calls GET /me, THE Backend_API SHALL return the verified user id from the `sub` claim and the `is_anonymous` flag of the Access_Token, and SHALL return nothing taken from the request body or query string.
4. THE Backend_API SHALL provide no endpoint that creates a guest session or issues a token, because Supabase_Auth creates all identities and tokens.
5. THE Backend_API SHALL manage the Database schema with Alembic migrations, SHALL use Alembic as the only schema migration mechanism, and a fresh Database SHALL reach the current schema by running the migrations only.
6. THE Backend_API SHALL run the same Alembic migrations against the Docker Compose Postgres container and against the Supabase-hosted PostgreSQL, and SHALL create every application table in the `public` schema.
7. THE Backend_API SHALL connect to the Database through a standard PostgreSQL connection string in the DATABASE_URL environment variable using SQLAlchemy 2, and SHALL use no Supabase client library for data access.
8. WHERE the Database is the Supabase-hosted PostgreSQL, THE Backend_API SHALL connect with SSL enabled.
9. THE Backend_API SHALL read the connection mode (Supabase pooler or direct connection) and the connection pool settings (pool size, maximum overflow, connection recycle time) from configuration, and SHALL document in the README which mode suits the container host.
10. THE Backend_API SHALL enable Row_Level_Security on every application table through Alembic migrations, SHALL define no public policies, and SHALL connect with a server-side database role.
11. THE Backend_API SHALL store each Project document as validated JSONB with a Schema_Version, and SHALL store id, owner_id, name, created and updated timestamps, and revision as relational columns, where owner_id is a UUID column without a foreign key into the Supabase `auth` schema.
12. WHEN the client updates a Project, THE Backend_API SHALL require the expected revision in the request, SHALL apply the update and increment the revision by 1 only if the expected revision equals the stored revision, and SHALL otherwise return HTTP 409 without changing stored data.
13. IF a request fails validation, THEN THE Backend_API SHALL return HTTP 422 with the names of the failing fields.
14. THE Backend_API SHALL return every error in one consistent envelope containing a machine-readable code, a human-readable message and, where available, field details.
15. THE Backend_API SHALL allow a user to read and write only that user's own Projects and Decision_Records, identified by the owner_id equal to the `sub` claim, and SHALL return HTTP 404 for a Project owned by another user.
16. THE Backend_API SHALL return the Project list in pages, with a default page size of 20, a maximum page size of 100, and the total count.
17. THE Backend_API SHALL accept cross-origin requests only from origins listed in configuration.
18. IF a request body is larger than the configured limit (default 2 MB), THEN THE Backend_API SHALL reject it with HTTP 413 and leave stored data unchanged.
19. THE Backend_API SHALL provide the health endpoint without authentication and SHALL report whether the Database is reachable.

### Requirement 21: Identity and Access (P0)

**User Story:** As a user, I want to sign in or try the studio as a guest, and keep my projects private, so that I can start at once and my music stays mine.

#### Acceptance Criteria

1. WHEN a user submits a valid email address and a password that meets the Supabase_Auth password policy, THE Studio SHALL register the user through Supabase_Auth and show the next step required by the Supabase_Project settings (such as email verification).
2. WHEN a user submits a registered email address and the correct password, THE Studio SHALL sign the user in through Supabase_Auth and open the project list.
3. IF Supabase_Auth rejects a sign-up or sign-in, THEN THE Studio SHALL display the reason in plain language and SHALL keep the user signed out.
4. WHEN the user selects sign-out, THE Studio SHALL end the Supabase_Auth session, remove the Access_Token from the browser, and show the sign-in screen.
5. WHEN a user requests a password reset, THE Studio SHALL start the reset through Supabase_Auth, which sends the reset email and handles the new password.
6. WHEN the user reloads the page while a Supabase_Auth session is valid, THE Studio SHALL restore the session without asking for credentials, and THE Supabase client SHALL refresh the Access_Token before it expires.
7. THE Studio SHALL send the Access_Token as a Bearer token in the Authorization header of every Backend_API call except the health endpoint.
8. THE Backend_API SHALL verify the Access_Token on every protected call, checking the signature (against the Supabase published signing keys through a JWKS URL, or against the project JWT secret), the expiry, the audience and the issuer.
9. THE Backend_API SHALL read the user id only from the `sub` claim of the verified Access_Token and SHALL ignore any user id in a request body, query string or header.
10. IF an Access_Token is missing, malformed, tampered with, expired, or has the wrong audience or issuer, THEN THE Backend_API SHALL return HTTP 401 and SHALL leave stored data unchanged.
11. WHEN the Studio receives HTTP 401 from the Backend_API and a token refresh does not succeed, THE Studio SHALL redirect the user to the sign-in screen and SHALL keep the in-memory Project unchanged.
12. WHEN a valid Access_Token for user A is used to request a Project owned by user B, THE Backend_API SHALL return HTTP 404.
13. THE Backend_API SHALL store no passwords and SHALL issue no tokens of its own.
14. THE Backend_API SHALL start and pass its test suite with a mocked JWT verifier and without network access to Supabase.
15. WHEN a user selects "Try as guest", THE Studio SHALL create an Anonymous_User through Supabase anonymous sign-in and open the studio with the same Bearer-token behavior as a registered user.
16. THE Backend_API SHALL apply the same ownership rules to an Anonymous_User as to a registered user, with no special code path except reading the optional `is_anonymous` claim to select AI limits.
17. WHILE the signed-in user is an Anonymous_User, THE Studio SHALL display a banner stating that guest projects are tied to this browser and can be lost.
18. WHILE the signed-in user is an Anonymous_User, THE AI_Orchestrator SHALL apply the anonymous AI limits in Requirement 22, which are stricter than the limits for registered users and are configurable.
19. WHERE the user signs in with Google or GitHub through Supabase_Auth, THE Studio SHALL open the project list for that user, and THE Backend_API SHALL treat the user like any other verified Access_Token holder. (P1)
20. WHEN an Anonymous_User links an email address and password to the current account, THE Studio SHALL convert the guest to a User_Account through Supabase_Auth, and THE Backend_API SHALL show all of the user's existing Projects and Decision_Records after the conversion, because the user id does not change. (P1)
21. WHEN a documented cleanup command is run (manually or on a schedule), THE Backend_API SHALL delete the Projects, Decision_Records and AI_Request_Log entries of every Anonymous_User whose last activity is older than the configured age (default 30 days), and SHALL report the number of users and rows removed. (P1)
22. THE Backend_API SHALL read all secrets (Supabase JWT secret, database password, Gemini API key and the optional Supabase service-role key) from environment variables only.
23. THE Studio SHALL use only the public Supabase anon (publishable) key, and the Supabase service-role key SHALL NOT appear in the browser bundle, in logs or in API responses.
24. WHERE anonymous sign-in is enabled in the Supabase_Project, THE README SHALL state that anonymous sign-ins must be enabled in the Supabase_Project settings, and SHALL note that CAPTCHA or other abuse protection for anonymous sign-ins is P1 and that the AI daily cap in Requirement 22 protects the Gemini quota in the meantime. (Update: the README also states that Supabase's CAPTCHA option needs a client-side widget, which is not built, so it must stay off until then.)

### Requirement 22: AI Orchestration, Observability and Cost Control (P0)

**User Story:** As a developer, I want the AI calls to be limited, logged and measurable, so that the free quota is protected and I can improve my prompts with evidence.

#### Acceptance Criteria

1. THE AI_Orchestrator SHALL limit each verified user id to a configured number of AI requests per minute (default 10) and a configured number per day, to protect the free-tier quota.
2. WHERE the Access_Token has `is_anonymous` set to true, THE AI_Orchestrator SHALL apply separate configurable per-minute and per-day limits for Anonymous_Users, with defaults lower than the limits for registered users (default 2 per minute and 5 per day; lowered from 3 and 20 so that scripted guests cannot use up the Gemini quota).
3. WHILE an AI request is in flight for a Project, THE AI_Orchestrator SHALL reject any additional AI request for that Project.
4. THE AI_Orchestrator SHALL cache responses in the Response_Cache keyed by a hash of the Composition_Snapshot, the Decision_Memory summary, the refinement text and the prompt version, with a configurable time-to-live, and SHALL return a cached response without calling the AI_Provider on a key match.
5. WHEN the AI_Orchestrator completes an AI request, THE AI_Orchestrator SHALL persist one AI_Request_Log entry with the verified user id, prompt version, provider, model, latency, token counts where the provider reports them, outcome, fallback cause and validation rejection reasons.
6. THE Backend_API SHALL write application logs as structured JSON that include a request id, and SHALL exclude API keys, Access_Tokens, database passwords, the Supabase service-role key and full Project contents from logs.
7. THE AI_Orchestrator SHALL send the LLM only the Composition_Snapshot, the Decision_Memory summary and the refinement text, and SHALL NOT send Project names, user identifiers or emails.
8. THE Backend_API SHALL reject refinement text longer than 200 characters with HTTP 422, matching the limit in Requirement 8.
9. THE AI_Orchestrator SHALL pass refinement text to the LLM as clearly delimited user data, SHALL accept LLM output only as schema-valid Structured_Output, and SHALL NOT execute or render any LLM output as HTML.
10. WHERE the Evaluation_Harness is built, THE Evaluation_Harness SHALL run a fixed corpus of at least 10 Composition_Snapshots through the AI_Orchestrator with either the real provider or a mock, and SHALL report schema-valid rate, validator pass rate, fallback rate and mean latency. (P1)
11. WHERE the Evaluation_Harness is built, THE Evaluation_Harness SHALL accept two prompt versions and report the metrics in criterion 10 for both, side by side. (P1)
12. THE requirements SHALL fix interfaces, schemas, limits and metrics only, and the user SHALL perform prompt engineering and model parameter tuning.

### Requirement 23: Demo Deployment (P1)

**User Story:** As a hackathon participant, I want a public demo, so that judges can try the application without installing anything.

#### Acceptance Criteria

1. WHERE deployment is built, THE Studio SHALL be deployable with the frontend on a free-tier static host, the Backend_API as a container on a container host, and the Database and authentication provided by the Supabase_Project.
2. THE repository SHALL document that local development works with the Docker Compose Postgres container plus a Supabase_Project for authentication, and MAY document the Supabase CLI local stack as an alternative.
3. WHERE deployment is built, THE deployed Backend_API SHALL read all configuration and secrets from the host's environment variables and SHALL allow the deployed frontend origin through CORS.
4. WHERE deployment is built, THE repository SHALL document how to run the Alembic migrations against the Supabase-hosted PostgreSQL and how to enable Row_Level_Security checks after migration.
5. WHERE deployment is built, THE repository SHALL document the deployment steps, the demo URL, and that a free-tier Supabase_Project may pause after inactivity and how to resume it.

### Requirement 24: README and Setup Documentation (P0)

**User Story:** As a reviewer, I want clear setup steps, so that I can run the project in a few minutes.

#### Acceptance Criteria

1. THE repository SHALL contain a README with setup steps for running the full stack with Docker Compose, creating and configuring the Supabase_Project (including enabling anonymous sign-ins), the seed command, and the test commands.
2. THE repository SHALL contain a .env.example file listing every environment variable (provider, model name, Gemini API key, timeouts, rate limits including anonymous limits, cache time-to-live, DATABASE_URL, SUPABASE_URL, SUPABASE_ANON_KEY for the frontend, the Supabase JWT secret or JWKS URL for the Backend_API, allowed origins, payload limit, anonymous cleanup age) with a description and no real secret values.
3. THE .env.example file SHALL state that the Supabase service-role key is optional and server-only, and SHALL contain no value for it.
4. THE README SHALL contain an architecture summary that describes the frontend, the Backend_API, the Database, Supabase_Auth, the AI_Orchestrator and the fallback behavior.

### Requirement 25: Listening History Taste Hints (P2, Opt-In, Not Built Yet)

**User Story:** As a creator, I want the co-producer to know what music I listen to, so that its suggestions can lean towards the genres and artists I like. I want to switch this on or off per Project, so that I stay in control of my data and the AI quota.

**Background (researched on 6 December 2026).** ListenBrainz is a free, open listening-history service. Its public API (documented at listenbrainz.readthedocs.io) returns a user's top artists, top releases, top recordings, genre activity by hour, era activity and listen counts. It needs no API key to read a public profile, but it requires a descriptive `User-Agent` header and allows at most one call per second. It returns names and counts, not musical content such as key, tempo or chords. The Spotify Web API is not used: since February 2026 development mode is limited to 5 allowlisted users and a Premium owner, and audio features and recommendations are removed for new apps.

#### Acceptance Criteria

1. WHERE the user enters a ListenBrainz username in the Studio settings, THE Backend_API SHALL validate it against the pattern `[A-Za-z0-9_.-]` with a length of 1 to 64, SHALL fetch only from the fixed ListenBrainz host, and SHALL reject any other value with a `validation_error` response before any outbound request is made.
2. THE Backend_API SHALL read only public ListenBrainz data (top artists, genre activity and listen count) and SHALL NOT ask the user for a ListenBrainz user token or password.
3. THE Backend_API SHALL send a descriptive `User-Agent` header on every ListenBrainz request, SHALL make at most one request per second per process, and SHALL stop and report `listening_unavailable` when ListenBrainz returns 429 or a 5xx status or when a request exceeds 5 seconds.
4. WHEN a ListenBrainz username is saved or the user presses Refresh, THE Backend_API SHALL build a Listening_Profile from the response, SHALL store it for the owner with the fetch time, and SHALL NOT fetch from ListenBrainz during an AI recommend or refine request.
5. THE Listening_Profile SHALL contain at most 5 genre names, at most 5 artist names and the time range used, SHALL trim each text value to 60 characters, SHALL remove control characters, and SHALL contain no ListenBrainz username, user id, track titles or listen timestamps.
6. THE Listening_Profile feature SHALL be off for every Project by default, and WHILE the setting "Use my listening history" is off for a Project, THE AI_Orchestrator SHALL NOT include the Listening_Profile in the LlmInput, the cache key or any log entry for that Project.
7. WHEN the user turns the setting on for the first time, THE Studio SHALL show a notice that states which values are sent to the AI service (genre names and artist names, no username) and SHALL keep the setting off until the user confirms.
8. WHERE the setting is on and a stored Listening_Profile exists, THE AI_Orchestrator SHALL add the Listening_Profile to the LlmInput as data and SHALL include it in the Response_Cache key, so that a change of profile never returns a stale cached answer.
9. THE Listening_Profile SHALL be treated as a style hint only, and THE Suggestion_Validator, the memory rules of Requirement 11 and the quota rules of Requirement 22 SHALL apply to every Suggestion exactly as before.
10. THE AI_Orchestrator SHALL NOT make an extra Gemini call because of the Listening_Profile.
11. IF the Listening_Profile is missing, stale by more than 30 days or unavailable, THEN THE AI_Orchestrator SHALL continue without it and SHALL add a `taste_unavailable` notice to the response.
12. WHEN the user disconnects ListenBrainz, THE Backend_API SHALL delete the stored username and Listening_Profile and THE Studio SHALL turn the setting off for every Project of that user.
13. THE Backend_API SHALL filter every Listening_Profile read, write and delete by `owner_id`, and another user's profile SHALL behave as not found.
14. THE Studio SHALL show the stored Listening_Profile values (genres and artists) in the settings screen so that the user can see exactly what may be sent.
15. THE tests for this feature SHALL use a fake HTTP transport and SHALL fail if a test sends a real request to ListenBrainz.

### Requirement 26: Publishing, Discovery, Likes and Bookmarks (P1, Added After the MVP)

**User Story:** As a creator, I want to publish a loop I made so that other people can find it, listen to it, like it and remix it, and I want to bookmark other people's loops so that I can come back to them.

**Scope notes.** This is sharing, not collaboration: nobody edits another person's Project, and the out-of-scope rule for collaboration still holds. Comments, following, communities and messaging are not part of this requirement. It is built before Requirement 25.

#### Acceptance Criteria

1. WHEN the owner publishes a saved Project with a title of 1 to 100 characters, an optional description of 0 to 280 characters and an optional credit name of 1 to 40 characters, THE Backend_API SHALL store a Published_Song that holds a copy of the Project document as it is stored on the server at that moment, and SHALL return it with HTTP 201.
2. THE Backend_API SHALL take the published document from the stored Project, not from the request body, so that only a saved and validated document can be published.
3. WHERE a Project is already published, WHEN the owner publishes it again, THE Backend_API SHALL replace the stored copy, title, description and credit name, SHALL keep the Published_Song id, Likes and Bookmarks, and SHALL return HTTP 200.
4. WHILE the owner keeps editing a published Project, THE Published_Song SHALL keep the copy from the last publish, so that unsaved and unpublished edits are never public.
5. WHEN the owner unpublishes a Project, or deletes it, THE Backend_API SHALL delete its Published_Song together with its Likes and Bookmarks, and any later request for that song SHALL return HTTP 404.
6. THE Backend_API SHALL allow at most one Published_Song per Project and at most 50 Published_Songs per user, and SHALL reject more with HTTP 409 `publish_limit`.
7. WHERE the signed-in user is an Anonymous_User, THE Backend_API SHALL reject publishing and Liking with HTTP 403 `account_required`, and THE Studio SHALL show a message that a real account is needed (Keep my work). Guests MAY browse, listen and Bookmark.
8. THE Backend_API SHALL show every signed-in user, including Anonymous_Users, the Song_Feed and each Published_Song, and SHALL NOT expose a Published_Song or its Project to anyone without a verified Access_Token.
9. THE Backend_API SHALL NOT include the owner's user id, email, Project id, Project name, revision, Decision_Records or AI_Request_Logs in any response about a Published_Song, and SHALL show the credit name, or "A Loopmate creator" when none was given.
10. THE Song_Feed SHALL be paginated (default 20, maximum 100 per page), SHALL support the orders `newest` (by publish time, newest first) and `popular` (by Like count, then publish time), and SHALL use a stable order so that no song appears twice or is skipped when moving between pages that did not change.
11. EACH Song_Feed item SHALL contain the song id, title, credit name, BPM, Key, Scale, loop length in Bars, the layers present, the Like count, whether the current user liked it, whether the current user bookmarked it, whether the current user owns it, and the publish time.
12. WHEN a signed-in registered user Likes a Published_Song, THE Backend_API SHALL record at most one Like for that user and song, so that repeating the request leaves the count unchanged and returns success; WHEN the user removes the Like, the count SHALL go down by one, and removing a Like that does not exist SHALL also return success.
13. THE Like count of a Published_Song SHALL always equal the number of stored Likes for it, also when Like and unlike requests arrive at the same time.
14. WHEN a signed-in user Bookmarks or removes a Bookmark from a Published_Song, THE Backend_API SHALL behave as in criterion 12 for that user's Bookmark, and SHALL list the user's Bookmarked songs, newest Bookmark first and paginated, only to that user.
15. WHEN a signed-in user chooses "Copy to my projects" on a Published_Song, THE Backend_API SHALL create a new Project owned by that user with the published document and a unique name based on the title, and THE Studio SHALL open it.
16. WHEN a user chooses "Listen" on a Published_Song, THE Studio SHALL open the published document in the Studio as a new unsaved Project (the same way as opening a project file, Requirement 12.15), SHALL ask first if the current Project has unsaved changes, and SHALL NOT change any stored Project until the user saves.
17. THE Studio SHALL render every title, description, credit name and track name of a Published_Song as plain text, never as HTML.
18. THE Studio SHALL show the owner, in the Studio, whether the current Project is published, when it was last published, and actions to publish again (update) and to unpublish.
19. THE Backend_API SHALL limit publish and republish requests to 20 per user per day and Like, unlike, Bookmark and remove-Bookmark requests to 120 per user per minute, and SHALL answer more with HTTP 429 and `Retry-After`.
20. FOR ALL users A and B, user B SHALL NOT be able to publish, update or unpublish user A's Projects or Published_Songs, SHALL NOT see user A's Bookmarks, and SHALL NOT see which songs user A liked; each such attempt SHALL return HTTP 404 and change nothing.

## Priority Summary

| Requirement | Topic | Priority |
|---|---|---|
| 1 | Project controls | P0 |
| 2 | Drum sequencer (32-step option P1) | P0 |
| 3 | Piano roll (undo/redo and multi-select P1) | P0 |
| 4 | Multiple tracks (voice presets P1) | P0 |
| 5 | Arrangement playback | P0 |
| 6 | Music theory and generation (melody P1) | P0 |
| 7 | Composition snapshot | P0 |
| 8 | Co-producer recommendations (via Backend_API; plain-language title and description, Pattern_Thumbnail, Audition button and accept confirmation P0; Ghost_Preview and "What is this?" help P1) | P0 |
| 9 | Suggestion validation (server-side authoritative, client checks) | P0 |
| 10 | AI provider abstraction and fallback (Gemini, Rule-based; title and plain_description in schema) | P0 |
| 11 | Decision memory (automatic modified detection and Taste_Profile P1) | P0 |
| 12 | Project persistence via API (autosave and JSON export P1) | P0 |
| 13 | MIDI export | P1 |
| 14 | Project state management | P0 |
| 15 | Studio UX (beginner hint explaining notes; Suggestion_Card with thumbnail visuals) | P0 |
| 16 | Performance and timing (including API targets) | P0 |
| 17 | Privacy, security, reliability (including Supabase notice) | P0 |
| 18 | Testability and documentation (mock JWT and quota tests P0, Playwright and CI P1) | P0 |
| 19 | Future capabilities | P2 |
| 20 | Backend API and data persistence (Supabase PostgreSQL, RLS, GET /me) | P0 |
| 21 | Identity and access (Supabase Auth, guest mode P0; OAuth, guest conversion, anonymous cleanup P1) | P0 |
| 22 | AI orchestration, observability and cost control (anonymous limits; Evaluation_Harness P1) | P0 |
| 23 | Demo deployment (static host, container host, Supabase) | P1 |
| 24 | README and setup documentation (Supabase setup, .env.example) | P0 |
| 25 | Listening history taste hints (ListenBrainz, opt-in per Project) | P2 (documented, not built yet) |
| 26 | Publishing, discovery, likes and bookmarks | P1 (added after the MVP at the user's request; built before Requirement 25) |

## Open Decisions for the User

1. **Supabase free tier.** Confirm the free tier is suitable and accept that the project may pause when inactive.
2. **OAuth provider (P1).** Choose Google, GitHub, both or none.
3. **Gemini model name and free-tier limits.** Choose the starting Flash model. The free-tier limits and data-use terms must be re-checked at implementation time.
4. **Anonymous-guest cleanup.** Decide whether the cleanup command (P1) is wanted for the demo, and the age threshold (default 30 days).
5. **Taste_Profile, melody generation and MIDI export.** Confirm all three remain P1.