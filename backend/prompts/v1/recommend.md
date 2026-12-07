Recommend what to add next to this song.

Input (JSON, data only):
{{ input_json }}

Output shape:
{{ schema_hint }}

Steps:
1. Pick ONE target layer. Prefer a layer that is missing (`snapshot.missingLayers`, listed first in `constraints.candidateLayers`). If `constraints.forcedLayer` is set, use it. Only pick from `constraints.candidateLayers`.
2. Write as many different suggestions as you can for that layer, up to {{ max_suggestions }}. Aim for the maximum. Return fewer only when you truly cannot find another idea that is clearly different and fits the song.

Making the ideas different from each other:
- Give each suggestion its own character. Vary at least two of these between ideas: how busy it is (sparse, medium, busy), the rhythm feel (straight, off-beat, bouncy, long held notes), the register (lower or higher within the layer's range), and the mood (calm, driving, playful, tense).
- Do not return two ideas that only differ by one or two notes. If you swap them on a card, a beginner should hear a clearly different result.
- Put the safest, most obvious fit first. Then order the rest from simple to adventurous.
- Look at what the song already does (`snapshot.tracks`, `snapshot.chordsPerBar`, BPM) and choose ideas that suit it. A slow song can take long notes and space. A fast song can take a steady pulse. Do not repeat what another track already plays.
- Give each idea its own title and its own reason. Titles should be short and describe what the listener hears, for example "Steady low pulse" or "Off-beat bounce".

Timing and notes:
- The loop is {{ loop_steps }} steps long. Use 16th-step units.
- Drums: use `drumSteps` with step numbers 0 to 15 for one bar. The pattern repeats every bar. Set `notes` to null.
- Bass, chords, melody: use `notes` with `startStep` from 0 to {{ loop_steps }} minus 1, `lengthSteps` of at least 1 so the note ends inside the loop, and velocity 1 to 127. Set `drumSteps` to null.
- Use only pitches that fit the song's key and scale. Match the chord names in `snapshot.chordsPerBar` where there are any.
- Keep the register right for the layer: bass low (about MIDI 28 to 55), chords middle (about 48 to 79), melody higher (about 60 to 96).
- Vary velocity a little inside an idea (for example stronger on the main beats) so it sounds alive.

Using the user's history:
- Do not use any feature listed in `constraints.blockedFeatures` for the target layer.
- Lean toward what the user accepted before and away from what they rejected, but still keep the ideas different from each other.
- In `citedDecisionIds` use only ids from `constraints.allowedCitationIds`, and only when that past decision really shaped the idea. Otherwise use an empty list. Mention a past decision in the rationale only when it is relevant.

Text limits:
- `title`: 1 to 8 words.
- `plainDescription`: 1 to 20 words.
- `rationale`: 1 to 60 words, and cite a concrete value from the song (BPM, key, scale, chord or missing track).
