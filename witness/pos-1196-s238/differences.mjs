// POS-1196 dry pass: the per-mark difference list, from compare.mjs's output and the two sides' reads.
// node differences.mjs <compare.json> <old.json> <new.json> <out.tsv>
import { readFileSync, writeFileSync } from "node:fs";
const [cf, of, nf, out] = process.argv.slice(2);
const c = JSON.parse(readFileSync(cf, "utf8")), o = JSON.parse(readFileSync(of, "utf8")), n = JSON.parse(readFileSync(nf, "utf8"));
const why = {
  "no-manifest-row-actually-nested": "intended: no manifest row; main files it under this parent, which the crossing framer already names",
  "manifest-row-not-found-by-maker": "intended: manifest row whose file is no longer on main (not in canon); the crossing finds no filing either",
};
const L = ["id\told_path\told_parent\tnew_path\tnew_parent\tdoor_refusal_old\tdoor_refusal_new\twhy"];
for (const r of c.door.rows) L.push([r.id, r.old?.path ?? "", r.old?.parentId ?? "", r.new?.path ?? "", r.new?.parentId ?? "", o.guard[r.id] ?? "", n.guard[r.id] ?? "", why[r.why]].join("\t"));
for (const r of c.door.path_only.filter((r) => r.old && !r.new)) L.push([r.id, r.old.path, "", "", "", o.guard[r.id] ?? "", n.guard[r.id] ?? "", "intended: root-filed manifest row whose file is no longer on main; no parent either way"].join("\t"));
writeFileSync(out, L.join("\n") + "\n");
console.log(`${L.length - 1} rows -> ${out}`);
