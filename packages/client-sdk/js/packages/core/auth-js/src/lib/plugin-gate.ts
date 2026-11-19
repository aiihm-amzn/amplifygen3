import { AuthPluginNotEnabledError } from './errors'

/** Builds a `(params?) => Promise<never>` that always throws for the named plugin. */
export const gated = (operation: string, plugin: string) => async (): Promise<never> => {
  throw new AuthPluginNotEnabledError(operation, plugin)
}

/** A plugin group where every member throws {@link AuthPluginNotEnabledError}. */
export function gatedGroup(
  group: string,
  plugin: string,
  members: string[]
): Record<string, (params?: unknown) => Promise<never>> {
  const api: Record<string, (params?: unknown) => Promise<never>> = {}
  for (const member of members) {
    api[member] = gated(`${group}.${member}`, plugin)
  }
  return api
}
