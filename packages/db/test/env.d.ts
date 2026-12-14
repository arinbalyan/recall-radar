/**
 * `import.meta.glob` is a Vite feature used by the tests to load every
 * migration as raw SQL without depending on Node typings.
 */
interface ImportMeta {
  glob(
    pattern: string,
    options: { query: string; import: string; eager: true },
  ): Record<string, string>;
}
