import eslintConfigXoReact from 'eslint-config-xo-react'

/**
@type {import('xo').FlatXoConfig}
*/
const xoConfig = [
  {
    ignores: ['dist', '**/*.md'],
  },
  ...eslintConfigXoReact({ space: true }),
  {
    // Prettier formats the code (see `yarn lint`), so xo only checks logic.
    prettier: 'compat',
    space: true,
    semicolon: false,
    rules: {
      'unicorn/filename-case': 'off',
      '@stylistic/no-mixed-operators': 'off',
      '@stylistic/jsx-tag-spacing': 'off',
      'unicorn/consistent-boolean-name': 'off',
      'unicorn/consistent-class-member-order': 'off',
      // Tests are written in src/test and run from dist/test.
      'ava/no-ignored-test-files': 'off',
    },
  },
  {
    // Noise generators, WAV and MIDI encoding work on bits and bytes.
    files: ['src/dsp.ts', 'src/midi.ts', 'src/midi-input.ts', 'src/wav.ts'],
    rules: { 'no-bitwise': 'off' },
  },
  {
    // The screenshot engine sets environment variables by name, and a scenes
    // file exports APP and SCENES; its tests check file modes.
    files: ['src/shots.ts', 'src/shots-bin.ts', 'src/test/shots.test.ts'],
    rules: {
      '@typescript-eslint/naming-convention': 'off',
      'no-bitwise': 'off',
    },
  },
  {
    // Shared fakes live next to the tests; they hold no tests of their own.
    files: ['src/test/**'],
    rules: { 'node-test/no-import-test-files': 'off' },
  },
]

export default xoConfig
