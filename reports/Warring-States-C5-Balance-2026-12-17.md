# Warring States C5 Balance Sample

Date: 2026-12-17
Scope: 15 seeded campaigns, 30 turns each, normal difficulty. No balance values were changed based on this sample.

## Reproduction

From the repository root, run:

```powershell
node tools/ws-balance-sim.mjs > reports/warring-states-c5-balance-2026-12-17.json
```

The runner uses `changping`/Qin/Bai Qi, `shangyang`/Qin/Shang Yang, and `poqi`/Yan/Yue Yi with seeds 4101-4105. The fixed player policy completes an active personal development or recruitment task at the officer's city, transfers one adjacent friendly city when needed, and waits otherwise. AI battles use the engine's automatic tactics. The raw JSON contains all 30 per-turn AI action counts, owned-city counts, policy actions, and campaign outcomes.

## Scenario summaries

| Scenario / officer | Completed tasks, median (range) | Expired tasks, median (range) | First promotion | Final merit, median (range) | Final trust, median (range) | Captured runs | AI actions/turn, median | Owned cities at end, range |
| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| Changping / Bai Qi | 11 (11-11) | 3 (3-3) | Already held generalissimo in all 5 runs | 492 (492-492) | 92 (92-92) | 0/5 | 43.67 | 9-9 |
| Shang Yang / Shang Yang | 11 (9-11) | 2 (2-3) | Already held chancellor in all 5 runs | 480 (392-532) | 98 (88-98) | 0/5 | 42.97 | 5-6 |
| Poqi / Yue Yi | 11 (11-11) | 3 (3-3) | Turn 2 in all 5 runs | 489 (489-489) | 92 (92-92) | 0/5 | 34.37 | 5-5 |

## Campaign rows

| Scenario | Seed | Completed | Expired | Promotion turn | Final merit | Final trust | Captive turns | Mean AI actions/turn | End cities | Outcome |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| changping | 4101 | 11 | 3 | Preappointed | 492 | 92 | 0 | 42.37 | 9 | Ongoing |
| changping | 4102 | 11 | 3 | Preappointed | 492 | 92 | 0 | 44.37 | 9 | Ongoing |
| changping | 4103 | 11 | 3 | Preappointed | 492 | 92 | 0 | 43.67 | 9 | Ongoing |
| changping | 4104 | 11 | 3 | Preappointed | 492 | 92 | 0 | 44.00 | 9 | Ongoing |
| changping | 4105 | 11 | 3 | Preappointed | 492 | 92 | 0 | 43.03 | 9 | Ongoing |
| shangyang | 4101 | 9 | 3 | Preappointed | 392 | 88 | 0 | 41.93 | 5 | Ongoing |
| shangyang | 4102 | 11 | 2 | Preappointed | 532 | 98 | 0 | 42.97 | 6 | Ongoing |
| shangyang | 4103 | 11 | 2 | Preappointed | 480 | 98 | 0 | 41.93 | 5 | Ongoing |
| shangyang | 4104 | 11 | 2 | Preappointed | 480 | 98 | 0 | 43.23 | 5 | Ongoing |
| shangyang | 4105 | 11 | 2 | Preappointed | 480 | 98 | 0 | 43.43 | 5 | Ongoing |
| poqi | 4101 | 11 | 3 | 2 | 489 | 92 | 0 | 34.77 | 5 | Ongoing |
| poqi | 4102 | 11 | 3 | 2 | 489 | 92 | 0 | 33.87 | 5 | Ongoing |
| poqi | 4103 | 11 | 3 | 2 | 489 | 92 | 0 | 34.60 | 5 | Ongoing |
| poqi | 4104 | 11 | 3 | 2 | 489 | 92 | 0 | 34.37 | 5 | Ongoing |
| poqi | 4105 | 11 | 3 | 2 | 489 | 92 | 0 | 33.77 | 5 | Ongoing |

## Reading the sample

- All three scenario/officer pairs produced a stable 9-11 personal-task completions over 30 turns; each also had 2-3 expiries. The bounded sample does not show a repeated task-completion failure.
- Yue Yi's first promotion was consistently on turn 2. Bai Qi and Shang Yang started with generalissimo and chancellor respectively, so those runs cannot measure time to first appointment.
- No player-officer captures or career-ending outcomes occurred. Owned-city counts were stable in Changping and Poqi; Shang Yang's Qin ended with five cities in four runs and six in one.
- This is a small, fixed-policy sample. It does not measure human decisions, visual flows, or browser behavior. The variation in Shang Yang outcomes is recorded for follow-up; it is not enough by itself to justify tuning.

Raw seed-level and per-turn data: [`warring-states-c5-balance-2026-12-17.json`](warring-states-c5-balance-2026-12-17.json).
