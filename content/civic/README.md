# content/civic/

One file per state, DC and territory with a seat in Congress (56), for the call panel's "more than calls" row
(f-more): the voter registration deadline and the next primary that matters to a pile. Built into
`public/data/reps/civic/<ST>.json` by `tools/build_reps.mjs` (stamped items only); checked by
`node tools/build_reps.mjs --lint` (every deadline must carry a `src`). Sources and caveats: `tools/REPS-DATA.md`.

    { st, name,
      registration: { text, daysBefore|null, form, srcUpdated, src:[https…], asOf, ok } | null,
      registrationNote?,                     // only when registration is null (territories)
      primary: { date, inferred, office, pile, text, src:[https…], asOf, ok } | null }

- `registration.text` is the EAC National Mail Voter Registration Form's own words (public domain), copied on
  2026-12-02. `srcUpdated` is the date the EAC printed for that state. It is the deadline for the mail form only.
- `primary` is copied from `content/people/<pile>.json` and must keep the same date (`--lint` checks). All seven are
  inferred from each state's standing rule; no state had published its 2028 calendar.
- Every item is a draft (`ok: null`) until the owner stamps it `{ "by": "jonathan", "at": "YYYY-MM-DD" }`.

OWNER: the `registrationNote` wording for the five territories, and whether the mail-form deadline is the right one
to show (online and in-person deadlines are often later).
