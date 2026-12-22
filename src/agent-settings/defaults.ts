// The settings kept once per install (~/.seeyourai/config) that every agent follows unless it sets its own: model, effort,
// permissions, Remote Control. Its own door because the Steward and an agent's context read it, and this module's index sits above them.
//
//   const d = readDefaults(home)                                  { model, effort, permissionMode, ... }
//   const r = parseDefaultsPatch(body)                            a patch from the page, checked: { patch } or { error }
//   if ('patch' in r) await writeDefaults(home, r.patch)
//   installDefaultsLaunchCmd(botCmd, raw, d)                      the command with what the agent does not set itself

export { DEFAULT_KEYS, type DefaultsPatch, type InstallDefaults, installDefaultsLaunchCmd, parseDefaultsPatch, readDefaults, writeDefaults } from './install-defaults.ts'
