# Candidates measured

Entry 2 of this bounty. Entry 1 (JSON.parse + path-cache tree walk +
flat cell arrays + join emit) is the baseline every candidate here was
measured against, on eleven synthetic workloads shaped like the hidden
tests described in the kit (log, wide sparse, arrays, deep nesting, key
order, long values, mixed shapes, numbers, API users, text, and a
practice-like wide mix), all verified byte for byte against a slow
reference flattener before timing. Numbers are in `TEST_RESULTS.md`.

Profiling entry 1 first: `JSON.parse` alone was 60–75% of its core time
on most workloads (log 7.8 ms of 12.0 ms, deep 5.4 of 7.1, numbers
4.4 of 7.5), so the parse and the object graph it builds were the cost
to remove, not the walk.

1. **Two-pass JSON.parse walk** — first walk collects columns only,
   second places cells directly, no flat cell storage. Slower than
   entry 1 on almost every workload (suite 105.3 ms vs 98.4 ms): the
   second walk's per-key lookups cost more than storing cells once.
   A fresh-blank-array-per-row emit variant was the same.
2. **Entry 1 + micro-optimizations** — prefix strings on path-tree
   nodes, quote-check order flipped, deferred row-array clearing for
   dense rows. Suite 98.7 ms vs 98.4 ms: noise. The parse dominates;
   micro-optimizing around it cannot move the total.
3. **Text scanner (shipped)** — one pass over the input text, no
   `JSON.parse`: numbers copied verbatim, plain strings sliced (CSV
   quoting is one comma check, since a raw JSON string cannot hold a
   quote, LF or CR), arrays copied as their own text less inter-token
   whitespace, same path-cache tree and flat cell arrays as entry 1,
   plus sparse-row emit from natively sorted packed (position, cell)
   pairs and cached comma runs instead of joining mostly-empty cells
   (7.4× faster than the join on a 300-column sparse row in isolation).
   Suite 59.8 ms vs entry 1's 98.4 ms. It won on every workload,
   including text once escaped-string decoding was fixed (below).
4. **Escaped-string decoding variants** (text workload, where the first
   scanner lost to entry 1): char-by-char decode then a separate
   quoting scan, 20.6 ms; `JSON.parse` of the string slice then
   quoting, 22.9 ms; segment decode jumping between backslashes with
   `indexOf`, CSV quote-doubling and the quote decision fused into the
   decode, 12.1 ms (entry 1: 12.6 ms). The fused segment decode ships,
   for keys too (without the CSV part).
5. **Entry form** — whole program in `main.ts` vs one-line `main.ts`
   shim importing `main.mjs`: the direct `main.ts` was consistently
   slower in whole-process runs (Node type-strips the whole file), so
   the shim ships, as in entry 1. Static `import` in the shim replaces
   entry 1's dynamic `import()`.

Known remaining costs, in order: string slicing and comma/backslash
scans on text-heavy inputs, the array scan's per-character loop, and
output rope flattening on write. A byte-level scanner (Buffer instead
of decoded text) was not built; it would trade the UTF-8 decode of the
input for per-cell decoding and buffer-concat emit.
