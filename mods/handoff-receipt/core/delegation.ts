// Delegation receipts (V15, I.delegation). The prompt sent to a child agent
// is one segment written by the model, labelled with the worst integrity and
// highest conf in the parent's window at that moment (the shared V19 window
// rule). Its ancestry is not recorded: the harness shows the written prompt,
// not its sources. Labels and approvals never cross to the child. The result
// coming back is an observation with origin subagent.
import { originLabel } from './label'
import type { Window } from './memory'
import { notObservable, type Base, type NotObservable } from './session'
import type { ReceiptBody } from './writer'

export type Child = { agent: string | NotObservable; type: string | NotObservable }

const HEX64 = /^[0-9a-f]{64}$/

function checkSegment(ref: unknown, hash: unknown) {
  if (typeof ref !== 'string' || !ref) throw new TypeError('delegation: ref required')
  if (typeof hash !== 'string' || !HEX64.test(hash)) throw new TypeError('delegation: hash must be 64 hex chars')
}

function common(o: Base): ReceiptBody {
  const r: ReceiptBody = {
    v: 1,
    chain: o.chain,
    at: o.at,
    harness: o.harness,
    session: o.session ?? notObservable('no session'),
  }
  if (o.agent !== undefined) r.agent = o.agent
  return r
}

export type DelegationOpts = Base & {
  /** Ref of the delegation prompt, e.g. tool:<Agent tool_use_id>. */
  ref: string
  /** segmentHash of the prompt text. The text itself is never stored (V2). */
  hash: string
  child: Child
}

/** I.delegation receipt from the parent agent's chain. agent = the parent (absent for main). */
export function delegationReceipt(o: DelegationOpts, window: Window): ReceiptBody {
  checkSegment(o.ref, o.hash)
  const t = window.taint()
  return {
    ...common(o),
    handoff: 'delegation',
    from: 'working context',
    to: 'working context',
    actor: 'model',
    principal: notObservable('principal not seen'),
    in: [],
    out: [{ ref: o.ref, hash: o.hash, label: { origin: 'model', integrity: t.integrity, conf: t.conf } }],
    checks: [],
    pinned: [],
    meta: { child: o.child, window: { integrity: t.integrity, conf: t.conf, via: t.via } },
  }
}

export type ResultOpts = Base & { ref: string; hash: string; child: Child }

/** The child's result as the parent reads it: an observation, origin subagent, integrity not observable (V17). */
export function delegationResult(o: ResultOpts): ReceiptBody {
  checkSegment(o.ref, o.hash)
  return {
    ...common(o),
    handoff: 'observation',
    from: 'environment',
    to: 'working context',
    actor: 'subagent',
    principal: notObservable('principal not seen'),
    in: [],
    out: [{ ref: o.ref, hash: o.hash, label: originLabel('subagent') }],
    checks: [],
    pinned: [],
    meta: { child: o.child },
  }
}
