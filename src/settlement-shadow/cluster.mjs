// cluster.mjs — THE SCRATCH STORE: A POSTGRES OF THE RUN'S OWN, ON A SOCKET ONLY ITS USER CAN OPEN (POS-1462).
//
// Rivet's plan on POS-1446, § 2: "Restore into a shadow-owned disposable database, never world2_uat; the kit's live swap
// stops Testing and replaces tester state." § 5: one batch, "including disposable PostgreSQL and restore/test children".
// Wright's condition 3: who can read the scratch database while it lives, and that it is dropped after each run, are
// stated, not assumed.
//
// So the copy does not live in Testing's server at all. Each run starts a PostgreSQL of its own, inside the shadow's unit
// (so the unit's CPU and memory limits cover it), with:
//   · NO TCP LISTENER (`listen_addresses = ''`): nothing on the network, and nothing on the Beelink but a Unix socket;
//   · the socket in a directory of mode 0700 owned by the unit's user: no other user on the box can connect at all, so
//     the `trust` the cluster's pg_hba.conf allows is trust in the one user who could already read its files;
//   · the store's roles made with LOGIN and no password, so a dump restored with its owners and grants keeps prod's
//     privileges, and the chain connects as clearing_job, law_ingester and office_api exactly as on prod;
//   · a data directory under the run's own directory, removed whole when the run ends (`remove`), whatever happened.
// Testing's server, its databases and its users are never touched, and nothing here takes a credential.

import { spawn } from "node:child_process";
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROLES } from "./bind.mjs";

/** The cluster's own superuser: it exists only in this cluster, and only the unit's user can reach its socket. */
export const SUPERUSER = "shadow_super";

/** One cluster tool; its output goes to `<dir>/<tool>.log` (the cluster's own directory), and a failure names that file. */
const run = (dir, cmd, args, { env = {}, timeoutMs = 120_000 } = {}) => new Promise((resolve, reject) => {
  const logFile = join(dir, `${cmd.split("/").pop()}.log`);
  const fd = openSync(logFile, "a", 0o600);
  let child;
  try { child = spawn(cmd, args, { stdio: ["ignore", fd, fd], env: { PATH: process.env.PATH, LANG: "C", ...env } }); }
  finally { closeSync(fd); }
  const t = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
  child.on("error", (e) => { clearTimeout(t); reject(e); });
  child.on("close", (code) => { clearTimeout(t); code === 0 ? resolve() : reject(new Error(`${cmd.split("/").pop()} exit ${code} (its output: ${logFile})`)); });
});

/**
 * Start a private cluster in `dir` (made, mode 0700) with the binaries in `pgBin` (initdb, pg_ctl, postgres). Answers
 * `{ host, port, superClient(database), createDatabase(name), dropDatabase(name), stop(), remove() }`: `host` is the
 * socket directory, the only way in.
 */
export async function startPrivateCluster({ pgBin, dir, sockDir = join(dir, "sock"), port = 5432 }) {
  // a Unix socket's path is at most 107 bytes (sun_path), `.s.PGSQL.<port>` included: say so here, not in a server log
  if (Buffer.byteLength(join(sockDir, `.s.PGSQL.${port}`)) > 107) throw new Error(`the socket directory's path is too long for a Unix socket: ${sockDir}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const data = join(dir, "data");
  const sock = sockDir;
  mkdirSync(sock, { recursive: true, mode: 0o700 });
  chmodSync(sock, 0o700);
  await run(dir, join(pgBin, "initdb"), ["-D", data, "-U", SUPERUSER, "-A", "trust", "-E", "UTF8", "--locale=C", "--no-sync", "--no-instructions"]);
  // one line: the local socket, which only the unit's user can open; no host line, so not even loopback TCP would be allowed
  writeFileSync(join(data, "pg_hba.conf"), "local all all trust\n");
  await run(dir, join(pgBin, "pg_ctl"), ["-D", data, "-l", join(dir, "server.log"), "-w", "-o",
    `-c listen_addresses='' -c unix_socket_directories='${sock}' -c unix_socket_permissions=0700 -c port=${port} -c fsync=off -c full_page_writes=off`, "start"]);
  const { default: pg } = await import("pg");
  const superClient = async (database = "postgres") => {
    const c = new pg.Client({ host: sock, port, user: SUPERUSER, database, password: undefined });
    await c.connect();
    return c;
  };
  const su = await superClient();
  try {
    for (const role of ROLES) await su.query(`CREATE ROLE ${role} LOGIN`);
  } finally { await su.end(); }
  let stopped = false;
  return {
    host: sock, port,
    superClient,
    async createDatabase(name) {
      const c = await superClient();
      try { await c.query(`CREATE DATABASE "${name}" OWNER world2_owner`); } finally { await c.end(); }
    },
    async dropDatabase(name) {
      const c = await superClient();
      try { await c.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`); } finally { await c.end(); }
    },
    async stop() {
      if (stopped) return;
      await run(dir, join(pgBin, "pg_ctl"), ["-D", data, "-m", "fast", "-w", "stop"]);
      stopped = true;
    },
    /** Stop if still running, then remove the whole directory. True when nothing of the cluster remains. */
    async remove() {
      try { await this.stop(); } catch { /* removed below either way; a running postmaster keeps its files open, so the check says */ }
      rmSync(dir, { recursive: true, force: true });
      rmSync(sock, { recursive: true, force: true });
      return !existsSync(dir) && !existsSync(sock);
    },
    mode: () => statSync(sock).mode & 0o777,
  };
}
