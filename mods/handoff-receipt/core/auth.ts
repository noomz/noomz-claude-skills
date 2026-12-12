// Authorization and approvals (V24, V15, I.auth). A grant the adapter sees a
// person make is its own action receipt; the hash the Writer gives it when it
// seals is the approval id. Actions cite the grant through a Citation whose
// fields are built at seal time, so the id is known by then (FIFO: the grant is
// enqueued first). uses counts attempts per chain, in hook order, and is never
// touched by rollback. The reader sums uses across linked chains (tallyUses).
import { check, type Check, type CheckResult } from './checks'
import { receiptHash } from './hash'
import { notObservable, type Base, type NotObservable } from './session'
import type { ReceiptBody, Writer } from './writer'

export type Scope = 'once' | 'session' | 'rule'
export type Decision = 'allow' | 'ask' | 'deny'
export type By = 'rule' | 'person' | 'mode' | `plugin:${string}`
export type Approval = { id: string; scope: Scope; uses: number }
export type Auth = { mode: string | NotObservable; decision: Decision; by: By; approval: Approval | NotObservable }
export type { Check, CheckResult }
/** An agent id; undefined is the main agent (the mod gives no agentId on main). */
export type AgentId = string | NotObservable | undefined

const SCOPES = new Set<string>(['once', 'session', 'rule'])
const isNO = (x: unknown): x is NotObservable => typeof x === 'object' && x !== null && 'not_observable' in x

export type GrantOpts = Base & {
  mode: string | NotObservable
  scope: Scope
  /** The agent the grant was made for; undefined = main. */
  for?: AgentId
  /** The tool:<id> the grant was made for. */
  ref?: string | NotObservable
}

/** I.auth grant receipt: an action by the person, no approval of its own, meta.grant. */
export function grantReceipt(o: GrantOpts): ReceiptBody {
  if (!SCOPES.has(o.scope)) throw new TypeError('grant: bad scope')
  const grant: Record<string, unknown> = { scope: o.scope, ref: o.ref ?? notObservable('no tool ref') }
  if (o.for !== undefined) grant.agent = o.for
  const r: ReceiptBody = {
    v: 1,
    chain: o.chain,
    at: o.at,
    harness: o.harness,
    session: o.session ?? notObservable('no session'),
    handoff: 'action',
    from: 'working context',
    to: 'environment',
    actor: 'person',
    principal: 'person',
    auth: { mode: o.mode, decision: 'allow', by: 'person' },
    in: [],
    out: [],
    checks: [],
    pinned: [],
    meta: { grant },
  }
  if (o.agent !== undefined) r.agent = o.agent
  return r
}

type Status = 'queued' | 'sealed' | 'written' | 'lost'

/** A grant as this chain knows it. Opaque to adapters beyond id and scope. */
export class Grant {
  status: Status = 'queued'
  id?: string
  uses = 0
  constructor(readonly scope: Scope, readonly agent: AgentId) {}
  /** Sealed or written. Sealed counts: a citing receipt in the same batch shares its fate. */
  get known(): boolean { return (this.status === 'sealed' || this.status === 'written') && !!this.id }
}

/** approval.reuse at write time (V25): a once grant cited more than once in this chain. The reader sums linked chains (tallyUses). */
export function reuseResult(scope: Scope, uses: number): CheckResult {
  return scope === 'once' && uses > 1 ? 'warn' : 'pass'
}

/** V15: pass when the acting agent is the one the grant was made for; main = undefined on both sides. */
export function crossedResult(grantFor: AgentId, acting: AgentId): CheckResult {
  if (isNO(grantFor) || isNO(acting)) return notObservable('agent not observable')
  return grantFor === acting ? 'pass' : 'warn'
}

export type AuthFields = { auth: Auth; checks: Check[] }

/** One action attempt citing a grant. uses is fixed when the citation is made. */
export class Citation {
  constructor(private g: Grant, readonly uses: number, private acting: AgentId) {}

  /**
   * auth plus the approval.reuse and approval.crossed checks, for the action's
   * lazy body at seal time. Subject: the approval id; a lost grant has none,
   * so both checks are not observable under the subject 'grant lost'.
   */
  fields(a: { mode: string | NotObservable; decision: Decision; by: By }): AuthFields {
    if (!this.g.known) {
      const lost = notObservable('grant lost')
      return { auth: { ...a, approval: lost }, checks: [check('approval.reuse', lost, 'grant lost'), check('approval.crossed', lost, 'grant lost')] }
    }
    const id = this.g.id!
    return {
      auth: { ...a, approval: { id, scope: this.g.scope, uses: this.uses } },
      checks: [check('approval.reuse', reuseResult(this.g.scope, this.uses), id), check('approval.crossed', crossedResult(this.g.agent, this.acting), id)],
    }
  }
}

/** auth for an action with no grant seen (V24, V8: approval never omitted). No approval checks run. */
export function noGrantAuth(a: { mode: string | NotObservable; decision: Decision; by: By }): Auth {
  return { ...a, approval: notObservable('no grant seen') }
}

/** Approvals of one chain. One instance per Writer. */
export class Approvals {
  private byId = new Map<string, Grant>()

  /** Enqueue the grant receipt; never throws (V1). A bad body is a drop and the grant reads as lost. */
  grant(writer: Writer, o: GrantOpts): Grant {
    const g = new Grant(SCOPES.has(o.scope) ? o.scope : 'once', o.for)
    writer.enqueue(() => grantReceipt(o), {
      sealed: (_seq, hash) => { g.status = 'sealed'; g.id = hash },
      settled: ok => {
        if (ok && g.id) {
          g.status = 'written'
          this.byId.set(g.id, g)
        } else g.status = 'lost'
      },
    })
    return g
  }

  /** One action attempt citing g by the acting agent: uses goes up now. */
  cite(g: Grant, acting: AgentId): Citation {
    g.uses++
    return new Citation(g, g.uses, acting)
  }

  get(id: string): Grant | undefined { return this.byId.get(id) }

  /**
   * Resume of a continuing chain: rebuild grants from its receipts. Ids are
   * recomputed from the stored receipts; uses continue from the highest cited.
   */
  async hydrate(receipts: Iterable<Record<string, unknown>>): Promise<this> {
    const list = [...receipts]
    for (const r of list) {
      const grant = grantOf(r)
      if (!grant) continue
      const id = await receiptHash(r)
      const g = new Grant(grant.scope, grant.agent)
      g.status = 'written'
      g.id = id
      this.byId.set(id, g)
    }
    for (const r of list) {
      const a = approvalOf(r)
      const g = a && this.byId.get(a.id)
      if (g && a.uses > g.uses) g.uses = a.uses
    }
    return this
  }
}

function grantOf(r: Record<string, unknown>): { scope: Scope; agent: AgentId } | undefined {
  if (r.handoff !== 'action') return undefined
  const g = (r.meta as Record<string, unknown> | undefined)?.grant as Record<string, unknown> | undefined
  if (!g || typeof g !== 'object' || !SCOPES.has(g.scope as string)) return undefined
  const agent = g.agent
  return { scope: g.scope as Scope, agent: typeof agent === 'string' || isNO(agent) ? agent : undefined }
}

function approvalOf(r: Record<string, unknown>): Approval | undefined {
  const a = (r.auth as Record<string, unknown> | undefined)?.approval as Record<string, unknown> | undefined
  if (!a || typeof a.id !== 'string' || !Number.isInteger(a.uses) || !SCOPES.has(a.scope as string)) return undefined
  return a as Approval
}

/**
 * Reader side (V24): total uses per approval id across linked chains. Each
 * chain's uses is a running count, so a chain contributes its highest value.
 */
export function tallyUses(receipts: Iterable<Record<string, unknown>>): Map<string, { scope: Scope; uses: number; chains: string[] }> {
  const perChain = new Map<string, Map<string, Approval>>()
  for (const r of receipts) {
    const a = approvalOf(r)
    if (!a || typeof r.chain !== 'string') continue
    let m = perChain.get(a.id)
    if (!m) perChain.set(a.id, (m = new Map()))
    const prev = m.get(r.chain)
    if (!prev || a.uses > prev.uses) m.set(r.chain, a)
  }
  const out = new Map<string, { scope: Scope; uses: number; chains: string[] }>()
  for (const [id, m] of perChain) {
    const vals = [...m.values()]
    out.set(id, { scope: vals[0]!.scope, uses: vals.reduce((s, a) => s + a.uses, 0), chains: [...m.keys()].sort() })
  }
  return out
}
