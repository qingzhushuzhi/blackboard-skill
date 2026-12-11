# Lesson & MathPlan JSON Schema

A payload passed to `blackboard-skill check` or `serve` is either a `Lesson` object or `{ "math": MathPlan | null, "lesson": Lesson }`.

## 1. `MathPlan` (for Math problems)

```json
{
  "problem": "Original problem statement with $LaTeX$",
  "steps": [
    {
      "id": "s1",
      "claim": "Express the sum of interior angles",
      "basis": "Triangle angle sum theorem",
      "results": { "angleC": "180 - 32 - 90" }
    }
  ],
  "checks": [
    { "left": "180 - 32 - 90", "right": "58" }
  ],
  "answer": { "value": "58", "text": "$58^\\circ$", "unit": "°" },
  "insight": "Use right-angle complement directly",
  "pitfall": "Forgetting to subtract 90 degrees",
  "difficulty": "easy"
}
```

- `results` values and `checks` (`left`, `right`) must be plain ASCII math expressions (e.g. `sqrt(2)/2`, `pi/3`, `2*x + 1`), verified deterministically by the CAS engine.
- `answer.value` must appear in at least one step's `results`.

## 2. `Lesson`

```json
{
  "id": "unique-lesson-id",
  "title": "Short Title",
  "problem": "Full problem or topic prompt shown at top-left of Page 1",
  "figures": [],
  "beats": []
}
```

## 3. `Beat`

```json
{
  "id": "b1",
  "phase": "open | read | teach | wrap",
  "say": "Spoken script with zero LaTeX. [[1]] Watch this step [[2]] carefully.",
  "actions": [
    { "at": 1, "op": "write", "item": { "id": "step1", "kind": "line", "text": "$a + b = \\mark{sum}{180^\\circ}$", "tone": "key" } },
    { "at": 2, "op": "mark", "target": { "item": "step1", "span": "sum" }, "style": "circle", "color": "pink" }
  ],
  "interaction": { "kind": "none" }
}
```

### BoardItem kinds
- `heading`: `{ id, kind: "heading", text }`
- `line`: `{ id, kind: "line", text, step?: "s1", tone?: "key" }`
- `note`: `{ id, kind: "note", text }`
- `figure`: `{ id, kind: "figure", figure: "<figureId>", size?: "half" | "full" }`
- `answer`: `{ id, kind: "answer", text }` (automatically framed in a green chalk box)

### BoardAction ops
- `write`: `{ at?, op: "write", item: BoardItem }`
- `mark`: `{ at?, op: "mark", target: Target, style: "underline"|"circle"|"box"|"wave"|"check"|"cross"|"fill", color?: Chalk }`
- `arrow`: `{ at?, op: "arrow", from: Target, to: Target, color?: Chalk }`
- `point`: `{ at?, op: "point", target: Target }` (laser pointer, disappears after beat)
- `fig`: `{ at?, op: "fig", figure: string, show?: string[], hide?: string[], color?: Record<string, Chalk> }`
- `fig_play`: `{ at?, op: "fig_play", figure: string, param: string, to: number, ms?: number }`

### Targets
- `{ "problem": "exact substring from lesson.problem" }`
- `{ "item": "<itemId>" }` or `{ "item": "<itemId>", "span": "<spanId>" }`
- `{ "fig": "<figureId>", "el": "<elementId>" }`

### Interactions
- `{ "kind": "none" }` — auto-advances to next beat
- `{ "kind": "check" }` — "Got it / Replay / Ask"
- `{ "kind": "predict", "prompt": "..." }` — student thinks or types an idea before reveal
- `{ "kind": "choice", "prompt": "...", "options": ["..."], "answer": 0, "feedback": ["..."], "unsure": "..." }`
- `{ "kind": "judge", "prompt": "...", "answer": true, "feedback": { "right": "...", "wrong": "..." } }`
- `{ "kind": "input", "prompt": "...", "value": "58", "unit": "°", "feedback": { "right": "...", "wrong": "..." } }` (CAS equivalence checked locally!)
- `{ "kind": "play", "prompt": "...", "figure": "fig1", "param": "t" }` — student drags parameter slider
- `{ "kind": "end" }` — final beat of the lesson
