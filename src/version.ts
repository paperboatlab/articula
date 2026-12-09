// Articula's version, shown on About: package.json's, which scripts/build.ts gives the page as __VERSION__ (the
// server's build reads it there too). A page built without it (a test's) says "dev".
declare const __VERSION__: string;
export const STUDIO_VERSION = typeof __VERSION__ === "string" ? __VERSION__ : "dev";
