import type { EngineInterface, Register } from 'claude-code'

import { ClaudeAdapter } from '../adapter/claude-code'
import { fsPort, type FsHost } from '../adapter/fs-port'
import { receiptsRoot } from '../core/checks'
import { provenanceConfig } from '../core/label'

// The environment the core reads: home and state roots (I.storage), config
// roots for memory paths (V19), credential locations (V18), the parent
// session of a child process (V30).
export const ENV_NAMES = ['HANDOFF_RECEIPT_DEBUG', 'HOME', 'XDG_STATE_HOME', 'CLAUDE_CONFIG_DIR', 'KUBECONFIG', 'CLAUDE_CODE_SESSION_ID', 'PI_SESSION_ID', 'AWS_SHARED_CREDENTIALS_FILE', 'AWS_CONFIG_FILE', 'GOOGLE_APPLICATION_CREDENTIALS', 'NETRC', 'PGPASSFILE', 'DOCKER_CONFIG', 'AZURE_CONFIG_DIR', 'GH_CONFIG_DIR', 'GNUPGHOME'] as const
type EnvName = (typeof ENV_NAMES)[number]

/** One literal read per name (the engine lists what a mod reads); the type keeps it in step with ENV_NAMES. */
async function readEnv($: EngineInterface): Promise<Record<EnvName, string | undefined>> {
  const [v0, v1, v2, v3, v4, v5, v6, v7, v8, v9, v10, v11, v12, v13, v14, v15] = await Promise.all([
    $.env.get('HANDOFF_RECEIPT_DEBUG'),
    $.env.get('HOME'),
    $.env.get('XDG_STATE_HOME'),
    $.env.get('CLAUDE_CONFIG_DIR'),
    $.env.get('KUBECONFIG'),
    $.env.get('CLAUDE_CODE_SESSION_ID'),
    $.env.get('PI_SESSION_ID'),
    $.env.get('AWS_SHARED_CREDENTIALS_FILE'),
    $.env.get('AWS_CONFIG_FILE'),
    $.env.get('GOOGLE_APPLICATION_CREDENTIALS'),
    $.env.get('NETRC'),
    $.env.get('PGPASSFILE'),
    $.env.get('DOCKER_CONFIG'),
    $.env.get('AZURE_CONFIG_DIR'),
    $.env.get('GH_CONFIG_DIR'),
    $.env.get('GNUPGHOME'),
  ])
  return { HANDOFF_RECEIPT_DEBUG: v0, HOME: v1, XDG_STATE_HOME: v2, CLAUDE_CONFIG_DIR: v3, KUBECONFIG: v4, CLAUDE_CODE_SESSION_ID: v5, PI_SESSION_ID: v6, AWS_SHARED_CREDENTIALS_FILE: v7, AWS_CONFIG_FILE: v8, GOOGLE_APPLICATION_CREDENTIALS: v9, NETRC: v10, PGPASSFILE: v11, DOCKER_CONFIG: v12, AZURE_CONFIG_DIR: v13, GH_CONFIG_DIR: v14, GNUPGHOME: v15 }
}

let a: ClaudeAdapter | undefined
let debugPath: string | undefined
const debugLines: string[] = []

/** HANDOFF_RECEIPT_DEBUG=1: the adapter's swallowed errors go to <root>/debug.log (last 200 lines). Off: dropped (V1). */
function debugTo($: EngineInterface, line: string) {
  if (!debugPath) return
  debugLines.push(new Date().toISOString() + ' ' + line)
  if (debugLines.length > 200) debugLines.splice(0, debugLines.length - 200)
  void $.fs.write(debugPath, debugLines.join('\n') + '\n').catch(() => undefined)
}

/** One adapter per module instance; a reload starts a new one, which rebinds by V10. */
function adapter($: EngineInterface): ClaudeAdapter {
  if (a) return a
  const made = new ClaudeAdapter({
    port: fsPort($ as unknown as FsHost), root: '', home: '', vars: {},
    every: (fn, ms) => {
      const t = $.clock.every(ms, fn)
      return () => t.cancel()
    },
    sleep: ms => $.clock.sleep(ms),
    debug: line => debugTo($, line),
    readTranscript: p => $.fs.read(p).catch(() => undefined),
  })
  made.boot(async () => {
    const vars: Record<string, string | undefined> = await readEnv($)
    const home = vars.HOME ?? ''
    const pg = home ? await $.fs.read(home + '/.pi/agent/pi-guard.json').catch(() => undefined) : undefined
    const root = receiptsRoot(home, vars)
    if (vars.HANDOFF_RECEIPT_DEBUG) debugPath = root + '/debug.log'
    return { home, vars, root, provenance: provenanceConfig(pg) }
  })
  return (a = made)
}

// Every hook copies plain fields into the adapter and returns `next(e)` at once:
// the adapter queues its own work and nothing here awaits a write (V1, C1).
export const register: Register = on => {
  on('session.start', ($, e, next) => {
    adapter($).start({ session: $.session.id().catch(() => undefined), cwd: e.cwd, root: $.session.root().catch(() => undefined) })
    return next(e)
  })

  on('classic.SessionStart', ($, e, next) => {
    adapter($).classicSessionStart({ session_id: e.session_id, source: e.source, cwd: e.cwd, transcript_path: e.transcript_path })
    return next(e)
  })

  on('classic.UserPromptSubmit', ($, e, next) => {
    adapter($).userPromptSubmit({ permission_mode: (e as { permission_mode?: string }).permission_mode, transcript_path: e.transcript_path })
    return next(e)
  })

  on('command.run', ($, e, next) => {
    adapter($).command({ command: e.command, origin: e.origin as { kind?: string } })
    return next(e)
  })

  on('session.load', ($, e, next) => {
    adapter($).load({ id: e.id, messages: e.messages?.map(m => ({ handle: m.handle, uuid: m.uuid })) })
    return next(e)
  })

  on('session.append', ($, e, next) => {
    adapter($).append({ message: e.message, door: e.door, origin: e.origin as { kind?: string }, uuid: e.uuid, agentId: e.agentId })
    return next(e)
  })

  on('tool.call', ($, e, next) => {
    const x = adapter($)
    const { tool, tool_use_id, agentId, ...input } = e as { tool: string; tool_use_id?: string; agentId?: string } & Record<string, unknown>
    delete input.requestMeta
    x.toolCall({ tool, tool_use_id, agentId, input })
    const p = next(e)
    if (tool_use_id) {
      void Promise.resolve(p).then(
        r => x.toolDone({ tool_use_id, tool_name: tool, tool_input: input, tool_response: r.deny ?? r.content ?? r.text ?? r.result, failed: !!(r.isError || r.deny) }),
        () => x.toolDone({ tool_use_id, tool_name: tool, tool_input: input, tool_response: 'tool call rejected', failed: true }),
      )
    }
    return p
  })

  on('tool.check', ($, e, next) => {
    const x = adapter($)
    const p = next(e)
    void Promise.resolve(p).then(r => x.toolCheck({ tool_use_id: e.tool_use_id }, r), () => x.toolCheck({ tool_use_id: e.tool_use_id }, undefined))
    return p
  })

  on('classic.PostToolUse', ($, e, next) => {
    adapter($).postToolUse({ tool_use_id: e.tool_use_id, tool_input: e.tool_input })
    return next(e)
  })

  on('classic.PostToolUseFailure', ($, e, next) => {
    adapter($).postToolUse({ tool_use_id: e.tool_use_id, tool_input: e.tool_input })
    return next(e)
  })

  on('agent.spawn', ($, e, next) => {
    const p = next(e)
    adapter($).agentSpawn({ tool_use_id: e.tool_use_id, prompt: e.prompt, subagentType: e.subagentType, parentAgentId: e.parentAgentId }, Promise.resolve(p).then(r => r.agentId, () => undefined))
    return p
  })

  on('classic.PreCompact', ($, e, next) => {
    adapter($).preCompact({ trigger: e.trigger })
    return next(e)
  })

  on('classic.PostCompact', ($, e, next) => {
    adapter($).postCompact({ trigger: e.trigger, compact_summary: e.compact_summary })
    return next(e)
  })

  on('session.end', ($, e, next) => {
    adapter($).end()
    return next(e)
  })
}
