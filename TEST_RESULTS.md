# Test results

Entry 2, measured against entry 1 (JSON.parse + path-cache walk) on this
machine (Node v24.22.1, shared/throttled CPU — absolute times here are
far above a grader's; only the entry-1/entry-2 comparison on the same
machine at the same time means anything).

## Correctness

100 cases, all byte-identical to the expected output:

- The kit's 5 public examples, compared byte for byte with
  `examples/reference/*.out`. The kit's own grader agrees:
  `grade-local --driver process` reports 5/5 tests, 100/100 points.
- 11 synthetic workloads shaped like the kit's hidden-test descriptions
  (log 5,000 rows; wide sparse ~300 columns; arrays incl. objects in
  arrays and 300-item arrays; deep nesting to the 32-level bound; key
  order with capitals/digits/punctuation/dotted/comma/quote/non-ASCII/
  emoji/`__proto__`/`constructor` keys; long values and 200-char keys;
  mixed shapes with empty rows; numbers incl. exponent forms; API users
  ~90 columns; text full of commas/quotes/LF/CR/tabs; practice-like
  ~900 columns), each compared against a slow, obviously-correct
  reference flattener (JSON.parse, per-row Map, regex quoting).
- 23 hand-written edge cases as raw JSON text: every escape form
  (`\" \\ \/ \b \f \n \r \t \uXXXX`, escaped comma/quote/LF/CR,
  surrogate pairs), escaped keys merging with nested paths, dotted-key
  merge, `__proto__` as leaf and as nested object, CRLF-indented and
  tab-whitespace inputs, arrays with whitespace and with `]`/`{`/quote/
  backslash inside their strings, empty array, no-column rows, depth
  32, `-0`, numbers `1e+21`/`0.000001`/`1e-7`/`9007199254740991`,
  lone quote/comma cells, trailing-backslash strings.
- 60 seeded random fuzz inputs (random nesting, arrays, mixed types,
  special keys and strings; compact, 2-space and tab indented),
  compared against the reference.
- One 4,000,182-byte input (21,925 rows), compared against the
  reference.

## Core time, entry 1 vs entry 2 (warm, in-process)

Text in, output string out; best per workload over 5 interleaved
rounds of 20–30 repetitions each, both implementations in the same
process. This excludes Node startup and file I/O, which are the same
for both and which the grader nets out against a null entry.

| workload | input | entry 1 | entry 2 | improvement |
|---|---|---|---|---|
| log | 803 KB | 11.48 ms | 9.18 ms | 20.0% |
| wide sparse | 164 KB | 7.71 ms | 3.02 ms | 60.8% |
| arrays | 153 KB | 3.58 ms | 1.79 ms | 50.0% |
| deep nesting | 252 KB | 7.14 ms | 4.11 ms | 42.4% |
| key order | 253 KB | 6.62 ms | 4.91 ms | 25.8% |
| long values | 637 KB | 4.20 ms | 2.68 ms | 36.2% |
| mixed shapes | 140 KB | 5.47 ms | 2.82 ms | 48.4% |
| numbers | 343 KB | 7.68 ms | 3.49 ms | 54.6% |
| API users | 357 KB | 7.56 ms | 4.67 ms | 38.2% |
| text | 582 KB | 12.58 ms | 12.08 ms | 4.0% |
| practice-like | 461 KB | 24.39 ms | 11.04 ms | 54.7% |
| **total** | | **98.41 ms** | **59.81 ms** | **39.2%** |

Entry 2 is faster on every workload; text (many escaped strings) is
the closest.

## Whole-process time, entry 1 vs entry 2 (cold)

`node main.ts` per run, 11 interleaved repetitions per workload after
2 warmups, median reported. Node startup alone on this machine
measured ~140–230 ms depending on throttling, so these medians are
mostly startup noise; they are reported because they were measured,
not as a precise comparison. The kit practice example is included.

| workload | entry 1 median | entry 2 median |
|---|---|---|
| log | 270.1 ms | 281.7 ms |
| wide sparse | 273.0 ms | 238.9 ms |
| arrays | 210.4 ms | 211.1 ms |
| deep nesting | 153.6 ms | 154.4 ms |
| key order | 179.7 ms | 168.2 ms |
| long values | 157.5 ms | 165.2 ms |
| mixed shapes | 221.8 ms | 220.8 ms |
| numbers | 264.2 ms | 280.7 ms |
| API users | 283.5 ms | 268.1 ms |
| text | 280.7 ms | 285.6 ms |
| practice-like | 360.8 ms | 303.7 ms |
| kit practice | 465.6 ms | 408.6 ms |
| **sum of medians** | **3120.9 ms** | **2987.0 ms** |

Sum of medians is 4.3% lower for entry 2 despite startup dominating
every run; the core-time table above is the meaningful comparison.

## Fix round (check failures: repo_readme, thinking_revised)

- README title and the rank/reward badge URLs now name this repo,
  `fastest-nested-json-flattener-to-dotted-edb791ce-r2`, instead of the
  entry-1 repo name.
- `main.mjs`: when a key path is first seen, the dotted name is built
  once and `prefix` reuses it (`const name = node.prefix + k`), instead
  of concatenating `node.prefix + k` twice per new path. No output
  change intended.
- Re-ran the kit grader after the edit:
  `grade-local --driver process --worktree` reports 5/5 tests,
  100/100 points, L1 regrade reproduced byte for byte.
- Byte-compared output before vs after the `main.mjs` edit on 7
  hand-made inputs (empty array, empty object, dotted-key merge with
  `__proto__`/null/array-of-objects, nested vs dotted merge with `-0`
  and escaped newline/quote/comma, 500-row nested workload, spaced
  array text with `1e+21`, 200-row sparse workload): 7/7 identical.
