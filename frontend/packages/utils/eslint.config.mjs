import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';
import { packageBoundaries } from '../../eslint.boundaries.mjs';

export default defineConfig([tseslint.configs.recommended, packageBoundaries()]);
