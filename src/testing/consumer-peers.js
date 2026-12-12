// @ts-check
/**
 * Loads `@playwright/test` and `@argos-ci/playwright` from the consumer's
 * root (the working directory Playwright runs in) instead of from this
 * package. Under `pnpm common:local` this package is a symlink to a checkout
 * with its own node_modules, and a second copy of `@playwright/test` makes
 * Playwright throw "Requiring @playwright/test second time".
 */

import { createRequire } from 'node:module';
import { join } from 'node:path';

export const requireFromConsumer = createRequire(
  join(process.cwd(), 'package.json')
);
