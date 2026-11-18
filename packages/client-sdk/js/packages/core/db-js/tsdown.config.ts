import { defineConfig } from 'tsdown'

// Dual (ESM + CJS) build of the single `.` entry. `@aws-amplifygen3/auth-js` and the AWS
// signing peers stay external (tsdown externalizes package.json deps/peerDeps by default).
export default defineConfig({
  entry: {
    index: 'src/index.ts',
  },
  format: ['cjs', 'esm'],
  dts: true,
  sourcemap: true,
  clean: true,
  outDir: 'dist',
  fixedExtension: true,
  hash: false,
  target: 'es2017',
})
