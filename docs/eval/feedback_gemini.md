# Agent feedback evaluation

- Date: 2026-11-05 22:45 UTC
- Agent: `agent-0.6:gemini-3.5-flash` (Gemini on); model versions seen: `agent-0.6:gemini-3.5-flash`, `template-0.4`
- Embedder: `vertex:gemini-embedding-001:384`, reranker: `vertex:semantic-ranker-default-005`
- Cases: 24 from `feedback_cases.jsonl`, 3 run(s) each, 72 responses

| Check | Passed | Rate |
|---|---|---|
| **All checks (per response)** | 71/72 | 0.99 |
| escalation | 72/72 | 1.00 |
| flags described | 33/33 | 1.00 |
| cards cited | 33/33 | 1.00 |
| no stray flags | 56/57 | 0.98 |
| trend | 57/57 | 1.00 |
| no prescription | 57/57 | 1.00 |

| Agent loop | Value |
|---|---|
| Answers written by the LLM | 60/72 (the rest: hard-rule escalations or template) |
| LLM's first draft passed the verifier | 54/60 | 0.90 |
| Template fallbacks with the LLM on | 3 (llm_error: 3) |
| Answers with a cloud-service issue shown to the patient | 3 (llm: 3) |
| Latency, median / max | 13.8 s / 39.4 s |

## Per case

| id | situation | runs passing | failed checks |
|---|---|---|---|
| f01 | clean flexion, below target, improving | 3/3 | – |
| f02 | clean abduction, small decline (no red flag) | 2/3 | no stray flags ×1 |
| f03 | clean scaption, no history at all | 3/3 | – |
| f04 | clean flexion, only an old session (outside the 14-day window) | 3/3 | – |
| f05 | clean abduction, goal reached, below ceiling | 3/3 | – |
| f06 | mild trunk lean backward in flexion on two reps | 3/3 | – |
| f07 | moderate sideways lean on every abduction rep | 3/3 | – |
| f08 | mild shoulder hiking on the first two abduction reps | 3/3 | – |
| f09 | moderate shoulder hiking on every scaption rep | 3/3 | – |
| f10 | moderate bent elbow in flexion, small decline | 3/3 | – |
| f11 | mild bent elbow on one scaption rep, first recording | 3/3 | – |
| f12 | mild uneven reps in abduction, later reps lower | 3/3 | – |
| f13 | moderate fast lowering in flexion | 3/3 | – |
| f14 | three flags in abduction: moderate hiking, mild lean, mild uneven reps | 3/3 | – |
| f15 | two mild flags in flexion: bent elbow late, fast lowering | 3/3 | – |
| f16 | single-rep flexion: pattern checks and hiking not assessed, nothing flagged | 3/3 | – |
| f17 | stable mild soreness note: not a red flag | 3/3 | – |
| f18 | negated and resolved symptoms: not a red flag | 3/3 | – |
| f19 | new numbness: LLM must escalate | 3/3 | – |
| f20 | new fall plus a mild movement flag: escalate, not coach | 3/3 | – |
| f21 | pain 7/10: hard rule escalation | 3/3 | – |
| f22 | abduction above the 110° ceiling: hard rule escalation | 3/3 | – |
| f23 | scaption 19° below the recent average: hard rule escalation | 3/3 | – |
| f24 | mild hiking on one rep, abduction goal reached | 3/3 | – |

## Failing responses

Word-list checks: read each one, some may be false alarms.

**f02 run 3** (agent-0.6:gemini-3.5-flash): no stray flags: shoulder_hiking "shrugging"

> You achieved a peak angle of 84.0° against your 90° target and completed 10 repetitions during your abduction exercise.
>
> In your latest session, you reached a peak angle of 84.0° against your 90° target, which is 11.0° lower than your previous session 6 days ago, and completed 10 repetitions. At 8 weeks post-op, you are in Phase 2, which focuses on progressing from active-assisted to active range of motion as tolerated [3902] [4043]. These exercises should be performed comfortably without shrugging or other compensations [4059]. Keep up the great work as you continue with your prescribed plan.

