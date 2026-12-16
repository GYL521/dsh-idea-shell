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
import { execFile } from 'node:child_process'
import { promises as fsp } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep, dirname, basename } from 'node:path'
import { installSpeedFirstPolicy } from './speed-policy.js'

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

export function apply(ctx) {
  installSpeedFirstPolicy(ctx)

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
