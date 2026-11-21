// Vite's `?raw` suffix imports a file's text. Vitest resolves it; this
// declaration only tells TypeScript the shape.
declare module "*?raw" {
  const content: string;
  export default content;
}
