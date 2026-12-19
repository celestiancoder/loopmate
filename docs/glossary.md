# Glossary

Plain-language meanings of the words used in AI Music Co-Producer. The source of truth is the Glossary in `requirements.md` and the audio word list in `design.md`. A test (`frontend/src/test/glossaryDoc.test.ts`) fails if a term from either is missing here.

## Music and audio terms

- **Audio_Engine**: The part of the app that turns the Project's data into sound, using Tone.js and the Web Audio API. It only reads the Project; it never changes it.
- **Bar**: One measure of music. The app uses 4/4 time, so one Bar has 4 beats. *In this app:* a Bar is 1920 ticks.
- **Bassline**: A low-pitched Track that usually follows the roots of the chords.
- **BPM**: Beats per minute, the tempo (speed) of the song.
- **Chord_Progression**: A sequence of chords, usually one per Bar, for example C, Am, F, G.
- **Clip**: A block of Notes or drum Steps on a Track. *In this app:* each Track has one looping region.
- **Diatonic**: Using only notes that belong to the chosen Key and Scale.
- **Key**: The "home" note of the music, for example C or F sharp.
- **Latency_Compensation**: Scheduling audio slightly ahead of the current time so playback stays steady even when the browser is busy.
- **Listening_Profile**: A short summary (up to 5 genres and 5 artist names) built from a user's public ListenBrainz statistics, used only as an optional style hint for the co-producer (P2, not built yet).
- **Lookahead scheduling**: Browser timers cannot start sounds exactly on time. Instead the app tells the audio hardware clock "play this at time X" a short moment before X, and the hardware plays it precisely.
- **Loop_Region**: The range of Bars that repeats during playback.
- **Melody**: A tune that plays one note at a time on top of the chords.
- **MIDI_Pitch**: A whole number from 0 to 127 that identifies a pitch. 60 is middle C.
- **Mixer_Controls**: Volume, mute and solo for each Track. This is not a full mixing console.
- **Mute**: Silences one Track.
- **Note**: A single sound with a pitch, a start time, a length and a Velocity.
- **Pitch class**: A note name that ignores the octave (C, C#, ... B), numbered 0 to 11.
- **Playhead**: The moving marker that shows where playback currently is.
- **Scale**: The set of notes that sound "in tune" with the Key, for example major or natural minor.
- **Solo**: Plays only the Tracks marked Solo.
- **Step**: One cell of the drum grid. A 16-step Bar splits the 4 beats into sixteenth notes. *In this app:* a Step is 120 ticks.
- **Synth_Voice**: A sound made by code (a Tone.js synthesizer) instead of a recorded sample.
- **Tick**: The smallest time unit in the app's data. *In this app:* 480 ticks per quarter note (one beat), so a 16th note is 120 ticks. Ticks do not change when the tempo changes, which is why the app stores ticks and never seconds.
- **Track**: One instrument layer. Types are drums, bass, chords, melody and lead.
- **Transport**: The Tone.js master clock. It starts, pauses, stops and loops playback, and schedules sounds ahead of time. Everything that makes sound is scheduled on it, so everything stays in sync.
- **Velocity**: How hard a Note is played, from 1 to 127. Higher values sound louder.

## App components and system terms

- **Access_Token**: The login token (a JWT) issued by Supabase that the frontend sends to the Backend_API. Its `sub` claim is the user id.
- **AI_Orchestrator**: The server component that builds prompts, calls the AI_Provider, validates the output, retries, falls back, and logs each AI call.
- **AI_Provider**: A server-side interface for anything that turns a Composition_Snapshot and a Decision_Memory summary into raw Suggestions. Different providers can be swapped in.
- **AI_Request_Log**: The stored record of each AI call (prompt version, provider, model, timing, token counts, outcome, validation rejections). It contains no secrets.
- **Anonymous_User**: A guest created by Supabase anonymous sign-in. It is a real Supabase_Auth user whose Access_Token has `is_anonymous` set to true.
- **Backend_API**: The FastAPI service that serves the REST/JSON API under `/api/v1`.
- **Bookmark**: A private mark on a Published_Song, so you can find it again under My bookmarks. Only you see your bookmarks (P1).
- **Candidate_Pattern**: The Notes or drum Steps that a Suggestion proposes but that are not yet applied to the Project.
- **Composition_Snapshot**: A structured JSON summary of the Project (BPM, Key, Scale, per-Track statistics, chord list, density, register range, layers present). It is the only music description sent to the AI.
- **Co_Producer**: The feature that analyses the Composition_Snapshot and produces Suggestions.
- **Database**: The PostgreSQL database used by the Backend_API. It is Supabase-hosted in the deployed app and a Docker Compose container in local development and tests.
- **Decision_Memory**: All the Decision_Records of a Project, plus summaries of the user's preferences.
- **Decision_Record**: A stored entry for one user response to a Suggestion: accepted, rejected, refined or modified, with the layer, pattern features and an optional edit summary.
- **Drum_Sequencer**: The 16-step grid for the drum lanes Kick, Snare, Closed_Hi_Hat and Open_Hi_Hat.
- **Evaluation_Harness**: An offline script (P1) that runs a fixed set of Composition_Snapshots through the AI_Orchestrator and reports how many outputs are valid.
- **Gemini_Provider**: The first LLM_Provider. It calls Google Gemini from the server.
- **Ghost_Preview**: A faded display of the selected Suggestion's Candidate_Pattern on its target Track in the Piano_Roll or Drum_Sequencer. It is not stored in the Project_Store.
- **Like**: A public heart on a Published_Song. One per person per song; everyone sees the count, but not who liked it (P1).
- **LLM_Provider**: An AI_Provider that calls a hosted language model.
- **Music_Theory_Library**: Deterministic code for scales, chords, note generation and compatibility checks. One TypeScript version runs in the browser and one Python version runs on the server. Neither calls an LLM.
- **Optimistic_Concurrency**: A revision number on each stored Project that lets the server notice a save based on an outdated copy.
- **Pattern_Thumbnail**: A small picture of a Candidate_Pattern: a piano-roll-style view for notes and a step-grid view for drums, coloured by layer.
- **Piano_Roll**: The note editor where pitch runs vertically and time runs horizontally.
- **Project**: The saved composition, including settings, Tracks, Notes and decision history.
- **Project_Store**: The single in-memory source of truth for the current Project. UI, audio and AI code read from it and change it only through named actions.
- **Prompt_Template**: Versioned prompt text kept in a file separate from code. The user owns and edits it.
- **Published_Song**: A read-only copy of a saved Project that its owner made public, with a title, an optional description and an optional credit name. Later edits stay private until the owner publishes again (P1).
- **Response_Cache**: A server-side store of AI responses, keyed by a hash of the request inputs, that expires after a time-to-live.
- **Row_Level_Security**: A PostgreSQL feature that limits which rows a user can reach. It is on for all application tables with no public policies, so the Supabase auto-generated API exposes no app data.
- **Rule_Based_Provider**: A Python AI_Provider that follows fixed rules and needs no network.
- **Schema_Version**: An integer saved in each Project so older documents can be migrated.
- **Song_Feed**: The Discover page: every Published_Song, newest first or most liked first (P1).
- **Storage_Adapter**: A frontend interface for saving and loading Projects. The MVP uses ApiStorageAdapter, a client for the Backend_API.
- **Structured_Output**: JSON from the LLM that is constrained by a schema.
- **Studio**: The React and TypeScript web application as a whole.
- **Supabase_Auth**: The Supabase service for sign-up, sign-in, password hashing, verification emails, password resets, anonymous sign-in and token refresh.
- **Supabase_Project**: The hosted Supabase project that provides the Database and Supabase_Auth.
- **Suggestion**: One structured proposal from the Co_Producer: target layer, a plain title (1 to 8 words), a plain description (at most 20 words), a rationale, and a Candidate_Pattern.
- **Suggestion_Card**: The block in the Co_Producer panel that shows one Suggestion: title, description, rationale, Pattern_Thumbnail, target Track, and the Play/Audition, accept, reject and refine actions.
- **Suggestion_Validator**: The deterministic server-side check, part of the AI_Orchestrator, that tests a Suggestion against the schema and music-theory rules before it reaches the client.
- **Taste_Profile**: A summary (P1) of a user's preferences across all of their Projects.
- **User_Account**: A Supabase_Auth identity registered with email and password (P0) that can own Projects. It may also come from an OAuth provider (P1).
