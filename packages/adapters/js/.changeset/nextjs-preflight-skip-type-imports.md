---
"@aws-amplifygen3/adapter-nextjs": patch
---

The `open-next.config.ts` preflight check no longer stops a build over a type-only import of `@opennextjs/aws` (`import type`, `export type`, or named imports that are all marked `type`). Compiling the config erases those imports, so an app that turns off Next.js's type check built with them before and builds again. Value imports are still checked.
