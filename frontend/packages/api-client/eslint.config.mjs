import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';
import { packageBoundaries } from '../../eslint.boundaries.mjs';

export default defineConfig([
  tseslint.configs.recommended,
  packageBoundaries(),
  // Generated from openapi.yaml by scripts/generate.mjs; never edited by hand.
  globalIgnores(['src/generated/**']),
]);
