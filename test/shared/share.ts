// A real `paperboat share` of the Furuta Lab beside the host's own window, for what the stand-in front can't show: only
// the real one has the socket the host's server finds. It needs the share itself (ARTICULA_SHARE_GATEWAY: paperboat's
// apps/share/dist/main.mjs, of a Paperboat that has that socket) and the two apps a share starts beside this one
// (ARTICULA_SHARE_APPS: a folder with malachite/ and simplicial/). The hub is registered in this computer's hubs, so it
// runs in a sandbox only.
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { Page } from "playwright-core";
import { launch, root as checkout, serverEnv, startServer, stop, tempDir } from "../browser.ts";
import { againWhileTaken, freePort } from "../port.ts";
import { furutaLab } from "./hub.ts";
import { needs, type Part } from "./needs.ts";
import { signIn, type Someone } from "./people.ts";
import { openText, until } from "./text.ts";

const gateway = process.env.ARTICULA_SHARE_GATEWAY;
const appsDir = process.env.ARTICULA_SHARE_APPS;
const hubId = "h_hostwindow";

/** The `skip` of a scenario with a real share. */
export function needsShare(...parts: Part[]): string | false {
  const skip = needs(...parts);
  if (skip) return skip;
  const lacks = !gateway || !appsDir ? "no paperboat share (ARTICULA_SHARE_GATEWAY, ARTICULA_SHARE_APPS)" : false;
  if (lacks && process.env.ARTICULA_SHARED_STRICT) throw new Error(lacks);
  return lacks;
}

/** The apps a share opens a hub with, in this sandbox's Paperboat: this checkout and the two beside it. Answers what
 *  takes them out again. Throws where the sandbox has another one of them installed: the share would run that, and its
 *  results would pass for this checkout's. */
function installApps(home: string) {
  const apps = path.join(home, "apps");
  const made: string[] = [];
  fs.mkdirSync(apps, { recursive: true });
  for (const [name, from] of [
    ["articula", checkout],
    ["malachite", path.join(appsDir!, "malachite")],
    ["simplicial", path.join(appsDir!, "simplicial")],
  ] as const) {
    const at = path.join(apps, name);
    if (fs.existsSync(at)) {
      if (fs.realpathSync(at) === fs.realpathSync(from)) continue;
      throw new Error(`${at} is another ${name} than the one under test (${from}): remove it, then run again`);
    }
    fs.symlinkSync(from, at);
    made.push(at);
  }
  return () => {
    for (const at of made) fs.unlinkSync(at);
  };
}

/** Whether this share passes on what the host's server says was renamed or trashed (Paperboat after 0.17). */
export const passesMoved = () => fs.readFileSync(gateway!, "utf8").includes("POST /live/moved");

export interface Share {
  /** Stops it answering, its socket still open: what is typed from here on isn't taken. `kill` it next. */
  pause(): void;
  child: ChildProcess;
  /** Articula's address for the hub's people, and this run's developer code. */
  url: string;
  code: string;
  /** Stops it, as Ctrl C does: what was typed is written first. */
  stop(): Promise<void>;
  /** Kills it: nothing more is written. */
  kill(): Promise<void>;
}

async function share(root: string, port: number): Promise<Share> {
  // a group of its own: what it started goes with it at the end, also when it was killed
  const child = spawn(process.execPath, [gateway!, root], {
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, PAPERBOAT_SHARE_PORT: String(port) },
    detached: true,
  });
  let said = "";
  for (const stream of [child.stdout!, child.stderr!]) stream.on("data", (chunk) => (said += chunk));
  const ended = once(child, "exit");
  const gone = () => child.exitCode !== null || child.signalCode !== null;
  if (!(await until(() => /Developer code/.test(said) || gone(), 90_000)) || gone()) {
    await delay(100); // what it said last may still be in the pipe
    // how it ended, asked before it is killed here
    const how = child.signalCode ?? (child.exitCode === null ? "not up after 90 s" : `exit code ${child.exitCode}`);
    try {
      process.kill(-child.pid!, "SIGKILL");
    } catch {
      // all gone
    }
    throw new Error(`the share didn't start (${how}):\n${said}`);
  }
  const url = /Shared hub (\S+)/.exec(said)![1]!;
  const given = /Developer code (?:in )?(\S+)/.exec(said)![1]!;
  const code = fs.existsSync(given) ? fs.readFileSync(given, "utf8").trim() : given;
  const pause = () => void child.kill("SIGSTOP");
  const end = (signal: NodeJS.Signals) => async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill(signal);
    await ended;
  };
  return { child, url: `${url}articula/`, code, stop: end("SIGTERM"), kill: end("SIGKILL"), pause };
}

/** The hub, the host's own window on it, and whoever joins. `start` shares the hub; `join` signs a guest in to the
 *  running share. `close` it in a `finally`. */
export async function hostAndShare() {
  const home = process.env.PAPERBOAT_HOME!;
  const tmp = tempDir("articula-host-");
  const root = furutaLab(tmp);
  fs.writeFileSync(path.join(root, ".paperboat/hub.toml"), `schema = 3\nname = "Furuta Lab"\nid = "${hubId}"\n`);
  const hubs = path.join(home, "hubs.toml");
  const were = fs.existsSync(hubs) ? fs.readFileSync(hubs, "utf8") : undefined;
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(hubs, `${were ?? ""}\n[[hub]]\nid = "${hubId}"\npath = ${JSON.stringify(root)}\nplace = "local"\n`);
  const uninstall = installApps(home);
  const shares: Share[] = [];
  let server: Awaited<ReturnType<typeof startServer>> | undefined;
  let browser: Awaited<ReturnType<typeof launch>> | undefined;
  const close = async () => {
    await browser?.close();
    if (server) await stop(server.process);
    for (const one of shares) {
      await one.stop();
      try {
        process.kill(-one.child.pid!, "SIGKILL"); // what it left behind
      } catch {
        // all gone
      }
    }
    uninstall();
    if (were === undefined) fs.rmSync(hubs, { force: true });
    else fs.writeFileSync(hubs, were);
    fs.rmSync(tmp, { recursive: true, force: true });
  };
  try {
    server = await startServer(root, serverEnv(tmp));
    browser = await launch();
    /** The host's own window on the hub, with `file`'s text showing. */
    const open = async (file: string): Promise<Someone> => {
      const context = await browser!.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await context.newPage();
      page.setDefaultTimeout(30_000);
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      // a computer without the Modelica library is offered it, over the page, until it is answered once: each window
      // answers for itself, as no scenario may count on one before it having done it
      const offer = page.getByRole("button", { name: "Not now" });
      await page.addLocatorHandler(offer, () => offer.click());
      await page.goto(server!.url);
      await openText(page, file);
      return { name: "Host", page, errors };
    };
    /** Shares the hub, at `port` to start a share again at the address of one that ended. */
    const start = async (port?: number) => {
      const one = await share(root, port ?? (await freePort()));
      shares.push(one);
      return one;
    };
    const join = (to: Share, name: string, watch?: (page: Page) => void) =>
      signIn(browser!, to as never, name, { patience: 30_000, watch });
    // a port that was picked here and then taken is picked again; a port the test names stays the one it named
    const started = (port?: number) => (port === undefined ? againWhileTaken(start) : start(port));
    return { root, open, start: started, join, close };
  } catch (e) {
    await close();
    throw e;
  }
}

/** Whether the person's text is the file's live one: a file's own view has Save, a live one has none. */
export const isLive = async (who: Someone) =>
  (await who.page.locator(".stage-text").getByRole("button", { name: "Save", exact: true }).count()) === 0;
