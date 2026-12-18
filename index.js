/**
 * Host half of the IDEA shell bundle.
 *
 * The layout itself is a pure browser-side composition, but the center pane is
 * an editor, and DSH's generated workspace-files Remote is read-only (changes /
 * list / read / readBytes / search / stat). Saving therefore needs one Host
 * route of its own:
 *
 *   POST /idea-shell/api/write   { root, path, content } -> { ok: true, value: { bytes } }
 *   POST /idea-shell/api/delete  { root, path } -> { ok: true, value: { deleted: true, path } }
 *
 * The preview tab also offers "open in file manager", which needs the desktop
 * process rather than the browser sandbox:
 *
 *   GET  /idea-shell/api/reveal?root=...&path=... -> { ok: true, value: { revealed: true } }
 *   POST /idea-shell/api/reveal  { root, path }   -> { ok: true, value: { revealed: true } }
 *
 * The version-control tab also needs the real repository state, which lives
 * outside the workspace Remote:
 *
 *   GET /idea-shell/api/git?root=<workspace> -> { ok: true, value: GitSnapshot }
 *   GET /idea-shell/api/gitlog?root=<workspace> -> { ok: true, value: GitHistory }
 *   POST /idea-shell/api/gitrollback { root, path }
 *     -> { ok: true, value: { rolledBack: true, affected: [{ path, exists }] } }
 *
 * Task segments are stored per session and can be injected back into the
 * Agent as durable context. The browser only reads them and can finish or
 * resume one; creation and updates belong to the Agent tool:
 *
 *   GET  /idea-shell/api/tasks?sessionId=<id>
 *   POST /idea-shell/api/tasks/complete|continue
 *
 * Project memory is a plain Markdown file in the workspace
 * (`.dsh/idea-shell/memory.md`); legacy entries in the task store are only a
 * fallback until the file exists.
 *
 * Clicking a changed file opens the diff for it, which is a third route:
 *
 *   GET /idea-shell/api/diff?root=<workspace>&path=<workspace file>
 *     -> { ok: true, value: FileDiff }
 *
 * The Host also enforces the speed-first reasoning standard: every live Agent
 * is locked to reasoning effort `low` without changing its provider/model.
 * This behavior is implemented in this package so it travels with the plugin.
 *
 * FileDiff is the parsed unified diff (hunks with old/new line numbers, so the
 * client can send the caret to the changed line) plus the porcelain state, an
 * untracked flag and a binary flag.

 * Both routes are fenced like every other plugin route (the Host's connection
 * admission, falling back to a same-origin check) and confine every operation
 * to the workspace root the page names.
 */
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { promises as fsp } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep, dirname, basename } from 'node:path'
import { installSpeedFirstPolicy } from './speed-policy.js'
import { installNativeReasoningRoute } from './native-reasoning.js'

const PREFIX = '/idea-shell/api'
/** Diagnostic trail for the Explorer launch; safe to delete. */
const REVEAL_LOG = join(process.env.USERPROFILE || homedir(), '.dsh', 'idea-shell-reveal.log')

function revealLog(entry) {
  const line = JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n'
  fsp.appendFile(REVEAL_LOG, line).catch(() => {})
}
/** Upper bound for one save body: the editor never sends more than this. */
const MAX_BODY_BYTES = 12 * 1024 * 1024

function writeJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  })
  res.end(body)
}

function failure(res, status, code, message) {
  writeJson(res, status, { ok: false, error: { code, message } })
}

async function readBody(req) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > MAX_BODY_BYTES) throw new Error('body too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/** True when `target` is `root` itself or sits below it. */
function inside(root, target) {
  return target === root || target.startsWith(root.endsWith(sep) ? root : root + sep)
}

/** Run one git command in `root`; rejects with the process error (with stderr). */
function runGit(root, args) {
  return new Promise((resolvePromise, rejectPromise) => {
    execFile('git', ['-C', root, ...args], {
      cwd: root,
      timeout: 8000,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
      encoding: 'utf8',
    }, (error, stdout, stderr) => {
      if (error) {
        error.stderr = typeof stderr === 'string' ? stderr : ''
        rejectPromise(error)
        return
      }
      resolvePromise(stdout)
    })
  })
}

/**
 * Ask the desktop file manager to select one path.
 *
 * `explorer.exe` exits 1 even on success, so only a missing executable is a
 * hard failure on Windows. macOS and Linux are best-effort fallbacks for a
 * non-Windows Host; the UI only exposes this action on the desktop shell.
 * @param target - absolute file or directory path inside the workspace.
 */
async function revealInFileManager(target) {
  const windows = process.platform === 'win32'
  if (windows) {
    // Do NOT launch explorer.exe directly. On a desktop with an existing
    // shell, that child often exits 1 without creating a window. Drive the
    // shell's own COM automation instead: Explore(folder) opens the folder,
    // then InvokeVerb('select') highlights the requested file.
    const info = await fsp.stat(target)
    const folder = info.isDirectory() ? target : dirname(target)
    const leaf = info.isDirectory() ? '' : basename(target)
    const quote = (value) => `'${value.replace(/'/g, "''")}'`
    const systemRoot = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows'
    const powershell = join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const lines = [
      "$ErrorActionPreference = 'Stop'",
      'Add-Type -Namespace IdeaReveal -Name Native -MemberDefinition @\'',
      '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);',
      '[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);',
      '[DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint flags);',
      "'@",
      `$folder = ${quote(folder)}`,
      '$shell = New-Object -ComObject Shell.Application',
      "$uri = ([uri]$folder).AbsoluteUri.TrimEnd('/')",
      // Reuse an existing window for this folder. Explore() creates a new
      // window on every call, which is why repeated clicks looked like
      // "nothing happened": the windows were stacked behind DSH.
      '$window = $shell.Windows() | Where-Object { $_.LocationURL.TrimEnd(\'/\') -ieq $uri } | Select-Object -First 1',
      'if ($null -eq $window) {',
      '  $shell.Explore($folder)',
      '  Start-Sleep -Milliseconds 900',
      '  $window = $shell.Windows() | Where-Object { $_.LocationURL.TrimEnd(\'/\') -ieq $uri } | Select-Object -First 1',
      '}',
      'if ($null -ne $window) {',
      '  $hwnd = [IntPtr]$window.HWND',
      // The helper PowerShell runs with -WindowStyle Hidden. Windows applies
      // that SW_HIDE to the first ShowWindow call made in the process, so a
      // single ShowWindow(5) hides the Explorer window instead of showing it.
      // Issue it twice: the second call honors the requested command.
      '  [void][IdeaReveal.Native]::ShowWindow($hwnd, 9)',
      '  [void][IdeaReveal.Native]::ShowWindow($hwnd, 5)',
      '  [void][IdeaReveal.Native]::SetWindowPos($hwnd, [IntPtr]0, 0, 0, 0, 0, 0x43)',
      '  [void][IdeaReveal.Native]::SetForegroundWindow($hwnd)',
      '}',
    ]
    const script = lines.join('\n')
    const encoded = Buffer.from(script, 'utf16le').toString('base64')
    revealLog({ event: 'spawn', strategy: 'shell-com-explore', folder, leaf, target })
    await new Promise((resolvePromise, rejectPromise) => {
      execFile(powershell, [
        '-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden',
        '-EncodedCommand', encoded,
      ], { windowsHide: true, timeout: 15000 }, (error) => {
        revealLog({
          event: 'child-exit',
          code: error?.code ?? null,
          message: error?.message ?? null,
        })
        if (error) rejectPromise(error)
        else resolvePromise()
      })
    })
    return
  }

  const command = process.platform === 'darwin' ? 'open' : 'xdg-open'
  const args = process.platform === 'darwin' ? ['-R', target] : [dirname(target)]
  revealLog({ event: 'spawn', strategy: 'direct', command, args })
  await new Promise((resolvePromise, rejectPromise) => {
    execFile(command, args, { windowsHide: true }, (error) => {
      revealLog({
        event: 'child-exit',
        code: error?.code ?? null,
        message: error?.message ?? null,
      })
      if (error) rejectPromise(error)
      else resolvePromise()
    })
  })
}

/** Parse the `## branch...upstream [ahead N, behind M]` header of porcelain v1. */
function parseBranchHeader(header) {
  let text = String(header ?? '').trim()
  let ahead = 0
  let behind = 0
  const trailing = text.match(/\[([^\]]+)\]\s*$/)
  if (trailing) {
    text = text.slice(0, trailing.index).trim()
    const aheadMatch = trailing[1].match(/ahead\s+(\d+)/)
    const behindMatch = trailing[1].match(/behind\s+(\d+)/)
    if (aheadMatch) ahead = Number(aheadMatch[1])
    if (behindMatch) behind = Number(behindMatch[1])
  }
  let branch = text
  let upstream = null
  const dots = text.indexOf('...')
  if (dots > 0) {
    branch = text.slice(0, dots)
    upstream = text.slice(dots + 3)
  }
  return { branch, upstream, ahead, behind }
}

/**
 * Parse `git status --porcelain=v1 -z --branch` records. Rename/copy records
 * carry the original path as the following NUL-separated field.
 */
function parseGitStatus(output, rootPath, top) {
  const records = String(output ?? '').split('\0')
  const entries = []
  let header = ''
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index]
    if (record === '') continue
    if (record.startsWith('## ')) {
      header = record.slice(3)
      continue
    }
    if (record.length < 4) continue
    const x = record[0]
    const y = record[1]
    const repoPath = record.slice(3)
    let origPath = null
    if ('RC'.includes(x) || 'RC'.includes(y)) {
      origPath = records[index + 1] ?? null
      if (origPath !== null) index += 1
    }
    const absolute = join(top, repoPath)
    let rel = relative(rootPath, absolute)
    const outside = rel === '' || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)
    rel = outside ? repoPath : rel.split(sep).join('/')
    entries.push({
      x,
      y,
      path: repoPath.split(sep).join('/'),
      origPath: origPath === null ? null : origPath.split(sep).join('/'),
      rel,
      outside,
    })
  }
  return { ...parseBranchHeader(header), entries }
}

/** Read one snapshot for the version-control tab. */
async function gitSnapshot(rootPath) {
  const top = (await runGit(rootPath, ['rev-parse', '--show-toplevel'])).trim()
  const status = await runGit(rootPath, [
    'status', '--porcelain=v1', '-z', '--branch', '--untracked-files=all',
  ])
  return { isRepo: true, root: top, cwd: rootPath, ...parseGitStatus(status, rootPath, top) }
}

function rollbackFailure(code, message, status) {
  const error = new Error(message)
  error.code = code
  error.status = status
  return error
}

async function pathExists(target) {
  try {
    await fsp.lstat(target)
    return true
  } catch (cause) {
    if (cause && cause.code === 'ENOENT') return false
    throw cause
  }
}

async function indexedInGit(top, repoPath) {
  try {
    await runGit(top, ['ls-files', '--error-unmatch', '--', repoPath])
    return true
  } catch {
    return false
  }
}

async function existsInHead(top, repoPath) {
  try {
    await runGit(top, ['cat-file', '-e', 'HEAD:' + repoPath])
    return true
  } catch {
    return false
  }
}

/**
 * Discard one changed file in the repository and restore its committed state.
 *
 * Tracked paths are restored from HEAD, staged additions are removed from the
 * index and worktree, and untracked files are cleaned. Rename/copy records are
 * handled at the destination; a rename also restores its source. Directories
 * and submodules are intentionally rejected: a right-click on one file should
 * never recursively delete a directory.
 */
async function gitRollback(rootPath, repoPath) {
  const requested = String(repoPath ?? '')
  if (requested === '' || requested.includes('\0') || isAbsolute(requested)) {
    throw rollbackFailure('bad-request', 'a repository-relative path is required', 400)
  }
  const top = (await runGit(rootPath, ['rev-parse', '--show-toplevel'])).trim()
  const topAbs = resolve(top)
  const workspace = resolve(rootPath)
  const status = await runGit(topAbs, [
    'status', '--porcelain=v1', '-z', '--untracked-files=all',
  ])
  const snapshot = parseGitStatus(status, workspace, topAbs)
  const entry = snapshot.entries.find((item) => item.path === requested)
  if (!entry) {
    throw rollbackFailure('not-found', 'the file no longer has changes in Git status', 404)
  }
  const paths = [entry.path]
  if ((entry.x === 'R' || entry.y === 'R') && entry.origPath && entry.origPath !== entry.path) {
    paths.push(entry.origPath)
  }
  for (const repoFile of paths) {
    const target = resolve(topAbs, repoFile)
    if (!inside(topAbs, target) || target === topAbs) {
      throw rollbackFailure('outside-workspace', 'refusing to roll back a path outside the repository', 403)
    }
    if (!inside(workspace, target) || target === workspace) {
      throw rollbackFailure('outside-workspace', 'refusing to roll back a path outside the workspace', 403)
    }
    let info = null
    try {
      info = await fsp.lstat(target)
    } catch (cause) {
      if (!cause || cause.code !== 'ENOENT') throw cause
    }
    if (info && info.isDirectory()) {
      throw rollbackFailure('unsupported-path', 'directories and submodules cannot be rolled back here', 400)
    }
  }
  let hasHead = true
  try {
    await runGit(topAbs, ['rev-parse', '--verify', 'HEAD'])
  } catch {
    hasHead = false
  }

  if (entry.x === '?' && entry.y === '?') {
    await runGit(topAbs, ['clean', '-f', '--', entry.path])
  } else {
    for (const repoFile of paths) {
      if (hasHead && await existsInHead(topAbs, repoFile)) {
        await runGit(topAbs, ['checkout', '-q', 'HEAD', '--', repoFile])
        continue
      }
      if (await indexedInGit(topAbs, repoFile)) {
        await runGit(topAbs, ['rm', '--cached', '-q', '-f', '--', repoFile])
      }
      await runGit(topAbs, ['clean', '-f', '-x', '--', repoFile])
    }
  }

  const affected = []
  for (const repoFile of paths) {
    affected.push({
      path: repoFile,
      exists: await pathExists(join(topAbs, repoFile)),
    })
  }
  return { rolledBack: true, affected }
}

/* ── commit history ──────────────────────────────────────────────────── */

const LOG_LIMIT = 80
const LOG_FIELD = '\x1f'
const LOG_RECORD = '\x1e'

function parseGitLog(output) {
  return String(output ?? '')
    .split(LOG_RECORD)
    .map((record) => record.replace(/^[\r\n]+/, ''))
    .filter((record) => record !== '')
    .map((record) => {
      const [hash, shortHash, author, date, subject, refs] = record.split(LOG_FIELD)
      return {
        hash: hash ?? '',
        shortHash: shortHash ?? '',
        author: author ?? '',
        date: date ?? '',
        subject: subject ?? '',
        refs: String(refs ?? '').split(',').map((ref) => ref.trim()).filter(Boolean),
      }
    })
}

/** Read the recent commit list for the history tab. */
async function gitHistory(rootPath, limit = LOG_LIMIT, skip = 0) {
  const top = (await runGit(rootPath, ['rev-parse', '--show-toplevel'])).trim()
  let branch = null
  try {
    branch = (await runGit(top, ['symbolic-ref', '--short', '-q', 'HEAD'])).trim() || null
  } catch {
    try {
      branch = (await runGit(top, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim() || null
    } catch {
      branch = null
    }
  }
  let output
  try {
    output = await runGit(top, [
      'log', '-n', String(limit + 1), '--skip=' + String(skip), '--date=iso-strict',
      '--pretty=format:%H%x1f%h%x1f%an%x1f%aI%x1f%s%x1f%D%x1e',
    ])
  } catch (cause) {
    const text = String(cause?.stderr || cause?.message || '')
    if (/does not have any commits yet|unknown revision|bad revision/i.test(text)) {
      return { isRepo: true, root: top, cwd: rootPath, branch, commits: [], hasMore: false }
    }
    throw cause
  }
  const commits = parseGitLog(output)
  const hasMore = commits.length > limit
  return {
    isRepo: true,
    root: top,
    cwd: rootPath,
    branch,
    commits: commits.slice(0, limit),
    hasMore,
  }
}

/** Resolve a user-supplied revision to a full commit id, or throw. */
async function resolveCommit(top, rev) {
  const value = String(rev ?? '').trim()
  if (!/^[0-9a-f]{4,40}$/i.test(value)) throw new Error('invalid revision')
  return (await runGit(top, ['rev-parse', '--verify', value + '^{commit}'])).trim()
}

/** First parent of a commit, or null for a root commit. */
async function firstParent(top, hash) {
  try {
    return (await runGit(top, ['rev-parse', '--verify', hash + '^'])).trim()
  } catch {
    return null
  }
}

function parseNameStatus(output) {
  const fields = String(output ?? '').split('\0')
  const files = []
  for (let index = 0; index < fields.length; index += 1) {
    const status = fields[index]
    if (!status) continue
    const code = status.slice(0, 1).toUpperCase()
    if (code === 'R' || code === 'C') {
      const from = fields[index + 1] ?? ''
      const to = fields[index + 2] ?? ''
      index += 2
      files.push({ status: code, path: to, origPath: from })
    } else {
      const path = fields[index + 1] ?? ''
      index += 1
      if (path) files.push({ status: code, path, origPath: null })
    }
  }
  return files
}

function parseNumstat(output) {
  const stats = new Map()
  for (const line of String(output ?? '').split('\n')) {
    if (!line) continue
    const [added, removed, ...rest] = line.split('\t')
    const raw = rest.join('\t')
    if (!raw) continue
    const path = raw.includes(' => ') ? raw.slice(raw.lastIndexOf(' => ') + 4) : raw
    stats.set(path, {
      additions: added === '-' ? 0 : Number(added) || 0,
      deletions: removed === '-' ? 0 : Number(removed) || 0,
      binary: added === '-' || removed === '-',
    })
  }
  return stats
}

/** One commit's metadata plus its changed-file list. */
async function gitCommit(rootPath, rev) {
  const top = (await runGit(rootPath, ['rev-parse', '--show-toplevel'])).trim()
  const hash = await resolveCommit(top, rev)
  const meta = await runGit(top, [
    'show', '-s', '--date=iso-strict',
    '--pretty=format:%H%x1f%h%x1f%an%x1f%ae%x1f%aI%x1f%cn%x1f%ce%x1f%cI%x1f%s%x1f%b%x1f%D',
    hash,
  ])
  const [full, shortHash, author, authorEmail, authorDate, committer, committerEmail, commitDate, subject, body, refs] =
    String(meta).split('\x1f')
  const parent = await firstParent(top, hash)
  const range = parent ? [parent, hash] : null
  const names = await runGit(top, range
    ? ['diff', '--name-status', '-M', '-z', range[0], range[1]]
    : ['show', '--format=', '--name-status', '-z', hash])
  const nums = await runGit(top, range
    ? ['diff', '--numstat', '-M', range[0], range[1]]
    : ['show', '--format=', '--numstat', hash])
  const stats = parseNumstat(nums)
  const files = parseNameStatus(names).map((file) => ({
    ...file,
    ...(stats.get(file.path) || { additions: 0, deletions: 0, binary: false }),
  }))
  return {
    isRepo: true,
    root: top,
    cwd: rootPath,
    hash: full,
    shortHash,
    author,
    authorEmail,
    authorDate,
    committer,
    committerEmail,
    commitDate,
    subject,
    body,
    refs: String(refs ?? '').split(',').map((ref) => ref.trim()).filter(Boolean),
    parent,
    files,
  }
}

/** One file's diff inside a specific commit (against its first parent). */
async function commitFileDiff(rootPath, rev, filePath) {
  const top = (await runGit(rootPath, ['rev-parse', '--show-toplevel'])).trim()
  const hash = await resolveCommit(top, rev)
  const target = resolve(rootPath, filePath)
  if (!inside(rootPath, target) || target === rootPath) {
    return { isRepo: true, outside: true, rel: null, hunks: [], added: 0, removed: 0, empty: true }
  }
  const repoPath = relative(top, target)
  const rel = repoPath.split(sep).join('/')
  if (rel === '' || rel.startsWith('..') || isAbsolute(repoPath)) {
    return { isRepo: true, outside: true, rel: null, hunks: [], added: 0, removed: 0, empty: true }
  }
  const parent = await firstParent(top, hash)
  let output = ''
  try {
    output = parent
      ? await runGit(top, ['diff', parent, hash, '--no-color', '--no-ext-diff', '--unified=3', '-M', '--', rel])
      : await runGit(top, ['show', '--format=', '--no-color', '--no-ext-diff', '--unified=3', hash, '--', rel])
  } catch {
    output = ''
  }
  if (/^Binary files .* differ/im.test(String(output))) {
    return { isRepo: true, rel, binary: true, hunks: [], added: 0, removed: 0, empty: false }
  }
  const parsed = parseUnifiedDiff(output)
  return {
    isRepo: true,
    rel,
    commit: hash,
    shortHash: hash.slice(0, 7),
    parent,
    ...parsed,
    empty: parsed.hunks.length === 0,
  }
}

/* ── diffs ───────────────────────────────────────────────────────────── */

/** Diff payload limits: the client renders hunks, so keep them bounded. */
const MAX_DIFF_LINES = 20000
const MAX_UNTRACKED_BYTES = 2 * 1024 * 1024

/** A NUL byte in the opening block means git would call this binary too. */
function looksBinary(buffer) {
  return buffer.subarray(0, 8192).includes(0)
}

/**
 * Parse a unified diff into hunks that carry both line numbers, so a click on
 * a row can address the same line in the editor. Anything before the first
 * hunk header is ignored: the client already knows which file it shows.
 */
function parseUnifiedDiff(text) {
  const hunks = []
  let current = null
  let oldLine = 0
  let newLine = 0
  let added = 0
  let removed = 0
  let truncated = false
  const rows = String(text ?? '').split('\n')
  for (let index = 0; index < rows.length; index += 1) {
    const raw = rows[index]
    if (raw.startsWith('@@')) {
      const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/.exec(raw)
      if (!header) {
        current = null
        continue
      }
      oldLine = Number(header[1])
      newLine = Number(header[3])
      current = {
        header: raw,
        section: header[5] ?? '',
        oldStart: Number(header[1]),
        oldLines: header[2] === undefined ? 1 : Number(header[2]),
        newStart: Number(header[3]),
        newLines: header[4] === undefined ? 1 : Number(header[4]),
        lines: [],
      }
      hunks.push(current)
      continue
    }
    if (!current) continue
    if (raw.startsWith('\\')) continue
    const sign = raw.slice(0, 1)
    if (sign !== ' ' && sign !== '+' && sign !== '-') {
      current = null
      continue
    }
    if (current.lines.length >= MAX_DIFF_LINES) {
      truncated = true
      continue
    }
    const body = raw.slice(1)
    if (sign === '+') {
      current.lines.push({ type: 'add', text: body, oldLine: null, newLine })
      newLine += 1
      added += 1
    } else if (sign === '-') {
      current.lines.push({ type: 'del', text: body, oldLine, newLine: null })
      oldLine += 1
      removed += 1
    } else {
      current.lines.push({ type: 'ctx', text: body, oldLine, newLine })
      oldLine += 1
      newLine += 1
    }
  }
  return { hunks, added, removed, truncated }
}

/** Untracked files have no HEAD side: every line is an addition. */
function wholeFileDiff(text) {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n')
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  const kept = lines.slice(0, MAX_DIFF_LINES)
  const rows = kept.map((line, index) => ({ type: 'add', text: line, oldLine: null, newLine: index + 1 }))
  return {
    hunks: [{
      header: '@@ -0,0 +1,' + rows.length + ' @@',
      section: '',
      oldStart: 0,
      oldLines: 0,
      newStart: 1,
      newLines: rows.length,
      lines: rows,
    }],
    added: rows.length,
    removed: 0,
    truncated: lines.length > kept.length,
  }
}

/** One file's working-tree diff against HEAD, untracked files included. */
async function fileDiff(rootPath, targetPath) {
  const top = (await runGit(rootPath, ['rev-parse', '--show-toplevel'])).trim()
  let branch = null
  try {
    branch = (await runGit(top, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim() || null
  } catch {
    branch = null
  }
  const repoPath = relative(top, targetPath)
  const rel = repoPath.split(sep).join('/')
  if (rel === '' || rel.startsWith('..') || isAbsolute(repoPath)) {
    return { isRepo: true, branch, outside: true, rel: null, status: { x: ' ', y: ' ' }, hunks: [], added: 0, removed: 0, empty: true }
  }
  let statusLine = ''
  try {
    const status = await runGit(top, ['status', '--porcelain=v1', '--untracked-files=all', '--', rel])
    statusLine = String(status).split('\n')[0] ?? ''
  } catch {
    statusLine = ''
  }
  const x = statusLine.slice(0, 1) || ' '
  const y = statusLine.slice(1, 2) || ' '
  const status = { x, y }
  const untracked = x === '?' && y === '?'
  if (untracked) {
    const stat = await fsp.stat(targetPath)
    if (stat.size > MAX_UNTRACKED_BYTES) {
      return { isRepo: true, branch, rel, status, untracked, tooLarge: true, hunks: [], added: 0, removed: 0, empty: false }
    }
    const buffer = await fsp.readFile(targetPath)
    if (looksBinary(buffer)) {
      return { isRepo: true, branch, rel, status, untracked, binary: true, hunks: [], added: 0, removed: 0, empty: false }
    }
    const parsed = wholeFileDiff(buffer.toString('utf8'))
    return { isRepo: true, branch, rel, status, untracked, ...parsed, empty: parsed.hunks.length === 0 }
  }
  let output = ''
  try {
    output = await runGit(top, ['diff', 'HEAD', '--no-color', '--no-ext-diff', '--unified=3', '-M', '--', rel])
  } catch {
    try {
      output = await runGit(top, ['diff', '--no-color', '--no-ext-diff', '--unified=3', '-M', '--', rel])
    } catch {
      output = ''
    }
  }
  if (String(output).trim() === '') {
    // A file staged as new only shows its content against the index side.
    try {
      output = await runGit(top, ['diff', '--no-color', '--cached', '--unified=3', 'HEAD', '--', rel])
    } catch {
      output = output
    }
  }
  if (/^Binary files .* differ/im.test(String(output))) {
    return { isRepo: true, branch, rel, status, untracked: false, binary: true, hunks: [], added: 0, removed: 0, empty: false }
  }
  const parsed = parseUnifiedDiff(output)
  return { isRepo: true, branch, rel, status, untracked: false, ...parsed, empty: parsed.hunks.length === 0 }
}

/** Shared root validation for the routes that name a workspace. */
async function readWorkspaceRoot(rootOrUrl) {
  const value = typeof rootOrUrl === 'string'
    ? rootOrUrl
    : rootOrUrl.searchParams.get('root') ?? ''
  if (value.trim() === '') return { error: ['bad-request', 'root is required', 400] }
  const rootPath = resolve(value)
  let info
  try {
    info = await fsp.stat(rootPath)
  } catch (cause) {
    return { error: ['bad-root', cause instanceof Error ? cause.message : 'invalid root', 400] }
  }
  if (!info.isDirectory()) return { error: ['bad-root', 'root is not a directory', 400] }
  return { rootPath }
}

/** Turn a git failure into a value the tab can render instead of throwing. */
function gitFailure(cause) {
  const stderr = cause && typeof cause.stderr === 'string' ? cause.stderr.trim() : ''
  const message = stderr || (cause instanceof Error ? cause.message : String(cause))
  const code = cause && cause.code === 'ENOENT'
    ? 'git-not-found'
    : /not a git repository/i.test(stderr) ? 'not-a-repo' : 'git-error'
  return { isRepo: false, code, message }
}

const TASK_STORE = join(process.env.USERPROFILE || homedir(), '.dsh', 'idea-shell', 'tasks.json')
const TASK_STORE_VERSION = 2
const TASK_SESSION_ID = /^[A-Za-z0-9._:-]{1,200}$/
const TASK_FIELD_MAX = 8000
const TASK_TITLE_MAX = 300
const TASK_MEMORY_MAX = 12000
const TASK_CONTEXT_MAX = 12000
const TASK_HANDOFF_MAX = 6000
const TASK_FIELD_KEYS = [
  'title',
  'goal',
  'acceptance',
  'constraints',
  'authorization',
  'plan',
  'next',
  'files',
  'verification',
  'openQuestions',
]
const TASK_FIELD_LABELS = {
  title: '标题',
  goal: '目标',
  acceptance: '验收条件',
  constraints: '约束',
  authorization: '本任务授权',
  plan: '当前计划',
  next: '下一步',
  files: '涉及文件',
  verification: '已验证',
  openQuestions: '未决问题',
}

/**
 * User-facing switches. `turnConfirm` decides when a finished reply asks for
 * confirmation (always / only turns that ran a tool / never), and `autoCompact`
 * decides whether confirming also compacts the session. `autoConfirm`
 * ("每轮自动确认完成") removes the confirmation step entirely: the completion the
 * Agent requests finalizes itself, and a finished turn closes its card with the
 * summary plus compaction instead of raising the bar. It is off by default — the
 * user opts in from the task panel, otherwise every finish is confirmed by hand.
 */
const TASK_SETTINGS_DEFAULTS = { turnConfirm: 'always', autoCompact: true, autoConfirm: false }
const TURN_CONFIRM_MODES = ['always', 'tools', 'off']

function emptyTaskStore() {
  return { version: TASK_STORE_VERSION, sessions: {}, memories: {}, settings: { ...TASK_SETTINGS_DEFAULTS } }
}

function emptyTaskFields() {
  const fields = {}
  for (const key of TASK_FIELD_KEYS) fields[key] = ''
  return fields
}

function taskText(value, max) {
  return typeof value === 'string' ? value.replace(/\r\n/g, '\n').slice(0, max) : ''
}

function taskFields(input) {
  const source = input && typeof input === 'object' ? input : {}
  const fields = {}
  for (const key of TASK_FIELD_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(source, key)) continue
    const value = taskText(source[key], key === 'title' ? TASK_TITLE_MAX : TASK_FIELD_MAX)
    fields[key] = key === 'title' && value.trim() === '' ? '未命名任务' : value
  }
  return fields
}

function rootKey(root) {
  const key = resolve(typeof root === 'string' && root.trim() !== '' ? root : '.')
  return process.platform === 'win32' ? key.toLowerCase() : key
}

function taskMemoryState(store, root) {
  const key = rootKey(root)
  const entry = store.memories && Object.prototype.hasOwnProperty.call(store.memories, key)
    ? store.memories[key]
    : null
  return {
    text: entry && typeof entry.text === 'string' ? entry.text : '',
    updatedAt: entry && typeof entry.updatedAt === 'string' ? entry.updatedAt : null,
  }
}

/** Project memory is a plain Markdown file owned by the workspace. */
function memoryFile(root) {
  const base = typeof root === 'string' ? root.trim() : ''
  if (base === '') return ''
  return join(resolve(base), '.dsh', 'idea-shell', 'memory.md')
}

/** Read the memory file; null means "no file", which allows the legacy fallback. */
function readMemoryFile(root) {
  const file = memoryFile(root)
  if (file === '') return null
  try {
    return readFileSync(file, 'utf8').slice(0, TASK_MEMORY_MAX)
  } catch (cause) {
    if (!cause || cause.code !== 'ENOENT') {
      console.warn('[idea-shell] project memory is unreadable:', cause)
    }
    return null
  }
}

async function writeMemoryFile(root, text) {
  const file = memoryFile(root)
  if (file === '') throw taskFailure(400, 'bad-request', 'root is required')
  await fsp.mkdir(dirname(file), { recursive: true })
  await fsp.writeFile(file, text, 'utf8')
  return file
}

/**
 * Create the memory file from a legacy `tasks.json` entry. `wx` keeps a
 * concurrent user edit safe: the file is only ever created, never replaced.
 */
function ensureMemoryFile(root, text) {
  const file = memoryFile(root)
  if (file === '' || typeof text !== 'string' || text.trim() === '') return
  fsp.mkdir(dirname(file), { recursive: true })
    .then(() => fsp.writeFile(file, text, { encoding: 'utf8', flag: 'wx' }))
    .catch(() => {})
}

/** File first, legacy store second (and migrate the latter on first read). */
function memoryTextFor(store, root) {
  const file = readMemoryFile(root)
  if (file !== null) return file
  const legacy = taskMemoryState(store, root).text
  if (legacy.trim() !== '') ensureMemoryFile(root, legacy)
  return legacy
}

async function loadTaskStore() {
  let raw
  try {
    raw = await fsp.readFile(TASK_STORE, 'utf8')
  } catch (cause) {
    if (cause && cause.code === 'ENOENT') return emptyTaskStore()
    throw cause
  }
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch (cause) {
    throw new Error(`task store is not valid JSON: ${cause instanceof Error ? cause.message : String(cause)}`)
  }
  const storedVersion = parsed && typeof parsed === 'object' && Number.isInteger(parsed.version) ? parsed.version : 0
  // 1 -> 2 only changed the `autoConfirm` default, so a v1 file migrates in place.
  if (!parsed || typeof parsed !== 'object' || (storedVersion !== 1 && storedVersion !== TASK_STORE_VERSION)) {
    return emptyTaskStore()
  }
  const store = emptyTaskStore()
  if (parsed.sessions && typeof parsed.sessions === 'object') {
    for (const [id, session] of Object.entries(parsed.sessions)) {
      if (!TASK_SESSION_ID.test(id) || !session || typeof session !== 'object') continue
      const tasks = Array.isArray(session.tasks)
        ? session.tasks
            .filter((task) => task && typeof task === 'object' && typeof task.id === 'string')
            .map((task) => ({
              ...emptyTaskFields(),
              ...task,
              pendingAt: typeof task.pendingAt === 'string' ? task.pendingAt : null,
              pendingReady: typeof task.pendingReady === 'boolean' ? task.pendingReady : task.status === 'pending',
              compaction: task.compaction && typeof task.compaction === 'object' ? task.compaction : null,
              title: typeof task.title === 'string' && task.title.trim() !== '' ? task.title : '未命名任务',
            }))
        : []
      store.sessions[id] = {
        activeTaskId: typeof session.activeTaskId === 'string' ? session.activeTaskId : null,
        tasks,
      }
    }
  }
  if (parsed.memories && typeof parsed.memories === 'object') {
    for (const [key, entry] of Object.entries(parsed.memories)) {
      if (!entry || typeof entry !== 'object') continue
      store.memories[key] = {
        text: typeof entry.text === 'string' ? entry.text.slice(0, TASK_MEMORY_MAX) : '',
        updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : null,
      }
    }
  }
  if (parsed.settings && typeof parsed.settings === 'object') {
    if (TURN_CONFIRM_MODES.includes(parsed.settings.turnConfirm)) {
      store.settings.turnConfirm = parsed.settings.turnConfirm
    }
    if (typeof parsed.settings.autoCompact === 'boolean') {
      store.settings.autoCompact = parsed.settings.autoCompact
    }
    // v1 stores carried the old opt-out default (true). v2 turns the flag into an
    // opt-in, so a v1 file is reset instead of silently auto-confirming.
    if (storedVersion !== 1 && typeof parsed.settings.autoConfirm === 'boolean') {
      store.settings.autoConfirm = parsed.settings.autoConfirm
    }
  }
  return store
}

async function saveTaskStore(store) {
  const folder = dirname(TASK_STORE)
  await fsp.mkdir(folder, { recursive: true })
  const temporary = `${TASK_STORE}.${process.pid}.${randomUUID()}.tmp`
  await fsp.writeFile(temporary, JSON.stringify(store, null, 2), 'utf8')
  for (let attempt = 0; ; attempt += 1) {
    try {
      await fsp.rename(temporary, TASK_STORE)
      return
    } catch (cause) {
      // Windows antivirus and indexers briefly lock the destination file.
      const retryable = cause && (cause.code === 'EPERM' || cause.code === 'EBUSY' || cause.code === 'EACCES')
      if (!retryable || attempt >= 5) {
        await fsp.rm(temporary, { force: true }).catch(() => {})
        throw cause
      }
      await delay(20 * (attempt + 1))
    }
  }
}

let taskWriteQueue = Promise.resolve()

/** Serialize load-modify-save so two UI actions cannot overwrite each other. */
function withTaskStore(mutator) {
  const run = taskWriteQueue.then(async () => {
    const store = await loadTaskStore()
    const result = await mutator(store)
    await saveTaskStore(store)
    return result
  })
  taskWriteQueue = run.catch(() => {})
  return run
}

function ensureTaskSession(store, sessionId) {
  if (
    !Object.prototype.hasOwnProperty.call(store.sessions, sessionId)
    || !store.sessions[sessionId]
    || typeof store.sessions[sessionId] !== 'object'
  ) {
    store.sessions[sessionId] = { activeTaskId: null, tasks: [] }
  }
  const session = store.sessions[sessionId]
  if (!Array.isArray(session.tasks)) session.tasks = []
  return session
}

function activeTaskOf(session) {
  if (!session || !Array.isArray(session.tasks)) return undefined
  const current = (item) => item.status === 'active' || item.status === 'pending'
  let task = session.tasks.find((item) => item.id === session.activeTaskId && current(item))
  if (!task) task = session.tasks.find((item) => item.status === 'active')
  if (!task) task = session.tasks.find((item) => item.status === 'pending')
  if (task) session.activeTaskId = task.id
  return task
}

function taskSessionState(store, sessionId) {
  const session = Object.prototype.hasOwnProperty.call(store.sessions, sessionId)
    ? store.sessions[sessionId]
    : null
  const active = activeTaskOf(session)
  return {
    tasks: session && Array.isArray(session.tasks) ? session.tasks : [],
    activeTaskId: active ? active.id : null,
    settings: store.settings || { ...TASK_SETTINGS_DEFAULTS },
  }
}

function createTask(fields, root) {
  const now = new Date().toISOString()
  return {
    id: randomUUID(),
    ...emptyTaskFields(),
    title: '未命名任务',
    ...fields,
    status: 'active',
    root,
    createdAt: now,
    updatedAt: now,
    completedAt: null,
    pendingAt: null,
    pendingReady: false,
    compaction: null,
    handoff: '',
    injectedAt: null,
    injectionCount: 0,
  }
}

function taskContextText(task, memory) {
  const lines = ['[任务上下文 · dsh-idea-shell]', `当前任务：${task.title || '未命名任务'}`]
  for (const key of TASK_FIELD_KEYS) {
    if (key === 'title') continue
    const text = typeof task[key] === 'string' ? task[key].trim() : ''
    if (text !== '') lines.push(`${TASK_FIELD_LABELS[key]}：\n${text}`)
  }
  const memoryText = typeof memory === 'string' ? memory.trim() : ''
  if (memoryText !== '') lines.push(`项目记忆：\n${memoryText}`)
  lines.push('请把以上任务卡作为当前工作的约束；如收到更新的任务卡，以最新内容为准。')
  let text = lines.join('\n\n')
  if (text.length > TASK_CONTEXT_MAX) {
    text = `${text.slice(0, TASK_CONTEXT_MAX - 40)}\n\n…（任务上下文已截断）`
  }
  return text
}

function injectTaskContext(agent, task, memory) {
  if (!agent || typeof agent.inject !== 'function') return false
  try {
    agent.inject({
      id: randomUUID(),
      role: 'user',
      content: [{ type: 'text', text: taskContextText(task, memory) }],
      source: { kind: 'idea-shell-task' },
    })
    task.injectedAt = new Date().toISOString()
    task.injectionCount = (Number(task.injectionCount) || 0) + 1
    return true
  } catch (cause) {
    console.warn('[idea-shell] task context injection failed:', cause)
    return false
  }
}

async function injectActiveTaskForAgent(agent) {
  if (!agent || typeof agent.id !== 'string' || typeof agent.inject !== 'function') return false
  const snapshot = await loadTaskStore()
  const snapshotSession = Object.prototype.hasOwnProperty.call(snapshot.sessions, agent.id)
    ? snapshot.sessions[agent.id]
    : null
  if (!activeTaskOf(snapshotSession)) return false
  return withTaskStore((store) => {
    const session = Object.prototype.hasOwnProperty.call(store.sessions, agent.id)
      ? store.sessions[agent.id]
      : null
    const task = activeTaskOf(session)
    if (!task) return false
    const memory = memoryTextFor(store, task.root)
    return injectTaskContext(agent, task, memory)
  })
}

function taskHandoffDraft(task) {
  const lines = []
  const title = typeof task.title === 'string' && task.title.trim() !== '' ? task.title.trim() : '未命名任务'
  lines.push(`任务：${title}`)
  for (const key of TASK_FIELD_KEYS) {
    if (key === 'title') continue
    const text = typeof task[key] === 'string' ? task[key].trim() : ''
    if (text !== '') lines.push(`${TASK_FIELD_LABELS[key]}：\n${text}`)
  }
  const handoff = typeof task.handoff === 'string' ? task.handoff.trim() : ''
  if (handoff !== '') lines.push(`交接摘要：\n${handoff}`)
  return lines.join('\n\n')
}

function taskFailure(status, code, message) {
  const error = new Error(message)
  error.status = status
  error.code = code
  return error
}

function startTaskInSession(store, sessionId, fields, root, agent) {
  const session = ensureTaskSession(store, sessionId)
  const previous = activeTaskOf(session)
  const now = new Date().toISOString()
  // Active or pending work is not finished: "start" continues that task
  // instead of pausing it and opening a second card with a new id.
  if (previous) {
    Object.assign(previous, fields)
    previous.root = root
    previous.status = 'active'
    previous.auto = false
    previous.pendingAt = null
    previous.pendingReady = false
    previous.updatedAt = now
    session.activeTaskId = previous.id
    const memory = memoryTextFor(store, root)
    const injected = injectTaskContext(agent, previous, memory)
    return { task: previous, injected, reused: true }
  }
  const task = createTask(fields, root)
  session.tasks.push(task)
  session.activeTaskId = task.id
  const memory = memoryTextFor(store, root)
  const injected = injectTaskContext(agent, task, memory)
  return { task, injected }
}

function taskById(store, sessionId, id) {
  const session = Object.prototype.hasOwnProperty.call(store.sessions, sessionId)
    ? store.sessions[sessionId]
    : null
  if (!session || !Array.isArray(session.tasks)) throw taskFailure(404, 'task-not-found', 'session has no tasks')
  if (id === '') return activeTaskOf(session)
  return session.tasks.find((item) => item.id === id)
}

/**
 * The Agent reports the work as finished. Nothing is final yet: the task waits
 * for the user's confirmation in the chat UI, so "未确认" always stays open.
 */
function markTaskPending(store, sessionId, handoff) {
  const session = Object.prototype.hasOwnProperty.call(store.sessions, sessionId)
    ? store.sessions[sessionId]
    : null
  const task = activeTaskOf(session)
  if (!task) throw taskFailure(404, 'task-not-found', 'session has no current task')
  const now = new Date().toISOString()
  const text = typeof handoff === 'string' ? taskText(handoff, TASK_HANDOFF_MAX) : ''
  if (task.status !== 'pending') {
    task.status = 'pending'
    task.pendingAt = now
    // The confirmation bar waits for the Agent to finish the reply that asks for
    // confirmation; `armPendingReady()` flips this once the turn has ended.
    task.pendingReady = false
    task.compaction = null
  }
  if (text.trim() !== '') task.handoff = text
  task.updatedAt = now
  session.activeTaskId = task.id
  return task
}

/** The user confirmed: finalize the card and hand the auto summary to history. */
function confirmTaskInSession(store, sessionId, id, handoff) {
  const session = Object.prototype.hasOwnProperty.call(store.sessions, sessionId)
    ? store.sessions[sessionId]
    : null
  if (!session || !Array.isArray(session.tasks)) throw taskFailure(404, 'task-not-found', 'session has no tasks')
  const task = taskById(store, sessionId, id)
  if (!task) throw taskFailure(404, 'task-not-found', 'task not found')
  if (task.status === 'done') return task
  if (task.status !== 'pending') {
    throw taskFailure(409, 'task-not-pending', 'the task is not waiting for confirmation')
  }
  const now = new Date().toISOString()
  const text = typeof handoff === 'string' ? taskText(handoff, TASK_HANDOFF_MAX) : ''
  task.status = 'done'
  task.completedAt = now
  task.updatedAt = now
  task.pendingAt = null
  task.pendingReady = false
  task.handoff = text.trim() !== '' ? text : taskHandoffDraft(task)
  task.compaction = { status: 'queued', at: now, message: '', tokens: 0 }
  if (session.activeTaskId === task.id) session.activeTaskId = null
  return task
}

/**
 * The user answered "还没完成": the card returns to active and stays open.
 * An automatic card is promoted to a normal task instead of being discarded:
 * unfinished work must keep its card so the next turn continues it rather than
 * opening a new task.
 */
function rejectTaskInSession(store, sessionId, id) {
  const session = Object.prototype.hasOwnProperty.call(store.sessions, sessionId)
    ? store.sessions[sessionId]
    : null
  if (!session || !Array.isArray(session.tasks)) throw taskFailure(404, 'task-not-found', 'session has no tasks')
  const task = taskById(store, sessionId, id)
  if (!task) throw taskFailure(404, 'task-not-found', 'task not found')
  if (task.status === 'done') throw taskFailure(409, 'task-completed', 'completed tasks cannot be reopened')
  if (task.status !== 'pending') throw taskFailure(409, 'task-not-pending', 'the task is not waiting for confirmation')
  const now = new Date().toISOString()
  task.status = 'active'
  task.auto = false
  task.pendingAt = null
  task.pendingReady = false
  task.updatedAt = now
  session.activeTaskId = task.id
  return task
}

/**
 * A new turn started while the previous card was still waiting for an answer.
 * Clicking nothing means "还没完成", so the same card goes back to active; do
 * not delete it and do not open another task for the next turn.
 */
function reopenPendingTaskForTurn(store, sessionId) {
  const session = Object.prototype.hasOwnProperty.call(store.sessions, sessionId)
    ? store.sessions[sessionId]
    : null
  if (!session || !Array.isArray(session.tasks)) return null
  const task = session.tasks.find((item) => item.status === 'pending' && item.pendingReady === true)
  if (!task) return null
  const now = new Date().toISOString()
  task.status = 'active'
  task.auto = false
  task.pendingAt = null
  task.pendingReady = false
  task.updatedAt = now
  session.activeTaskId = task.id
  return task
}

/**
 * A pending card is not confirmable while the Agent is still producing the
 * reply that asks for confirmation. The bar appears once the turn is over, so
 * it never covers a streaming answer.
 */
function armPendingReady(agent, sessionId, taskId) {
  const settle = async () => {
    try {
      if (agent && typeof agent.whenIdle === 'function') {
        // A turn that never settles must not hide the card forever.
        await Promise.race([agent.whenIdle(), delay(10 * 60 * 1000)])
      }
    } catch (cause) {
      return
    }
    try {
      await withTaskStore((store) => {
        const session = Object.prototype.hasOwnProperty.call(store.sessions, sessionId)
          ? store.sessions[sessionId]
          : null
        if (!session || !Array.isArray(session.tasks)) return
        const task = session.tasks.find((item) => item.id === taskId)
        if (!task || task.status !== 'pending') return
        task.pendingReady = true
      })
    } catch (cause) {
      console.warn('[idea-shell] could not mark the pending task ready:', cause)
    }
  }
  settle().catch(() => {})
}

/** Recent user text per session, used as the title of an automatic card. */
const lastUserText = new Map()
/** Whether the open turn on a session has run a tool at least once. */
const turnTools = new Map()
const TURN_TITLE_MAX = 48

/** Best-effort plain text of a `user/message` event. */
function userMessageText(event) {
  const data = event && event.data
  if (!data || typeof data !== 'object') return ''
  const pieces = []
  const collect = (content) => {
    if (typeof content === 'string') {
      pieces.push(content)
      return
    }
    if (!Array.isArray(content)) return
    for (const part of content) {
      if (typeof part === 'string') pieces.push(part)
      else if (part && typeof part === 'object' && typeof part.text === 'string') pieces.push(part.text)
    }
  }
  const message = data.message && typeof data.message === 'object' ? data.message : null
  if (message) {
    collect(message.content)
    if (typeof message.text === 'string' && pieces.length === 0) pieces.push(message.text)
  }
  collect(data.content)
  if (typeof data.text === 'string' && pieces.length === 0) pieces.push(data.text)
  const text = pieces.map((value) => value.trim()).find((value) => value !== '')
  if (!text) return ''
  return text.replace(/\s+/g, ' ').slice(0, TURN_TITLE_MAX)
}

/**
 * Every finished reply becomes confirmable, even in a session that never
 * created a task card: the bar asks whether this turn's work is done. An
 * active card is what the Agent worked on, so it turns pending; without one a
 * light automatic card carries the turn. Answering "还没完成" (or simply
 * starting the next turn without an answer) keeps that same card active, so
 * the next turn continues it instead of opening a new task.
 *
 * With「每轮自动确认完成」on, no bar is shown at all: the card this turn belongs
 * to is finalized right here (handoff summary + compaction) and its id comes
 * back so the caller can start the compaction. A session without any card stays
 * empty — there is nothing to confirm, and inventing a card only to close it
 * would fill the history with noise.
 */
async function markTurnConfirmable(sessionId, title, usedTool) {
  return withTaskStore((store) => {
    const settings = store.settings || TASK_SETTINGS_DEFAULTS
    if (settings.turnConfirm === 'off') return null
    if (settings.turnConfirm === 'tools' && usedTool !== true) return null
    const session = ensureTaskSession(store, sessionId)
    const now = new Date().toISOString()
    const autoConfirm = settings.autoConfirm === true
    const dropAutoPending = () => {
      session.tasks = session.tasks.filter((task) => !(task.auto === true && task.status === 'pending'))
    }
    const finalize = (task) => {
      task.status = 'pending'
      task.pendingAt = now
      task.pendingReady = false
      task.compaction = null
      task.updatedAt = now
      session.activeTaskId = task.id
      const done = confirmTaskInSession(store, sessionId, task.id, '')
      if (settings.autoCompact === false) done.compaction = null
      return done.id
    }
    const active = session.tasks.find((task) => task.status === 'active')
    if (active) {
      dropAutoPending()
      if (autoConfirm) return finalize(active)
      active.status = 'pending'
      active.pendingAt = now
      active.pendingReady = true
      active.compaction = null
      active.updatedAt = now
      session.activeTaskId = active.id
      return null
    }
    const pending = session.tasks.find((task) => task.status === 'pending')
    if (pending) {
      if (autoConfirm) return finalize(pending)
      pending.pendingReady = true
      pending.updatedAt = now
      session.activeTaskId = pending.id
      return null
    }
    if (autoConfirm) return null
    dropAutoPending()
    const root = session.tasks.length > 0 && typeof session.tasks[0].root === 'string'
      ? session.tasks[0].root
      : ''
    const card = {
      ...createTask({ title: title || '本轮任务' }, root),
      status: 'pending',
      auto: true,
      pendingAt: now,
      pendingReady: true,
    }
    session.tasks.push(card)
    session.activeTaskId = card.id
    return null
  })
}

/** Persist one compaction phase; the client polls it on the task card. */
async function recordTaskCompaction(sessionId, taskId, patch) {
  const at = new Date().toISOString()
  try {
    await withTaskStore((store) => {
      const session = Object.prototype.hasOwnProperty.call(store.sessions, sessionId)
        ? store.sessions[sessionId]
        : null
      if (!session || !Array.isArray(session.tasks)) return
      const task = session.tasks.find((item) => item.id === taskId)
      if (!task) return
      task.compaction = { status: 'queued', at, message: '', tokens: 0, ...(task.compaction || {}), ...patch, at }
    })
  } catch (cause) {
    console.warn('[idea-shell] could not record compaction state:', cause)
  }
}

function delay(milliseconds) {
  return new Promise((resolveDelay) => {
    const timer = setTimeout(resolveDelay, milliseconds)
    if (typeof timer.unref === 'function') timer.unref()
  })
}

function compactionMessage(cause) {
  const code = cause && typeof cause.code === 'string' ? cause.code : ''
  const known = {
    busy: '会话仍在忙碌，稍后再试',
    cancelled: '压缩已取消',
    changed: '压缩前历史发生了变化，本次未压缩',
    summary: '无法生成有效的摘要',
    commit: '压缩结果未能干净提交',
    persistence: '压缩完成，但会话保存失败',
  }
  if (code && known[code]) return known[code]
  return cause instanceof Error ? cause.message : String(cause)
}

const COMPACT_TOKENS = /~(\d[\d,]*) tokens/

function compactionDiagPath() {
  return join(dirname(TASK_STORE), 'compaction-diag.json')
}

async function writeCompactionDiag(info) {
  try {
    await fsp.mkdir(dirname(TASK_STORE), { recursive: true })
    await fsp.writeFile(compactionDiagPath(), JSON.stringify(info, null, 2), 'utf8')
  } catch (cause) {
    console.warn('[idea-shell] could not write compaction diagnostics:', cause)
  }
}

/** Runtime-owned references for compaction diagnostics (set inside apply()). */
let compactionProbe = null

async function writeCompactionProbe(info) {
  try {
    await fsp.mkdir(dirname(TASK_STORE), { recursive: true })
    await fsp.writeFile(join(dirname(TASK_STORE), 'compaction-probe.json'), JSON.stringify(info, null, 2), 'utf8')
  } catch (cause) {
    console.warn('[idea-shell] could not write compaction probe:', cause)
  }
}

/** Record why no compaction door opened; the message stays short for the bar. */
async function collectCompactionDiag(agent, compaction, commands, door) {
  const probe = compactionProbe || {}
  const diag = {
    at: new Date().toISOString(),
    door: door || '',
    backend: Boolean(compaction && typeof compaction.compactNow === 'function'),
    commands: Boolean(commands),
  }
  try {
    diag.commandsKeys = commands ? Object.getOwnPropertyNames(Object.getPrototypeOf(commands)).slice(0, 30) : null
  } catch (cause) {
    diag.commandsKeys = String(cause)
  }
  try {
    diag.execute = typeof (commands && commands.execute)
  } catch (cause) {
    diag.execute = String(cause)
  }
  try {
    diag.found = Boolean(commands && typeof commands.find === 'function' && commands.find(agent, 'compact'))
  } catch (cause) {
    diag.found = `error: ${cause && cause.message ? cause.message : cause}`
  }
  try {
    diag.names = commands && typeof commands.list === 'function'
      ? commands.list(agent).map((item) => item && item.name)
      : null
  } catch (cause) {
    diag.names = `error: ${cause && cause.message ? cause.message : cause}`
  }
  try {
    diag.agentCtx = Boolean(agent && agent.ctx)
    diag.agentCtxCompaction = Boolean(agent && agent.ctx && agent.ctx.compaction)
  } catch (cause) {
    diag.agentCtx = `error: ${cause && cause.message ? cause.message : cause}`
  }
  try {
    diag.agentKeys = agent ? Object.keys(agent).slice(0, 40) : null
  } catch (cause) {
    diag.agentKeys = String(cause)
  }
  try {
    const store = probe.ctx && probe.ctx.reflect && probe.ctx.reflect.store
    const names = new Set()
    const symbols = store ? Object.getOwnPropertySymbols(store) : []
    for (const key of symbols) {
      const impl = store[key]
      if (impl && impl.name) names.add(impl.name)
    }
    diag.storeSize = symbols.length
    diag.services = [...names].sort().slice(0, 80)
  } catch (cause) {
    diag.storeSize = `error: ${cause && cause.message ? cause.message : cause}`
  }
  try {
    diag.compactionImpls = (probe.publishedServices ? probe.publishedServices('compaction') : []).map((item) => ({
      active: item.active,
      fiber: item.fiber,
      compactNow: typeof (item.value && item.value.compactNow),
    }))
  } catch (cause) {
    diag.compactionImpls = String(cause)
  }
  try {
    const presets = probe.agentPresetsService
    diag.presets = Boolean(presets)
    const scoped = presets && typeof presets.serviceFor === 'function'
      ? presets.serviceFor(agent, 'compaction')
      : undefined
    diag.presetServiceFor = scoped ? `service(compactNow=${typeof scoped.compactNow})` : String(scoped)
    diag.composedPreset = presets && typeof presets.composedPreset === 'function'
      ? presets.composedPreset(agent && agent.ctx)
      : null
  } catch (cause) {
    diag.presetServiceFor = `error: ${cause && cause.message ? cause.message : cause}`
  }
  try {
    diag.agentScope = agent && agent.ctx
      ? Object.getOwnPropertySymbols(agent.ctx).map((symbol) => String(symbol)).slice(0, 20)
      : null
  } catch (cause) {
    diag.agentScope = String(cause)
  }
  try {
    const presets = probe.agentPresetsService
    if (presets && typeof presets.inspectCompositions === 'function') {
      const compositions = presets.inspectCompositions(agent.ctx)
      diag.compositions = compositions.map((item) => {
        const names = Array.isArray(item.modules)
          ? item.modules.map((module) => module && module.moduleName).filter(Boolean)
          : []
        return {
          id: item.id,
          modules: names.length,
          hasCompaction: names.includes('@deepseek-ai/dsh-compaction-basic'),
          hasCommand: names.includes('@deepseek-ai/dsh-command-compact'),
          leakedServices: item.leakedServices,
        }
      })
      diag.retainedCompositions = presets.inspectCompositions().map((item) => ({
        id: item.id,
        modules: Array.isArray(item.modules) ? item.modules.length : 0,
        leakedServices: item.leakedServices,
      }))
    }
  } catch (cause) {
    diag.compositions = `error: ${cause && cause.message ? cause.message : cause}`
  }
  try {
    const doors = probe.doors ? probe.doors(agent) : []
    const names = ['preset', 'scan', 'agent', 'store', 'root']
    diag.doorAttempts = doors.map((read, index) => {
      try {
        const value = read()
        return { name: names[index] || String(index), found: Boolean(value), compactNow: typeof (value && value.compactNow) }
      } catch (cause) {
        return { name: names[index] || String(index), error: cause && cause.message ? cause.message : String(cause) }
      }
    })
  } catch (cause) {
    diag.doorAttempts = `error: ${cause && cause.message ? cause.message : cause}`
  }
  return diag
}

/**
 * Run the same compaction `/compact` runs. A resolved backend is called
 * directly (the desktop presets mount it behind `isolate`, where the root
 * registry has no `/compact` at all, so the command is only a fallback for
 * compositions that share one), and every phase is reported back to the caller.
 */
async function compactSession({ agent, compaction, commands, signal, door }) {
  if (compaction && typeof compaction.compactNow === 'function') {
    const result = await compaction.compactNow(agent, signal)
    if (!result) return { tokens: 0, message: '没有可压缩的历史' }
    const tokens = typeof result.shadowedTokenCount === 'number' ? result.shadowedTokenCount : 0
    return { tokens, message: tokens > 0 ? `已压缩 ${tokens} tokens` : '已压缩历史' }
  }
  // `execute` resolves the command itself; `find` only tells us up front.
  const settled = commands && typeof commands.execute === 'function'
    ? await commands.execute(agent, '/compact', [], signal)
    : undefined
  const result = settled && settled.result ? settled.result : null
  if (!result) {
    const diag = await collectCompactionDiag(agent, compaction, commands, door)
    await writeCompactionDiag(diag)
    const impls = Array.isArray(diag.compactionImpls) ? diag.compactionImpls.length : 0
    const found = Array.isArray(diag.names) ? diag.names.slice(0, 8).join(',') : String(diag.names)
    const error = new Error(`会话的压缩后端没有就绪（已尝试 preset/scan/agent/store/root，找到 ${impls} 个 compaction 实现；诊断写入 compaction-diag.json，命令=${found || '无'}）`)
    error.code = 'no-backend'
    throw error
  }
  if (result.kind === 'error') {
    const busy = /not idle|active compaction/i.test(String(result.text || ''))
    const error = busy ? Object.assign(new Error(result.text), { code: 'busy' }) : new Error(result.text)
    throw error
  }
  const text = String(result.text || '')
  if (/No compactable history/i.test(text)) return { tokens: 0, message: '没有可压缩的历史' }
  const match = COMPACT_TOKENS.exec(text)
  const tokens = match ? Number(match[1].replace(/,/g, '')) || 0 : 0
  return { tokens, message: tokens > 0 ? `已压缩 ${tokens} tokens` : '已压缩历史' }
}

/**
 * "自动压缩" for a confirmed task: wait for the agent to be idle, then run the
 * same manual compaction `/compact` uses. Every phase is written to the task so
 * the bar above the composer can show progress.
 */
async function runTaskCompaction({ sessionId, taskId, agent, resolveAgent, resolveCompaction, resolveCommands, signal }) {
  const currentAgent = () => (typeof resolveAgent === 'function' ? resolveAgent() : agent)
  let live = currentAgent()
  if (!live || typeof live.whenIdle !== 'function') {
    await recordTaskCompaction(sessionId, taskId, { status: 'failed', message: '会话不在运行，未压缩' })
    return
  }
  await recordTaskCompaction(sessionId, taskId, { status: 'waiting', message: '等待本轮结束后压缩' })
  const deadline = Date.now() + 180000
  let attempts = 0
  while (Date.now() < deadline && !signal.aborted) {
    try {
      await Promise.race([live.whenIdle(), delay(Math.min(2000, Math.max(0, deadline - Date.now())))])
      if (signal.aborted) break
      live = currentAgent() || live
      await recordTaskCompaction(sessionId, taskId, { status: 'running', message: '正在总结并压缩会话' })
      const resolved = resolveCompaction(live)
      const commands = resolveCommands(live)
      try {
        await writeCompactionProbe({
          sessionId,
          taskId,
          attempt: attempts,
          agentId: live.id,
          ...(await collectCompactionDiag(live, resolved && resolved.service, commands, resolved && resolved.door)),
        })
      } catch (cause) {
        console.warn('[idea-shell] could not collect compaction probe:', cause)
      }
      const outcome = await compactSession({
        agent: live,
        compaction: resolved && resolved.service,
        commands,
        signal,
        door: resolved && resolved.door,
      })
      await recordTaskCompaction(sessionId, taskId, {
        status: 'done',
        tokens: outcome.tokens,
        message: outcome.message,
      })
      return
    } catch (cause) {
      if (signal.aborted) break
      if (cause && cause.code === 'busy') {
        await delay(1500)
        continue
      }
      // A preset mounts shortly after the session opens; one short retry turns
      // "the backend is not there yet" into a success.
      if (cause && cause.code === 'no-backend' && attempts < 1) {
        attempts += 1
        await delay(1500)
        continue
      }
      await recordTaskCompaction(sessionId, taskId, { status: 'failed', message: compactionMessage(cause) })
      return
    }
  }
  await recordTaskCompaction(sessionId, taskId, {
    status: 'failed',
    message: signal.aborted ? '压缩超时' : '等待空闲超时，未压缩',
  })
}

function taskToolDefinition(resolveRoot, scheduleCompaction) {
  const properties = {
    action: {
      type: 'string',
      enum: ['start', 'update', 'complete', 'inject', 'memory'],
      description: 'start：开始任务卡。会话已有进行中或待确认的任务时不会新建，只会沿用并更新当前任务；没有未完成任务时才创建新卡。update：更新当前活跃任务；complete：结束当前任务（「每轮自动确认完成」打开时直接完成并触发总结压缩，默认关闭、只标记为待确认；仅在用户明确要求结束时调用）；inject：把当前任务卡与项目记忆重新注入会话（用户要求重注时）；memory：写入当前工作区的项目记忆（仅在用户明确要求时）。',
    },
    handoff: {
      type: 'string',
      description: 'action 为 complete 时可选：请求确认时附带的交接摘要；省略时用户确认后按任务卡字段自动生成。',
    },
    text: {
      type: 'string',
      description: 'action 为 memory 时的项目记忆全文，会覆盖原内容。',
    },
  }
  for (const key of TASK_FIELD_KEYS) {
    properties[key] = {
      type: 'string',
      description: key === 'title'
        ? '任务的标题；action 为 start 时必填'
        : `任务的${TASK_FIELD_LABELS[key]}`,
    }
  }
  return {
    name: 'idea_shell_task',
    description: '管理当前会话的 idea-shell 任务卡与项目记忆。已有进行中或待确认的任务时，直接 action="update" 更新这张卡，不要用 start 另开任务（start 此时也只会沿用当前任务，不会新建）；哪怕用户换了话题，也继续这张未完成的卡。只有会话里没有未完成任务时，才开始新的工作项并用 action="start" 自动创建任务卡，不要要求用户手动新建。同一任务进行中用 action="update" 更新当前活跃任务的内容。只有用户在当前对话中明确要求结束任务时才用 action="complete"（默认只把任务标记为待确认；若用户打开了「每轮自动确认完成」（默认关闭），则立刻完成并触发自动总结压缩），只有用户要求重注任务卡时才用 action="inject"，只有用户明确要求把约定记入项目记忆时才用 action="memory"，不要自行调用这三个动作。任务的暂停/继续由用户在界面操作。',
    parameters: {
      type: 'object',
      properties,
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          action: { type: 'string' },
          id: { type: 'string' },
          title: { type: 'string' },
          updatedAt: { type: 'string' },
          path: { type: 'string' },
          reused: { type: 'boolean' },
        },
        required: ['action', 'updatedAt'],
      },
      render: (args, value) => {
        if (value.action === 'memory') {
          return [{ type: 'text', text: `已写入项目记忆：${value.path}` }]
        }
        if (value.action === 'complete') {
          if (value.autoConfirmed === true) {
            return [{ type: 'text', text: `任务「${value.title}」已自动确认完成，正在总结并压缩会话（可在「开关」里关闭「每轮自动确认完成」）。` }]
          }
          return [{ type: 'text', text: `任务「${value.title}」已标记为待确认；请在输入框上方点「已完成」后才会正式完成。` }]
        }
        if (value.action === 'inject') {
          return [{ type: 'text', text: `已把任务卡重新注入当前会话：${value.title}（${value.id}）` }]
        }
        return [{
          type: 'text',
          text: value.action === 'start'
            ? (value.reused === true
                ? `已沿用当前未完成任务卡：${value.title}（${value.id}）`
                : `已自动创建并开始任务卡：${value.title}（${value.id}）`)
            : `已更新任务卡：${value.title}（${value.id}）`,
        }]
      },
    },
    execute: async (args, exec) => {
      const agent = exec && exec.agent
      const sessionId = agent && typeof agent.id === 'string' ? agent.id : ''
      if (sessionId === '') throw new Error('没有可用的当前会话')
      const action = args && typeof args.action === 'string' ? args.action : 'update'
      if (!['start', 'update', 'complete', 'inject', 'memory'].includes(action)) {
        throw new Error('action 必须是 start、update、complete、inject 或 memory')
      }
      if (action === 'start' || action === 'memory') {
        if (action === 'start' && (typeof args.title !== 'string' || args.title.trim() === '')) {
          throw new Error('开始任务时必须提供非空的 title')
        }
        if (action === 'memory' && (typeof args.text !== 'string' || args.text.trim() === '')) {
          throw new Error('写入项目记忆时必须提供非空的 text')
        }
        let root
        try {
          root = await resolveRoot(agent, exec && exec.signal)
        } catch (cause) {
          throw new Error(`无法确定当前工作区：${cause instanceof Error ? cause.message : String(cause)}`)
        }
        if (typeof root !== 'string' || root.trim() === '') throw new Error('无法确定当前工作区')
        if (action === 'memory') {
          const path = await writeMemoryFile(root, taskText(args.text, TASK_MEMORY_MAX))
          return { action: 'memory', path, updatedAt: new Date().toISOString() }
        }
        const title = args.title.trim()
        const fields = taskFields({ ...(args && typeof args === 'object' ? args : {}), title })
        return withTaskStore((store) => {
          const started = startTaskInSession(store, sessionId, fields, resolve(root), agent)
          return {
            action: 'start', id: started.task.id, title: started.task.title,
            updatedAt: started.task.updatedAt, reused: started.reused === true,
          }
        })
      }
      if (action === 'complete') {
        const handoff = typeof args.handoff === 'string' ? args.handoff : ''
        const result = await withTaskStore((store) => {
          const task = markTaskPending(store, sessionId, handoff)
          const settings = store.settings || TASK_SETTINGS_DEFAULTS
          // "自动确认完成": a completion the Agent explicitly asked for skips the
          // confirmation bar and finalizes itself. Turn-end cards still wait.
          if (settings.autoConfirm === false) {
            return {
              action: 'complete', id: task.id, title: task.title, updatedAt: task.updatedAt,
              pending: true, autoConfirmed: false,
            }
          }
          const done = confirmTaskInSession(store, sessionId, task.id, handoff)
          if (settings.autoCompact === false) done.compaction = null
          return {
            action: 'complete', id: done.id, title: done.title, updatedAt: done.updatedAt,
            pending: false, autoConfirmed: true,
          }
        })
        if (result.autoConfirmed === true) {
          if (typeof scheduleCompaction === 'function') scheduleCompaction(sessionId, result.id)
        } else {
          armPendingReady(agent, sessionId, result.id)
        }
        return result
      }
      if (action === 'inject') {
        return withTaskStore((store) => {
          const session = Object.prototype.hasOwnProperty.call(store.sessions, sessionId)
            ? store.sessions[sessionId]
            : null
          const task = activeTaskOf(session)
          if (!task) throw new Error('当前会话没有进行中的任务')
          const memory = memoryTextFor(store, task.root)
          const injected = injectTaskContext(agent, task, memory)
          if (!injected) throw new Error('当前会话暂不接受注入')
          return { action: 'inject', id: task.id, title: task.title, updatedAt: task.updatedAt }
        })
      }
      const fields = taskFields(args)
      if (Object.keys(fields).length === 0) throw new Error('请至少提供一个要更新的任务字段')
      return withTaskStore((store) => {
        const session = Object.prototype.hasOwnProperty.call(store.sessions, sessionId)
          ? store.sessions[sessionId]
          : null
        const task = activeTaskOf(session)
        if (!task) throw new Error('当前会话没有进行中的任务')
        Object.assign(task, fields)
        task.updatedAt = new Date().toISOString()
        return { action: 'update', id: task.id, title: task.title, updatedAt: task.updatedAt }
      })
    },
  }
}

export function apply(ctx, config) {
  installSpeedFirstPolicy(ctx)
  installNativeReasoningRoute(ctx, config && config.nativeReasoning)

  let agentsService
  /**
   * The compaction seam is optional: only profiles that mount a compaction
   * backend have it. A nested inject resolves it when (and if) it appears,
   * which `ctx.get()` cannot do for a service this plugin never declared.
   */
  let compactionService
  ctx.inject(['compaction'], (scope) => {
    compactionService = scope.compaction
    scope.effect(() => () => {
      compactionService = undefined
    }, 'idea-shell: compaction service snapshot')
  })
  /**
   * Agent presets mount leaf-scoped services (compaction among them) behind
   * `isolate`, so the registry's `serviceFor(agent, name)` is the documented
   * door into a session's own composition.
   */
  let agentPresetsService
  ctx.inject(['agentPresets'], (scope) => {
    agentPresetsService = scope.agentPresets
    scope.effect(() => () => {
      agentPresetsService = undefined
    }, 'idea-shell: agent preset service snapshot')
  })
  /** Shared command registry: `/compact` inside the session leaf registers here. */
  let commandsService
  ctx.inject(['commands'], (scope) => {
    commandsService = scope.commands
    scope.effect(() => () => {
      commandsService = undefined
    }, 'idea-shell: commands service snapshot')
  })
  ctx.inject(['agents'], (agentsCtx) => {
    agentsService = agentsCtx.agents
    agentsCtx.on('agent/created', async ({ agent, signal }) => {
      if (signal && signal.aborted) return
      try {
        await injectActiveTaskForAgent(agent)
      } catch (cause) {
        console.warn('[idea-shell] task context injection failed:', cause)
      }
    }, { global: true })
    agentsCtx.on('session/event', (session, event) => {
      if (!session || typeof session.id !== 'string' || !event || typeof event !== 'object') return
      if (event.type === 'user/message') {
        const text = userMessageText(event)
        if (text !== '') {
          if (lastUserText.size > 500) lastUserText.clear()
          lastUserText.set(session.id, text)
        }
        return
      }
      if (event.type === 'turn/start') {
        if (turnTools.size > 500) turnTools.clear()
        turnTools.set(session.id, false)
        const origin = session.header && session.header.origin
        if (origin !== 'subagent') {
          // Starting the next turn without clicking "已完成" means this task is
          // still unfinished: reopen the same card instead of letting the next
          // turn end create a new one.
          withTaskStore((store) => reopenPendingTaskForTurn(store, session.id)).catch((cause) => {
            console.warn('[idea-shell] could not reopen the pending task for the new turn:', cause)
          })
        }
        return
      }
      if (event.type === 'tool/call') {
        turnTools.set(session.id, true)
        return
      }
      if (event.type === 'turn/end') {
        const reason = event.data && event.data.reason
        const kind = reason && typeof reason === 'object' ? reason.kind : reason
        // Only a reply the Agent completed on its own asks the user to confirm.
        if (kind !== 'completed') return
        const origin = session.header && session.header.origin
        if (origin === 'subagent') return
        const usedTool = turnTools.get(session.id) === true
        turnTools.delete(session.id)
        const title = lastUserText.get(session.id) || ''
        queueMicrotask(() => {
          markTurnConfirmable(session.id, title, usedTool)
            .then((confirmedId) => {
              // 「每轮自动确认完成」: the turn already finalized its card, so the
              // compaction starts here instead of waiting for a click.
              if (typeof confirmedId === 'string') scheduleTaskCompaction(session.id, confirmedId)
            })
            .catch((cause) => {
              console.warn('[idea-shell] could not make the finished turn confirmable:', cause)
            })
        })
        return
      }
      if (!session || event?.type !== 'compaction/end' || event.data?.error) return
      const agent = agentsService.get(session.id)
      if (!agent) return
      // Session.append forbids reentrant appends; inject after the append that
      // carried compaction/end has settled, so the task card survives compaction.
      queueMicrotask(() => {
        injectActiveTaskForAgent(agent).catch((cause) => {
          console.warn('[idea-shell] task context injection after compaction failed:', cause)
        })
      })
    }, { global: true })
  })

  const compactionRuns = new Set()
  /**
   * Locate a service implementation published anywhere inside one agent's
   * Cordis subtree. Preset rows mount behind `isolate`, so neither
   * `agent.ctx.<name>` nor the profile's own injection can see them; the
   * preset registry solves that with its scope bindings, and this scan is the
   * same relation read straight from the service store. It keeps working when
   * a binding is missing (a resumed or recomposed agent), which is exactly the
   * case where the registry-based door returns undefined.
   */
  function findScopedService(agent, name) {
    try {
      const ctx = agent && agent.ctx
      const store = ctx && ctx.reflect && ctx.reflect.store
      const own = ctx && ctx.fiber
      if (!store || !own) return undefined
      const matches = []
      for (const key of Object.getOwnPropertySymbols(store)) {
        const impl = store[key]
        if (!impl || impl.name !== name || !impl.value) continue
        const fiber = impl.ctx && impl.ctx.fiber
        if (!fiber) continue
        let depth = 0
        for (let current = fiber; current; depth += 1) {
          if (current === own) {
            matches.push({ value: impl.value, depth })
            break
          }
          const parent = current.parent && current.parent.fiber
          if (!parent || parent === current) break
          current = parent
        }
      }
      if (matches.length === 0) return undefined
      matches.sort((left, right) => left.depth - right.depth)
      return matches[0].value
    } catch (cause) {
      return undefined
    }
  }

  /**
   * Every implementation one service name has, anywhere in the runtime store.
   *
   * `ctx.reflect.store` is one table shared by every scope, and `provide()`
   * writes into it under the provider's isolation label. An `isolate` realm
   * (which is how the shipped presets mount compaction) therefore publishes
   * here while staying invisible to name lookups from outside that realm. The
   * registry's scope bindings normally reach it; this scan is the door that
   * still works when the binding is missing, and it is what tells a failure
   * apart from an absent backend.
   */
  function publishedServices(name) {
    const found = []
    try {
      const store = ctx && ctx.reflect && ctx.reflect.store
      if (!store) return found
      for (const key of Object.getOwnPropertySymbols(store)) {
        const impl = store[key]
        if (!impl || impl.name !== name || !impl.value) continue
        const fiber = impl.ctx && impl.ctx.fiber
        found.push({
          value: impl.value,
          active: !fiber || fiber.state === 2,
          fiber: fiber ? String(fiber.name || '') : '',
        })
      }
    } catch (cause) {
      return found
    }
    return found
  }

  /** The best published implementation of one service, active providers first. */
  function findPublishedService(name) {
    const found = publishedServices(name)
    const active = found.filter((item) => item.active)
    const pick = (active.length > 0 ? active : found)[0]
    return pick ? pick.value : undefined
  }

  /** Every door into one agent's own composition, cheapest first. */
  function compactionDoors(agent) {
    const doors = []
    doors.push(() => {
      const presets = agentPresetsService
      if (!presets || typeof presets.serviceFor !== 'function') return undefined
      return presets.serviceFor(agent, 'compaction')
    })
    doors.push(() => findScopedService(agent, 'compaction'))
    doors.push(() => (agent && agent.ctx ? agent.ctx.compaction : undefined))
    doors.push(() => findPublishedService('compaction'))
    doors.push(() => compactionService)
    return doors
  }

  /**
   * The compaction seam is mounted per session behind `isolate.compaction`, so
   * the preset registry is the documented door and the store scan above the
   * fallback for a missing binding. Returns the door that answered so a failure
   * can say which of them was tried.
   */
  function resolveCompaction(agent) {
    const names = ['preset', 'scan', 'agent', 'store', 'root']
    const doors = compactionDoors(agent)
    for (let index = 0; index < doors.length; index += 1) {
      try {
        const service = doors[index]()
        if (service && typeof service.compactNow === 'function') {
          return { service, door: names[index] }
        }
      } catch (cause) {
        // This door cannot resolve the agent; try the next one.
      }
    }
    return { service: undefined, door: '' }
  }

  /** A preset-scoped command registry, so `/compact` resolves scoped shadows. */
  function resolveCommands(agent) {
    try {
      const presets = agentPresetsService
      if (presets && typeof presets.serviceFor === 'function') {
        const scoped = presets.serviceFor(agent, 'commands')
        if (scoped && typeof scoped.execute === 'function') return scoped
      }
    } catch (cause) {
      // Fall through to the profile-level registry.
    }
    return commandsService
  }

  // Some services are only bound after the plugin's async inject callbacks.
  // Keep the apply()-owned slots themselves, not their values at this moment.
  compactionProbe = {
    ctx,
    publishedServices,
    get agentPresetsService() { return agentPresetsService },
    doors: compactionDoors,
  }

  /** Start "自动压缩" once per confirmed task; every phase lands on the card. */
  function scheduleTaskCompaction(sessionId, taskId) {
    const key = `${sessionId}:${taskId}`
    if (compactionRuns.has(key)) return false
    compactionRuns.add(key)
    const agent = agentsService && typeof agentsService.get === 'function' ? agentsService.get(sessionId) : undefined
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 5 * 60 * 1000)
    if (typeof timer.unref === 'function') timer.unref()
    runTaskCompaction({
      sessionId,
      taskId,
      agent,
      // Resolution happens again right before the call: a preset mounts after
      // the session opens, so an early snapshot can legitimately be empty.
      resolveAgent: () => (
        agentsService && typeof agentsService.get === 'function'
          ? agentsService.get(sessionId)
          : agent
      ),
      resolveCompaction,
      resolveCommands,
      signal: controller.signal,
    })
      .catch((cause) => recordTaskCompaction(sessionId, taskId, { status: 'failed', message: compactionMessage(cause) }))
      .finally(() => {
        clearTimeout(timer)
        compactionRuns.delete(key)
      })
    return true
  }
  let workingDirectoryService
  ctx.inject(['workingDirectory'], (workingDirectoryCtx) => {
    workingDirectoryService = workingDirectoryCtx.workingDirectory
  })
  ctx.inject(['tools'], (toolsCtx) => {
    toolsCtx.tools.register(taskToolDefinition(async (agent, signal) => {
      if (!workingDirectoryService || typeof workingDirectoryService.ensure !== 'function') {
        throw new Error('当前会话的工作区不可用')
      }
      return workingDirectoryService.ensure(agent, signal)
    }, scheduleTaskCompaction))
  })

  let requestRejection
  ctx.inject(['connection'], (connectionCtx) => {
    const connection = connectionCtx.connection
    const judge = connection && connection.requestRejection
    if (typeof judge === 'function') requestRejection = (req) => judge.call(connection, req)
  })

  const admitted = (req) => {
    if (requestRejection !== undefined) return requestRejection(req) === undefined
    // Fallback: a browser sends Origin; a same-origin request (or a non-browser
    // client such as the Electron shell's forwarder) carries no hostile value.
    const origin = req.headers.origin
    if (typeof origin !== 'string' || origin === '') return true
    try {
      return new URL(origin).host === req.headers.host
    } catch {
      return false
    }
  }

  ctx.inject(['webServer'], (serverCtx) => {
    serverCtx.effect(() => serverCtx.webServer.register({
      kind: 'prefix',
      path: PREFIX,
      handler: async (req, res) => {
        if (!admitted(req)) {
          failure(res, 403, 'forbidden', 'forbidden')
          return
        }
        const method = new URL(req.url ?? '/', 'http://dsh.internal').pathname.slice(PREFIX.length + 1)
        if (req.method === 'GET' && method === 'ping') {
          writeJson(res, 200, { ok: true, value: { pong: true } })
          return
        }
        if (method === 'git') {
          if (req.method !== 'GET') {
            failure(res, 405, 'method-error', 'method not allowed')
            return
          }
          const url = new URL(req.url ?? '/', 'http://dsh.internal')
          const workspace = await readWorkspaceRoot(url)
          if (workspace.error) {
            const [code, message, status] = workspace.error
            failure(res, status, code, message)
            return
          }
          let value
          try {
            value = await gitSnapshot(workspace.rootPath)
          } catch (cause) {
            value = gitFailure(cause)
          }
          writeJson(res, 200, { ok: true, value })
          return
        }
        if (method === 'gitlog') {
          if (req.method !== 'GET') {
            failure(res, 405, 'method-error', 'method not allowed')
            return
          }
          const url = new URL(req.url ?? '/', 'http://dsh.internal')
          const workspace = await readWorkspaceRoot(url)
          if (workspace.error) {
            const [code, message, status] = workspace.error
            failure(res, status, code, message)
            return
          }
          let value
          try {
            const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit')) || LOG_LIMIT))
            const skip = Math.max(0, Number(url.searchParams.get('skip')) || 0)
            value = await gitHistory(workspace.rootPath, limit, skip)
          } catch (cause) {
            value = gitFailure(cause)
          }
          writeJson(res, 200, { ok: true, value })
          return
        }
        if (method === 'gitrollback') {
          if (req.method !== 'POST') {
            failure(res, 405, 'method-error', 'method not allowed')
            return
          }
          let payload
          try {
            payload = JSON.parse(await readBody(req))
          } catch (cause) {
            failure(res, 400, 'bad-request', cause instanceof Error ? cause.message : 'invalid body')
            return
          }
          const root = typeof payload?.root === 'string' ? payload.root : ''
          const path = typeof payload?.path === 'string' ? payload.path : ''
          if (root === '' || path === '') {
            failure(res, 400, 'bad-request', 'root and path are required')
            return
          }
          const workspace = await readWorkspaceRoot(root)
          if (workspace.error) {
            const [code, message, status] = workspace.error
            failure(res, status, code, message)
            return
          }
          let value
          try {
            value = await gitRollback(workspace.rootPath, path)
          } catch (cause) {
            const status = cause && Number.isInteger(cause.status) ? cause.status : 500
            const code = cause && typeof cause.code === 'string' ? cause.code : 'git-rollback-failed'
            failure(res, status, code, cause instanceof Error ? cause.message : String(cause))
            return
          }
          writeJson(res, 200, { ok: true, value })
          return
        }
        if (method === 'gitcommit') {
          if (req.method !== 'GET') {
            failure(res, 405, 'method-error', 'method not allowed')
            return
          }
          const url = new URL(req.url ?? '/', 'http://dsh.internal')
          const workspace = await readWorkspaceRoot(url)
          if (workspace.error) {
            const [code, message, status] = workspace.error
            failure(res, status, code, message)
            return
          }
          const rev = url.searchParams.get('rev') ?? ''
          if (!/^[0-9a-f]{4,40}$/i.test(rev)) {
            failure(res, 400, 'bad-request', 'a commit hash is required')
            return
          }
          let value
          try {
            value = await gitCommit(workspace.rootPath, rev)
          } catch (cause) {
            value = gitFailure(cause)
          }
          writeJson(res, 200, { ok: true, value })
          return
        }
        if (method === 'gitcommitdiff') {
          if (req.method !== 'GET') {
            failure(res, 405, 'method-error', 'method not allowed')
            return
          }
          const url = new URL(req.url ?? '/', 'http://dsh.internal')
          const workspace = await readWorkspaceRoot(url)
          if (workspace.error) {
            const [code, message, status] = workspace.error
            failure(res, status, code, message)
            return
          }
          const rev = url.searchParams.get('rev') ?? ''
          const path = url.searchParams.get('path') ?? ''
          if (!/^[0-9a-f]{4,40}$/i.test(rev) || path === '') {
            failure(res, 400, 'bad-request', 'rev and path are required')
            return
          }
          const target = resolve(workspace.rootPath, path)
          if (!inside(workspace.rootPath, target) || target === workspace.rootPath) {
            failure(res, 403, 'outside-workspace', 'refusing to read a diff outside the workspace')
            return
          }
          let value
          try {
            value = await commitFileDiff(workspace.rootPath, rev, path)
          } catch (cause) {
            value = { ...gitFailure(cause), rel: null, hunks: [], added: 0, removed: 0, empty: false }
          }
          writeJson(res, 200, { ok: true, value })
          return
        }
        if (method === 'diff') {
          if (req.method !== 'GET') {
            failure(res, 405, 'method-error', 'method not allowed')
            return
          }
          const url = new URL(req.url ?? '/', 'http://dsh.internal')
          const workspace = await readWorkspaceRoot(url)
          if (workspace.error) {
            const [code, message, status] = workspace.error
            failure(res, status, code, message)
            return
          }
          const rootPath = workspace.rootPath
          const path = url.searchParams.get('path') ?? ''
          if (path === '') {
            failure(res, 400, 'bad-request', 'path is required')
            return
          }
          const target = resolve(rootPath, path)
          if (!inside(rootPath, target) || target === rootPath) {
            failure(res, 403, 'outside-workspace', 'refusing to read a diff outside the workspace')
            return
          }
          let value
          try {
            value = await fileDiff(rootPath, target)
          } catch (cause) {
            value = { ...gitFailure(cause), rel: null, hunks: [], added: 0, removed: 0, empty: false }
          }
          writeJson(res, 200, { ok: true, value })
          return
        }
        if (method === 'reveal') {
          // GET is deliberate: the desktop shell can load the GUI from a
          // non-HTTP origin, where a cross-origin POST is rejected by the
          // Host's request guard. The existing read routes use GET and work
          // from that shell. POST stays supported for older clients.
          if (req.method !== 'GET' && req.method !== 'POST') {
            failure(res, 405, 'method-error', 'method not allowed')
            return
          }
          let root = ''
          let path = ''
          if (req.method === 'GET') {
            const url = new URL(req.url ?? '/', 'http://dsh.internal')
            root = url.searchParams.get('root') ?? ''
            path = url.searchParams.get('path') ?? ''
          } else {
            let payload
            try {
              payload = JSON.parse(await readBody(req))
            } catch (cause) {
              failure(res, 400, 'bad-request', cause instanceof Error ? cause.message : 'invalid body')
              return
            }
            root = typeof payload?.root === 'string' ? payload.root : ''
            path = typeof payload?.path === 'string' ? payload.path : ''
          }
          if (root === '' || path === '') {
            failure(res, 400, 'bad-request', 'root and path are required')
            return
          }
          const rootPath = resolve(root)
          const target = resolve(rootPath, path)
          revealLog({ event: 'request', method: req.method, root, path, rootPath, target })
          if (!inside(rootPath, target) || target === rootPath) {
            revealLog({ event: 'reject', reason: 'outside-workspace', rootPath, target })
            failure(res, 403, 'outside-workspace', 'refusing to reveal outside the workspace')
            return
          }
          let info
          try {
            info = await fsp.stat(target)
          } catch (cause) {
            revealLog({ event: 'reject', reason: 'not-found', target, message: cause instanceof Error ? cause.message : String(cause) })
            failure(res, 404, 'not-found', cause instanceof Error ? cause.message : 'path not found')
            return
          }
          if (!info.isFile() && !info.isDirectory()) {
            revealLog({ event: 'reject', reason: 'not-file-or-dir', target })
            failure(res, 400, 'bad-request', 'path is not a file or directory')
            return
          }
          try {
            await revealInFileManager(target)
            revealLog({ event: 'ok', target })
          } catch (cause) {
            revealLog({ event: 'failed', target, message: cause instanceof Error ? cause.message : String(cause) })
            failure(res, 500, 'reveal-failed', cause instanceof Error ? cause.message : String(cause))
            return
          }
          writeJson(res, 200, { ok: true, value: { revealed: true } })
          return
        }
        if (method === 'delete') {
          if (req.method !== 'POST') {
            failure(res, 405, 'method-error', 'method not allowed')
            return
          }
          let payload
          try {
            payload = JSON.parse(await readBody(req))
          } catch (cause) {
            failure(res, 400, 'bad-request', cause instanceof Error ? cause.message : 'invalid body')
            return
          }
          const root = typeof payload?.root === 'string' ? payload.root : ''
          const path = typeof payload?.path === 'string' ? payload.path : ''
          if (root === '' || path === '' || path.includes('\0')) {
            failure(res, 400, 'bad-request', 'root and path are required')
            return
          }
          const workspace = await readWorkspaceRoot(root)
          if (workspace.error) {
            const [code, message, status] = workspace.error
            failure(res, status, code, message)
            return
          }
          const rootPath = workspace.rootPath
          const target = resolve(rootPath, path)
          if (!inside(rootPath, target) || target === rootPath) {
            failure(res, 403, 'outside-workspace', 'refusing to delete outside the workspace')
            return
          }
          let info
          try {
            info = await fsp.lstat(target)
          } catch (cause) {
            const missing = cause && cause.code === 'ENOENT'
            failure(
              res,
              missing ? 404 : 500,
              missing ? 'not-found' : 'delete-failed',
              cause instanceof Error ? cause.message : String(cause),
            )
            return
          }
          if (info.isDirectory()) {
            failure(res, 400, 'not-a-file', 'refusing to delete a directory')
            return
          }
          try {
            await fsp.unlink(target)
          } catch (cause) {
            failure(res, 500, 'delete-failed', cause instanceof Error ? cause.message : String(cause))
            return
          }
          writeJson(res, 200, { ok: true, value: { deleted: true, path } })
          return
        }
        if (method === 'tasks') {
          if (req.method !== 'GET') {
            failure(res, 405, 'method-error', 'method not allowed')
            return
          }
          const url = new URL(req.url ?? '/', 'http://dsh.internal')
          const sessionId = (url.searchParams.get('sessionId') ?? '').trim()
          if (!TASK_SESSION_ID.test(sessionId)) {
            failure(res, 400, 'bad-request', 'a valid sessionId is required')
            return
          }
          let store
          try {
            store = await loadTaskStore()
          } catch (cause) {
            failure(res, 500, 'task-store-failed', cause instanceof Error ? cause.message : String(cause))
            return
          }
          writeJson(res, 200, { ok: true, value: taskSessionState(store, sessionId) })
          return
        }
        if (method === 'tasks/settings') {
          if (req.method !== 'POST') {
            failure(res, 405, 'method-error', 'method not allowed')
            return
          }
          let payload
          try {
            payload = JSON.parse(await readBody(req))
          } catch (cause) {
            failure(res, 400, 'bad-request', cause instanceof Error ? cause.message : 'invalid body')
            return
          }
          if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
            failure(res, 400, 'bad-request', 'a JSON object is required')
            return
          }
          try {
            const value = await withTaskStore((store) => {
              const input = payload.settings && typeof payload.settings === 'object' ? payload.settings : payload
              if (typeof input.turnConfirm === 'string') {
                if (!TURN_CONFIRM_MODES.includes(input.turnConfirm)) {
                  throw taskFailure(400, 'bad-request', 'turnConfirm must be always, tools or off')
                }
                store.settings.turnConfirm = input.turnConfirm
              }
              if (typeof input.autoCompact === 'boolean') store.settings.autoCompact = input.autoCompact
              if (typeof input.autoConfirm === 'boolean') store.settings.autoConfirm = input.autoConfirm
              return { settings: store.settings }
            })
            writeJson(res, 200, { ok: true, value })
            return
          } catch (cause) {
            const status = cause && Number.isInteger(cause.status) ? cause.status : 500
            const code = cause && typeof cause.code === 'string' ? cause.code : 'settings-failed'
            failure(res, status, code, cause instanceof Error ? cause.message : String(cause))
            return
          }
        }
        if (method === 'tasks/complete' || method === 'tasks/continue' || method === 'tasks/reject' || method === 'tasks/compact') {
          if (req.method !== 'POST') {
            failure(res, 405, 'method-error', 'method not allowed')
            return
          }
          let payload
          try {
            payload = JSON.parse(await readBody(req))
          } catch (cause) {
            failure(res, 400, 'bad-request', cause instanceof Error ? cause.message : 'invalid body')
            return
          }
          if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
            failure(res, 400, 'bad-request', 'a JSON object is required')
            return
          }
          const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId.trim() : ''
          if (!TASK_SESSION_ID.test(sessionId)) {
            failure(res, 400, 'bad-request', 'a valid sessionId is required')
            return
          }
          const id = typeof payload.id === 'string' ? payload.id.trim() : ''
          const agentForSession = () => (
            agentsService && typeof agentsService.get === 'function' ? agentsService.get(sessionId) : undefined
          )
          try {
            let value
            if (method === 'tasks/complete') {
              const handoff = typeof payload.handoff === 'string' ? payload.handoff : ''
              value = await withTaskStore((store) => {
                const task = confirmTaskInSession(store, sessionId, id, handoff)
                const settings = store.settings || TASK_SETTINGS_DEFAULTS
                // With automatic compaction switched off the card finishes at
                // once, so the bar shows "done" instead of "compacting".
                if (settings.autoCompact === false) task.compaction = null
                return { ...taskSessionState(store, sessionId), task }
              })
              const phase = value.task.compaction && value.task.compaction.status
              if (value.task.status === 'done' && value.task.compaction && (!phase || phase === 'queued' || phase === 'failed')) {
                scheduleTaskCompaction(sessionId, value.task.id)
              }
            } else if (method === 'tasks/reject') {
              value = await withTaskStore((store) => {
                const task = rejectTaskInSession(store, sessionId, id)
                return { ...taskSessionState(store, sessionId), task }
              })
            } else if (method === 'tasks/compact') {
              if (id === '') throw taskFailure(400, 'bad-request', 'task id is required')
              value = await withTaskStore((store) => {
                const task = taskById(store, sessionId, id)
                if (!task) throw taskFailure(404, 'task-not-found', 'task not found')
                if (task.status !== 'done') throw taskFailure(409, 'task-not-done', 'only completed tasks can be compacted')
                task.compaction = { status: 'queued', at: new Date().toISOString(), message: '', tokens: 0 }
                return { ...taskSessionState(store, sessionId), task }
              })
              scheduleTaskCompaction(sessionId, value.task.id)
            } else {
              if (id === '') throw taskFailure(400, 'bad-request', 'task id is required')
              value = await withTaskStore((store) => {
                const session = Object.prototype.hasOwnProperty.call(store.sessions, sessionId)
                  ? store.sessions[sessionId]
                  : null
                if (!session) throw taskFailure(404, 'task-not-found', 'session has no tasks')
                const task = session.tasks.find((item) => item.id === id)
                if (!task) throw taskFailure(404, 'task-not-found', 'task not found')
                if (task.status === 'done') throw taskFailure(400, 'task-completed', 'completed tasks cannot be continued')
                const previous = activeTaskOf(session)
                const now = new Date().toISOString()
                if (previous && previous.id !== task.id) {
                  previous.status = 'paused'
                  previous.updatedAt = now
                }
                task.status = 'active'
                task.updatedAt = now
                session.activeTaskId = task.id
                const memory = memoryTextFor(store, task.root)
                const injected = injectTaskContext(agentForSession(), task, memory)
                return { ...taskSessionState(store, sessionId), task, injected }
              })
            }
            writeJson(res, 200, { ok: true, value })
            return
          } catch (cause) {
            const status = cause && Number.isInteger(cause.status) ? cause.status : 500
            const code = cause && typeof cause.code === 'string' ? cause.code : 'task-failed'
            failure(res, status, code, cause instanceof Error ? cause.message : String(cause))
            return
          }
        }
        if (method !== 'write') {
          failure(res, 404, 'not-found', 'unknown idea-shell API method')
          return
        }
        if (req.method !== 'POST') {
          failure(res, 405, 'method-error', 'method not allowed')
          return
        }
        let payload
        try {
          payload = JSON.parse(await readBody(req))
        } catch (cause) {
          failure(res, 400, 'bad-request', cause instanceof Error ? cause.message : 'invalid body')
          return
        }
        const root = typeof payload?.root === 'string' ? payload.root : ''
        const path = typeof payload?.path === 'string' ? payload.path : ''
        const content = typeof payload?.content === 'string' ? payload.content : null
        if (root === '' || path === '' || content === null) {
          failure(res, 400, 'bad-request', 'root, path and content are required')
          return
        }
        const rootPath = resolve(root)
        const target = resolve(rootPath, path)
        if (!inside(rootPath, target) || target === rootPath) {
          failure(res, 403, 'outside-workspace', 'refusing to write outside the workspace')
          return
        }
        try {
          await fsp.writeFile(target, content, 'utf8')
        } catch (cause) {
          failure(res, 500, 'write-failed', cause instanceof Error ? cause.message : String(cause))
          return
        }
        writeJson(res, 200, { ok: true, value: { bytes: Buffer.byteLength(content) } })
      },
    }), 'idea-shell: workspace write route')
  })
}
