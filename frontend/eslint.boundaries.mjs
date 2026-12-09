// Import boundaries from docs/Liwa-Documentation-v1.0/docs/10-REPOSITORY-STRUCTURE.md §5.
// Every frontend ESLint config spreads one of these helpers.

const noBackend = {
  group: ['**/backend/**', '@liwa/backend', '@liwa/backend/**'],
  message: 'Frontend code must not import backend code. Use the generated API client.',
};

const noApps = {
  group: ['@liwa/customer', '@liwa/business', '@liwa/admin', '**/apps/**'],
  message: 'Shared packages must not depend on a specific app.',
};

const noDeepFeatureImport = {
  group: ['@/features/*/*'],
  message: "Import another feature through its public index.ts (for example '@/features/passport').",
};

const noFeatureInCore = {
  group: ['@/features', '@/features/**', '**/features/**'],
  message: 'src/core must not import feature code.',
};

/** Rules for a Next.js app under frontend/apps/. */
export function appBoundaries() {
  return [
    {
      files: ['src/**/*.{ts,tsx}'],
      rules: { 'no-restricted-imports': ['error', { patterns: [noBackend, noDeepFeatureImport] }] },
    },
    {
      files: ['src/core/**/*.{ts,tsx}'],
      rules: { 'no-restricted-imports': ['error', { patterns: [noBackend, noFeatureInCore] }] },
    },
  ];
}

/** Rules for a shared package under frontend/packages/. */
export function packageBoundaries() {
  return [
    {
      files: ['src/**/*.{ts,tsx}'],
      rules: { 'no-restricted-imports': ['error', { patterns: [noBackend, noApps] }] },
    },
  ];
}
