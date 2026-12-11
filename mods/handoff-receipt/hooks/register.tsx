import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import { ClaudeAdapter } from '../adapter/claude-code'
import { fsPort, type FsHost } from '../adapter/fs-port'
import { receiptsRoot } from '../core/checks'
import { provenanceConfig } from '../core/label'
import { flowItem, flowLine, flowText, logLines, noticeText, pinLines, statusText, traceTree, type FlowItem } from '../core/render'
import { log, prune, trace } from '../core/reader'
import type { Ledger, Panel, ReceiptsTab, ReceiptsView } from '../types'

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
/** Redraws the ledger; made in adapter($) so its UI calls close over that hook's $. */
let refresh: () => void = () => undefined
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
  refresh = ledgerRefresh($)
  const made = new ClaudeAdapter({
    port: fsPort($ as unknown as FsHost), root: '', home: '', vars: {},
    every: (fn, ms) => {
      const t = $.clock.every(ms, fn)
      return () => t.cancel()
    },
    sleep: ms => $.clock.sleep(ms),
    debug: line => debugTo($, line),
    readTranscript: p => $.fs.read(p).catch(() => undefined),
    notice: c => { void Promise.resolve($.ui.toast(noticeText(c))).catch(() => undefined); refresh() },
    ledger: r => { flow.push(flowItem(r)); if (flow.length > FLOW_MAX) flow.splice(0, flow.length - FLOW_MAX); refresh() },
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


// ------------------------------------------------------------------ UI (I.ui, I.command, V39)

const PLUGIN = 'handoff-receipt'
const PANE = 'receipts'
const TITLE = 'Receipts'
const FLOW_MAX = 50
const ANSWER_MS = 3000
const TABS: ReceiptsTab[] = ['live', 'trace', 'log', 'pins']
const USAGE = [
  '/receipts pinned            list active pinned rules',
  '/receipts unpin <n>         drop pin n',
  '/receipts restore           re-append the pinned rules for the model',
  '/receipts trace [target]    trace an action back to its sources (seq, tool:<id>, approval id, check:subject; --json)',
  '/receipts log               verdicts, repeated warns, notes, muted checks (--json)',
  '/receipts prune             remove session folders past retain_days',
  '/receipts view ledger|flow  status line only, or the flow strip above the prompt',
  '/receipts pane              open or close the cockpit pane',
]

const viewAtom = atom({ plugin: 'handoff-receipt', key: 'view' } as const, null as ReceiptsView | null)
const tabAtom = atom({ plugin: 'handoff-receipt', key: 'tab' } as const, 'live' as ReceiptsTab)
const EMPTY_LEDGER: Ledger = { stats: { receipts: 0, warns: 0, pins: 0 }, flow: [] }
const ledgerAtom = atom({ plugin: 'handoff-receipt', key: 'ledger' } as const, EMPTY_LEDGER, { shape: 'ledger-1' })
const panelAtom = atom({ plugin: 'handoff-receipt', key: 'panel' } as const, { trace: [], log: [] } as Panel, { shape: 'panel-1' })

const flow: FlowItem[] = []
/** config.json view, read once at session start (V28); the view atom overrides it. */
let cfgView: ReceiptsView = 'ledger'
let pending = false

/** Coalesce a burst of written receipts into one status line and one state write. Never awaited (V1). */
function ledgerRefresh($: EngineInterface): () => void {
  return () => {
  if (pending || !a) return
  pending = true
  void Promise.resolve().then(async () => {
    pending = false
    if (!a) return
    const stats = a.stats()
    void Promise.resolve($.ui.status(statusText(stats))).catch(() => undefined)
    await update($, ledgerAtom, () => ({ stats, flow: flow.slice(-FLOW_MAX) }))
  }).catch(() => undefined)
  }
}

/** A bounded answer: the adapter's queue may be busy; a command never hangs on it. */
function bounded<T>($: EngineInterface, p: Promise<T>, fallback: T): Promise<T> {
  return Promise.race([p, $.clock.sleep(ANSWER_MS).then(() => fallback)])
}

async function traceText($: EngineInterface, target?: string, json = false): Promise<string> {
  const rd = await bounded($, adapter($).reading(), undefined)
  if (!rd?.dir) return 'no receipts yet in this session'
  const t = await trace(rd.port, rd.root, rd.dir, target)
  const lines = traceTree(t)
  await update($, panelAtom, p => ({ ...p, trace: lines }))
  return json ? JSON.stringify(t, null, 2) : lines.join('\n')
}

async function logText($: EngineInterface, json = false): Promise<string> {
  const rd = await bounded($, adapter($).reading(), undefined)
  if (!rd?.dir) return 'no receipts yet in this session'
  const l = await log(rd.port, rd.root, rd.dir, rd.cfg)
  const lines = logLines(l)
  await update($, panelAtom, p => ({ ...p, log: lines }))
  return json ? JSON.stringify(l, null, 2) : lines.join('\n')
}

async function restore($: EngineInterface): Promise<string> {
  const x = adapter($)
  const r = await bounded($, x.restoreBlock(), undefined)
  if (!r) return 'nothing to restore: no active pin with readable text'
  const res = await $.session.append({ message: { type: 'user', content: [{ type: 'text', text: r.text }] } } as never)
    .catch((e: unknown) => ({ deny: String(e) }))
  const uuid = res && !res.deny && typeof (res as { uuid?: unknown }).uuid === 'string' ? (res as { uuid: string }).uuid : undefined
  x.restored(uuid, r)
  return uuid ? 'restored ' + r.pins.length + ' pinned rule' + (r.pins.length === 1 ? '' : 's') + ' for the model' : 'restore refused: ' + (res?.deny ?? 'no row stored')
}

async function togglePane($: EngineInterface): Promise<string> {
  const open = (await $.ui.panes()).some(p => p.id === PANE)
  if (open) { await $.ui.close({ id: PANE }); return 'receipts pane closed' }
  const r = await $.ui.open({ id: PANE, title: TITLE })
  return r.isPlaced ? 'receipts pane opened' : 'receipts pane opens when there is room'
}

/** /receipts <sub> (I.command). Output is for the person alone. */
export async function runCommand($: EngineInterface, args: string): Promise<string> {
  const words = args.trim().split(/\s+/).filter(Boolean)
  const json = words.includes('--json')
  const [sub = '', arg] = words.filter(w => w !== '--json')
  const x = adapter($)
  switch (sub) {
    case '':
    case 'help':
      return [statusText(x.stats()), '', ...USAGE].join('\n')
    case 'pinned':
      return pinLines(await bounded($, x.pinned(), x.pinsList())).join('\n')
    case 'unpin': {
      const n = Number(arg)
      if (!Number.isSafeInteger(n) || n < 1) return 'usage: /receipts unpin <n>  (n from /receipts pinned)'
      return bounded($, x.unpin(n), 'unpin queued')
    }
    case 'restore':
      return restore($)
    case 'trace':
      return traceText($, arg, json)
    case 'log':
      return logText($, json)
    case 'prune': {
      const rd = await bounded($, x.reading(), undefined)
      if (!rd) return 'prune: receipts store not ready'
      const now = await $.clock.now()
      // V28: detached, never blocks; the result arrives as a toast.
      void prune(rd.port, rd.root, rd.cfg, now)
        .then(r => $.ui.toast('receipts prune: removed ' + r.removed.length + ', kept ' + r.kept.length))
        .catch(() => undefined)
      return 'prune started (retain_days ' + rd.cfg.retain_days + ')'
    }
    case 'view':
      if (arg !== 'ledger' && arg !== 'flow') return 'usage: /receipts view ledger|flow'
      await update($, viewAtom, () => arg)
      return 'receipts view: ' + arg
    case 'pane':
      return togglePane($)
    default:
      return 'unknown subcommand: ' + sub + '\n\n' + USAGE.join('\n')
  }
}

async function openTab($: EngineInterface, tab: ReceiptsTab) {
  await update($, tabAtom, () => tab)
  if (tab === 'trace') await traceText($).catch(() => undefined)
  if (tab === 'log') await logText($).catch(() => undefined)
}

// Every hook copies plain fields into the adapter and returns `next(e)` at once:
// the adapter queues its own work and nothing here awaits a write (V1, C1).
export const register: Register = on => {
  on('session.start', ($, e, next) => {
    const x = adapter($)
    x.start({ session: $.session.id().catch(() => undefined), cwd: e.cwd, root: $.session.root().catch(() => undefined) })
    // V1: registration, config defaults and the pane are never awaited by the hook.
    void Promise.resolve($.command.register({
      name: 'receipts',
      description: 'Hand-off receipts: pins, trace, log, prune, view, pane',
      argumentHint: '[pinned|unpin <n>|restore|trace [target]|log|prune|view ledger|flow|pane] [--json]',
    })).catch(() => undefined)
    void x.configReady().then(cfg => {
      cfgView = cfg.view
      refresh()
      if (cfg.pane) return $.ui.open({ id: PANE, title: TITLE })
    }).catch(() => undefined)
    return next(e)
  })

  on('command.run', { command: 'receipts' }, async ($, e) => {
    adapter($)
    return { text: await runCommand($, e.args ?? ''), isTextDisplayOnly: true }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const view = (await read($, viewAtom)) ?? cfgView
    if (view !== 'flow' || e.props.hasSurvey) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    const l = await read($, ledgerAtom)
    const width = Math.max(20, e.props.bodyColumns)
    return (
      <Box>
        <Text dimColor wrap="truncate">{flowText(l.flow, width - statusText(l.stats).length - 1) + '  ' + statusText(l.stats).replace(/^⧉ /, '')}</Text>
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const [tab, l, p] = await Promise.all([read($, tabAtom), read($, ledgerAtom), read($, panelAtom)])
    const room = Math.max(1, (e.props.scroll?.bodyRows ?? 20) - 3)
    const pins = adapter($).pinsList()
    const lines = tab === 'live' ? l.flow.slice(-room).reverse().map(flowLine)
      : tab === 'trace' ? (p.trace.length ? p.trace : ['no trace yet'])
      : tab === 'log' ? (p.log.length ? p.log : ['no log yet'])
      : pinLines(pins)
    return (
      <Box flexDirection="column">
        <Box columnGap={2}>
          {TABS.map((t, i) => (
            <Button key={'tab-' + t} label={(t === tab ? '▸ ' : '') + t} hotkey={String(i + 1)} plain dimColor={t !== tab} onPress={() => openTab($, t)} />
          ))}
          {(tab === 'trace' || tab === 'log') && <Button key="refresh" label="refresh" hotkey="r" plain dimColor onPress={() => openTab($, tab)} />}
          {tab === 'pins' && pins.length > 0 && <Button key="restore" label="restore" hotkey="s" plain dimColor onPress={() => { void restore($).then(t => $.ui.toast(t)) }} />}
        </Box>
        <Text dimColor>{statusText(l.stats)}</Text>
        {(lines.length ? lines : ['no hand-offs yet']).map(line => <Text wrap="truncate">{line}</Text>)}
      </Box>
    )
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
