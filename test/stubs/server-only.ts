// Empty stub for the `server-only` virtual module.
// Next.js intercepts `import "server-only"` at build time as a directive that
// errors when the importing file ends up in a client bundle. The package
// is not installed in node_modules — Next provides it via its own resolver.
// Vitest runs through Vite which has no such resolver, so we alias the
// import to this empty module via vitest.config.ts.
export {};
