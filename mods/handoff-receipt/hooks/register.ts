import type { Register } from 'claude-code'

// Scaffold so the engine can load the mod. The adapter (event mapping) is T12
// in SPEC-handoff-receipt.md; until then the mod listens to nothing.
export const register: Register = () => {}
