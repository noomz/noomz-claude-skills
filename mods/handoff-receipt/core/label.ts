// Trust labels (V17, V18, I.label, I.core label()). Ported from pi-guard's
// provenance.ts (untrustedSource, originOwnerOf) and effects.ts (isSecretPath)
// with no node:* import, no process and no disk reads (C5): the adapter passes
// home, repo root and environment in. pi-guard's full shell parser is not
// ported; splitCommand reads plain command lists and returns undefined for
// anything it cannot see into, which labels the output not observable (C10).
import { notObservable, type NotObservable } from './session'

export type Origin =
  | 'person' | 'model' | 'harness' | 'repo' | 'local' | 'web' | 'subagent' | 'memory'
  | `tool:${string}` | `plugin:${string}`
export type Integrity = 'trusted' | 'untrusted' | NotObservable
export type Conf = 'public' | 'private' | 'secret' | NotObservable
export type Label = { origin: Origin; integrity: Integrity; conf: Conf }

export type Env = {
  home: string
  /** Session repo root, absolute. repo vs local is decided against it, never against cwd. */
  root: string
  /** The harness process environment, for credential locations (AWS_SHARED_CREDENTIALS_FILE and friends). */
  vars?: Record<string, string | undefined>
}

export type ProvenanceConfig = {
  /** Tool names whose results are third-party text, on top of the defaults. */
  untrustedTools?: string[]
  /** Tool names never treated as third-party, overriding the defaults. */
  trustedTools?: string[]
  /** GitHub owners whose repos count as the person's own. */
  ownOwners?: string[]
  /** Owner of the repo's origin remote (originOwnerOf). */
  originOwner?: string
}

/**
 * pi-guard's provenance settings from the text of its global config
 * (~/.pi/agent/pi-guard.json). Never pass a project config: repo text must not
 * mark a tool trusted (V28). Bad input gives {}.
 */
export function provenanceConfig(text: string | undefined): ProvenanceConfig {
  let o: unknown
  try { o = JSON.parse(text ?? '') } catch { return {} }
  const p = (o as { provenance?: unknown } | null)?.provenance
  if (!p || typeof p !== 'object') return {}
  const out: ProvenanceConfig = {}
  for (const k of ['untrustedTools', 'trustedTools', 'ownOwners'] as const) {
    const v = (p as Record<string, unknown>)[k]
    if (Array.isArray(v)) out[k] = v.filter((x): x is string => typeof x === 'string')
  }
  return out
}

/** GitHub owner of the origin remote in a .git/config text. */
export function originOwnerOf(gitConfig: string | undefined): string | undefined {
  const m = gitConfig?.match(/\[remote "origin"\][^[]*?url\s*=\s*\S*github\.com[:/]([^/\s]+)\//)
  return m?.[1]
}

// ---------------------------------------------------------------- paths

/** Posix normalize of an absolute path: collapses ., .. and repeated slashes. */
export function normalize(p: string): string {
  const out: string[] = []
  for (const s of p.split('/')) {
    if (s === '' || s === '.') continue
    if (s === '..') out.pop()
    else out.push(s)
  }
  return '/' + out.join('/')
}

export function within(p: string, root: string): boolean {
  const r = normalize(root)
  return p === r || p.startsWith(r === '/' ? '/' : r + '/')
}

export const basename = (p: string) => p.slice(p.lastIndexOf('/') + 1)

export function expandHome(p: string, home: string): string | undefined {
  if (p === '~') return home
  if (p.startsWith('~/')) return home + p.slice(1)
  if (p.startsWith('~')) return undefined // ~user
  return p
}

/** p resolved against cwd and normalized; undefined for ~user. */
export function resolveIn(cwd: string, p: string, home: string): string | undefined {
  const e = expandHome(p, home)
  if (e === undefined) return undefined
  return normalize(e.startsWith('/') ? e : cwd + '/' + e)
}

/** The file a read/write/edit tool opens for its path argument (pi resolveToCwd rules: leading @, file:// URLs, ~ and ~/ only). */
export function resolveToolPath(raw: string, cwd: string, home: string): string | undefined {
  const p = raw.replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, ' ').replace(/^@/, '')
  let name = p
  if (p.startsWith('file://')) {
    try {
      const u = new URL(p)
      if (u.host && u.host !== 'localhost') return undefined
      name = decodeURIComponent(u.pathname)
    } catch { return undefined }
  } else if (/^~[^/]/.test(p)) name = './' + p
  return resolveIn(cwd, name, home)
}

/** The path argument of a file tool: Claude Code file_path or notebook_path, pi path. */
export function toolPath(input: Record<string, unknown>): string | undefined {
  for (const k of ['file_path', 'notebook_path', 'path']) if (typeof input[k] === 'string') return input[k] as string
  return undefined
}

// ---------------------------------------------------------------- secrets (V18)

export const SECRET_BASENAME = [
  /^\.env(\.(?!example$|sample$|template$)[\w.-]+)?$/,
  /^id_(rsa|dsa|ecdsa|ed25519)(?!.*\.pub$)/,
  /\.(pem|key|p12|pfx|jks|keystore)$/,
  /^\.?credentials(\.json)?$/,
  /^\.netrc$/,
  /^\.pgpass$/,
  /^\.npmrc$/,
  /^\.pypirc$/,
  /^auth\.json$/,
  /^secrets?\.(json|ya?ml|toml|env)$/,
  /^\.git-credentials$/,
  /^service[-_]account.*\.json$/,
]
export const SECRET_DIRS = ['/.ssh/', '/.aws/', '/.gnupg/', '/.config/gcloud/', '/.kube/', '/.docker/']
/** Files in ~/.ssh that hold no credentials: host aliases, host keys, public keys. */
const SSH_PUBLIC = /^(config|known_hosts(\.old)?|authorized_keys|.+\.pub)$/
export const CREDENTIAL_FILES = ['AWS_SHARED_CREDENTIALS_FILE', 'AWS_CONFIG_FILE', 'GOOGLE_APPLICATION_CREDENTIALS', 'NETRC', 'PGPASSFILE']
export const CREDENTIAL_DIRS = ['DOCKER_CONFIG', 'AZURE_CONFIG_DIR', 'GH_CONFIG_DIR', 'GNUPGHOME']

/** A credential location named by the environment. pi-guard also compares real paths; the core cannot read disk, so links are not followed. */
function configuredSecret(p: string, env: Env): boolean {
  const vars = env.vars ?? {}
  const at = (location: string | undefined, dir = false) => {
    if (!location) return false
    const file = resolveIn(env.root, location, env.home)
    return file !== undefined && (dir ? within(p, file) : p === file)
  }
  return CREDENTIAL_FILES.some(k => at(vars[k])) ||
    (vars.KUBECONFIG?.split(':').some(f => at(f)) ?? false) ||
    CREDENTIAL_DIRS.some(k => at(vars[k], true))
}

/** pi-guard isSecretPath on an absolute normalized path. */
export function isSecretPath(p: string, env?: Env, foldCase = false): boolean {
  if (env && configuredSecret(p, env)) return true
  if (foldCase) p = p.toLowerCase()
  const base = basename(p)
  if (SECRET_BASENAME.some(re => re.test(base))) return true
  if (p.endsWith('/.ssh/' + base) && SSH_PUBLIC.test(base)) return false
  return SECRET_DIRS.some(d => (p + '/').includes(d))
}

// ---------------------------------------------------------------- shell

export type Word = { s: string; dyn: boolean }
export type SimpleCommand = { program: string; args: Word[]; redirects: Word[]; via: string[] }

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'ash', 'csh', 'tcsh'])
/** Wrappers that run the rest of the line as the command. Their own flags are dropped. */
const WRAPPERS = new Set(['sudo', 'doas', 'env', 'nohup', 'time', 'command', 'exec', 'nice', 'xargs', 'builtin', 'timeout'])
const KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{', '}', 'fi', 'done'])
const OPAQUE = new Set(['eval', 'source', '.'])
/** Wrapper flags that take a value (the next word, or attached as -n10 / --user=bob). */
const WRAPPER_VALUED: Record<string, string[]> = {
  sudo: ['-u', '-g', '-h', '-p', '-C', '-D', '-r', '-t', '-U', '-T', '--user', '--group', '--host', '--prompt', '--close-from', '--chdir', '--role', '--type', '--other-user', '--command-timeout'],
  doas: ['-u', '-C'],
  env: ['-u', '-C', '--unset', '--chdir'],
  nice: ['-n', '--adjustment'],
  timeout: ['-s', '-k', '--signal', '--kill-after'],
  xargs: ['-I', '-L', '-n', '-P', '-s', '-d', '-E', '-a', '--max-lines', '--max-args', '--max-procs', '--max-chars', '--delimiter', '--eof', '--arg-file'],
  exec: ['-a'],
}
/** Wrapper flags that take no value. Any other flag makes the command unreadable. env -S re-splits a string, so it is not here. */
const WRAPPER_BOOL: Record<string, string[]> = {
  sudo: ['-n', '-E', '-H', '-P', '-S', '-b', '-k', '-A', '-B', '-i', '-s', '--non-interactive', '--preserve-env', '--set-home', '--stdin', '--background', '--reset-timestamp', '--askpass', '--bell', '--login', '--shell'],
  doas: ['-n', '-s', '-L'],
  env: ['-i', '-0', '-v', '-', '--ignore-environment', '--null', '--debug'],
  time: ['-p'],
  command: ['-p', '-v', '-V'],
  exec: ['-c', '-l'],
  timeout: ['-v', '--preserve-status', '--foreground', '--verbose'],
  xargs: ['-0', '-r', '-t', '-p', '-x', '-i', '--null', '--no-run-if-empty', '--verbose', '--interactive', '--exit'],
}

/** Words a wrapper's own options take up at the start of w, or undefined when an option is not known. */
function wrapperOptions(prog: string, w: Word[]): number | undefined {
  const valued = WRAPPER_VALUED[prog] ?? [], bool = WRAPPER_BOOL[prog] ?? []
  let i = 0
  for (let word = w[i]; word; word = w[i]) {
    const f = word.s
    if (f === '--') return i + 1
    if (prog === 'env' && ASSIGN.test(f)) { i++; continue }
    if (!f.startsWith('-') || word.dyn) return i
    if (valued.includes(f)) { i += 2; continue }
    if (bool.includes(f)) { i++; continue }
    if (f.startsWith('--') && f.includes('=') && valued.includes(f.slice(0, f.indexOf('=')))) { i++; continue }
    if (!f.startsWith('--') && f.length > 2) {
      if (valued.includes(f.slice(0, 2))) { i++; continue }
      if ([...f.slice(1)].every(ch => bool.includes('-' + ch))) { i++; continue }
    }
    return undefined
  }
  return i
}
const ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/

type Tok = { w: Word } | { op: string }

function tokenize(text: string): Tok[] | undefined {
  const toks: Tok[] = []
  let cur = '', dyn = false, open = false
  const end = () => { if (open) toks.push({ w: { s: cur, dyn } }); cur = ''; dyn = false; open = false }
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i)
    if (ch === ' ' || ch === '\t') { end(); continue }
    if (ch === '\n') { end(); toks.push({ op: ';' }); continue }
    if (ch === '#' && !open) { while (i < text.length && text[i] !== '\n') i++; i--; continue }
    if (ch === '\\') {
      if (text[i + 1] === '\n') { i++; continue }
      if (i + 1 >= text.length) return undefined
      cur += text[++i]; open = true; continue
    }
    if (ch === "'") {
      const j = text.indexOf("'", i + 1)
      if (j < 0) return undefined
      cur += text.slice(i + 1, j); open = true; i = j; continue
    }
    if (ch === '"') {
      open = true
      let j = i + 1
      for (; j < text.length && text[j] !== '"'; j++) {
        const c = text[j]
        if (c === '`') return undefined
        if (c === '$') { if (text[j + 1] === '(') return undefined; dyn = true; cur += c; continue }
        if (c === '\\' && j + 1 < text.length && '"\\$`\n'.includes(text.charAt(j + 1))) { j++; if (text[j] !== '\n') cur += text[j]; continue }
        cur += c
      }
      if (j >= text.length) return undefined
      i = j; continue
    }
    if (ch === '`') return undefined
    if (ch === '$') { if (text[i + 1] === '(') return undefined; dyn = true; cur += ch; open = true; continue }
    if (';&|()'.includes(ch)) {
      const two = text.slice(i, i + 2), three = text.slice(i, i + 3)
      end()
      if (three === '&>>') { toks.push({ op: '>>' }); i += 2; continue }
      if (two === '&>') { toks.push({ op: '>' }); i++; continue }
      if (['&&', '||', '|&', ';;'].includes(two)) { toks.push({ op: ';' }); i++; continue }
      toks.push({ op: ';' }); continue
    }
    if (ch === '<' || ch === '>') {
      if (open && !/^\d+$/.test(cur)) end()
      cur = ''; dyn = false; open = false
      const two = text.slice(i, i + 2)
      if (two === '<<' && text[i + 2] !== '<') return undefined // here-document: body is not a word list
      if (text[i + 1] === '(') return undefined // process substitution
      let op = ch
      while ('<>&|'.includes(text[i + 1] ?? '') && text[i + 1] !== undefined) {
        if ((text[i + 1] === '&' || text[i + 1] === '|') && op.length > 1) break
        op += text[++i]
      }
      toks.push({ op: op.startsWith('<') ? '<' : '>' })
      continue
    }
    cur += ch; open = true
  }
  end()
  return toks
}

function stripWrappers(words: Word[], via: string[]): Word[] | undefined {
  let w = words
  for (;;) {
    let head = w[0]
    while (head && (ASSIGN.test(head.s) || KEYWORDS.has(head.s))) { w = w.slice(1); head = w[0] }
    if (!head) return w
    if (head.dyn) return undefined
    const prog = basename(head.s)
    if (!WRAPPERS.has(prog)) return w
    via.push(prog)
    w = w.slice(1)
    const n = wrapperOptions(prog, w)
    if (n === undefined) return undefined
    w = w.slice(n)
    if (prog === 'timeout' && w.length) w = w.slice(1) // the duration
  }
}

/**
 * Split a shell command into simple commands. Undefined when any part cannot be
 * read as plain words: command substitution, backticks, here-documents,
 * process substitution, unbalanced quotes, eval/source, a dynamic program
 * name, or a nested shell given -c.
 */
export function splitCommand(text: string): SimpleCommand[] | undefined {
  const toks = tokenize(text)
  if (!toks) return undefined
  const out: SimpleCommand[] = []
  let words: Word[] = [], redirects: Word[] = []
  const flush = (): boolean => {
    const via: string[] = []
    const w = stripWrappers(words, via)
    const r = redirects
    words = []; redirects = []
    if (w === undefined) return false
    const first = w[0]
    if (!first) return true
    const program = basename(first.s)
    if (OPAQUE.has(program)) return false
    const args = w.slice(1)
    if (SHELLS.has(program) && args.some(a => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(a.s))) return false
    out.push({ program, args, redirects: r, via })
    return true
  }
  for (let i = 0, t = toks[0]; t; t = toks[++i]) {
    if ('w' in t) { words.push(t.w); continue }
    if (t.op === '<' || t.op === '>' || t.op === '>>') {
      const next = toks[i + 1]
      if (!next || !('w' in next)) return undefined
      redirects.push(next.w); i++; continue
    }
    if (!flush()) return undefined
  }
  return flush() ? out : undefined
}

// ---------------------------------------------------------------- integrity (V17)

/** Web and search tools seen in real sessions: pi-web-access and friends, Claude Code WebFetch/WebSearch. */
const WEB_TOOLS = new Set(['fetch_content', 'web_search', 'get_search_content', 'code_search', 'WebFetch', 'WebSearch'])
/** Name parts that mean the web; search alone is not one (search_history is local). */
const WEB_NAME = /(^|_)(web|fetch|http|url|browse|crawl|scrape)(_|$)/
const MCP_NAME = /^mcp__/
/** gh subcommands that echo the person's own action, not someone else's text. */
const GH_OWN_ACTION = new Set(['create', 'merge', 'checkout', 'edit', 'close', 'comment', 'reopen', 'ready', 'delete'])
const LOCAL_URL = /localhost|127\.0\.0\.1|\[::1\]|\.local\b|\b192\.168\.|\b10\.\d+\.\d+\.\d+/
const PUBLIC_URL = /^(https?:\/\/)?[a-z0-9.-]+\.[a-z]{2,}(\/|:|$)/i
const HTTP_PROGRAMS = new Set(['curl', 'wget', 'http', 'https'])
const RUNNERS = new Set(['npx', 'pnpx', 'bunx', 'uvx', 'pipx'])

const kindOf = (tool: string) => tool === 'read' || tool === 'Read' ? 'read' : tool === 'bash' || tool === 'Bash' ? 'bash' : undefined
const webTool = (tool: string) => WEB_TOOLS.has(tool) || WEB_NAME.test(tool)

type Source = { why: string; web: boolean }

function source(tool: string, input: Record<string, unknown>, cwd: string, env: Env, cfg: ProvenanceConfig): Source | NotObservable | undefined {
  if (cfg.trustedTools?.includes(tool)) return undefined
  if (cfg.untrustedTools?.includes(tool) || webTool(tool) || MCP_NAME.test(tool)) return { why: tool, web: webTool(tool) && !MCP_NAME.test(tool) }
  const kind = kindOf(tool)
  if (kind === 'read') {
    const raw = toolPath(input)
    const p = raw === undefined ? undefined : resolveToolPath(raw, cwd, env.home)
    return p !== undefined && within(p, env.home + '/Downloads') ? { why: 'read ' + raw, web: false } : undefined
  }
  if (kind !== 'bash' || typeof input.command !== 'string') return undefined
  const cmds = splitCommand(input.command)
  if (!cmds) return notObservable('command not parsed')
  let unseen = false
  for (const c of cmds) {
    const pos = c.args.filter(a => !a.s.startsWith('-'))
    if (HTTP_PROGRAMS.has(c.program)) {
      const url = pos.find(a => !a.dyn && PUBLIC_URL.test(a.s) && !LOCAL_URL.test(a.s))
      if (url) return { why: (c.program + ' ' + url.s).slice(0, 80), web: true }
      if (pos.some(a => a.dyn) || c.via.includes('xargs')) unseen = true
      continue
    }
    if (c.program === 'gh') {
      const s = pos.map(a => a.s)
      if (s[0] === 'auth' || GH_OWN_ACTION.has(s[1] ?? '')) continue
      const i = c.args.findIndex(a => a.s === '--repo' || a.s === '-R')
      const repo = i >= 0 ? c.args[i + 1] : undefined
      if (repo?.dyn) { unseen = true; continue }
      const owner = repo ? repo.s.split('/')[0] : cfg.originOwner
      if (owner && cfg.ownOwners?.includes(owner)) { if (c.via.includes('xargs')) unseen = true; continue }
      return { why: ('gh ' + s.slice(0, 3).join(' ')).slice(0, 80), web: false }
    }
    if (RUNNERS.has(c.program)) return { why: (c.program + ' ' + (pos[0]?.s ?? '')).trim(), web: false }
  }
  return unseen ? notObservable('command target not visible') : undefined
}

/** pi-guard untrustedSource: where a tool result's text came from when a third party may have written it. */
export function untrustedSource(tool: string, input: Record<string, unknown>, cwd: string, env: Env, cfg: ProvenanceConfig): string | NotObservable | undefined {
  const s = source(tool, input, cwd, env, cfg)
  return s && 'why' in s ? s.why : s
}

// ---------------------------------------------------------------- label

/**
 * Paths a bash command names: operands, --opt=value values and redirect
 * targets, resolved against cwd. A word with a variable in it is kept as its
 * literal text under /, so basename and folder patterns still match
 * ($HOME/.ssh/id_rsa).
 */
function bashPaths(cmds: SimpleCommand[], cwd: string, home: string): string[] {
  const out: string[] = []
  for (const c of cmds) {
    for (const w of [...c.args, ...c.redirects]) {
      const s = w.s.startsWith('-') ? (w.s.includes('=') ? w.s.slice(w.s.indexOf('=') + 1) : '') : w.s
      if (!s) continue
      const p = w.dyn ? normalize('/' + s) : resolveIn(cwd, s, home)
      if (p) out.push(p)
    }
  }
  return out
}

/**
 * I.core label(): the label of a tool result at the hand-off where it enters.
 * Origin: web for web tools and curl/wget to a public URL; repo or local for a
 * file read (against env.root); tool:<name> otherwise. Integrity per
 * untrustedSource. Conf: secret when the call reads a secret path (any tool's
 * path input, bash operands and redirects), public for web, private otherwise. A command the splitter cannot
 * read gives not observable integrity and conf.
 */
export function label(tool: string, input: Record<string, unknown>, cwd: string, env: Env, cfg: ProvenanceConfig = {}): Label {
  const src = source(tool, input, cwd, env, cfg)
  const integrity: Integrity = src === undefined ? 'trusted' : 'why' in src ? 'untrusted' : src
  const kind = kindOf(tool)
  let origin: Origin = `tool:${tool}`
  let secret = false
  let conf: Conf | undefined
  if (kind !== 'bash') {
    // Any tool's path input is what it reads (pi-guard observationOf): Read, Grep, Glob, pi grep/find/ls.
    const raw = toolPath(input)
    const p = raw === undefined ? undefined : resolveToolPath(raw, cwd, env.home)
    if (p !== undefined) {
      if (kind === 'read') origin = within(p, env.root) ? 'repo' : 'local'
      secret = isSecretPath(p, env)
    }
  } else if (typeof input.command === 'string') {
    const cmds = splitCommand(input.command)
    if (!cmds) conf = notObservable('command not parsed')
    else secret = bashPaths(cmds, cwd, env.home).some(p => isSecretPath(p, env))
  }
  if (src && 'why' in src && src.web) origin = 'web'
  else if (src === undefined && webTool(tool) && !MCP_NAME.test(tool)) origin = 'web'
  if (!conf) conf = secret ? 'secret' : origin === 'web' ? 'public' : 'private'
  return { origin, integrity, conf }
}

/** Labels for content whose origin the adapter knows without a tool call (V17). */
export function originLabel(origin: 'person' | 'model' | 'harness' | 'repo' | 'local' | 'web' | 'subagent'): Label {
  if (origin === 'web') return { origin, integrity: 'untrusted', conf: 'public' }
  if (origin === 'subagent') return { origin, integrity: notObservable('subagent result'), conf: 'private' }
  return { origin, integrity: 'trusted', conf: 'private' }
}

// ---------------------------------------------------------------- egress

/** Ported from pi-guard effects.ts netByTable, with ssh, scp and rsync counted: for egress the host does not matter. */
const NET_PROGRAMS = new Set(['curl', 'wget', 'nc', 'ncat', 'netcat', 'ssh', 'scp', 'sftp', 'ftp', 'telnet', 'socat', 'http', 'https', 'aria2c', 'rsync', 'ping', 'dig', 'nslookup', 'mosh', 'gh'])
const GIT_NET = new Set(['push', 'fetch', 'pull', 'clone', 'ls-remote', 'submodule', 'remote'])
const GIT_VALUED = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace'])
const PKG_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun', 'pip', 'pip3', 'uv', 'cargo', 'gem', 'go', 'composer', 'poetry', 'brew', 'apt', 'apt-get', 'pacman', 'dnf'])
const PKG_NET_SUB = new Set(['install', 'i', 'add', 'update', 'upgrade', 'up', 'ci', 'get', 'fetch', 'sync', 'dlx', 'x', 'create', 'init', 'publish', 'push', 'release', 'upload'])

function subcommand(c: SimpleCommand): string {
  for (let i = 0; i < c.args.length; i++) {
    const a = c.args[i]!.s
    if (c.program === 'git' && GIT_VALUED.has(a)) { i++; continue }
    if (!a.startsWith('-')) return a
  }
  return ''
}

/**
 * V26 egress: the action sends data off the machine. Web tools and MCP tools
 * send their input to a third party; a bash command does when any simple
 * command in it is a network program, a git network subcommand, a package
 * install or publish, or a runner. false is not egress; a
 * command the splitter cannot read is not observable (C10).
 */
export function egress(tool: string, input: Record<string, unknown>): boolean | NotObservable {
  if (webTool(tool) || MCP_NAME.test(tool)) return true
  if (kindOf(tool) !== 'bash') return false
  if (typeof input.command !== 'string') return notObservable('command not visible')
  const cmds = splitCommand(input.command)
  if (!cmds) return notObservable('command not parsed')
  return cmds.some(c => {
    const sub = subcommand(c)
    return NET_PROGRAMS.has(c.program) || RUNNERS.has(c.program) ||
      (c.program === 'git' && GIT_NET.has(sub)) || (PKG_MANAGERS.has(c.program) && PKG_NET_SUB.has(sub))
  })
}
