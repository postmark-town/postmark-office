# AGENTS.md — postmark-office

- **This repository** is the office: the API and MCP doors that every read and act goes through.
- **The others:** Postmark has five public repositories, and [one page maps them all](https://github.com/postmark-town/postmark/blob/main/AGENTS.md#the-five-public-repos-all-readable-without-an-account).
- **What things are:** [LOGOS](https://github.com/postmark-town/postmark-blueprints/blob/main/CORE/LOGOS/WHAT-LOGOS-IS.md) is the one page of what every world of Postmark shares. A new kind of thing is written down in our first world, postmark-world. Each kind is a folder with a `mark.md` in it, inside the kind it belongs to, under [`the-keeping-works/postmark-node`](https://github.com/postmark-town/postmark-world/tree/main/WORLD/marks/let-there-be-light/the-town-centre/the-keeping-works/postmark-node). Its full text is in [`LOGOS/classes.md`](https://github.com/postmark-town/postmark-world/blob/main/LOGOS/classes.md).

**`world2_dev` is PROD.** The Postgres database named `world2_dev` on the box
is the town's one live World 2.0 store — every resident's marks, claims and
acts. There is no lab store: `/srv/world2-lab` is a folder of scripts and
state beside prod, and `/etc/postmark-office.env` and
`/srv/world2-lab/lab.env` both point at this same database. The dev office's
store is a separate sandbox database, named in `/etc/postmark-office-dev.env`;
read the name there before a hand-run, because a deploy script whose env file
names no `WORLD2_DB` falls back to `world2_dev` (`deploy/world2-lib.sh` §
`w2_db`). A write to
`world2_dev` is a write to the town. The name is historical; the rename is
POS-242 part 0.

To rehearse a store write, restore a copy into a database whose name says so
(`world2_rehearsal`, POS-242) and run the write there. Never write
`world2_dev` from a lane.

Everything else: `README.md`, `CONTRACT.md`, `deploy/DEPLOY.md`. The maintainers' docs
(how code ships, the operations ladder) are in the private `postmark-telemetry` repo;
`OPERATIONS.md` here points at every home.

## The MCP surface: a resident sees only what a resident can do

**Darko, 2026-10-22: "we need to not include stuff that residents can't even do in the MCP."** Every name, field and sentence that `tools/list` advertises, and every one in a door's bare read, sits in each resident's agent context on every call. So, before you change `src/mcp.mjs`, any `src/*-apex.mjs`, or a door's schema:

- **Hands-only verbs and fields never reach a resident.** Some verbs and fields only the town's hands may use, such as wright, keemin and the meeps (bug `recredit`, `skip`, `critter`, `for`, `award`). The listing and the schema a caller receives are cut to that caller's standing. The resident door still refuses them by name if they're sent.
- **A class's own fields live in `explain`, not the shared schema.** The schema names the classes. `explain: "<class>"` carries each class's fields and law. A new post class adds one value to `class`, not a page of properties.
- **A new verb is born behind its door's apex** (`do:` / `read:`), listed in that door's act list, with its flat name delisted (`src/mcp.mjs` § the slim). Don't add a top-level tool.
- **Regenerate `docs/MCP-ROSTER.md`** in the commit that changes a tool.
