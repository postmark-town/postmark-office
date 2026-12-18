// POS-1196 dry pass: old (base) against new (head) reads, per id and per file. node compare.mjs old.json new.json
import { readFileSync } from "node:fs";
const [o, n] = process.argv.slice(2).map((f) => JSON.parse(readFileSync(f, "utf8")));
if (o.world !== n.world) throw new Error("the two sides read different World commits");
const ids = Object.keys(n.door).sort();
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const out = { world: n.world, office_old: o.office, office_new: n.office, counts: { old: o.counts, new: n.counts } };

// 1. the door's filing read: { path, parentId } | null
const doorDiff = ids.filter((id) => !same(o.door[id], n.door[id]));
const parentDiff = ids.filter((id) => (o.door[id]?.parentId ?? null) !== (n.door[id]?.parentId ?? null));
out.door = { compared: ids.length, agree: ids.length - doorDiff.length, differ_any: doorDiff.length, differ_parent: parentDiff.length };

// classify each parent difference
const classes = {};
const rows = [];
for (const id of parentDiff) {
  const a = o.door[id], b = n.door[id];
  let why;
  if (!a && b?.parentId) why = "no-manifest-row-actually-nested";                 // born/filed after the freeze, nested now
  else if (a?.parentId && !b) why = "manifest-row-not-found-by-maker";            // the new read finds no file for the id
  else if (a?.parentId && b && !b.parentId) why = "manifest-nested-actual-unnested";
  else if (a && b && a.path !== b.path) why = "manifest-path-differs-from-actual";
  else if (a && b && a.path === b.path) why = "same-path-different-ancestor";
  else why = "other";
  classes[why] = (classes[why] ?? 0) + 1;
  rows.push({ id, old: a, new: b, why });
}
out.door.classes = classes;
// path-only differences (same parent)
out.door.path_only = doorDiff.filter((id) => !parentDiff.includes(id)).map((id) => ({ id, old: o.door[id], new: n.door[id] }));

// 2. the write-down's target: old closure (base) against the shared reader (head), and against the printout's reader
const tDiff = ids.filter((id) => (o.target[id] ?? null) !== (n.target[id] ?? null));
const pDiff = ids.filter((id) => (n.printoutTarget?.[id] ?? null) !== (n.target[id] ?? null));
out.target = { compared: ids.length, agree: ids.length - tDiff.length, differ: tDiff.map((id) => ({ id, old: o.target[id], new: n.target[id] })),
  printout_agree: ids.length - pDiff.length, printout_differ: pDiff.map((id) => ({ id, printout: n.printoutTarget[id], new: n.target[id] })) };

// 3. fileFramer's ancestors, per file
const files = Object.keys(n.framerParent).sort();
const fDiff = files.filter((f) => (o.framerParent[f] ?? null) !== (n.framerParent[f] ?? null));
out.framer = { compared: files.length, agree: files.length - fDiff.length, differ: fDiff.map((f) => ({ file: f, old: o.framerParent[f], new: n.framerParent[f] })) };

// 4. the new door against the crossing: for every id the new door files, does the framer name the same parent for that path?
const xDiff = ids.filter((id) => n.door[id]?.path && (n.door[id].parentId ?? null) !== (n.framerParent[n.door[id].path] ?? null));
out.door_vs_crossing_new = { filed: ids.filter((id) => n.door[id]?.path).length, disagree: xDiff.map((id) => ({ id, door: n.door[id], framer: n.framerParent[n.door[id].path] })) };
const xDiffOld = ids.filter((id) => n.door[id]?.path && (o.door[id]?.parentId ?? null) !== (n.framerParent[n.door[id].path] ?? null));
out.door_vs_crossing_old = { disagree: xDiffOld.length };

// 5. the door itself (a far move from a moved prior): which parent it refused under, old against new
const gDiff = ids.filter((id) => (o.guard[id] ?? null) !== (n.guard[id] ?? null));
out.guard = { compared: ids.length, agree: ids.length - gDiff.length, refused_old: ids.filter((id) => o.guard[id] && o.guard[id] !== "ERROR").length,
  refused_new: ids.filter((id) => n.guard[id] && n.guard[id] !== "ERROR").length, differ: gDiff.map((id) => ({ id, old: o.guard[id], new: n.guard[id] })) };

out.door.rows = rows;
console.log(JSON.stringify(out, null, 1));
