# Loopmate — AI Music Co-Producer: Project Overview

This page explains what Loopmate is, who it is for, what was built and what was left out, and why the main choices were made. It is written for hackathon judges and interviewers.

Related documents:

- [README](../README.md): how to set up and run the app.
- [Architecture overview](ARCHITECTURE_OVERVIEW.md): how the code is organised, for developers.
- [Glossary](glossary.md): plain definitions of the music and project terms used here.
- Spec (source of truth): [requirements](../.kiro/specs/ai-music-co-producer/requirements.md), [design](../.kiro/specs/ai-music-co-producer/design.md), [tasks](../.kiro/specs/ai-music-co-producer/tasks.md).

## 1. The problem

Making music in a full digital audio workstation (DAW) is hard for a beginner. There are many panels, many choices, and no guidance. A beginner who has written a drum loop often gets stuck on the next step: "what should I add now?"

Generic AI music tools do not fix this. They either produce a finished audio clip that the user cannot edit, or they give advice in music-theory language the beginner does not understand.

## 2. The idea

Loopmate is a small browser music studio with an AI co-producer. The co-producer reads the song so far (tempo, key, scale, drums, bass, chords, melody) and the user's earlier choices. It then suggests what to add next, with up to three alternatives. Each suggestion has a plain title, a one-sentence reason, a small picture of the pattern, and a Play button to hear it before accepting.

Loopmate is **not** a DAW. It has no professional mixing, recording, plugins or mastering. It aims to be a focused place to build a short loop and get unstuck.

## 3. Target users

- **Beginners.** They can click a drum grid and want to be told what to try next. Suggestions must make sense with no music theory.
- **Intermediate creators.** They can write notes on a piano roll and want quick, editable starting points that fit their key.

## 4. What the app does

All of the following is built and working (P0, see section 6).

**Studio**

- Project controls: tempo (BPM 40 to 240), key, scale (major or natural minor), loop length (1 to 8 bars) and project name.
- Drum sequencer: a click grid with kick, snare, closed hi-hat and open hi-hat.
- Piano roll: draw, move, resize and delete notes on a canvas, with a snap grid and a preview sound on click.
- Several tracks (up to 16) with volume, mute and solo.
- Synthesized playback with a moving playhead, using Tone.js.
- Chord progression and bassline generation. The result is fitted to the project's key and scale, and the same seed gives the same result.

**AI co-producer**

- Reads a compact summary of the song (the "composition snapshot"). The snapshot contains numbers and note statistics only. It has no project name, user id or email.
- Recommends the next layer (drums, bass, chords or melody) with up to three explained alternatives.
- Suggestion cards show a title, a plain description and a pattern thumbnail. The user can play a suggestion, accept it, reject it, or refine it with a short instruction of up to 200 characters.
- Accepting writes the notes or steps into the right track. Nothing from the AI reaches the song until the user accepts it.
- Before the first AI request, a dialog tells the user what data is sent to the server and on to Google Gemini.

**Memory**

- Every accept, reject and refine is stored as a decision record for that project.
- Later suggestions use the history. A suggestion can cite the earlier choice it is based on, for example "Based on your choice on 3 Mar: you rejected a bass idea".
- If the user rejects the same feature of a layer (for example a busy bass) at least twice, the server stops offering it. This is checked in code after generation, not only asked of the model.
- A "Your past choices" view lists the decisions and can clear them after a confirmation.

**Accounts and saving**

- Sign up and sign in with email and password, or "Try as guest" (anonymous sign-in). Guests see a banner that guest projects are tied to this browser and can be lost.
- Projects are saved to PostgreSQL through the backend API. Each user sees only their own projects.
- A home page after sign-in, with recent projects, a "Try the demo" button that copies a bundled demo project into the user's account, and a starter project with a short guided hint for new users.

## 5. User journey

```
Sign in or "Try as guest"
        |
        v
Home page  --(Open studio / Try the demo / open a recent project)-->  Studio
                                                                        |
        build a beat, add chords or notes (or generate chords and bass)  |
                                                                        v
                                          Ask the co-producer: up to 3 ideas, each with a reason
                                                                        |
                                              Play an idea to hear it   |
                                                                        v
                                   Accept (notes join the song)  /  Reject  /  Refine with a short note
                                                                        |
                                                                        v
                                   Decision is stored  ->  next suggestions use it ("Your past choices")
```

1. **Sign in or guest.** A guest gets a real but anonymous account, so there is no sign-up friction.
2. **Home.** The user opens the studio, tries the demo, or continues a recent project.
3. **Studio.** The user sets tempo, key and scale, builds a drum loop, and adds chords or a melody by hand or with the generator.
4. **Co-producer.** The user asks for ideas. The demo project deliberately has drums and chords but no bass, so the co-producer has an obvious next step to suggest.
5. **Accept, reject or refine.** The user previews each idea. Accepting inserts it as ordinary, editable notes.
6. **Memory.** The choice is saved. The next request is shaped by it, and the user can see or clear the history.

## 6. Scope: P0, P1 and P2

The spec ranks every feature. The rule was: build all P0 first, build P1 only if P0 is done, never build P2.

| Priority | Meaning | Status |
| --- | --- | --- |
| **P0** | Required for the product to work | Built. See below. |
| **P1** | Nice to have, only after all P0 | Partly built (see below) |
| **P2** | Future ideas, listed so the design does not block them | Not built, by design |

**P0, built**

- Project controls, drum sequencer, piano roll, multiple tracks, synchronized playback, mixer (volume, mute, solo).
- Chord and bassline generation with the music theory library (TypeScript, with a matching Python version that passes the same shared test vectors).
- Composition snapshot, AI recommendations, suggestion validation, provider abstraction and fallback.
- Decision memory with citations and enforced rejection-avoidance.
- Project persistence with revisions (a stale save returns a conflict instead of overwriting).
- Authentication (email, password, guest), per-user ownership, rate limits, privacy disclosure, error messages and a single-command test run.
- Suggestion cards and pattern thumbnails written for beginners.
- Extra, requested by the product owner: the branded home page and app shell (task 39.7).

**P1, built so far (tasks 41 to 47, 49.2 and 49.3).** Undo and redo (one step per edit, generation or accepted suggestion), multi-select in the piano roll, the ghost preview of a selected suggestion, the "What is this?" glossary help on suggestion cards, melody generation with an adjustable pitch range, MIDI export (a download button that saves the song as a standard MIDI file), autosave 30 seconds after the last change for projects already saved on the server, project files (save a copy as JSON and open one again, with no connection needed), "modified" decisions when you edit an accepted idea, an optional cross-project taste profile, and an evaluation harness (`python -m app.eval`) that measures prompt versions on 12 fixed sample songs. Guests can turn their guest account into a real one (`Keep my work`) without losing projects, and a cleanup command removes old guest data.

**P1, not built yet.** In the task list these are unchecked and optional.

- 32-step drum patterns and per-track sound presets.
- Google or GitHub sign-in, and CAPTCHA for guest sign-in.
- Playwright smoke test, GitHub Actions CI, deployment configuration.

**P2, documented only.** Using a user's public ListenBrainz listening history as an opt-in style hint for the co-producer (Requirement 25 in the spec). It is off by default and sends only a few genre and artist names, never a username.

**P2, never built in this MVP.** Collaboration, multiple clips and an arrangement timeline, sample uploads and recording, more time signatures, mobile and Safari support, hosted-deployment hardening, teams, job queues, fine-tuned or self-hosted models, billing, and a learned taste model. The design keeps the seams for them (named store actions, a provider interface, an `owner_id` rule on every query, stored decision records), but none is implemented.

**Out of scope at every level:** professional mixing, audio recording, plugins, mastering, collaboration, AI vocals, waveform editing, sample uploads.

The final polish items (task 39.3 layout fit and error messaging, task 39.5 README) were still being finished when this page was written, and the user-owned demo rehearsal (39.6) is a manual step.

## 7. Key decisions and trade-offs

**Client and server, not browser-only.** The browser runs the studio and the audio. A small FastAPI service holds the Gemini key, checks the user's identity, enforces limits and stores data. The cost is one more thing to run. The benefit is that the API key never reaches the browser, and the AI output can be checked on a server the user cannot tamper with.

**Supabase for sign-in and the database.** Supabase gives email and password sign-in, anonymous guest sign-in and a free PostgreSQL database with no auth code to write. The backend verifies the Supabase token and takes the user id only from the verified `sub` claim. It never trusts a user id sent in a body, query or header. Every database query filters by owner, and another user's project returns 404. The trade-off is that a free Supabase project pauses after about a week idle. The studio then shows a clear message and the open project stays editable and playable.

**Gemini with a rule-based fallback.** Gemini produces the suggestions through the `google-genai` SDK, called only from the server and asked for schema-constrained output. A built-in rule-based provider generates safe suggestions with no network. If Gemini is not configured, is slow, is rate limited, is blocked, or returns invalid output, the server falls back to it and tells the user which provider answered and why. The demo therefore does not depend on an external service being up. The trade-off is that fallback ideas are simpler and less varied than Gemini's.

**The AI never has the last word.** The model's output is accepted only if it matches the schema and then passes a validator (valid pitch and velocity ranges, steps inside the loop, bass and melody notes that fit the key, short plain-language title and description, no raw "MIDI" or "tick" jargon). The model has no database access and executes nothing. Refinement text is passed to the model as data, not as instructions. The model works in 16th-note steps and the server converts them to ticks, because models are poor at tick arithmetic.

**Memory is enforced in code.** Asking the model to "avoid what the user rejected" is not reliable. Features rejected at least twice for a layer are removed by the server after generation, whatever the model said.

**No RAG and no model training.** The memory is a small, structured set of decisions for one project, summarised with a SQL query and sent in the prompt. That fits easily in the model's context window, so a vector database or retrieval step would add moving parts with no gain. Training or fine-tuning needs far more data than one user produces. Both are listed as future work (P2), and the stored decision records already contain what a learned model would need.

**Ticks, not seconds.** Time is stored as integer ticks (480 per quarter note), so a project plays back the same at any tempo and tests do not suffer from rounding. Seconds appear only at the audio boundary.

**Playback is scheduled, not timed by the UI.** Sounds are scheduled on the Tone.js transport, not triggered by timers or React effects. The playhead is drawn with `requestAnimationFrame`, outside React state, so timing stays tight while the screen updates.

**One source of truth.** All project changes go through named store actions. The audio engine only reads the store. This keeps the screen, the sound and the AI looking at the same song.

**Simple infrastructure.** One FastAPI service, one PostgreSQL database, Supabase Auth. No queues, cache servers or microservices. Responses are cached in the database for one hour.

**Tests without the network.** The test suite must not call real Gemini or real Supabase. Tests use a mock provider and a mock token verifier, and a network blocker fails any test that tries a real request. Core rules (scale fit, determinism, save and load round trips, validator rules, ownership isolation, authentication, rejection-avoidance, tick conversion, thumbnail mark count) have property-based tests. The TypeScript and Python music theory both pass the same shared test vectors.

## 8. Known limitations

- **Small scope on purpose.** One loop-based project at a time, 4/4 time, major and natural minor scales, four drum sounds, synthesized sounds only. There is no song arrangement timeline.
- **First save is manual.** A project that was never saved is not autosaved, because its first save needs a name you chose. Until then, unsaved changes are lost if the tab closes.
- **Decision memory is mostly per project.** The cross-project taste profile is off by default and only helps a project with fewer than 5 decisions. "Modified" is detected only for note layers, not drum steps, and only while the project stays open in that browser tab.
- **Fallback suggestions are plain.** Without Gemini the ideas come from fixed rules and are less varied.
- **AI limits.** Gemini free-tier limits apply, and the free tier may allow Google to use submitted data, which the app tells the user before the first request. The server also limits requests per user. Guests have a tighter limit than signed-in users.
- **Guest data can be lost.** Guest projects are tied to the browser until the guest uses **Keep my work**. Guests who never do are cleaned up after 30 days of inactivity when the cleanup command runs.
- **Browser support.** The app states that it works best in the latest desktop Chrome, Edge or Firefox on a screen of at least 1280 by 720. Safari and mobile are not supported targets.
- **Hosting.** The app runs locally with Docker Compose. A hosted deployment, CI pipeline and end-to-end browser test are P1 and not built. On free hosting the API can take 30 to 60 seconds to wake on the first request, and a free Supabase project needs restoring after it pauses.
- **Not yet measured by hand.** Frame rate with a 500-note project and a listening check of drum and bass sync are manual rehearsal steps (task 39.6) that the user performs.
