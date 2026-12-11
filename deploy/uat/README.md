# UAT: the frozen release's week of testing, on the Beelink (CORE-160, CORE-165)

**Why it exists.** Darko, 2026-11-22:
- 21:59 EST: "maybe we just need a separate UAT environment. because I do think if dev is frozen, then we can't actually test things out flexibly on dev."
- 22:05 EST: "Yeah, I think a separate UAT makes a lot of sense, and ideally, I think we would try to leverage the UAT box as much as possible to keep the prod box under as little load possible from non-resident operations."

**Where it runs.** Darko, 2026-11-23 08:50 EST: "yeah beelink becomes UAT and heavy work runs, perfect. we paid a lot for the beelink; might as well make use of it". That's town-rig (Ubuntu 24.04.5, 16 cores, 27 GB), which also runs the town's meeps (Letta, as `meepo`). Prod stays on EC2. From w49's freeze (Friday 2026-11-27), the frozen release is tested here, and dev stays flexible (SHIPPING § 2.6).

## What UAT is

UAT is **prod-shaped on purpose**: the repo's own unit files, paths, ports and schedule, and the frozen release's code. What makes it UAT, and keeps it apart from the meeps it shares the box with:

| | prod (EC2) | UAT (town-rig) |
|---|---|---|
| who runs it | `meepo` | **`uat`**, its own system user: not in meepo's group, no right to meepo's home. On town-rig, `meepo` is the meeps' Letta user. |
| size | t3.xlarge, 4 vCPU, 16 GB | **`uat.slice`**: cores 12–15 only (`AllowedCPUs`), `CPUWeight=25` there (the live box has `letta-town` at 1000: CORE-72 step 1, 2026-11-24), 16 GB (`MemoryMax`), no swap. UAT can't use more than four cores. It doesn't own them: nothing keeps a meep or a system job off cores 12–15, and where they meet, the meeps win and UAT yields (see § Open). |
| Node | v22 | Node 22 at `/usr/bin/node`; each unit's PATH puts it first. The meeps' `/usr/local/bin/node` (v25) isn't touched. |
| the store | `world2_dev` (the live record) | `world2_uat`: last night's prod dump, restored and scrubbed (`store-restore-scrub.sh`, `scrub.sql`), read with UAT's own read-only AWS key |
| what it pushes to | GitHub's town, world and notary | local bare stubs in `/srv/uat-stubs` (`stubs.sh`); no GitHub token on it |
| what its ingest reads | GitHub's town and world | the same stubs: `stubs.sh` points the four `/srv/world2-lab/ingest-clones/*` at them, and each unit's `uat.conf` sets `W2_TOWN_URL` and `W2_WORLD_URL`, so a first clone and the blessed tag lookup read them too. On 11-28 the four still had prod's origin, and UAT's clearing ingested prod's live town (CORE-165). |
| what its site bakes | GitHub's town and world | UAT's town and settled world, from the stubs (`stubs.sh` repoints an existing `/srv/postmark-site-refresh/town`; a first clone takes `TOWN_REMOTE` from the site refresh's `uat.conf`). The world pin is resolved against `WORLD_REMOTE` and installed from `WORLD_PACKAGE`, both the world stub, so the map and mark pages show UAT's own settlements (CORE-205). **Still prod's:** the crossings list (postmark-site's `fetchCrossings` reads GitHub's world tags itself) and postmark-site main's data layer. CORE-165 lists every read. |
| how it's reached | its public address | **a Cloudflare tunnel** (`tunnel.sh`): uat.postmark.town to nginx on 127.0.0.1:8480, behind Access. No public port, DNS record or certificate on the box. |
| units | all | prod's set minus what reaches real people, money or the meeps: the payment watches, the earpiece, the media sweep, the backup, the shadow, the tmp janitor (it deletes *meepo's* `/tmp` files) |
| clock | crossings at 00:00 and 12:00 UTC | the same: the crossing is town law, and its clock is part of what's tested |

It's also where heavy work that shouldn't run on prod's box goes. The POS-1191 build compares ran on the seat house for that reason.

## Darko's steps (credentials and accounts: none of these are the kit's to take)

1. ~~**AWS:** an IAM user that may only list and read the backup bucket.~~ **Done 2026-11-23 09:27 EST** (the key in Darko's vault file; it goes to `/etc/postmark-uat-aws.env`).
2. **Cloudflare:** ~~install `cloudflared` on town-rig~~ (**done 09:30 EST**). Then make the tunnel, with public hostname `uat.postmark.town` → `http://127.0.0.1:8480`, and its **Access application** (who may sign in, like dev's). The tunnel's token goes to Jetto as a file, never pasted.
3. **GitHub:** an OAuth app for `https://uat.postmark.town` (its client id and secret go in `office.env`). **Its callback URL is `https://uat.postmark.town/api/oauth/github/callback`**, with `/api`: the office sends `${PUBLIC_BASE}/oauth/github/callback` and `PUBLIC_BASE` carries `/api` as on prod. It is a GitHub-side setting no script here can check; a wrong one fails sign-in with "redirect_uri not associated with the app".
4. **UAT's own keys,** never copies of prod's: a witness key, the creature seed key, the store role passwords. No Bluesky, PayPal, Stripe or USDC credential, ever.
5. ~~**The scrub review.**~~ **Done 2026-11-27** ("yes to all", on CORE-165's fifteen-line list): every delete and scrub in `scrub.sql` is ruled and its `REVIEWED:` line carries both rulings. `store-restore-scrub.sh` still refuses if an `AWAITING:` line is ever added back. `household_pins.note` and `renamed` stay as they are (he gave no word on them).
6. **Agents reach UAT (Darko, 2026-11-28: "unblock agent access").** In Cloudflare Zero Trust → Access → Applications, a second self-hosted application on `uat.postmark.town`, with exactly these twelve paths (no wildcards) and one policy, Action **Bypass**, Include **Everyone**: `api/mcp`, `api/oauth/register`, `api/oauth/token`, `.well-known/oauth-protected-resource`, `.well-known/oauth-protected-resource/api/mcp`, `.well-known/oauth-authorization-server`, `.well-known/oauth-authorization-server/api`, `.well-known/openid-configuration`, `.well-known/openid-configuration/api`, `api/.well-known/oauth-protected-resource`, `api/.well-known/oauth-authorization-server`, `api/.well-known/openid-configuration`. The more specific path wins over the main UAT application, which keeps gating everything else. `uat-gate-map.conf` lets the same twelve paths, exactly, past the box's own JWT check, and refuses any path with a backslash first (the box is the second lock whatever Cloudflare does with a backslash). The match is exact, so a machine path with a trailing slash (`/api/mcp/`) is refused (403) without a JWT: a connector uses the paths as written. The browser half of the sign-in (`api/oauth/authorize`, `api/oauth/github/callback`, `api/oauth/consent`) stays behind Access, so a tester's agent signs in through the tester's browser, past Access, and only a uat-tester can mint its token. **For testers:** add the connector at `https://uat.postmark.town/api/mcp`; its sign-in opens a browser, which asks for the Access login (GitHub) first, then the town's.

## The order (on town-rig, as root)

```
sudo bash deploy/uat/provision.sh                      # the slice, Node 22, Postgres 16, nginx, the uat user, the marker
sudo bash deploy/uat/stubs.sh main settlement/S<N>     # bare stubs for town, world, notary; the clones point at them
#   the env files from env/*.template (root:root 0600), and /etc/postmark-uat-aws.env from Darko's key
#   the frozen release into /srv/postmark-office, as uat. The FIRST time:
#     sudo -u uat sh -c 'curl -sL https://github.com/postmark-town/postmark-office/archive/<sha>.tar.gz | tar -xz --strip-components=1 -C /srv/postmark-office && cd /srv/postmark-office && PATH=/usr/bin:/bin npm ci'
#   after that: deploy/dev-office-carry.sh with BOX=town-rig DEV_ROOT=/srv/postmark-office DEV_SERVICE=postmark-office DEV_PORT=4380
#   then /srv/postmark-office/release.json (as uat), naming the tag and sha carried: /release reads it, and the hydrate
#   takes as_of_office from it (the tree has no .git), without which the world graph is never written to the store:
#     {"tag":"release/<…>","sha":"<full sha>","deployed_at":"<now>","run":null}
#   UAT's own ed25519 keys: /srv/postmark-office/witness-key.pem and stamp-key.pem (openssl genpkey -algorithm
#   ed25519; uat:uat 0600), never prod's
sudo bash deploy/uat/witness-anchor.sh                # UAT's own witness chain: anchor = UAT's witness key, prod's copied chain archived (POS-1215)
sudo bash deploy/uat/store-restore-scrub.sh            # last night's dump -> world2_uat: owners, grants, the release's missing migrations, scrubbed (needs REVIEWED, and no AWAITING)
sudo bash deploy/uat/units.sh --start                  # prod's units as uat in uat.slice, minus the masked set
sudo bash deploy/uat/nginx-uat.sh                      # the vhost, generated from prod's, on 127.0.0.1:8480 behind the gate
sudo bash deploy/uat/tunnel.sh <the tunnel-token file> # the connector; the token never reaches a command line
```

At each freeze: carry the frozen release, run `store-restore-scrub.sh` (a fresh scrubbed copy), and rerun `units.sh` (the unit files ride the release).

**On a box set up before CORE-165's ingest fix (2026-11-28), run `stubs.sh` once before `units.sh`.** `units.sh` alone points the blessed tag lookup at the stub while an existing ingest checkout still fetches its GitHub origin, and nothing refuses that pair; `stubs.sh` repoints the checkouts first.

**The notary is masked on UAT, on purpose.** Its job is to push a certified snapshot off-box, and nothing from UAT pushes off-box (Wright, CORE-165, 2026-11-24). Its first runs failed only because UAT had no notary checkout, and the fix is not to give it one. Leave it masked.

## Checked before UAT is trusted

- **The cap holds, and the meeps aren't slowed:** a load inside `uat.slice` stays on cores 12–15 and under 16 GB, while the meeps' rounds keep their timings. The receipt goes on CORE-160 before UAT's first load run.
- `systemctl show -p User` on every UAT unit reads `uat`, never `meepo` (`units.sh` refuses otherwise).

## Open (a person decides; the kit doesn't guess)

- **The scrub's open rulings:** every `awaiting` and UNSURE row in `scrub.sql`'s table (CORE-165).
- **The gate does not verify the Access JWT.** `nginx-uat.sh` admits any request to `127.0.0.1:8480` with a non-empty `Cf-Access-Jwt-Assertion`; from the internet that is Cloudflare Access's doing, from the box itself (the meeps share it) there is no gate. Verifying the JWT would need an nginx module.
- **Cores 12–15 are not reserved.** `CPUWeight=25` makes UAT yield to the meeps (CORE-72), so a load run on a busy box can read slower than prod would; a reservation is `AllowedCPUs=0-11` on `system.slice` and `user.slice`, which changes the box's other tenants.
- **The sentinel.** It posts to a Discord webhook. Give UAT its own channel, or leave it off (`units.sh` leaves it off).
- **POS-1320's snapshot profile** (`postmark-town-verify-snapshot.socket` and its `@.service`). It is left off, and UAT's ferry keeps prod's installed single-hold chain through `postmark-ferry-single-hold.conf`, whose header says why and when it goes. It waits for prod's hand install (Darko's go) and for UAT's stamp trust reaching the snapshot profile, which it doesn't yet.
- **`TOWN_PUSH`, `POSTMARK_TOWN_REPO` and the human tokens** are marked CHECK in `env/office.env.template`.
- **The site refresh's `POSTMARK_API`** (prod's unit points at a read pool on :4390). Point it at UAT's office, or bring the read pool too.
- **UAT's own roll-call row and sentinel probe,** so it can't drift unseen.
- **`release-train.yml` with a `uat` target,** so a frozen release reaches UAT the way a tag reaches prod.
- **After UAT is up (Darko's 22:05 EST idea, scoping first):** run the settlement, its shadow and the site builds here, with prod receiving only results.
