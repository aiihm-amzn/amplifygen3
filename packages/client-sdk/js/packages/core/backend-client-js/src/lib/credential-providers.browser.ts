// Stands in for `@aws-sdk/credential-providers` in the browser IIFE bundle (see tsdown.config.ts).
// The real package is Node-only (fs, http, child_process, ...), and an IIFE cannot code-split, so
// the SDK's dynamic imports of it would otherwise inline Node builtins as undefined globals.

const nodeOnly = (name: string) => (): never => {
  throw new Error(
    `\`${name}\` from \`@aws-sdk/credential-providers\` is Node-only and is not included in ` +
      'the browser bundle. Pass an explicit `awsCredentialsProvider` instead.'
  )
}

export const fromNodeProviderChain = nodeOnly('fromNodeProviderChain')
