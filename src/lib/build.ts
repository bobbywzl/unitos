// The build this code came from: the deployment's id on Vercel, set at build
// time (next.config.ts), so the server's copy and the browser's copy of one
// deployment hold the same value. Empty when the host names no deployment
// (a local run): then no build is ever told from another.
export const BUILD = process.env.NEXT_PUBLIC_BUILD ?? "";
