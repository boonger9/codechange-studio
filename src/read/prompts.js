// AI 지시문. 원칙: 보이는 그대로만 적게 한다. 음악 이론 계산(조표 적용 등)은 시키지 않는다.

const FORMAT = `
JSON item formats inside a measure's "items" array, in left-to-right order:
- Note: {"pos":"F4","acc":"","dur":"q","tie":false,"lyrics":["가","나"]}
  * "pos": the notehead's staff position read in TREBLE clef, as letter+octave, IGNORING the key signature and any accidentals.
    Reference: bottom line E4, bottom space F4, 2nd line G4, middle line B4, top line F5, space above top line G5,
    1st ledger line above A5, space above it B5, 2nd ledger line above C6;
    space below bottom line D4, 1st ledger line below C4, space below it B3, 2nd ledger line below A3, space below that G3.
  * "acc": the accidental symbol printed directly before THIS notehead: "#", "b", "n" (natural), "##", "bb" — or "" if none is printed.
    Never add accidentals from the key signature.
  * "dur": "w" whole, "h" half, "q" quarter, "8" eighth, "16" sixteenth, "32"; add "." for each augmentation dot (e.g. "q.", "8."). For triplets (a "3" over/under a group) add "t" to every note/rest in the group (e.g. three eighth-note triplets = "8t","8t","8t"; a quarter+eighth triplet = "qt","8t").
  * "tie": true only if a TIE curve connects this note to the NEXT note of the same staff position (not a slur between different notes).
  * "lyrics": the syllable printed under this note for each lyric line, top line first. Use "" for a line with no syllable here.
    For a note that is the continuation of a tie, use [].
- Rest: {"rest":"q"} (same duration codes, dots allowed).
- Chord symbol: {"chord":"D/F#","syl":"가"} placed immediately BEFORE the note (or rest) it is printed above.
  Copy it exactly; write ♯ as "#" and ♭ as "b" (e.g. "Gmaj7", "Bbsus4", "Ab/C", "E7(b9)", "N.C.").
  "syl" = the first-line lyric syllable printed directly BELOW that chord (under the same note), or "" if there is none.
Measure fields: {"repeatStart":bool,"repeatEnd":bool,"ending":null or "1"/"2" (volta bracket number over this measure),
 "barEnd":"normal"|"double"|"final" ("final" = thin+thick line WITHOUT repeat dots), "segno":bool, "coda":bool,
 "texts":[words printed above the staff such as "Fine", "D.S. al Fine", "D.C. al Fine", exactly as printed],
 "items":[...]}`;

const RULES = `
Rules:
- Transcribe exactly what is printed. Do not correct, simplify, or "improve" anything.
- Korean lyrics: one syllable (one Hangul block) per note. Keep every character exactly.
- Before answering, re-count the beats of EVERY measure. If a measure does not add up to the time signature,
  look at that measure again carefully (dots, beams, flags, rests). A pickup (anacrusis) first measure and a matching
  short last measure are allowed.
- Count the measures in each system using the barlines and the measure number printed at the start of the line.
- Return ONLY JSON.`;

export function systemPrompt({ notes = [] } = {}) {
  return `You are an expert music copyist. The image shows ONE system (one line) of a lead sheet for a Korean worship song:
a single melody in treble clef, chord symbols above, Korean lyrics below (possibly several verse lines).
Transcribe this system.
Return: {"keySignature":{"sharps":n,"flats":n} or null if not printed on this line,
 "time":"4/4" or null if no time signature is printed on this line,
 "firstMeasureNumber": number printed at the start of the line or null,
 "measures":[ ...one object per measure, left to right... ]}
${FORMAT}
${RULES}${mistakeNotes(notes)}`;
}

export function pagePrompt({ notes = [] } = {}) {
  return `You are an expert music copyist. The image is a full page of a lead sheet for a Korean worship song:
a single melody in treble clef, chord symbols above, Korean lyrics below (possibly several verse lines).
Transcribe the WHOLE page.
Return: {"title":"...","keySignature":{"sharps":n,"flats":n},"time":"4/4","measures":[ ...every measure in order... ]}
${FORMAT}
${RULES}${mistakeNotes(notes)}`;
}

export function judgePrompt({ measureIndexInSystem, candidates, reason, notes = [] }) {
  return `You are an expert music copyist. The image shows ONE system of a Korean worship song lead sheet.
Look ONLY at measure number ${measureIndexInSystem} of this line, counting measures from the LEFT starting at 1
(a measure is the space between two barlines; the first measure starts after the clef/key/time signature).
${reason ? `Problem to check: ${reason}\n` : ''}Candidate transcriptions of that measure:
${candidates.map((c, i) => `Candidate ${String.fromCharCode(65 + i)}: ${JSON.stringify(c)}`).join('\n')}
Decide what is actually printed. Return {"measure": {...}} with the correct transcription of that one measure
(it may equal a candidate or be a corrected version).
${FORMAT}
${RULES}${mistakeNotes(notes)}`;
}

export function comparePrompt({ count }) {
  return `Two images follow. Image 1 is the ORIGINAL printed line of music. Image 2 is our re-engraving of the same ${count} measure(s).
Compare them measure by measure (measures counted from the left, starting at 1). Report every difference in:
note positions (pitch on the staff), accidentals, durations (note values, dots), rests, ties, chord symbols, lyrics syllables,
barlines/repeat signs/volta brackets/segno/Fine/D.S. texts. Ignore differences in spacing, fonts, stem direction, beaming style,
line breaks, measure numbers, and the title.
Return {"differences":[{"measure":k,"what":"short description of what the ORIGINAL shows vs our version"}]} — an empty list if identical.
Return ONLY JSON.`;
}

function mistakeNotes(notes) {
  if (!notes.length) return '';
  return `\nKnown mistakes from past transcriptions (avoid them):\n${notes.map((n) => `- ${n}`).join('\n')}`;
}

export function lyricsPrompt() {
  return `The image shows ONE line of a Korean worship song lead sheet (enlarged). Read ONLY (1) the Korean lyric lines printed under the staff and (2) the chord symbols printed above the staff.
Return {"verses":[["syl","syl",...], ...], "chords":["C","Am7","G/B", ...]}
verses: one array per lyric line (top line first), one entry per Hangul syllable, left to right.
Copy every syllable exactly as printed (check each Hangul block carefully: vowels, final consonants).
chords: every chord symbol above the staff, left to right, copied exactly as printed. Look closely at the small characters after the root letter (m, 7, M7, maj7, 6, m6, 9, 11, sus4, dim, o, +, b, #) and at the bass note after a slash. Write ♯ as "#" and ♭ as "b". Use [] if there are none.
Ignore measure numbers, section marks and the music itself.
Return ONLY JSON.`;
}

// 수정 요청: 한 마디 JSON + 사람이 쓴 요청 → 고친 마디 JSON
export function fixPrompt({ measureJson, before, after, request, keySignature, time }) {
  return `You correct ONE measure of a lead sheet (melody + chord symbols + Korean lyrics) according to a person's request.
The measure is written in this JSON format (staff positions are in treble clef and IGNORE the key signature):
${FORMAT}

Key signature of the song: ${JSON.stringify(keySignature || {})}  Time signature: ${time || '4/4'}
Previous measure (for context, do NOT return it): ${JSON.stringify(before || null)}
MEASURE TO FIX: ${JSON.stringify(measureJson)}
Next measure (for context, do NOT return it): ${JSON.stringify(after || null)}

The person's request (Korean): """${request}"""

Rules:
- Change ONLY what the request asks for. Keep every other item exactly as it is (same order, same values).
- The measure's total duration must stay the same unless the request clearly says the rhythm is wrong.
- Chord symbols: write ♯ as "#" and ♭ as "b". Lyrics: one Hangul syllable per note.
- If the request is unclear or impossible, return the measure unchanged and explain in "note".
Return ONLY JSON: {"measure": { ...the corrected measure... }, "note": "one short sentence in Korean describing what you changed"}`;
}

// 여러 줄 그림을 한 번에 보내 AI 호출 수 줄이기 (무료 한도: 모델마다 하루 20회, 2026-12-06)
export function multiPrompt(base, k, key) {
  return `You will receive ${k} images, in order. Each image is ONE separate line of the same song.
Apply the instructions below to EACH image on its own (do not mix lines), image 1 first.
Return ONLY JSON: {"${key}":[ <result object for image 1>, <result object for image 2>, ... ]} with exactly ${k} entries, in image order.

--- Instructions for each image ---
${base}`;
}
