// The made-up hub the scenarios share, and what it holds on disk.
import fs from "node:fs";
import path from "node:path";

// what makes the folder a hub: without it nothing can tell which folders are packages, and no file is edited
const HUB_TOML = `name = "Furuta Lab"\n`;

const models: Record<string, string> = {
  "Pendulum.mo": `// The rod on the arm's end.
model Pendulum "Inverted pendulum, about upright"
  parameter Real l = 0.3 "Rod length, m";
  parameter Real g = 9.81 "Gravity, m/s2";
  Real q(start = 0.1) "Angle from upright, rad";
  Real w "Rate, rad/s";

equation
  der(q) = w;
  der(w) = g/l*sin(q);
end Pendulum;
`,
  "Control/Balance.mo": `model Balance "Holds the rod up"
  parameter Real kp = 40;
  parameter Real kd = 6;
  input Real q "Angle, rad";
  input Real w "Rate, rad/s";
  output Real tau "Torque, N.m";

equation
  tau = -kp*q - kd*w;
end Balance;
`,
};

/** A new hub "Furuta Lab" in `dir`; returns its folder. */
export function furutaLab(dir: string): string {
  const root = path.join(dir, "Furuta Lab");
  for (const [file, text] of Object.entries(models)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  fs.mkdirSync(path.join(root, ".paperboat"));
  fs.writeFileSync(path.join(root, ".paperboat/hub.toml"), HUB_TOML);
  return fs.realpathSync(root);
}

/** Every file of the hub with its text, the app's own folder (.paperboat) left out. */
export const onDisk = (root: string): Record<string, string> =>
  Object.fromEntries(
    fs
      .readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => path.relative(root, path.join(e.parentPath, e.name)).split(path.sep).join("/"))
      .filter((file) => !file.startsWith(".paperboat/"))
      .sort()
      .map((file) => [file, fs.readFileSync(path.join(root, file), "utf8")]),
  );
