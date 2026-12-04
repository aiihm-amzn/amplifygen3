---
"@aws-amplifygen3/adapter-nextjs": minor
---

**Action needed if your `open-next.config.ts` imports `@opennextjs/aws`** (Next.js 15, adapter declared in your app's dependencies): add `@opennextjs/aws` to your app's devDependencies, at the version the adapter runs, which the build error prints:

```bash
npm install --save-dev @opennextjs/aws@<version>
```

Before this release, that import worked only because the adapter installed `@opennextjs/aws` into your app as a side effect. The build now stops with this instruction instead of failing with a bare `Cannot find module` error. Apps without such an import, and apps built with the default `npx @aws-amplifygen3/adapter-nextjs` command, need no change.

The adapter now installs only its platform-binary dependencies (esbuild, @ast-grep/napi). The packages it vendors into its bundle are no longer installed a second time, so `npx @aws-amplifygen3/adapter-nextjs` no longer installs a separate copy of Next.js: the install drops from about 517 MB and 257 packages to about 84 MB and 5 packages.
