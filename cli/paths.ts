import { fileURLToPath } from 'node:url';

// cli/paths.ts in the source tree, dist/cli/cli/paths.js in the npm package.
// Resolve URL segments before converting to platform-specific path separators.
export const packageRoot = fileURLToPath(new URL(import.meta.url.endsWith('.ts') ? '../' : '../../../', import.meta.url));
