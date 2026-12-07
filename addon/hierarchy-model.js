(function (global) {
  "use strict";

  function components(ids, outgoing, incoming) {
    const visited = new Set();
    const order = [];
    for (const id of ids) {
      if (visited.has(id)) continue;
      const stack = [[id, 0]];
      visited.add(id);
      while (stack.length) {
        const frame = stack.at(-1);
        const next = outgoing.get(frame[0]);
        if (frame[1] === next.length) {
          order.push(stack.pop()[0]);
          continue;
        }
        const child = next[frame[1]++];
        if (visited.has(child)) continue;
        visited.add(child);
        stack.push([child, 0]);
      }
    }
    const groupOf = new Map();
    const groups = [];
    for (let i = order.length - 1; i >= 0; i--) {
      const id = order[i];
      if (groupOf.has(id)) continue;
      const number = groups.length;
      const group = [id];
      groups.push(group);
      groupOf.set(id, number);
      for (let j = 0; j < group.length; j++) {
        for (const parent of incoming.get(group[j])) {
          if (groupOf.has(parent)) continue;
          groupOf.set(parent, number);
          group.push(parent);
        }
      }
    }
    return { groupOf, groups };
  }

  class Forest {
    constructor(records, citations, pinned) {
      this.ids = new Set(records.keys());
      const stable = (a, b) => {
        const first = records.get(a).key || "";
        const second = records.get(b).key || "";
        return (first < second ? -1 : first > second ? 1 : 0) || a - b;
      };
      this.outgoing = new Map();
      this.incoming = new Map([...this.ids].map(id => [id, []]));
      for (const id of this.ids) {
        const children = [...(citations.get(id)?.keys() || [])].filter(to => to !== id && this.ids.has(to));
        this.outgoing.set(id, children.sort(stable));
        for (const child of children) this.incoming.get(child).push(id);
      }
      const { groupOf, groups } = components(this.ids, this.outgoing, this.incoming);
      this.groupOf = groupOf;
      this.groups = groups;
      const hasExternalParent = new Set();
      for (const [id, parents] of this.incoming) {
        const group = groupOf.get(id);
        if (parents.some(parent => groupOf.get(parent) !== group)) hasExternalParent.add(group);
      }
      this.pinned = new Set([...pinned].filter(id => this.ids.has(id)));
      const rootSet = new Set(this.pinned);
      for (let group = 0; group < groups.length; group++) {
        const members = groups[group];
        if (!hasExternalParent.has(group) && !members.some(id => this.pinned.has(id))) {
          rootSet.add(members.sort(stable)[0]);
        }
      }
      this.roots = [...rootSet];
      this.parent = new Map(this.roots.map(id => [id, null]));
      const queue = [...this.pinned].sort(stable).concat(this.roots.filter(id => !this.pinned.has(id)).sort(stable));
      for (let offset = 0; offset < queue.length; offset++) {
        const id = queue[offset];
        for (const child of this.outgoing.get(id)) {
          if (this.parent.has(child)) continue;
          this.parent.set(child, id);
          queue.push(child);
        }
      }
    }

    pathTo(id) {
      if (!this.parent.has(id)) return [];
      const path = [];
      for (let next = id; next !== null; next = this.parent.get(next)) path.push(next);
      return path.reverse();
    }

    included(matches) {
      if (matches === null) return null;
      const queue = [...matches].filter(id => this.ids.has(id));
      const keep = new Set(queue);
      for (let i = 0; i < queue.length; i++) {
        for (const parent of this.incoming.get(queue[i])) {
          if (keep.has(parent)) continue;
          keep.add(parent);
          queue.push(parent);
        }
      }
      return keep;
    }

    visible({ state, compare, matches = null, multiLimit = 12000 }) {
      const allowed = this.included(matches);
      const ordered = (ids, roots = false) => ids.filter(id => !allowed || allowed.has(id))
        .sort((a, b) => (roots ? Number(this.pinned.has(b)) - Number(this.pinned.has(a)) : 0) || compare(a, b));
      const output = [];
      const active = new Set();
      const stack = ordered(this.roots, true).reverse().map(id => ({ id, parent: null }));
      let truncated = false;
      while (stack.length) {
        const { id, parent, exit } = stack.pop();
        if (exit) { active.delete(id); continue; }
        if (state.multi && output.length >= multiLimit) { truncated = true; break; }
        const key = parent ? parent.key + "/" + id : String(id);
        const depth = (parent?.depth || 0) + 1;
        const cycle = active.has(id);
        const sameCycle = parent && this.groupOf.get(id) === this.groupOf.get(parent.id);
        const shared = this.incoming.get(id).length > 1 || !!parent && this.parent.get(id) !== parent.id;
        const alias = cycle || (!state.multi && !!parent && this.parent.get(id) !== parent.id);
        const branch = parent?.branch || state.branches.has(key);
        const children = alias ? [] : ordered(this.outgoing.get(id));
        const expanded = children.length > 0 && !state.closed.has(key) &&
          (state.open.has(key) || branch || matches !== null || state.depth === "all" || depth < state.depth);
        const row = { id, key, depth, alias, shared, cycle: cycle || sameCycle && alias, branch,
          expanded, expandable: children.length > 0, match: matches === null || matches.has(id) };
        output.push(row);
        if (!expanded) continue;
        active.add(id);
        stack.push({ id, exit: true });
        for (let i = children.length - 1; i >= 0; i--) stack.push({ id: children[i], parent: row });
      }
      return { rows: output, truncated };
    }
  }

  const api = { Forest };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else global.LocalLinkHierarchyModel = api;
})(globalThis);
