const test = require("node:test");
const assert = require("node:assert/strict");
const { Forest } = require("../addon/hierarchy-model.js");
const core = require("../addon/core.js");

const options = overrides => ({
  depth: "all", multi: false, open: new Set(), closed: new Set(), branches: new Set(), ...overrides
});
const topology = (ids, edges, pins = []) => {
  const citations = new Map();
  for (const [from, to] of edges) {
    if (!citations.has(from)) citations.set(from, new Map());
    citations.get(from).set(to, 1);
  }
  const records = new Map(ids.map(id => [id, { key: String(id).padStart(5, "0") }]));
  return new Forest(records, citations, new Set(pins));
};
const rows = (graph, state = options(), matches = null, multiLimit) =>
  graph.visible({ state, matches, compare: (a, b) => a - b, multiLimit });
const paths = result => result.rows.map(row => row.key);

test("roots, citation direction, orphan promotion and more than three levels", () => {
  assert.deepEqual(paths(rows(topology([1, 2, 3, 4, 5], [[4, 1], [1, 2], [2, 3]]))),
    ["4", "4/1", "4/1/2", "4/1/2/3", "5"]);
  assert.deepEqual(paths(rows(topology([1, 3, 4, 5], [[4, 1], [1, 2]]))), ["3", "4", "4/1", "5"]);
});

test("shared entries keep every direct edge and share the same ID", () => {
  const graph = topology([4, 3, 2, 1], [[2, 3], [1, 3], [3, 4]]);
  const dedup = rows(graph).rows;
  assert.deepEqual(dedup.filter(row => row.id === 3).map(row => [row.key, row.alias]), [["1/3", false], ["2/3", true]]);
  assert.deepEqual(paths(rows(graph, options({ multi: true }))), ["1", "1/3", "1/3/4", "2", "2/3", "2/3/4"]);
});

test("cycles are finite, self-links disappear and source SCC has a stable root", () => {
  const graph = topology([3, 2, 1], [[1, 2], [2, 3], [3, 2], [3, 3]]);
  const result = rows(graph).rows;
  assert.deepEqual(result.map(row => row.key), ["1", "1/2", "1/2/3", "1/2/3/2"]);
  assert.equal(result.at(-1).cycle, true);
  assert.equal(result.at(-1).expandable, false);
  assert.deepEqual(paths(rows(topology([2, 1], [[2, 1], [1, 2]]))), ["1", "1/2", "1/2/1"]);
});

test("pinned items retain both their root and real inbound edge", () => {
  const graph = topology([1, 2, 3], [[1, 2], [2, 3]], [2]);
  assert.deepEqual(paths(rows(graph)), ["2", "2/3", "1", "1/2"]);
  assert.deepEqual(graph.pathTo(3), [2, 3]);
  assert.equal(rows(graph).rows.at(-1).alias, true);
});

test("search retains all actual ancestors and identifies path-only rows", () => {
  const graph = topology([1, 2, 3, 4, 5], [[1, 2], [2, 3], [4, 3], [1, 5]]);
  const result = rows(graph, options({ depth: 1 }), new Set([3]));
  assert.deepEqual(result.rows.map(row => [row.key, row.match]), [["1", false], ["1/2", false], ["1/2/3", true], ["4", false], ["4/3", true]]);
});

test("per-path overrides and bounded lazily opened paths", () => {
  const graph = topology([1, 2, 3, 4], [[1, 2], [2, 3], [1, 3], [3, 4]]);
  assert.deepEqual(paths(rows(graph, options({ depth: 1 }))), ["1"]);
  assert.deepEqual(paths(rows(graph, options({ depth: 1, branches: new Set(["1"]), closed: new Set(["1/3"]) }))),
    ["1", "1/2", "1/2/3", "1/3"]);
  const limited = rows(graph, options({ multi: true }), null, 3);
  assert.equal(limited.truncated, true);
  assert.equal(limited.rows.length, 3);
});

test("deep graphs are traversed iteratively", () => {
  const ids = Array.from({ length: 3000 }, (_, index) => index + 1);
  const graph = topology(ids, ids.slice(1).map(id => [id - 1, id]));
  assert.equal(graph.pathTo(3000).length, 3000);
  assert.equal(rows(graph, options({ depth: 3 })).rows.length, 3);
});

test("matched reference changes incrementally maintain counted citation adjacency", () => {
  const index = new core.Index();
  const doi = "10.1234/hierarchy";
  const item = { title: "A cited paper", author: "Kim", years: ["2020"], dois: [doi], libraryID: 1 };
  const ref = { raw: "Kim. A cited paper.", dois: [doi], positions: [] };
  index.putItem(2, item);
  index.putDocument(11, { source: 1, libraryID: 1, refs: [ref] });
  index.putDocument(12, { source: 1, libraryID: 1, refs: [ref] });
  assert.equal(index.citations.get(1).get(2), 2);
  const version = index.citationVersion;
  index.rematch("11:0");
  index.removeDocument(11);
  assert.equal(index.citationVersion, version);
  assert.equal(index.citations.get(1).get(2), 1);
  index.putItem(2, null);
  assert.equal(index.citations.has(1), false);
  assert.equal(index.citationVersion, version + 1);
});
