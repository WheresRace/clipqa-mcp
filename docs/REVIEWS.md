# Reviews

A scan finds glitches. A review also asks if the work is good and if it matches the request. The agent goes through a checklist, looks at the clip and gives grades.

1. `qa_review` returns the checklist, a scan, motion measurements and an overview picture.
2. `record_findings` saves the grades. One call can hold up to 40.
3. `qa_report` calculates the score and writes an HTML and a JSON report.

ClipQA grades the measured items itself. The agent grades everything else, so those grades are the agent's opinion.

## Checklists

Choose one with `profile`:

| Profile | Checks |
| --- | --- |
| `character` (default) | Proportions, mesh, pose, contacts, animation, all angles, materials |
| `ui` | Layout, text, states, transitions, response time |
| `vfx` | Readability, timing, blending with the scene |
| `camera` | Shake, smooth moves, framing |
| `gameplay` | Input response, feedback, physics |
| `general` | Glitches, consistency, match with the request |

Every profile also has measured items: smoothness, real frame rate, frame pacing, and flicker or black frames. Most also have exposure. If the scan finds a clear problem, the glitch and flicker items of the profile get a failing grade. The agent can replace an automatic grade.

Add your own must-pass items with `requirements`:

```json
{ "profile": "character", "requirements": ["waves with the LEFT hand", "the loop is seamless"] }
```

## Grades

```json
{ "findings": [
  { "checkpoint": "req.1", "grade": 3, "note": "Left hand waves three times.", "atSeconds": 1.4 },
  { "checkpoint": "mesh.twisting", "grade": 1, "note": "The right wrist is twisted.", "atSeconds": 2.1, "severity": "major" }
] }
```

| Grade | Meaning | Points |
| --- | --- | --- |
| 4 | Excellent | Full, and can add bonus points |
| 3 | Good, meets the standard | Full |
| 2 | Acceptable | 70% |
| 1 | Poor | 25% |
| 0 | Broken | None |
| left out | Could not tell | 50% |

`atSeconds` saves that frame as evidence. Add `region` to zoom in. Grading an item again replaces the old grade.

## Result

| Result | When |
| --- | --- |
| FAIL | An item has a blocker. |
| INCOMPLETE | An item has no grade. |
| NEEDS WORK | An item failed (grade 0 or 1), or the score is below 85. |
| PASS | Everything else. |

The rules are checked in this order. Up to 10 bonus points are added for very smooth motion, full frame rate at 50 FPS or more, even pacing, eased movement, stillness and excellent grades. There is no bonus when there is a blocker.

## Second opinion

When every item has a grade, `qa_report` can ask small models to check the review. It uses the Claude and Codex command lines if they are installed and signed in. They get one picture and a short text summary, and answer with possible mistakes. The agent should check each point itself, because small models are often wrong.

This uses your own Claude or Codex plan, and sends the picture and the summary to that provider. The same review is only sent once. Set `secondOpinion` to false to skip it for one report.

If the answer is not ready after `waitSeconds` (default 90), call `qa_report` again.

| Setting | Default | Effect |
| --- | --- | --- |
| `CLIPQA_ROUNDTABLE` | `auto` | `off` turns the second opinion off. |
| `CLIPQA_ROUNDTABLE_REVIEWERS` | `claude,codex` | Which command lines to ask. |
| `CLIPQA_ROUNDTABLE_CLAUDE_MODEL` | `haiku` | Claude model. |
| `CLIPQA_ROUNDTABLE_CODEX_MODEL` | your Codex default | Codex model. |
| `CLIPQA_ROUNDTABLE_MAX_TOKENS` | `24000` | Estimated token limit for one check. |
| `CLIPQA_ROUNDTABLE_TIMEOUT_SECONDS` | `120` | Time limit for each model. |
