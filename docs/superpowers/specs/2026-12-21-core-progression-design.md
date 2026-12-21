# Core progression: design

**Status:** short design (small change), for the owner's approval.

## Why

The core block never changes: Plank 20–40 s and Dead Bug 8–12, 2 sets each, every lifting day. The owner is at
the top of both ranges and wants core to keep getting stronger along with his lifts, for a stable trunk late in
the bike and run of the 70.3. His wife's app uses the same block.

## Goals

- Core gets harder only once it's earned, the same way the lifts progress.
- Add a third movement for side-to-side (anti-lateral-flexion) stability.
- The block stays at 2 sets per exercise, about 10 minutes.

**Non-goals:** more core days, longer sessions, endurance holds past 40 s, a second core block.

**Anti-goals:** moving up during a taper or recovery week; a step that needs equipment the owner may not have.

## Approaches

- **A. Earned ladder (picked).** Each exercise has rungs of harder variations. Hitting the top of the range on
  every set moves the next session up a rung. It uses the set history the app already keeps, and it matches how
  the lifts progress.
- **B. Change by season phase.** Fixed changes at base, build and peak. Simpler, but blind to whether he's ready.
- **C. Longer ranges.** 60–90 s holds and more reps. Easiest to build, but the weakest stimulus, with the least
  carry-over to racing.

## The design

**Three ladders.** Every rung uses body weight or a dumbbell. The owner is checking whether he has an ab wheel and a
cable or band. Rungs that need them (ab-wheel rollout, Pallof press) can be added later; they aren't in this change.

| Ladder | Rung 1 | Rung 2 | Rung 3 | Rung 4 |
| --- | --- | --- | --- | --- |
| Front | Plank, 20–40 s | Long-lever plank, 20–40 s | Plank shoulder taps, 8–12 per side | Body saw (feet on towels or sliders), 8–12 |
| Dead bug | Dead Bug, 8–12 | Weighted dead bug (light dumbbell), 8–12 | Hollow-body hold, 20–40 s | — |
| Side (new) | Side plank, 20–40 s per side | Side plank with top-leg raise, 20–40 s per side | Side plank reach-through, 8–12 per side | — |

**Which rung is current.** For each ladder, it's the rung of the ladder exercise logged most recently. With none
logged, it's rung 1. Logging an easier rung therefore steps back down, if a new rung turns out to be too hard.

**Moving up.** If the last session of the current rung logged at least the planned number of sets, each at the top
of its range or more, the next prescription is the next rung, at the bottom of its range. Otherwise it stays on
the same rung with the same note as today ("add time/reps when it feels easy").

- No moving up in a taper or recovery week. Sets shrink there the way they do now, and the rung holds.
- At the top rung, it stays put, with a note to slow the tempo.

**Logging.** Hold exercises show and record their number as seconds ("40 s"), not "reps". The data is the same.
Only the label changes.

**Both apps.** Her fitness plan never schedules a core block, so this change does not affect her app.

**Evidence and labels.** The rules go in the rule catalog with honest labels. Progressive overload applies to
trunk training the same way it does to the lifts. Core-stability work aims to resist movement rather than make it.
The specific rungs and the 40 s / 12-rep thresholds are the app's own calls within that guidance, not values
from a study.

## Left to the builder

- Exact cue text for each new exercise.
- Whether the side ladder's "per side" is logged as one set per side or one set that covers both sides. Pick
  whichever the current set logger handles without new UI, and say which in the plan.
