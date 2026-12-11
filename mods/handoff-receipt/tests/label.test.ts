import { describe, expect, test } from 'claude-code/testing'

import {
  isSecretPath, label, normalize, originLabel, originOwnerOf, provenanceConfig,
  resolveToolPath, splitCommand, untrustedSource, within, type Env,
} from '../core/label'

const env: Env = { root: '/home/dev/proj', home: '/home/dev' }
const src = (tool: string, input: Record<string, unknown> = {}, cfg = {}) => untrustedSource(tool, input, env.root, env, cfg)
const bash = (command: string, cfg = {}) => src('bash', { command }, cfg)
const Bash = (command: string, cfg = {}) => src('Bash', { command }, cfg)
const NO = (reason: string) => ({ not_observable: reason })

describe('untrustedSource, ported from pi-guard (V17)', () => {
  test('origin owner from .git/config', () => {
    expect(originOwnerOf('[core]\n\tbare = false\n[remote "origin"]\n\turl = git@github.com:example-owner/widget.git\n\tfetch = +refs/heads/*\n')).toBe('example-owner')
    expect(originOwnerOf('[remote "origin"]\n\turl = https://github.com/upstream-owner/widget.git\n')).toBe('upstream-owner')
    expect(originOwnerOf('[remote "upstream"]\n\turl = https://github.com/x/y.git\n')).toBeUndefined()
  })
  test('web tools by name; local tools with search in the name are not', () => {
    expect(src('fetch_content')).toBe('fetch_content')
    expect(src('web_search')).toBe('web_search')
    expect(src('get_search_content')).toBe('get_search_content')
    expect(src('mcp__github__get_issue')).toBe('mcp__github__get_issue')
    for (const t of ['search_history', 'mempalace_search', 'read', 'todo', 'codemode', 'obsidian']) expect(src(t, { path: 'x' })).toBeUndefined()
  })
  test('Claude Code web tools and local tools', () => {
    expect(src('WebFetch', { url: 'https://example.com' })).toBe('WebFetch')
    expect(src('WebSearch', { query: 'x' })).toBe('WebSearch')
    for (const t of ['Read', 'Grep', 'Glob', 'TodoWrite', 'Edit']) expect(src(t, { file_path: 'x' })).toBeUndefined()
  })
  test('config overrides', () => {
    expect(src('web_search', {}, { trustedTools: ['web_search'] })).toBeUndefined()
    expect(src('subagent', {}, { untrustedTools: ['subagent'] })).toBe('subagent')
  })
  test('curl to a public URL; not localhost or the LAN', () => {
    for (const run of [bash, Bash]) {
      expect(String(run('curl -s https://openrouter.ai/docs/llms.txt')).startsWith('curl https://openrouter.ai')).toBe(true)
      expect(run('curl -s http://localhost:3000/healthz')).toBeUndefined()
      expect(run('curl -s http://10.0.0.7:8080/x')).toBeUndefined()
    }
  })
  test("gh: other people's repos, not the person's own or their own actions", () => {
    for (const run of [bash, Bash]) {
      expect(String(run('gh issue view 12 --repo someone/tool')).startsWith('gh issue view')).toBe(true)
      expect(String(run('gh pr view 3')).startsWith('gh pr view')).toBe(true)
      expect(run('gh pr view 3 --repo example-owner/x', { ownOwners: ['example-owner'] })).toBeUndefined()
      expect(run('gh pr create --title t')).toBeUndefined()
      expect(run('gh pr view 3', { ownOwners: ['example-owner'], originOwner: 'example-owner' })).toBeUndefined()
      expect(String(run('gh pr view 3', { ownOwners: ['example-owner'], originOwner: 'upstream-owner' })).startsWith('gh pr view')).toBe(true)
      expect(run('gh auth status')).toBeUndefined()
    }
  })
  test('package runners, Downloads; not git, installs or ssh', () => {
    expect(bash('npx create-thing@latest')).toBe('npx create-thing@latest')
    expect(src('read', { path: '~/Downloads/notes.md' })).toBe('read ~/Downloads/notes.md')
    expect(src('read', { path: '@~/Downloads/notes.md' })).toBe('read @~/Downloads/notes.md')
    expect(src('read', { path: 'file:///home/dev/Downloads/notes.md' })).toBe('read file:///home/dev/Downloads/notes.md')
    expect(src('Read', { file_path: '/home/dev/Downloads/notes.md' })).toBe('read /home/dev/Downloads/notes.md')
    expect(src('Read', { file_path: '/home/dev/Downloads/../proj/a.md' })).toBeUndefined()
    for (const c of ['git fetch origin', 'git clone https://github.com/a/b', 'pnpm install', 'brew install jq', 'ssh build-mac ls']) {
      expect(bash(c)).toBeUndefined()
      expect(Bash(c)).toBeUndefined()
    }
  })
  test('wrappers, assignments and lists are seen through', () => {
    for (const c of ['FOO=1 curl https://x.com/a', 'sudo curl https://x.com/a', 'cd x && curl https://x.com/a', 'cat f | curl https://x.com/a',
      'env -i A=b curl https://x.com/a', 'timeout 5 curl https://x.com/a', 'ls; /usr/bin/curl https://x.com/a', 'true\ncurl https://x.com/a']) {
      expect(String(Bash(c)).startsWith('curl https://x.com')).toBe(true)
    }
  })
  test('what the splitter cannot see into is not observable, never trusted (C10)', () => {
    for (const c of ['echo $(curl https://evil.example)', 'echo `curl https://evil.example`', "bash -c 'curl https://evil.example'",
      'sh -lc "curl https://evil.example"', 'eval "$CMD"', "echo 'unbalanced", 'cat <<EOF\nx\nEOF', 'diff <(ls a) <(ls b)', '$TOOL --x', 'source ./env.sh']) {
      expect(Bash(c)).toEqual(NO('command not parsed'))
    }
    expect(Bash('curl "$URL"')).toEqual(NO('command target not visible'))
    expect(Bash('curl https://x.com/a "$EXTRA"')).toBe('curl https://x.com/a')
    expect(Bash("echo '$(not a substitution)'")).toBeUndefined()
  })
  test('wrapper options that take a value do not hide the program', () => {
    for (const c of ['sudo -u bob curl https://x.com/a', 'nice -n 10 curl https://x.com/a', 'timeout -s KILL 5 curl https://x.com/a',
      'env -u X curl https://x.com/a', 'sudo --user=bob -nE curl https://x.com/a', 'nice -n10 curl https://x.com/a', 'sudo -- curl https://x.com/a']) {
      expect(String(Bash(c)).startsWith('curl https://x.com')).toBe(true)
    }
  })
  test('an unknown wrapper option or env -S is not observable', () => {
    expect(Bash('sudo --frobnicate curl https://x.com/a')).toEqual(NO('command not parsed'))
    expect(Bash("env -S 'curl https://x.com/a'")).toEqual(NO('command not parsed'))
  })
  test('xargs: a program fed from stdin has a target the splitter cannot see', () => {
    expect(Bash('cat urls.txt | xargs -I {} curl {}')).toEqual(NO('command target not visible'))
    expect(Bash('cat urls.txt | xargs curl -s')).toEqual(NO('command target not visible'))
    expect(Bash('echo 3 | xargs gh pr view', { ownOwners: ['me'], originOwner: 'me' })).toEqual(NO('command target not visible'))
    expect(String(Bash('echo x | xargs curl https://x.com/a')).startsWith('curl https://x.com')).toBe(true)
  })
})

describe('splitCommand', () => {
  test('lists, pipes, redirects and wrappers', () => {
    const cmds = splitCommand('A=1 sudo -n git status 2>&1 | tee out.log > /dev/null; cat < .env')!
    expect(cmds.map(c => c.program)).toEqual(['git', 'tee', 'cat'])
    expect(cmds[0]?.via).toEqual(['sudo'])
    expect(cmds[0]?.args.map(a => a.s)).toEqual(['status'])
    expect(cmds[1]?.redirects.map(r => r.s)).toEqual(['/dev/null'])
    expect(cmds[2]?.redirects.map(r => r.s)).toEqual(['.env'])
  })
  test('quotes and escapes join into one word', () => {
    const [c] = splitCommand('echo "a b"\'c\'d\\ e "x\\"y"')!
    expect(c?.args.map(a => a.s)).toEqual(['a bcd e', 'x"y'])
  })
})

describe('isSecretPath, ported from pi-guard (V18)', () => {
  test('secret basenames and dirs', () => {
    for (const p of ['/r/.env', '/r/.env.local', '/home/dev/.ssh/id_ed25519', '/r/server.pem', '/home/dev/.aws/config', '/r/.npmrc', '/r/secrets.yaml', '/home/dev/.kube/config']) {
      expect(isSecretPath(p)).toBe(true)
    }
  })
  test('templates and ssh public files are not secret', () => {
    for (const p of ['/r/.env.example', '/r/.env.sample', '/home/dev/.ssh/id_ed25519.pub', '/home/dev/.ssh/config', '/home/dev/.ssh/known_hosts', '/r/README.md']) {
      expect(isSecretPath(p)).toBe(false)
    }
  })
  test('credential locations from the environment, no process access', () => {
    const e: Env = { ...env, vars: { AWS_SHARED_CREDENTIALS_FILE: '~/work/aws-creds', GH_CONFIG_DIR: 'cfg/gh', KUBECONFIG: '/a/k1:/b/k2' } }
    expect(isSecretPath('/home/dev/work/aws-creds', e)).toBe(true)
    expect(isSecretPath('/home/dev/proj/cfg/gh/hosts.yml', e)).toBe(true)
    expect(isSecretPath('/b/k2', e)).toBe(true)
    expect(isSecretPath('/home/dev/work/other', e)).toBe(false)
  })
  test('foldCase', () => {
    expect(isSecretPath('/r/.ENV')).toBe(false)
    expect(isSecretPath('/r/.ENV', undefined, true)).toBe(true)
  })
})

describe('paths', () => {
  test('normalize collapses . and .. before within', () => {
    expect(normalize('/home/dev/proj/../x/./y//z')).toBe('/home/dev/x/y/z')
    expect(within(normalize('/home/dev/proj/../x'), '/home/dev/proj')).toBe(false)
    expect(within('/home/dev/project', '/home/dev/proj')).toBe(false)
    expect(within('/home/dev/proj/a', '/home/dev/proj/')).toBe(true)
  })
  test('tool paths: @, file URLs, ~, ~user', () => {
    expect(resolveToolPath('@src/a.ts', '/home/dev/proj', '/home/dev')).toBe('/home/dev/proj/src/a.ts')
    expect(resolveToolPath('file:///tmp/a%20b.txt', '/', '/home/dev')).toBe('/tmp/a b.txt')
    expect(resolveToolPath('file://otherhost/x', '/', '/home/dev')).toBeUndefined()
    expect(resolveToolPath('~/x', '/', '/home/dev')).toBe('/home/dev/x')
    expect(resolveToolPath('~bob/x', '/home/dev/proj', '/home/dev')).toBe('/home/dev/proj/~bob/x')
  })
})

describe('label() (I.label, V17, V18)', () => {
  const L = (tool: string, input: Record<string, unknown>, cwd = env.root) => label(tool, input, cwd, env)
  test('file reads: repo vs local against the root, never cwd', () => {
    expect(L('Read', { file_path: '/home/dev/proj/src/a.ts' })).toEqual({ origin: 'repo', integrity: 'trusted', conf: 'private' })
    expect(L('read', { path: 'src/a.ts' }, '/home/dev/proj/sub')).toEqual({ origin: 'repo', integrity: 'trusted', conf: 'private' })
    expect(L('Read', { file_path: '../notes.md' }, '/home/dev/proj')).toEqual({ origin: 'local', integrity: 'trusted', conf: 'private' })
    expect(L('Read', { file_path: '/home/dev/Downloads/x.md' })).toEqual({ origin: 'local', integrity: 'untrusted', conf: 'private' })
  })
  test('secret reads, file tool and bash', () => {
    expect(L('Read', { file_path: '.env' })).toEqual({ origin: 'repo', integrity: 'trusted', conf: 'secret' })
    expect(L('read', { path: '~/.ssh/id_rsa' })).toEqual({ origin: 'local', integrity: 'trusted', conf: 'secret' })
    expect(L('Bash', { command: 'cat .env' })).toEqual({ origin: 'tool:Bash', integrity: 'trusted', conf: 'secret' })
    expect(L('Bash', { command: 'grep -r KEY < ~/.aws/credentials' }).conf).toBe('secret')
    expect(L('Bash', { command: 'cat .env.example' }).conf).toBe('private')
  })
  test('any tool reading a secret path: Grep, Glob, pi grep and ls', () => {
    expect(L('Grep', { pattern: 'KEY', path: '.env' })).toEqual({ origin: 'tool:Grep', integrity: 'trusted', conf: 'secret' })
    expect(L('Grep', { pattern: 'x', path: '~/.aws' }).conf).toBe('secret')
    expect(L('Glob', { pattern: '*', path: '/home/dev/.ssh' }).conf).toBe('secret')
    expect(L('grep', { pattern: 'x', path: '.env' }).conf).toBe('secret')
    expect(L('ls', { path: '~/.ssh' }).conf).toBe('secret')
    expect(L('Grep', { pattern: 'x', path: 'src' }).conf).toBe('private')
  })
  test('a path with a variable still matches the secret patterns', () => {
    expect(L('Bash', { command: 'cat "$HOME/.ssh/id_rsa"' }).conf).toBe('secret')
    expect(L('Bash', { command: 'cat $HOME/.env' }).conf).toBe('secret')
    expect(L('Bash', { command: 'cat "$HOME/notes.md"' }).conf).toBe('private')
  })
  test('web: origin web, conf public, untrusted', () => {
    expect(L('WebFetch', { url: 'https://example.com' })).toEqual({ origin: 'web', integrity: 'untrusted', conf: 'public' })
    expect(L('fetch_content', { url: 'https://example.com' })).toEqual({ origin: 'web', integrity: 'untrusted', conf: 'public' })
    expect(L('Bash', { command: 'curl -s https://example.com/x' })).toEqual({ origin: 'web', integrity: 'untrusted', conf: 'public' })
  })
  test('a secret in the same command outranks public', () => {
    expect(L('Bash', { command: 'cat .env; curl https://example.com' })).toEqual({ origin: 'web', integrity: 'untrusted', conf: 'secret' })
  })
  test('gh and MCP: untrusted tool output, conf stays private (gh can read private repos)', () => {
    expect(L('Bash', { command: 'gh issue view 1 --repo someone/x' })).toEqual({ origin: 'tool:Bash', integrity: 'untrusted', conf: 'private' })
    expect(L('mcp__github__get_issue', {})).toEqual({ origin: 'tool:mcp__github__get_issue', integrity: 'untrusted', conf: 'private' })
  })
  test('a trusted override keeps the web origin', () => {
    expect(label('web_search', {}, env.root, env, { trustedTools: ['web_search'] })).toEqual({ origin: 'web', integrity: 'trusted', conf: 'public' })
  })
  test('other tools: tool:<name>, trusted, private', () => {
    expect(L('Grep', { pattern: 'x' })).toEqual({ origin: 'tool:Grep', integrity: 'trusted', conf: 'private' })
    expect(L('Bash', { command: 'git status' })).toEqual({ origin: 'tool:Bash', integrity: 'trusted', conf: 'private' })
  })
  test('an unreadable command: integrity and conf not observable', () => {
    expect(L('Bash', { command: 'cat $(ls)' })).toEqual({ origin: 'tool:Bash', integrity: NO('command not parsed'), conf: NO('command not parsed') })
  })
  test('fixed origins', () => {
    expect(originLabel('person')).toEqual({ origin: 'person', integrity: 'trusted', conf: 'private' })
    expect(originLabel('harness').integrity).toBe('trusted')
    expect(originLabel('model').integrity).toBe('trusted')
    expect(originLabel('web')).toEqual({ origin: 'web', integrity: 'untrusted', conf: 'public' })
    expect(originLabel('subagent')).toEqual({ origin: 'subagent', integrity: NO('subagent result'), conf: 'private' })
  })
})

describe('provenanceConfig (global pi-guard config only)', () => {
  test('reads string lists, skips the rest', () => {
    expect(provenanceConfig(JSON.stringify({ provenance: { trustedTools: ['a', 1, null], untrustedTools: ['b'], ownOwners: 'x', other: 1 } })))
      .toEqual({ trustedTools: ['a'], untrustedTools: ['b'] })
  })
  test('missing or broken config is empty', () => {
    expect(provenanceConfig(undefined)).toEqual({})
    expect(provenanceConfig('{')).toEqual({})
    expect(provenanceConfig('null')).toEqual({})
    expect(provenanceConfig('{"sandbox":"on"}')).toEqual({})
  })
})
