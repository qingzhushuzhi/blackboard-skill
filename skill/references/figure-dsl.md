# 2D Geometric Constraint `FigureProgram` DSL

Use `figures` inside `Lesson` only when a diagram genuinely helps explain the problem (geometry, functions, moving points, folding). Pure algebra/probability does not need a figure.

```json
{
  "id": "fig1",
  "params": {
    "t": { "init": 0, "min": 0, "max": 1, "label": "Fold progress" }
  },
  "objects": [
    { "id": "A", "kind": "point", "at": [0, 0], "label": "A", "dir": "sw" },
    { "id": "B", "kind": "point", "at": [4, 0], "label": "B", "dir": "se" },
    { "id": "C", "kind": "point", "at": [0, 3], "label": "C", "dir": "nw" },
    { "id": "tri", "kind": "polygon", "points": ["A", "B", "C"], "color": "white" },
    { "id": "M", "kind": "midpoint", "of": ["B", "C"], "label": "M", "dir": "ne", "hidden": true },
    { "id": "AM", "kind": "segment", "from": "A", "to": "M", "style": "dashed", "color": "blue", "hidden": true },
    { "id": "angA", "kind": "angle", "points": ["B", "A", "C"], "right": true, "color": "yellow" }
  ]
}
```

## Supported Object Kinds
- **Points**: `point` (`at: [x, y]`), `midpoint` (`of: [A, B]`), `section` (`of: [A, B], ratio: "t"`), `intersect` (`of: [[A, B], [C, D]]`), `foot` (`from: P, to: [A, B]`), `reflect` (`point: P, across: [A, B]`), `rotate` (`point: P, center: O, deg: "90*t"`), `polar` (`from: O, r: "3", deg: "60"`), `on_graph` (`fn: "x^2", x: "t"`)
- **Shapes**: `segment` (`from, to, style?: "solid"|"dashed"`), `polygon` (`points, fill?: boolean`), `circle` (`center, r` or `center, through`), `angle` (`points: [A, V, B], right?: boolean, label?: string`), `axes` (`x: [-4, 4], y: [-2, 6]`), `function` (`expr: "x^2 - 2*x", domain: [-2, 4]`)
- **Progressive reveal**: set `"hidden": true` on auxiliary lines/points, then reveal them during `teach` beats with `{ "op": "fig", "figure": "fig1", "show": ["M", "AM"] }`.
- Always run `blackboard-skill check` to verify geometry constraints and check for overlapping labels.
