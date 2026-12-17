/**
 * @local/idea-shell — an IDEA-style three-pane shell for the DSH Web GUI.
 *
 *   ┌─────────────────────┬─────────────────────────────────┬─────────────────────┐
 *   │ workspace file tree │ editor (view / edit / md)       │ workspace browser   │
 *   │                     │                                 ├─────────────────────┤
 *   │                     │                                 │ session tabs + chat │
 *   └─────────────────────┴─────────────────────────────────┴─────────────────────┘
 *
 * The center pane is a real editor: a highlighted read view, a plain-text
 * editing surface with line numbers and tab/indent behaviour, save through the
 * Host write route, and a self-contained Markdown renderer (preview / edit /
 * split) for .md documents. Typography follows the conversation's
 * `--dsh-content-font-size`, so the pane always matches the chat text size.
 *
 * It owns the 'root' slot: the shipped ui-layout row must be disabled for this
 * plugin, because a single slot has one occupant and the shipped frame already
 * declares the 'sidebar' / 'main' / 'rightbar' / 'shell.*' seats. This entry
 * re-declares the same six seats so every shipped panel (conversation, sidebar,
 * right sidebar) keeps working, and it re-implements the two services
 * ui-layout used to own: `ctx.layout` and the theme presenter.
 */
window.__ModuleLoader__.load({
  id: 'dsh-idea-shell',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const {
      useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore,
    } = React

    const LEFT_DEFAULT = 268
    const LEFT_MIN = 180
    const LEFT_MAX = 560
    const LEFT_RAIL = 30
    const RIGHT_DEFAULT = 460
    const RIGHT_MIN = 360
    const RIGHT_MAX = 720
    const RIGHT_RAIL = 34
    const WORK_RATIO = 0.30
    const WORK_MAX_RATIO = 0.55
    const WORK_MIN = 140
    const READ_LIMIT = 1500
    const READ_PAGE_LINES = 2000
    const STORAGE_KEY = 'dsh.idea-shell.layout.v4'
    const LEGACY_STORAGE_KEY = 'dsh.idea-shell.layout.v3'
    const FONT_KEY = 'dsh.idea-shell.fontSize.v1'
    const WRAP_KEY = 'dsh.idea-shell.wrap.v1'
    const MD_MODE_KEY = 'dsh.idea-shell.mdMode.v1'
    const CODE_MODE_KEY = 'dsh.idea-shell.codeMode.v1'
    const EXPLORER_VIEW_KEY = 'dsh.idea-shell.explorerView.v1'
    const TAB_CLOSED_KEY = 'dsh.idea-shell.tabsClosed.v1'
    // Kept from the old separate eye-care bundle so an existing on/off choice
    // survives the merge.
    const EYE_KEY = 'dsh.eye-care.enabled'
    const FONT_MIN_OFFSET = -4
    const FONT_MAX_OFFSET = 14
    /** Editing loads the file whole; past these caps the pane stays a paged preview. */
    const EDITOR_MAX_CHARS = 2_000_000
    const EDITOR_MAX_PAGES = 60
    const HIGHLIGHT_MAX_CHARS = 300_000

    const ROOT = '.'
    const TREE_POLL_MS = 2000

    const COPY = {
      files: '资源管理器',
      preview: '文件预览',
      workspace: '工作区',
      chat: '对话',
      empty: '从左侧选择一个文件以查看内容',
      emptyHint: '支持查看与编辑 · Markdown 可直接预览 · 字号跟随对话',
      emptyFile: '（空文件）',
      noWorkspace: '当前会话还没有工作区',
      loading: '加载中…',
      loadError: '读取失败',
      emptyDir: '（空目录）',
      truncated: '（列表已截断）',
      more: '加载更多',
      refresh: '重新加载文件并定位',
      sessions: '会话',
      sessionList: '会话与会话列表',
      nav: '导航',
      collapseNav: '收起导航侧边栏',
      expandNav: '展开导航侧边栏',
      collapseTree: '收起文件树',
      expandTree: '展开文件树',
      collapseWork: '收起工作区',
      expandWork: '展开工作区',
      resizeWork: '拖动调整工作区高度（双击恢复默认）',
      resizeRight: '拖动调整右栏宽度（双击恢复默认）',
      collapseRight: '隐藏右侧栏',
      expandRight: '展开右侧栏',
      expandPreview: '扩充会话空间',
      restorePreview: '恢复布局',
      collapseDock: '收起对话',
      expandDock: '展开对话',
      close: '关闭',
      unnamed: '未命名会话',
      edit: '编辑',
      readonly: '只读',
      save: '保存 (Ctrl+S)',
      saving: '保存中…',
      saved: '已保存',
      unsaved: '未保存',
      fontSmaller: '缩小字号',
      fontLarger: '放大字号',
      fontReset: '恢复为对话字号',
      wrapOn: '自动换行：开',
      wrapOff: '自动换行：关',
      toc: '目录',
      tocShow: '显示目录',
      tocHide: '隐藏目录',
      readonlyLarge: '文件超出编辑上限，仅以只读方式分页预览',
      discard: '有未保存的修改，确定放弃吗？',
      modePreview: '预览',
      modeEdit: '编辑',
      modeSplit: '分栏',
      modeRead: '源码',
      notText: '这不是可编辑的文本文件',
      notTextHint: '图片与二进制文件暂不支持在此编辑。',
      binary: '二进制文件',
      readFailed: '无法读取该文件',
      saveFailed: '保存失败',
      retry: '重试',
      copied: '已复制',
      copy: '复制代码',
      copyPath: '复制绝对路径',
      copiedPath: '已复制绝对路径',
      copyRelativePath: '复制相对路径',
      copiedRelativePath: '已复制相对路径',
      revealFile: '文件资源管理器打开',
      revealingFile: '正在打开资源管理器…',
      revealedFile: '已打开所在目录',
      revealFailed: '无法打开资源管理器',
      revealOutside: '文件不在当前工作区，无法在资源管理器中定位',
      deleteFile: '删除文件',
      deleteFileConfirm: '将永久删除文件「{path}」，磁盘上的内容会被移除。',
      deleteFileOpen: '该文件当前已打开，删除后会关闭对应标签。',
      deleteFileUnsaved: '该文件在编辑器中还有未保存的修改，删除后这些修改也会丢失。',
      deleteFileConfirmSuffix: '此操作不可撤销。确定继续吗？',
      deletedFile: '已删除',
      deleteFailed: '删除失败',
      chars: '字符',
      line: '行',
      col: '列',
      utf8: 'UTF-8',
      lf: 'LF',
      linesUnit: '行',
      splitHint: '编辑 / 预览',
      git: '版本控制',
      gitHistory: 'Git 历史',
      gitHistoryHint: '最近提交记录',
      gitHistoryEmpty: '这个仓库还没有提交记录',
      gitHistoryError: '无法读取提交历史',
      gitHistoryCount: '条提交',
      gitHistoryAuthor: '作者',
      gitHistoryTime: '提交时间',
      gitHistoryCopy: '复制完整提交号',
      gitHistoryFilter: '筛选提交说明、作者或提交号',
      gitHistoryNoMatch: '没有匹配的提交',
      gitHistoryLoadMore: '加载更多',
      gitHistoryLoading: '正在读取提交详情…',
      gitHistoryDetailError: '无法读取提交详情',
      gitHistoryFiles: '变更文件',
      gitHistoryNoFiles: '这次提交没有变更文件',
      gitHistoryCommitted: '提交于',
      gitHistoryDiff: '提交差异',
      gitHistoryDiffHint: '只读：与父提交比较',
      gitHistoryRootCommit: '根提交：显示完整文件内容',
      gitHistoryCopyHash: '复制提交号',
      gitHistoryCopied: '提交号已复制',
      gitClean: '工作区干净，没有待提交的更改',
      gitNotRepo: '当前工作区不是 Git 仓库',
      gitNoGit: '未找到 git 命令，无法读取版本状态',
      gitError: '无法读取 Git 状态',
      gitStaged: '已暂存',
      gitChanges: '更改',
      gitUntracked: '未跟踪',
      gitConflicts: '冲突',
      gitAhead: '领先',
      gitBehind: '落后',
      gitDetached: '游离 HEAD',
      gitOutside: '位于当前工作目录之外，无法在中间编辑器打开',
      gitDeleted: '文件已删除',
      gitOpen: '在编辑器中打开',
      gitViewDiff: '查看该文件的变更',
      gitRollback: '回滚更改',
      gitRollbackUntracked: '回滚（删除未跟踪文件）',
      gitRollbackNew: '回滚（移除新文件）',
      gitRollbackConflict: '回滚冲突（恢复到 HEAD）',
      gitRollbackConfirm: '将丢弃「{path}」的所有未提交改动（包括暂存区），并恢复到 HEAD 的内容。',
      gitRollbackUntrackedConfirm: '将删除未跟踪文件「{path}」，磁盘上的内容会被移除。',
      gitRollbackNewConfirm: '将移除新文件「{path}」并删除磁盘上的内容。',
      gitRollbackConflictConfirm: '将放弃「{path}」的冲突状态并恢复到 HEAD。',
      gitRollbackRenameConfirm: '将回滚重命名/移动：删除新路径「{path}」并恢复原路径「{orig}」。',
      gitRollbackUnsaved: '该文件在编辑器中还有未保存的修改，回滚后这些修改也会丢失。',
      gitRollbackConfirmSuffix: '此操作不可撤销。确定继续吗？',
      gitRolledBack: '已回滚',
      gitRollbackFailed: '回滚失败',
      gitRollbackOutside: '工作区外的文件不能在此回滚',
      taskDock: '任务',
      taskDockHint: '当前任务、完成与历史；任务卡由助手自动维护，项目记忆是工作区文件',
      taskCurrent: '当前任务',
      taskHistory: '历史任务',
      taskUntitled: '未命名任务',
      taskStatusActive: '进行中',
      taskStatusPaused: '已暂停',
      taskStatusPending: '待确认',
      taskStatusDone: '已完成',
      taskEmpty: '当前会话还没有任务卡，助手开始新工作时会自动创建。',
      taskNoHistory: '暂无历史任务',
      taskCancel: '取消',
      taskHandoff: '交接摘要',
      taskHandoffHint: '可留空，留空时按任务卡自动生成；摘要只保存在历史里。',
      taskHandoffPlaceholder: '可选：给下一个会话留一段交接说明…',
      taskResume: '继续',
      taskMemoryFile: '项目记忆：工作区 .dsh/idea-shell/memory.md',
      taskLoadError: '无法读取任务',
      taskError: '任务操作失败',
      taskUpdatedAt: '更新于',
      taskDockPendingHint: '任务已做完，等待你在输入框上方确认；确认后才会正式完成。',
      taskDockCompleteHint: '助手结束任务时会在输入框上方请求你确认完成。',
      taskConfirmTitle: '任务「{title}」做完了吗？',
      taskConfirmBody: '只有点「已完成」才会正式收尾；确认后会自动生成交接摘要并压缩会话上下文。',
      taskConfirmBodyAuto: '这一轮工作做完了吗？点「已完成」会记录一张任务卡并压缩会话；点「还没完成」只关掉本次提示。',
      taskConfirmYes: '已完成',
      taskConfirmNo: '还没完成',
      taskConfirmWorking: '正在总结并压缩会话…',
      taskConfirmDone: '已完成，会话已压缩',
      taskConfirmFinished: '已完成',
      taskConfirmRejected: '已回到进行中',
      taskConfirmClosed: '已关闭本次确认提示',
      taskConfirmFailed: '已完成，但压缩失败：{message}',
      taskConfirmRetry: '重试压缩',
      taskCompactBadge: '已压缩 {tokens} tokens',
      taskCompactFailedBadge: '压缩失败',
      taskConfirmDismiss: '知道了',
      taskConfirmError: '任务确认失败',
      settingsTitle: '开关',
      settingsTurnConfirm: '回复结束后询问是否完成',
      settingsTurnConfirmAlways: '每轮都问',
      settingsTurnConfirmTools: '仅用过工具的回合',
      settingsTurnConfirmOff: '关闭',
  settingsAutoCompact: '确认完成后自动压缩会话',
  settingsAutoConfirm: '每轮自动确认完成（轮末不再弹确认条，直接完成并压缩）',
      settingsSaved: '开关已保存',
      modeDiff: '变更',
      diffLoading: '正在读取变更…',
      diffEmpty: '该文件没有未提交的变更',
      diffFailed: '无法读取变更',
      diffUntracked: '新文件',
      diffNoRepo: '当前工作区不是 Git 仓库，无法显示变更',
      diffBinary: '二进制文件无法显示差异',
      diffTooLarge: '文件过大，无法显示差异',
      diffStaged: '已暂存',
      diffJump: '在编辑器中编辑此处',
      diffJumpHint: '点击任意一行，跳到编辑器中的对应位置继续编辑',
      diffBranch: '当前分支',
      diffTruncated: '变更过长，仅显示前面一部分',
      diffOutside: '该文件不在 Git 仓库内',
      resizeTree: '拖动调整宽度（双击恢复默认）',
      resizeNav: '拖动调整宽度（双击恢复默认）',
      tabsAria: '会话标签',
      tabDelete: '从标签栏移除（会话仍保留在工作区）',
      tabDone: '任务已完成，点击查看',
      tabRunning: '任务进行中',
      runStatus: '深度求索中',
      fileTabsAria: '打开的文件',
      fileTabClose: '关闭文件',
      fileTabPreview: '预览：下一次单击打开的文件会替换它',
      fileTabPin: '已固定：双击打开，不会被预览替换',
      navMore: '更多',
      navMoreTitle: '更多入口：插件、自动化任务',
      pluginPanel: '插件',
      schedulePanel: '自动化任务',
      newSession: '新会话',
      backToChat: '对话',
      noEntries: '暂无可用的入口',
      eyeOn: '护眼',
      eyeOff: '护眼',
      eyeOnHint: '护眼滤镜已开启，点击关闭',
      eyeOffHint: '开启护眼滤镜，降低画面蓝光',
    }

    const EXT_INFO = {
      md: ['MD', 'markdown', 'Markdown'],
      markdown: ['MD', 'markdown', 'Markdown'],
      mdx: ['MDX', 'markdown', 'MDX'],
      js: ['JS', 'javascript', 'JavaScript'],
      mjs: ['JS', 'javascript', 'JavaScript'],
      cjs: ['JS', 'javascript', 'JavaScript'],
      jsx: ['JSX', 'javascript', 'JavaScript'],
      ts: ['TS', 'typescript', 'TypeScript'],
      tsx: ['TSX', 'typescript', 'TypeScript'],
      mts: ['TS', 'typescript', 'TypeScript'],
      cts: ['TS', 'typescript', 'TypeScript'],
      json: ['JSON', 'json', 'JSON'],
      jsonc: ['JSON', 'json', 'JSON'],
      css: ['CSS', 'css', 'CSS'],
      scss: ['SCSS', 'css', 'SCSS'],
      less: ['LESS', 'css', 'Less'],
      html: ['HTML', 'html', 'HTML'],
      htm: ['HTML', 'html', 'HTML'],
      xml: ['XML', 'markup', 'XML'],
      svg: ['SVG', 'markup', 'SVG'],
      vue: ['VUE', 'html', 'Vue'],
      py: ['PY', 'python', 'Python'],
      java: ['JAVA', 'java', 'Java'],
      go: ['GO', 'go', 'Go'],
      rs: ['RS', 'rust', 'Rust'],
      c: ['C', 'c', 'C'],
      h: ['H', 'c', 'C'],
      cpp: ['C++', 'cpp', 'C++'],
      hpp: ['H++', 'cpp', 'C++'],
      cc: ['C++', 'cpp', 'C++'],
      cs: ['C#', 'csharp', 'C#'],
      kt: ['KT', 'kotlin', 'Kotlin'],
      rb: ['RB', 'ruby', 'Ruby'],
      php: ['PHP', 'php', 'PHP'],
      sql: ['SQL', 'sql', 'SQL'],
      sh: ['SH', 'shell', 'Shell'],
      bash: ['SH', 'shell', 'Shell'],
      zsh: ['SH', 'shell', 'Shell'],
      ps1: ['PS1', 'powershell', 'PowerShell'],
      yml: ['YML', 'yaml', 'YAML'],
      yaml: ['YML', 'yaml', 'YAML'],
      toml: ['TOML', 'toml', 'TOML'],
      ini: ['INI', 'ini', 'INI'],
      conf: ['CONF', 'ini', 'Config'],
      properties: ['PROP', 'ini', 'Properties'],
      txt: ['TXT', 'text', '纯文本'],
      log: ['LOG', 'text', '日志'],
      csv: ['CSV', 'text', 'CSV'],
      gitignore: ['GIT', 'text', 'Git Ignore'],
      env: ['ENV', 'text', 'Env'],
    }

    const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'avif', 'tif', 'tiff'])
    // Formats the shipped right-hand preview renders but this text editor
    // cannot; their session links keep going to the read-only preview column.
    const BINARY_PREVIEW_EXTS = new Set([
      'pdf', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx', 'odt', 'ods', 'odp',
      'zip', 'rar', '7z', 'gz', 'tgz', 'tar', 'bz2', 'xz',
      'exe', 'dll', 'so', 'dylib', 'bin', 'class', 'jar', 'wasm',
      'mp3', 'wav', 'ogg', 'flac', 'mp4', 'webm', 'mov', 'avi', 'mkv',
      'woff', 'woff2', 'ttf', 'otf', 'eot',
    ])

    function extensionOf(path) {
      const name = String(path ?? '').split('/').pop() ?? ''
      if (name.startsWith('.') && name.indexOf('.', 1) === -1) return name.slice(1).toLowerCase()
      const dot = name.lastIndexOf('.')
      if (dot <= 0) return ''
      return name.slice(dot + 1).toLowerCase()
    }

    function fileKind(path) {
      const ext = extensionOf(path)
      const info = EXT_INFO[ext]
      const name = String(path ?? '').split('/').pop() ?? ''
      if (info) {
        return {
          ext,
          badge: info[0],
          language: info[1],
          label: info[2],
          markdown: ext === 'md' || ext === 'markdown' || ext === 'mdx',
          image: IMAGE_EXTS.has(ext),
        }
      }
      if (IMAGE_EXTS.has(ext)) {
        return { ext, badge: ext.slice(0, 4).toUpperCase(), language: 'binary', label: '图片', markdown: false, image: true }
      }
      return {
        ext,
        badge: (ext || 'FILE').slice(0, 4).toUpperCase(),
        language: 'text',
        label: '纯文本',
        markdown: false,
        image: false,
      }
    }

    /* ── syntax highlighting ─────────────────────────────────────────── */

    const KEYWORDS = {
      javascript: new Set(('const let var function return if else for while do switch case break continue new class extends super this typeof instanceof in of try catch finally throw async await import from export default yield delete void static get set null true false undefined NaN').split(' ')),
      typescript: new Set(('const let var function return if else for while do switch case break continue new throws class extends super this typeof instanceof in of try catch finally throw async await import from export default yield delete void static get set null true false undefined interface type enum implements public private protected readonly declare namespace as keyof infer satisfies abstract').split(' ')),
      python: new Set(('def class return if elif else for while in not and or is None True False import from as pass break continue with try except finally raise lambda yield global nonlocal assert del async await match case self').split(' ')),
      java: new Set(('public private protected class interface extends implements new return if else for while do switch case break continue try catch finally throw throws static final void int long double float boolean char byte short String System out println this super import package abstract synchronized volatile transient native enum record').split(' ')),
      c: new Set(('int long double float char void unsigned signed short const static struct union enum typedef if else for while do switch case break continue return sizeof extern register volatile goto inline').split(' ')),
      cpp: new Set(('int long double float char void unsigned signed short const static struct union enum typedef class public private protected namespace using template typename virtual override final new delete return if else for while do switch case break continue try catch throw auto nullptr true false this sizeof').split(' ')),
      csharp: new Set(('public private protected internal class interface struct enum new return if else for foreach while do switch case break continue try catch finally throw static readonly const void int long double float bool string var using namespace async await true false null this base').split(' ')),
      go: new Set(('package import func type struct interface map chan var const return if else for range switch case default break continue go defer select nil true false int int64 float64 string bool byte rune').split(' ')),
      rust: new Set(('fn let mut pub use mod struct enum trait impl for in if else while loop match return self Self where async await move ref dyn crate super true false None Some Ok Err Result Option').split(' ')),
      ruby: new Set(('def class module end if elsif else unless while until for in do return yield begin rescue ensure raise self nil true false and or not require require_relative attr_accessor lambda proc puts').split(' ')),
      php: new Set(('function class public private protected static return if else elseif foreach for while do switch case break continue new try catch finally throw echo print namespace use require include true false null array string int float bool').split(' ')),
      kotlin: new Set(('fun val var class object interface data enum when if else for while do return try catch finally throw import package public private protected internal override open abstract companion this super true false null is as in by').split(' ')),
      sql: new Set(('select from where join left right inner outer on group by order having limit offset insert into values update set delete create table alter drop index view as and or not null is like in between distinct union all case when then else end asc desc').split(' ')),
      shell: new Set(('if then else elif fi for while do done case esac function return exit export local readonly unset shift source alias echo printf cd pwd set test true false').split(' ')),
      powershell: new Set(('function param if else elseif foreach for while do switch return try catch finally throw class enum new process begin end filter true false null').split(' ')),
      yaml: new Set(('true false null yes no on off').split(' ')),
      toml: new Set(('true false').split(' ')),
      json: new Set(('true false null').split(' ')),
      css: new Set([]),
      markup: new Set([]),
      mermaid: new Set(('graph flowchart sequenceDiagram classDiagram stateDiagram erDiagram gantt pie journey subgraph end click style classDef linkStyle').split(' ')),
    }

    const LINE_COMMENT = new Set(['python', 'shell', 'powershell', 'yaml', 'toml', 'ruby', 'mermaid'])

    function classifyWord(word, language, nextText) {
      const keywords = KEYWORDS[language]
      if (keywords && keywords.has(word)) return 'tok-k'
      if (/^\s*\(/.test(nextText) && !/^(if|for|while|switch|catch|with|return|typeof|sizeof)$/.test(word)) return 'tok-f'
      if (/^[A-Z][A-Za-z0-9_]{1,}$/.test(word)
        && ['javascript', 'typescript', 'java', 'c', 'cpp', 'csharp', 'rust', 'go'].includes(language)) return 'tok-t'
      return ''
    }

    function scanCodeLine(line, language, state) {
      const tokens = []
      const push = (text, cls) => {
        if (text !== '') tokens.push({ t: text, c: cls || '' })
      }
      let index = 0
      const lineComment = LINE_COMMENT.has(language) ? '#' : (language === 'markup' ? null : '//')
      while (index < line.length) {
        if (state.blockComment) {
          const end = line.indexOf('*/', index)
          if (end === -1) {
            push(line.slice(index), 'tok-c')
            return tokens
          }
          push(line.slice(index, end + 2), 'tok-c')
          index = end + 2
          state.blockComment = false
          continue
        }
        if (state.triple) {
          const end = line.indexOf(state.triple, index)
          if (end === -1) {
            push(line.slice(index), 'tok-s')
            return tokens
          }
          push(line.slice(index, end + state.triple.length), 'tok-s')
          index = end + state.triple.length
          state.triple = null
          continue
        }
        const ch = line[index]
        if (lineComment && line.startsWith(lineComment, index)) {
          push(line.slice(index), 'tok-c')
          break
        }
        if (ch === '/' && line[index + 1] === '*') {
          state.blockComment = true
          push('/*', 'tok-c')
          index += 2
          continue
        }
        if (ch === '"' || ch === "'" || ch === '`') {
          if (language === 'python' && line.startsWith(ch.repeat(3), index)) {
            state.triple = ch.repeat(3)
            const end = line.indexOf(state.triple, index + 3)
            if (end === -1) {
              push(line.slice(index), 'tok-s')
              return tokens
            }
            push(line.slice(index, end + 3), 'tok-s')
            index = end + 3
            continue
          }
          let cursor = index + 1
          while (cursor < line.length) {
            if (line[cursor] === '\\') {
              cursor += 2
              continue
            }
            if (line[cursor] === ch) {
              cursor += 1
              break
            }
            cursor += 1
          }
          push(line.slice(index, cursor), 'tok-s')
          index = cursor
          continue
        }
        if (ch >= '0' && ch <= '9' && (index === 0 || !/[\w$]/.test(line[index - 1]))) {
          const match = /^(?:0[xX][0-9a-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(line.slice(index))
          if (match) {
            push(match[0], 'tok-n')
            index += match[0].length
            continue
          }
        }
        if (/[A-Za-z_$\u4e00-\u9fa5]/.test(ch)) {
          const match = /^[A-Za-z_$\u4e00-\u9fa5][\w$\u4e00-\u9fa5]*/.exec(line.slice(index))
          if (match) {
            const word = match[0]
            push(word, classifyWord(word, language, line.slice(index + word.length)))
            index += word.length
            continue
          }
        }
        push(ch, '')
        index += 1
      }
      return tokens
    }

    function highlightMarkupLine(line) {
      const tokens = []
      const push = (text, cls) => {
        if (text !== '') tokens.push({ t: text, c: cls || '' })
      }
      let cursor = 0
      const pattern = /<!--[\s\S]*?-->|<\/?[A-Za-z][^>]*>/g
      let match
      while ((match = pattern.exec(line)) !== null) {
        push(line.slice(cursor, match.index), '')
        const chunk = match[0]
        if (chunk.startsWith('<!--')) {
          push(chunk, 'tok-c')
        } else {
          const open = /^<(\/?)([A-Za-z][\w:-]*)([\s\S]*?)(\/?)>$/.exec(chunk)
          if (!open) {
            push(chunk, 'tok-tag')
          } else {
            push('<' + open[1], 'tok-p')
            push(open[2], 'tok-tag')
            const attrs = open[3] || ''
            const attrPattern = /([A-Za-z_:][\w:.-]*)(\s*=\s*)("[^"]*"|'[^']*')?/g
            let attr
            let last = 0
            while ((attr = attrPattern.exec(attrs)) !== null) {
              push(attrs.slice(last, attr.index), '')
              push(attr[1], 'tok-a')
              push(attr[2], 'tok-p')
              if (attr[3]) push(attr[3], 'tok-s')
              last = attrPattern.lastIndex
            }
            push(attrs.slice(last), '')
            push(open[4] + '>', 'tok-p')
          }
        }
        cursor = match.index + chunk.length
      }
      push(line.slice(cursor), '')
      return tokens
    }

    function highlightToLines(code, language) {
      const text = String(code ?? '')
      const lines = text.split('\n')
      if (language === 'markup') return lines.map(highlightMarkupLine)
      const state = { blockComment: false, triple: null }
      return lines.map((line) => scanCodeLine(line, language, state))
    }

    function tokensToNodes(tokens, keyPrefix) {
      return tokens.map((token, index) => (
        token.c
          ? h('span', { key: keyPrefix + index, className: token.c }, token.t)
          : token.t
      ))
    }

    /* ── markdown renderer ───────────────────────────────────────────── */

    const MD_FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/

    function slugify(text) {
      return String(text ?? '')
        .replace(/[`*_~[\]()#!]/g, '')
        .replace(/[^\p{L}\p{N}\s-]/gu, '')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, '-')
        .slice(0, 64) || 'section'
    }

    function markdownHeadingText(source) {
      return String(source ?? '')
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/`+([^`]*)`+/g, '$1')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/__([^_]+)__/g, '$1')
        .replace(/~~([^~]+)~~/g, '$1')
        .replace(/\*([^*\n]+)\*/g, '$1')
        .replace(/_([^_\n]+)_/g, '$1')
        .replace(/<[^>]+>/g, '')
        .trim() || String(source ?? '')
    }

    function listMatch(line) {
      const match = /^(\s*)([-*+]|\d{1,4}[.)])\s+(.*)$/.exec(line)
      if (!match) return null
      const indent = match[1].replace(/\t/g, '    ').length
      return {
        indent,
        marker: match[2],
        ordered: /^\d/.test(match[2]),
        content: match[3],
      }
    }

    function isTableSeparator(line) {
      return /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(line) && line.includes('-')
    }

    function splitTableRow(line) {
      let text = line.trim()
      if (text.startsWith('|')) text = text.slice(1)
      if (text.endsWith('|')) text = text.slice(0, -1)
      const cells = []
      let current = ''
      let escaped = false
      for (const ch of text) {
        if (escaped) {
          current += ch
          escaped = false
        } else if (ch === '\\') {
          escaped = true
        } else if (ch === '|') {
          cells.push(current.trim())
          current = ''
        } else {
          current += ch
        }
      }
      cells.push(current.trim())
      return cells
    }

    function splitLines(text) {
      return String(text ?? '').replace(/\r\n?/g, '\n').split('\n')
    }

    function startsBlock(line) {
      if (/^\s*$/.test(line)) return true
      if (MD_FENCE.test(line)) return true
      if (/^ {0,3}#{1,6}\s+/.test(line)) return true
      if (/^ {0,3}((\*\s*){3,}|(-\s*){3,}|(_\s*){3,})$/.test(line)) return true
      if (/^ {0,3}>/.test(line)) return true
      if (listMatch(line)) return true
      if (line.includes('|')) return true
      return false
    }

    function resolveRelativePath(currentPath, target) {
      const url = String(target ?? '').trim()
      if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return null
      if (url.startsWith('#')) return null
      const clean = decodeURIComponent(url.split('#')[0].split('?')[0])
      if (!clean) return null
      const base = String(currentPath ?? '').split('/').slice(0, -1)
      const parts = clean.replace(/\\/g, '/').split('/')
      for (const part of parts) {
        if (part === '' || part === '.') continue
        if (part === '..') {
          if (base.length === 0) return null
          base.pop()
        } else {
          base.push(part)
        }
      }
      return base.join('/')
    }

    function renderInline(text, ctx, keyPrefix) {
      const source = String(text ?? '')
      if (source === '') return []
      const nodes = []
      let last = 0
      let index = 0
      const pattern = /(`+)([\s\S]*?)\1|!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|(\*\*|__)([\s\S]+?)\7|~~([\s\S]+?)~~|\*([^*\n]+)\*|_([^_\n]+)_|(https?:\/\/[^\s<)）]+)/g
      let match
      while ((match = pattern.exec(source)) !== null) {
        if (match.index > last) nodes.push(source.slice(last, match.index))
        const key = keyPrefix + 'i' + (index++)
        if (match[2] !== undefined && match[1]) {
          nodes.push(h('code', { key }, match[2]))
        } else if (match[3] !== undefined) {
          const alt = match[3]
          const url = match[4]
          if (/^https?:\/\//i.test(url)) {
            nodes.push(h('img', { key, src: url, alt, loading: 'lazy' }))
          } else {
            nodes.push(h('span', { key, className: 'idea-img-fallback', title: url }, '［图片：' + (alt || url) + '］'))
          }
        } else if (match[5] !== undefined) {
          nodes.push(markdownLink(match[5], match[6], ctx, key))
        } else if (match[8] !== undefined) {
          nodes.push(h('strong', { key }, renderInline(match[8], ctx, key + 'b')))
        } else if (match[9] !== undefined) {
          nodes.push(h('del', { key }, renderInline(match[9], ctx, key + 'd')))
        } else if (match[10] !== undefined) {
          nodes.push(h('em', { key }, renderInline(match[10], ctx, key + 'e')))
        } else if (match[11] !== undefined) {
          nodes.push(h('em', { key }, renderInline(match[11], ctx, key + 'e')))
        } else if (match[12] !== undefined) {
          nodes.push(h('a', {
            key,
            href: match[12],
            target: '_blank',
            rel: 'noopener noreferrer',
          }, match[12]))
        }
        last = pattern.lastIndex
      }
      if (last < source.length) nodes.push(source.slice(last))
      return nodes
    }

    function markdownLink(label, url, ctx, key) {
      const external = /^https?:\/\//i.test(url) || /^mailto:/i.test(url)
      const anchor = url.startsWith('#')
      const onClick = (event) => {
        if (external) return
        event.preventDefault()
        if (anchor) {
          const id = decodeURIComponent(url.slice(1))
          const element = document.getElementById(id)
          if (element) element.scrollIntoView({ behavior: 'smooth', block: 'start' })
          return
        }
        const resolved = resolveRelativePath(ctx.path, url)
        if (resolved) ctx.openFile(resolved)
      }
      return h('a', {
        key,
        href: external || anchor ? url : '#',
        ...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {}),
        title: external ? url : (resolveRelativePath(ctx.path, url) || url),
        onClick,
      }, renderInline(label, ctx, key + 'l'))
    }

    function CopyButton({ text }) {
      const [copied, setCopied] = useState(false)
      const copy = () => {
        const done = () => {
          setCopied(true)
          window.setTimeout(() => setCopied(false), 1200)
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(done, () => {})
        }
      }
      return h('button', {
        className: 'idea-copybtn',
        type: 'button',
        title: COPY.copy,
        onClick: copy,
      }, copied ? COPY.copied : COPY.copy)
    }

    function MarkdownCodeBlock({ code, info }) {
      const language = normalizeLanguage(info)
      const highlighted = useMemo(() => {
        if (!language || code.length > 120_000) return null
        return highlightToLines(code, language)
      }, [code, language])
      return h('div', { className: 'idea-md-codeblock' },
        h('div', { className: 'idea-md-codehead' },
          h('span', null, info || 'text'),
          h(CopyButton, { text: code }),
        ),
        h('pre', { className: 'idea-md-pre' },
          h('code', null,
            highlighted
              ? highlighted.map((tokens, index) => h('div', { key: index, className: 'idea-line' },
                tokens.length ? tokensToNodes(tokens, 'h' + index) : '\u00A0'))
              : code,
          ),
        ),
      )
    }

    function renderMarkdownBlocks(lines, ctx) {
      const out = []
      let index = 0
      while (index < lines.length) {
        const line = lines[index]
        if (/^\s*$/.test(line)) {
          index += 1
          continue
        }
        if (/^\s*<!--/.test(line)) {
          let cursor = index
          while (cursor < lines.length && !lines[cursor].includes('-->')) cursor += 1
          index = cursor + 1
          continue
        }
        const fence = MD_FENCE.exec(line)
        if (fence) {
          const marker = fence[1]
          const info = fence[2] || ''
          const close = new RegExp('^ {0,3}' + (marker[0] === '`' ? '`{3,}' : '~{3,}') + '\\s*$')
          const code = []
          index += 1
          while (index < lines.length && !close.test(lines[index])) {
            code.push(lines[index])
            index += 1
          }
          if (index < lines.length) index += 1
          out.push(h(MarkdownCodeBlock, { key: 'b' + out.length, code: code.join('\n'), info }))
          continue
        }
        const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line)
        if (heading) {
          const level = heading[1].length
          const id = ctx.slug(heading[2])
          ctx.headings.push({ id, level, text: markdownHeadingText(heading[2]) })
          out.push(h('h' + level, { key: 'b' + out.length, id }, renderInline(heading[2], ctx, 'b' + out.length)))
          index += 1
          continue
        }
        if (/^ {0,3}((\*\s*){3,}|(-\s*){3,}|(_\s*){3,})$/.test(line)) {
          out.push(h('hr', { key: 'b' + out.length }))
          index += 1
          continue
        }
        if (/^ {0,3}>/.test(line)) {
          const quoted = []
          while (index < lines.length) {
            if (/^ {0,3}>/.test(lines[index])) {
              quoted.push(lines[index].replace(/^ {0,3}>\s?/, ''))
              index += 1
            } else if (/^\s*$/.test(lines[index]) && index + 1 < lines.length && /^ {0,3}>/.test(lines[index + 1])) {
              quoted.push('')
              index += 1
            } else {
              break
            }
          }
          out.push(h('blockquote', { key: 'b' + out.length }, renderMarkdownBlocks(quoted, ctx)))
          continue
        }
        if (line.includes('|') && index + 1 < lines.length && isTableSeparator(lines[index + 1])) {
          const header = splitTableRow(line)
          const separator = splitTableRow(lines[index + 1])
          const align = header.map((_, cellIndex) => {
            const cell = (separator[cellIndex] || '').trim()
            const left = cell.startsWith(':')
            const right = cell.endsWith(':')
            if (left && right) return 'center'
            if (right) return 'right'
            if (left) return 'left'
            return undefined
          })
          index += 2
          const rows = []
          while (index < lines.length && lines[index].includes('|') && !/^\s*$/.test(lines[index])) {
            rows.push(splitTableRow(lines[index]))
            index += 1
          }
          out.push(h('table', { key: 'b' + out.length },
            h('thead', null, h('tr', null, header.map((cell, cellIndex) => h('th', {
              key: cellIndex,
              style: align[cellIndex] ? { textAlign: align[cellIndex] } : undefined,
            }, renderInline(cell, ctx, 'th' + cellIndex))))),
            rows.length
              ? h('tbody', null, rows.map((row, rowIndex) => h('tr', { key: rowIndex },
                row.map((cell, cellIndex) => h('td', {
                  key: cellIndex,
                  style: align[cellIndex] ? { textAlign: align[cellIndex] } : undefined,
                }, renderInline(cell, ctx, 'td' + rowIndex + '-' + cellIndex))))))
              : null,
          ))
          continue
        }
        const list = listMatch(line)
        if (list) {
          const parsed = parseMarkdownList(lines, index, ctx)
          out.push(h(parsed.ordered ? 'ol' : 'ul', { key: 'b' + out.length }, parsed.items))
          index = parsed.next
          continue
        }
        const paragraph = [line]
        index += 1
        while (index < lines.length && !startsBlock(lines[index])) {
          paragraph.push(lines[index])
          index += 1
        }
        const inline = []
        paragraph.forEach((entry, entryIndex) => {
          if (entryIndex > 0) inline.push(h('br', { key: 'br' + entryIndex }))
          inline.push(...renderInline(entry, ctx, 'p' + out.length + '-' + entryIndex))
        })
        out.push(h('p', { key: 'b' + out.length }, inline))
      }
      return out
    }

    function parseMarkdownList(lines, start, ctx) {
      const first = listMatch(lines[start])
      const ordered = first.ordered
      const items = []
      let index = start
      while (index < lines.length) {
        const match = listMatch(lines[index])
        if (!match || match.indent !== first.indent || match.ordered !== ordered) break
        const itemLines = [match.content]
        let cursor = index + 1
        while (cursor < lines.length) {
          const next = listMatch(lines[cursor])
          if (next && next.indent <= match.indent) break
          if (/^\s*$/.test(lines[cursor])) {
            const after = cursor + 1
            if (after < lines.length && (listMatch(lines[after])?.indent > match.indent || /^\s{2,}\S/.test(lines[after]))) {
              itemLines.push('')
              cursor += 1
              continue
            }
            break
          }
          itemLines.push(lines[cursor].replace(new RegExp('^\\s{0,' + (match.indent + 4) + '}'), ''))
          cursor += 1
        }
        items.push(itemLines)
        index = cursor
      }
      const children = items.map((itemLines, itemIndex) => {
        let content = itemLines[0]
        let checkbox = null
        const task = /^\[([ xX])\]\s+(.*)$/.exec(content)
        if (task) {
          checkbox = h('input', {
            key: 'cb',
            type: 'checkbox',
            checked: task[1].toLowerCase() === 'x',
            disabled: true,
          })
          content = task[2]
        }
        const rest = itemLines.slice(1)
        return h('li', { key: itemIndex },
          checkbox,
          renderInline(content, ctx, 'li' + itemIndex),
          rest.some((entry) => entry.trim() !== '') ? renderMarkdownBlocks(rest, ctx) : null,
        )
      })
      return { ordered, items: children, next: index }
    }

    function renderMarkdown(text, path, openFile) {
      const lines = splitLines(text)
      const slugs = new Map()
      const ctx = {
        path,
        openFile: typeof openFile === 'function' ? openFile : () => {},
        headings: [],
        slug(source) {
          const base = slugify(source)
          const seen = (slugs.get(base) || 0) + 1
          slugs.set(base, seen)
          return seen === 1 ? base : base + '-' + seen
        },
      }
      let index = 0
      const out = []
      if (/^---\s*$/.test(lines[0] || '')) {
        let end = -1
        for (let cursor = 1; cursor < Math.min(lines.length, 60); cursor += 1) {
          if (/^(---|\.\.\.)\s*$/.test(lines[cursor])) {
            end = cursor
            break
          }
        }
        if (end > 0) {
          out.push(h('pre', { key: 'frontmatter', className: 'idea-frontmatter' }, lines.slice(1, end).join('\n')))
          index = end + 1
        }
      }
      return { nodes: out.concat(renderMarkdownBlocks(lines.slice(index), ctx)), headings: ctx.headings }
    }

    function MarkdownPreview({ nodes, headings, scrollRef, tocOpen, onCollapseToc }) {
      const [activeId, setActiveId] = useState(() => headings[0]?.id ?? null)
      const tocListRef = useRef(null)
      const headingIds = useMemo(() => headings.map((heading) => heading.id), [headings])
      const minLevel = useMemo(
        () => headings.reduce((lowest, heading) => Math.min(lowest, heading.level), 7),
        [headings],
      )
      const findHeading = useCallback((id) => {
        const root = scrollRef.current
        if (!root) return null
        const selector = window.CSS && typeof window.CSS.escape === 'function'
          ? '#' + window.CSS.escape(id)
          : '[id="' + String(id).replace(/["\\]/g, '\\$&') + '"]'
        return root.querySelector(selector)
      }, [scrollRef])

      useEffect(() => {
        if (!tocOpen || headingIds.length === 0) return undefined
        const root = scrollRef.current
        if (!root) return undefined
        let frame = 0
        const update = () => {
          frame = 0
          const max = root.scrollHeight - root.clientHeight
          let current = headingIds[0]
          if (max > 0 && root.scrollTop >= max - 2) {
            current = headingIds[headingIds.length - 1]
          } else {
            const cutoff = root.getBoundingClientRect().top + 28
            for (const id of headingIds) {
              const element = findHeading(id)
              if (!element) continue
              if (element.getBoundingClientRect().top <= cutoff) current = id
              else break
            }
          }
          setActiveId((value) => (value === current ? value : current))
        }
        const schedule = () => {
          if (frame) return
          frame = window.requestAnimationFrame(update)
        }
        update()
        root.addEventListener('scroll', schedule, { passive: true })
        return () => {
          root.removeEventListener('scroll', schedule)
          if (frame) window.cancelAnimationFrame(frame)
        }
      }, [tocOpen, headingIds, findHeading, scrollRef])

      useEffect(() => {
        if (!tocOpen || !activeId) return
        const list = tocListRef.current
        if (!list) return
        const row = list.querySelector('[data-active]')
        if (!row) return
        const listRect = list.getBoundingClientRect()
        const rowRect = row.getBoundingClientRect()
        if (rowRect.top < listRect.top) list.scrollTop -= listRect.top - rowRect.top
        else if (rowRect.bottom > listRect.bottom) list.scrollTop += rowRect.bottom - listRect.bottom
      }, [activeId, tocOpen])

      const jumpTo = useCallback((id) => {
        const root = scrollRef.current
        const target = findHeading(id)
        if (!root || !target) return
        const top = root.scrollTop + target.getBoundingClientRect().top - root.getBoundingClientRect().top - 12
        root.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
        setActiveId(id)
      }, [findHeading, scrollRef])

      return h('div', { className: 'idea-md-layout' },
        tocOpen && headings.length > 0 ? h('nav', { className: 'idea-md-toc', 'aria-label': COPY.toc },
          h('div', { className: 'idea-md-toc-head' },
            h('span', null, COPY.toc),
            h('button', {
              type: 'button',
              className: 'idea-md-toc-close',
              title: COPY.tocHide,
              'aria-label': COPY.tocHide,
              onClick: onCollapseToc,
            }, h(Icon, { name: 'close', size: 12 })),
          ),
          h('div', { className: 'idea-md-toc-list', ref: tocListRef },
            headings.map((heading) => h('button', {
              key: heading.id,
              type: 'button',
              className: 'idea-md-toc-row',
              title: heading.text,
              'data-active': activeId === heading.id ? '' : undefined,
              'aria-current': activeId === heading.id ? 'location' : undefined,
              style: { paddingLeft: 9 + Math.max(0, heading.level - minLevel) * 12 },
              onClick: () => jumpTo(heading.id),
            }, heading.text)),
          ),
        ) : null,
        h('div', { className: 'idea-md-main' },
          h('div', { className: 'idea-scroll', ref: scrollRef },
            h('article', { className: 'idea-doc' }, nodes)),
        ),
      )
    }

    function normalizeLanguage(value) {
      const name = String(value || '').trim().toLowerCase()
      if (!name) return ''
      const aliases = {
        js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
        ts: 'typescript', tsx: 'typescript',
        py: 'python', sh: 'shell', bash: 'shell', zsh: 'shell',
        ps1: 'powershell', ps: 'powershell',
        yml: 'yaml', htm: 'markup', html: 'markup', xml: 'markup', svg: 'markup', vue: 'markup',
        md: 'markdown', markdown: 'markdown',
        rs: 'rust', kt: 'kotlin', rb: 'ruby', cs: 'csharp',
        cpp: 'cpp', 'c++': 'cpp', hpp: 'cpp', h: 'c',
      }
      const resolved = aliases[name] || name
      if (resolved === 'markdown') return ''
      if (resolved === 'text' || resolved === 'plaintext' || resolved === 'txt') return ''
      if (!KEYWORDS[resolved] && resolved !== 'markup') return ''
      return resolved
    }

    /* ── layout persistence helpers ─────────────────────────────────── */

    function readLayout() {
      try {
        // v4 moved the workspace/session into the right column. The v3 values
        // for the old bottom dock and left navigation cannot be mapped, but the
        // explorer width and collapse state still apply.
        const raw = window.localStorage.getItem(STORAGE_KEY)
          || window.localStorage.getItem(LEGACY_STORAGE_KEY)
        if (!raw) return null
        const parsed = JSON.parse(raw)
        if (!parsed || typeof parsed !== 'object') return null
        return parsed
      } catch {
        return null
      }
    }

    function saveLayout(value) {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value))
      } catch {
        /* ignore quota / privacy errors */
      }
    }

    function clamp(value, min, max) {
      if (!Number.isFinite(value)) return min
      return Math.min(Math.max(value, min), Math.max(min, max))
    }

    /** One persisted editor preference (font offset / wrapping / mode). */
    function readPreference(key, fallback) {
      try {
        const raw = window.localStorage.getItem(key)
        return raw === null ? fallback : raw
      } catch {
        return fallback
      }
    }

    function savePreference(key, value) {
      try {
        window.localStorage.setItem(key, String(value))
      } catch {
        /* ignore quota / privacy errors */
      }
    }

    /** Sessions the user closed from the tab strip. Closing is a strip-local
     *  affordance: the Session itself stays in the workspace and reopens here
     *  as soon as it becomes the active conversation again. */
    function readClosedTabs() {
      try {
        const raw = window.localStorage.getItem(TAB_CLOSED_KEY)
        const parsed = raw ? JSON.parse(raw) : null
        if (!Array.isArray(parsed)) return []
        return parsed.filter((id) => typeof id === 'string' && id !== '')
      } catch {
        return []
      }
    }

    function saveClosedTabs(ids) {
      try {
        window.localStorage.setItem(TAB_CLOSED_KEY, JSON.stringify(ids.slice(-40)))
      } catch {
        /* ignore quota / privacy errors */
      }
    }

    function readNumberPreference(key, fallback) {
      const raw = Number(readPreference(key, String(fallback)))
      return Number.isFinite(raw) ? raw : fallback
    }

    /**
     * Absolute URL of one of this plugin's own Host routes, resolved against the
     * page base: a leading slash would pin the request to the origin root and
     * escape a reverse-proxy prefix (and, in the Electron shell, the dsh-app://
     * forwarder that reaches the Host same-origin).
     */
    function apiUrl(name) {
      const base = typeof document !== 'undefined' && document.baseURI ? document.baseURI : 'http://dsh.internal/'
      return new URL('idea-shell/api/' + name, base).toString()
    }

    /** Saves one workspace file through the Host write route. */
    async function saveWorkspaceFile(root, path, content) {
      const response = await fetch(apiUrl('write'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ root, path, content }),
      })
      let payload = null
      try {
        payload = await response.json()
      } catch {
        payload = null
      }
      if (!response.ok || !payload || payload.ok !== true) {
        const message = payload && payload.error && payload.error.message
        throw new Error(message || '保存失败 (HTTP ' + response.status + ')')
      }
      return payload.value ?? null
    }

    /**
     * Asks the Host to select a workspace path in the desktop file manager.
     * Browsers cannot launch Explorer directly, so this goes through the same
     * confined route as save/diff.
     */
    async function revealWorkspacePath(root, path) {
      // Use GET for the same reason as the git/history reads: the desktop
      // shell may load the GUI from a non-HTTP origin, and its request guard
      // rejects cross-origin POSTs while allowing these same-origin GETs.
      const url = new URL('idea-shell/api/reveal', document.baseURI)
      url.searchParams.set('root', root)
      url.searchParams.set('path', path)
      const response = await fetch(url, { cache: 'no-store' })
      let payload = null
      try {
        payload = await response.json()
      } catch {
        payload = null
      }
      if (!response.ok || !payload || payload.ok !== true) {
        const message = payload && payload.error && payload.error.message
        throw new Error(message || '打开资源管理器失败 (HTTP ' + response.status + ')')
      }
      return payload.value ?? null
    }

    /** Permanently deletes one workspace file through the Host delete route. */
    async function deleteWorkspaceFile(root, path) {
      const response = await fetch(apiUrl('delete'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ root, path }),
      })
      let payload = null
      try {
        payload = await response.json()
      } catch {
        payload = null
      }
      if (!response.ok || !payload || payload.ok !== true) {
        const message = payload && payload.error && payload.error.message
        throw new Error(message || (COPY.deleteFailed + ' (HTTP ' + response.status + ')'))
      }
      return payload.value ?? null
    }

    /** Read the task cards for one session. */
    async function fetchTaskState(sessionId) {
      const url = new URL(apiUrl('tasks'))
      url.searchParams.set('sessionId', sessionId)
      const response = await fetch(url, { cache: 'no-store' })
      let payload = null
      try {
        payload = await response.json()
      } catch {
        payload = null
      }
      if (!response.ok || !payload || payload.ok !== true) {
        const message = payload && payload.error && payload.error.message
        throw new Error(message || (COPY.taskLoadError + ' (HTTP ' + response.status + ')'))
      }
      return payload.value ?? null
    }

    /** One task mutation (`complete` or `continue`). */
    async function taskRequest(name, body) {
      const response = await fetch(apiUrl('tasks/' + name), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      let payload = null
      try {
        payload = await response.json()
      } catch {
        payload = null
      }
      if (!response.ok || !payload || payload.ok !== true) {
        const message = payload && payload.error && payload.error.message
        throw new Error(message || (COPY.taskError + ' (HTTP ' + response.status + ')'))
      }
      return payload.value ?? null
    }

    /** Splits a Remote failure into a human sentence. */
    const ERRORS = {
      'workspace-file/not-found': '文件不存在',
      'workspace-file/outside-workspace': '该路径在工作区之外',
      'workspace-file/too-large': '文件过大，无法预览',
      'workspace-file/not-text': '不是文本文件，无法预览',
      'workspace-file/not-regular-file': '不是普通文件',
      'workspace-file/not-directory': '不是目录',
      'workspace-file/search-failed': '搜索失败',
      'gateway/cancelled': '已取消',
    }

    function errorText(error) {
      if (!error) return COPY.loadError
      const code = error.code ?? error.data?.code ?? error.message
      if (typeof code === 'string' && ERRORS[code]) return ERRORS[code]
      if (typeof error.message === 'string' && error.message) return error.message
      return code ? String(code) : COPY.loadError
    }

    /**
     * Decode one session file resource address:
     *   dsh-resource://file/session/<sessionId>/<encoded relative path>
     * A path outside the workspace keeps its absolute spelling in the same
     * address. Returns null for every other resource type.
     */
    function previewAddressFile(address) {
      const prefix = 'dsh-resource://file/session/'
      if (typeof address !== 'string' || !address.startsWith(prefix)) return null
      const rest = address.slice(prefix.length).split(/[?#]/)[0]
      const cut = rest.indexOf('/')
      if (cut <= 0) return null
      try {
        const sessionId = decodeURIComponent(rest.slice(0, cut))
        const path = rest.slice(cut + 1).split('/').map((part) => decodeURIComponent(part)).join('/')
        return sessionId && path ? { sessionId, path } : null
      } catch {
        return null
      }
    }

    const CHANGES_REVIEW_PREFIX = 'dsh-resource://changes-review/session/'

    /**
     * Decode one edited-file review resource address:
     *   dsh-resource://changes-review/session/<sessionId>/<seq>/<turn>
     * The address names a turn's change summary rather than a file; the
     * chosen file is resolved from that summary when the card is clicked.
     */
    function previewAddressChanges(address) {
      if (typeof address !== 'string' || !address.startsWith(CHANGES_REVIEW_PREFIX)) return null
      const rest = address.slice(CHANGES_REVIEW_PREFIX.length).split(/[?#]/)[0]
      const parts = rest.split('/')
      if (parts.length !== 3) return null
      const [rawSessionId, seqText, turnText] = parts
      if (!rawSessionId || !/^\d+$/.test(seqText) || !/^[1-9]\d*$/.test(turnText)) return null
      try {
        const sessionId = decodeURIComponent(rawSessionId)
        const seq = Number(seqText)
        const turn = Number(turnText)
        if (!sessionId || !Number.isSafeInteger(seq) || !Number.isSafeInteger(turn)) return null
        return { sessionId, seq, turn }
      } catch {
        return null
      }
    }

    /** Joins a change-summary path to its turn-start directory and normalizes slashes for the file workspace. */
    function previewAbsolutePath(cwd, path) {
      const raw = String(path || '')
      if (!raw) return ''
      const absolute = /^(?:[A-Za-z]:[\\/]|\\\\|\/)/.test(raw)
      return (absolute ? raw : absolutePath(cwd, raw)).replace(/\\/g, '/')
    }

    /**
     * Resolve the file behind one changes-review address through the Host's
     * on-demand change summary. The summary is only served while its Session
     * lives, exactly as for DSH's own review card.
     */
    async function previewChangesTarget(address, index) {
      const review = previewAddressChanges(address)
      if (!review) return null
      const fileIndex = Number.isSafeInteger(index) && index >= 0 ? index : 0
      const url = new URL('api/changes.summary', document.baseURI)
      url.searchParams.set('sessionId', review.sessionId)
      url.searchParams.set('seq', String(review.seq))
      const response = await fetch(url, { cache: 'no-store' })
      if (!response.ok) return null
      const summary = await response.json()
      if (!summary || !Array.isArray(summary.files) || typeof summary.cwd !== 'string') return null
      const changed = summary.files[fileIndex]
      if (!changed || typeof changed.path !== 'string' || !changed.path) return null
      if (changed.binary === true || changed.oversized === true) return null
      const path = previewAbsolutePath(summary.cwd, changed.path)
      if (!path) return null
      const kind = fileKind(path)
      if (kind.image || BINARY_PREVIEW_EXTS.has(kind.ext)) return null
      return {
        sessionId: review.sessionId,
        path,
        line: null,
        token: Date.now() + Math.random(),
      }
    }

    /* ── directory tree ──────────────────────────────────────────────── */

    /**
     * Directory listing cache shared by every tree row. Listings are scoped to
     * the workspace, not the Session selecting it, so Sessions that share a
     * cwd see the same tree; the current Session is still used for the request.
     */
    // Expansion is UI state rather than directory data, so it lives across tree
    // remounts (cwd switches and reopened shells) and is scoped to its workspace.
    const expandedTreeDirs = new Set()
    const treeExpansionKey = (cwd, path) => String(cwd || '') + '\u0000' + String(path || '')

    function createTreeStore(remote) {
      const cache = new Map()
      const listeners = new Set()
      const generations = new Map()
      const syncing = new Set()
      const empty = { status: 'idle', entries: [], truncated: false, error: null }

      const notify = () => {
        for (const listener of [...listeners]) listener()
      }

      const subscribe = (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      }

      const keyOf = (cwd, path) => cwd + '\u0000' + path
      const generationOf = (key) => generations.get(key) || 0
      const bumpGeneration = (key) => {
        const next = generationOf(key) + 1
        generations.set(key, next)
        return next
      }

      const set = (key, record) => {
        cache.set(key, record)
        notify()
      }

      const sortEntries = (entries) => [...entries].sort((a, b) => {
        const ad = a.type === 'directory' ? 0 : 1
        const bd = b.type === 'directory' ? 0 : 1
        if (ad !== bd) return ad - bd
        return String(a.name).localeCompare(String(b.name), undefined, { numeric: true })
      })

      const listingSignature = (entries, truncated) => JSON.stringify([
        Boolean(truncated),
        entries.map((entry) => [String(entry.type), String(entry.name)]),
      ])

      const load = async (sessionId, cwd, path) => {
        if (!sessionId || !cwd) return
        const key = keyOf(cwd, path)
        const current = cache.get(key)
        if (current && (current.status === 'loading' || current.status === 'ready')) return
        const requestGeneration = bumpGeneration(key)
        set(key, { status: 'loading', entries: current?.entries ?? [], truncated: false, error: null })
        let result
        try {
          result = await remote.workspaceFiles.list(sessionId, path)
        } catch (cause) {
          if (generationOf(key) !== requestGeneration) return
          set(key, { status: 'error', entries: [], truncated: false, error: { message: String(cause?.message ?? cause) } })
          return
        }
        if (generationOf(key) !== requestGeneration) return
        if (!result || result.ok !== true) {
          set(key, { status: 'error', entries: [], truncated: false, error: result?.error ?? null })
          return
        }
        const listing = result.value ?? {}
        const entries = sortEntries(Array.isArray(listing.entries) ? listing.entries : [])
        set(key, { status: 'ready', entries, truncated: Boolean(listing.truncated), error: null })
      }

      /**
       * Rechecks one already-loaded directory without entering the loading
       * state. Unchanged listings do not notify, and background failures keep
       * the last good snapshot visible.
       */
      const sync = async (sessionId, cwd, path) => {
        if (!sessionId || !cwd) return false
        const key = keyOf(cwd, path)
        const current = cache.get(key)
        if (!current || current.status === 'loading' || syncing.has(key)) return false
        const requestGeneration = generationOf(key)
        syncing.add(key)
        try {
          let result
          try {
            result = await remote.workspaceFiles.list(sessionId, path)
          } catch {
            return false
          }
          if (generationOf(key) !== requestGeneration) return false
          if (!result || result.ok !== true) return false
          const listing = result.value ?? {}
          const entries = sortEntries(Array.isArray(listing.entries) ? listing.entries : [])
          const truncated = Boolean(listing.truncated)
          if (current.status === 'ready'
            && listingSignature(current.entries, current.truncated) === listingSignature(entries, truncated)) {
            return false
          }
          set(key, { status: 'ready', entries, truncated, error: null })
          return true
        } finally {
          syncing.delete(key)
        }
      }

      const refresh = (sessionId, cwd, path) => {
        if (!sessionId || !cwd) return
        const key = keyOf(cwd, path)
        cache.delete(key)
        void load(sessionId, cwd, path)
      }

      const get = (cwd, path) => cache.get(keyOf(cwd, path)) ?? empty

      const visibleTargets = (cwd) => {
        const paths = []
        const visit = (path) => {
          paths.push(path)
          const record = cache.get(keyOf(cwd, path))
          if (!record) return
          for (const entry of record.entries) {
            if (entry.type !== 'directory') continue
            const child = childPath(path, String(entry.name))
            if (expandedTreeDirs.has(treeExpansionKey(cwd, child))) visit(child)
          }
        }
        if (cwd) visit(ROOT)
        return paths
      }

      const refreshVisible = (sessionId, cwd) => {
        if (!sessionId || !cwd) return
        for (const path of visibleTargets(cwd)) refresh(sessionId, cwd, path)
      }

      const syncVisible = async (sessionId, cwd) => {
        if (!sessionId || !cwd) return
        for (const path of visibleTargets(cwd)) {
          await sync(sessionId, cwd, path)
        }
      }

      return { subscribe, load, refresh, sync, get, refreshVisible, syncVisible }
    }

    /** Subscribes one tree row to its directory listing. */
    function useTreeRecord(store, sessionId, cwd, path) {
      const snapshot = useSyncExternalStore(
        store.subscribe,
        () => store.get(cwd, path),
      )
      useEffect(() => {
        void store.load(sessionId, cwd, path)
      }, [store, sessionId, cwd, path])
      return snapshot
    }

    function childPath(parent, name) {
      return parent === ROOT ? name : parent + '/' + name
    }

    /** Joins the session workspace directory and a tree-relative path. */
    function absolutePath(cwd, path) {
      const raw = String(path || '')
      if (/^(?:[A-Za-z]:[\\/]|\\\\|\/)/.test(raw)) {
        const windows = /^[A-Za-z]:[\\/]/.test(raw) || raw.startsWith('\\\\')
        return windows ? raw.replace(/\//g, '\\') : raw
      }
      const relative = raw.replace(/^\/+/, '')
      const rawBase = String(cwd || '').replace(/[\\/]+$/, '')
      if (!rawBase) return relative
      const windows = /^[A-Za-z]:[\\/]/.test(rawBase) || rawBase.includes('\\')
      const base = windows ? rawBase.replace(/\//g, '\\') : rawBase
      if (!relative) return base
      const separator = windows ? '\\' : '/'
      return base + separator + relative.split('/').join(separator)
    }

    /** Maps an editor path to a tree-relative path when it sits in this workspace. */
    function relativeTreePath(cwd, path) {
      const raw = String(path || '').replace(/\\/g, '/')
      const cwdNorm = String(cwd || '').replace(/\\/g, '/')
      if (!raw || !cwdNorm) return null
      const absolute = /^(?:[A-Za-z]:\/|\/)/.test(raw)
      if (!absolute) {
        const relative = raw.replace(/^\.\//, '').replace(/\/+/g, '/')
        if (!relative || relative === '.' || relative === '..' || relative.startsWith('../') || relative.includes('/../')) return null
        return relative
      }
      const base = cwdNorm.replace(/\/+$/, '') || '/'
      const windows = /^[A-Za-z]:\//.test(cwdNorm) || cwdNorm.startsWith('//')
      const file = raw.startsWith('//') ? '//' + raw.slice(2).replace(/\/+/g, '/') : raw.replace(/\/+/g, '/')
      const baseCmp = windows ? base.toLowerCase() : base
      const fileCmp = windows ? file.toLowerCase() : file
      if (fileCmp === baseCmp) return ''
      if (fileCmp.startsWith((base === '/' ? '' : baseCmp) + '/')) {
        return file.slice(base === '/' ? 1 : base.length + 1)
      }
      return null
    }

    const ICONS = {
      menu: 'M4 6h16M4 12h16M4 18h16',
      close: 'M6 6l12 12M18 6L6 18',
      refresh: 'M20 11a8 8 0 1 0-.7 4.5M20 4v5h-5',
      save: 'M5 4h11l3 3v13H5zM8 4v5h6V4M8 20v-6h8v6',
      edit: 'M4 20l4.6-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20z',
      eye: 'M2.5 12S6 6 12 6s9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6zM12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6z',
      split: 'M4 4h16v16H4zM12 4v16',
      panelRight: 'M4 4h16v16H4zM15 4v16',
      expandChat: 'M4 4h16v16H4zM9 4v16M18 12h-6M15 9l-3 3 3 3',
      wrap: 'M4 6h16M4 12h9a3 3 0 1 1 0 6H8M4 18h2',
      toc: 'M4 6h2M4 12h2M4 18h2M9 6h11M9 12h9M9 18h6',
      file: 'M6 2h8l4 4v16H6zM14 2v5h5',
      folder: 'M3 6h6l2 2h10v11H3z',
      chevron: 'M9 6l6 6-6 6',
      chevronDown: 'M6 9l6 6 6-6',
      minus: 'M5 12h14',
      plus: 'M12 5v14M5 12h14',
      terminal: 'M4 5h16v14H4zM8 9l3 3-3 3M13 15h4',
      search: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5L21 21',
      task: 'M7 4h10v16H7zM9.5 8h5M9.5 12h5M9.5 16h3',
    }

    function Icon({ name, size = 14 }) {
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.7,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
      }, h('path', { d: ICONS[name] || ICONS.file }))
    }

    function iconButton(name, title, onClick, extra) {
      return h('button', {
        className: 'idea-btn idea-iconbtn',
        title,
        'aria-label': title,
        onClick,
        ...(extra || {}),
      }, h(Icon, { name }))
    }

    function FileBadge({ kind }) {
      return h('span', {
        className: 'idea-ext',
        'data-ext': kind.ext || 'file',
        title: kind.label,
      }, kind.badge)
    }

    function TreeNode(props) {
      const { store, sessionId, cwd, entry, path, depth, selected, revealNonce, onOpen, onNodeMenu, onCopyRelativePath } = props
      const isDir = entry.type === 'directory'
      const openKey = treeExpansionKey(cwd, path)
      const [open, setOpen] = useState(() => expandedTreeDirs.has(openKey))
      const rowRef = useRef(null)
      const isSelected = !isDir && selected === path
      const indent = 8 + depth * 12
      // A single click only focuses/selects a file row; double click opens it
      // and pins the tab so a later preview cannot take its place.
      const onClick = () => {
        if (isDir) {
          setOpen((value) => !value)
          return
        }
        if (rowRef.current) rowRef.current.focus()
      }
      const onDoubleClick = () => {
        if (!isDir) onOpen(path, { pin: true })
      }
      const onKeyDown = (event) => {
        if (isDir || !onCopyRelativePath) return
        if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return
        if (String(event.key).toLowerCase() !== 'c') return
        event.preventDefault()
        event.stopPropagation()
        onCopyRelativePath(path)
      }
      // Follow the active preview file by opening its ancestor directories.
      // The effect reacts to selection changes only, so a directory the user
      // collapses by hand stays collapsed while that file remains active.
      useEffect(() => {
        if (!isDir || !selected) return
        if (selected === path || selected.startsWith(path + '/')) setOpen(true)
      }, [isDir, path, selected, revealNonce])
      useEffect(() => {
        if (open) expandedTreeDirs.add(openKey)
        else expandedTreeDirs.delete(openKey)
      }, [open, openKey])
      // A directory that was loaded before may have changed while collapsed;
      // revalidate it whenever it is opened or restored as an expanded row.
      useEffect(() => {
        if (!isDir || !open) return
        if (store.get(cwd, path).status === 'ready') void store.sync(sessionId, cwd, path)
      }, [isDir, open, store, sessionId, cwd, path])
      // Keep the currently previewed file inside the tree viewport.
      useEffect(() => {
        if (!isSelected || !rowRef.current) return
        rowRef.current.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
      }, [isSelected, revealNonce])
      return h(React.Fragment, null,
        h('div', {
          ref: rowRef,
          className: 'idea-row',
          style: { paddingLeft: indent },
          'data-dir': isDir || undefined,
          'data-selected': isSelected ? '' : undefined,
          role: 'treeitem',
          title: path,
          tabIndex: isDir ? undefined : -1,
          onClick,
          onDoubleClick,
          onKeyDown,
          onContextMenu: onNodeMenu
            ? (event) => onNodeMenu(event, absolutePath(cwd, path), cwd, { relative: isDir ? null : path })
            : undefined,
        },
          h('span', { className: 'idea-caret', 'data-open': isDir && open ? '' : undefined },
            isDir ? '▶' : ''),
          isDir
            ? h('span', { className: 'idea-diricon' }, h(Icon, { name: 'folder', size: 13 }))
            : h(FileBadge, { kind: fileKind(path) }),
          h('span', { className: 'idea-name' }, String(entry.name)),
          isDir ? null : h('span', { className: 'idea-spacer' }),
        ),
        isDir && open
          ? h(TreeList, {
            store, sessionId, cwd, path, depth: depth + 1, selected, onOpen, onNodeMenu, onCopyRelativePath,
          })
          : null,
      )
    }

    function TreeList(props) {
      const { store, sessionId, cwd, path, depth, selected, revealNonce, onOpen, onNodeMenu, onCopyRelativePath } = props
      const record = useTreeRecord(store, sessionId, cwd, path)
      if (record.status === 'loading' && record.entries.length === 0) {
        return h('div', { className: 'idea-note', style: { paddingLeft: 8 + depth * 12 } }, COPY.loading)
      }
      if (record.status === 'error') {
        return h('div', { className: 'idea-note', style: { paddingLeft: 8 + depth * 12 } }, errorText(record.error))
      }
      if (record.entries.length === 0 && record.status === 'ready') {
        return h('div', { className: 'idea-note', style: { paddingLeft: 8 + depth * 12 } }, COPY.emptyDir)
      }
      return h(React.Fragment, null,
        ...record.entries.map((entry) => h(TreeNode, {
          key: String(entry.name),
          store,
          sessionId,
          cwd,
          entry,
          path: childPath(path, String(entry.name)),
          depth,
          selected,
          revealNonce,
          onOpen,
          onNodeMenu,
          onCopyRelativePath,
        })),
        record.truncated
          ? h('div', { className: 'idea-note', style: { paddingLeft: 8 + depth * 12 } }, COPY.truncated)
          : null,
      )
    }

    /* ── editor data ─────────────────────────────────────────────────── */

    /** Loads the complete file text; the Remote streams pages of lines. */
    async function readFullText(remote, sessionId, path) {
      let text = ''
      let offset = 1
      for (let page = 0; page < EDITOR_MAX_PAGES; page += 1) {
        const result = await remote.workspaceFiles.read(sessionId, path, { offset, limit: READ_PAGE_LINES })
        if (!result || result.ok !== true) {
          const detail = result?.error ?? {}
          const failure = new Error(errorText(detail))
          failure.code = detail.code || 'workspace-file/read-failed'
          throw failure
        }
        const value = result.value ?? {}
        const chunk = String(value.text ?? '')
        if (page > 0 && text !== '' && chunk !== '' && !text.endsWith('\n')) text += '\n'
        text += chunk
        if (text.length > EDITOR_MAX_CHARS) {
          const failure = new Error(COPY.readonlyLarge)
          failure.code = 'workspace-file/too-large'
          throw failure
        }
        if (value.eof !== false) return text
        const lines = Number(value.lines ?? 0)
        if (!Number.isFinite(lines) || lines <= 0) return text
        offset += lines
      }
      return text
    }

    function useDocument(remote, sessionId, path, reloadToken) {
      const [doc, setDoc] = useState({ status: 'idle', text: '', error: null })
      const ticket = useRef(0)
      useEffect(() => {
        if (!sessionId || !path) {
          setDoc({ status: 'idle', text: '', error: null })
          return undefined
        }
        const current = ++ticket.current
        setDoc({ status: 'loading', text: '', error: null })
        readFullText(remote, sessionId, path).then((text) => {
          if (current === ticket.current) setDoc({ status: 'ready', text, error: null })
        }).catch((error) => {
          if (current === ticket.current) setDoc({ status: 'error', text: '', error })
        })
        return () => {
          ticket.current += 1
        }
      }, [remote, sessionId, path, reloadToken])
      return doc
    }

    /** Streams one file's text into the preview pane, one page at a time. */
    function useFileText(remote, sessionId, path) {
      const [state, setState] = useState({ status: 'idle', pages: [], error: null, busy: false })
      const request = useRef(0)

      const load = useCallback(async (offset) => {
        if (!sessionId || !path) return
        const ticket = ++request.current
        setState((prev) => ({ ...prev, status: prev.pages.length > 0 ? 'ready' : 'loading', busy: true, error: null }))
        let result
        try {
          result = await remote.workspaceFiles.read(sessionId, path, { offset, limit: READ_LIMIT })
        } catch (cause) {
          if (ticket === request.current) {
            setState({ status: 'error', pages: [], error: { message: String(cause?.message ?? cause) }, busy: false })
          }
          return
        }
        if (ticket !== request.current) return
        if (!result || result.ok !== true) {
          setState({ status: 'error', pages: [], error: result?.error ?? null, busy: false })
          return
        }
        const page = result.value ?? {}
        setState((prev) => {
          const pages = offset <= 1 ? [page] : [...prev.pages, page]
          return { status: 'ready', pages, error: null, busy: false }
        })
      }, [remote, sessionId, path])

      useEffect(() => {
        request.current += 1
        setState({ status: 'idle', pages: [], error: null, busy: false })
        void load(1)
      }, [load])

      return {
        state,
        loadMore: () => {
          const pages = state.pages
          const last = pages[pages.length - 1]
          const next = last ? last.offset + (last.lines ?? 0) : 1
          void load(next)
        },
      }
    }

    function PreviewBody(props) {
      const { remote, sessionId, path } = props
      const { state, loadMore } = useFileText(remote, sessionId, path)

      if (state.status === 'loading') return h('div', { className: 'idea-note' }, COPY.loading)
      if (state.status === 'error') return h('div', { className: 'idea-note' }, errorText(state.error))
      const pages = state.pages
      const first = pages[0]
      if (!first) return h('div', { className: 'idea-note' }, COPY.empty)

      const last = pages[pages.length - 1]
      const total = last ? last.offset + (last.lines ?? 0) - 1 : 0
      const gutter = Math.max(2, String(Math.max(total, 1)).length)
      const rows = []
      for (const page of pages) {
        const lines = String(page.text ?? '').split('\n')
        const base = page.offset ?? 1
        for (let index = 0; index < lines.length; index += 1) {
          rows.push(h('div', { key: base + index },
            h('span', { className: 'idea-ln' }, String(base + index).padStart(gutter, ' ')),
            lines[index] || ' ',
          ))
        }
      }
      return h('div', { className: 'idea-scroll' },
        h('pre', { className: 'idea-code' }, rows),
        last && last.eof === false
          ? h('div', { className: 'idea-note' },
            h('button', {
              className: 'idea-btn',
              disabled: state.busy || undefined,
              onClick: loadMore,
            }, state.busy ? COPY.loading : COPY.more))
          : null,
      )
    }

    /**
     * Pointer-capture drag helper: reports deltas from the gesture origin.
     * While a gesture runs the whole document keeps a resize cursor and stops
     * selecting text, and the element carries `data-active` so the splitter
     * can advertise itself. Capturing on the element also keeps the drag alive
     * when the pointer leaves the 6px strip.
     */
    function useDrag(onStart, onMove, axis = 'x') {
      return useCallback((event) => {
        if (event.button !== 0) return
        event.preventDefault()
        const element = event.currentTarget
        const originX = event.clientX
        const originY = event.clientY
        const start = onStart()
        const body = document.body
        const previousCursor = body.style.cursor
        const previousSelect = body.style.userSelect
        body.style.cursor = axis === 'x' ? 'col-resize' : 'row-resize'
        body.style.userSelect = 'none'
        element.setAttribute('data-active', '')
        element.setPointerCapture(event.pointerId)
        const move = (moveEvent) => onMove(start, moveEvent.clientX - originX, moveEvent.clientY - originY)
        const end = () => {
          element.removeEventListener('pointermove', move)
          element.removeEventListener('pointerup', end)
          element.removeEventListener('pointercancel', end)
          element.removeAttribute('data-active')
          body.style.cursor = previousCursor
          body.style.userSelect = previousSelect
          if (element.hasPointerCapture(event.pointerId)) element.releasePointerCapture(event.pointerId)
        }
        element.addEventListener('pointermove', move)
        element.addEventListener('pointerup', end)
        element.addEventListener('pointercancel', end)
      }, [onStart, onMove, axis])
    }

    function useDebounced(value, delay) {
      const [debounced, setDebounced] = useState(value)
      useEffect(() => {
        const timer = window.setTimeout(() => setDebounced(value), delay)
        return () => window.clearTimeout(timer)
      }, [value, delay])
      return debounced
    }

    /* ── conversation helpers ────────────────────────────────────────── */

    /** Total local retention refs for a Session row. */
    function retainedCount(summary) {
      const retained = summary?.retainedBy
      if (retained === null || retained === undefined) return 0
      if (typeof retained === 'number') return retained
      if (Array.isArray(retained)) return retained.length
      if (retained instanceof Set) return retained.size
      if (typeof retained === 'object') {
        let total = 0
        for (const value of Object.values(retained)) {
          const numeric = Number(value)
          if (Number.isFinite(numeric)) total += numeric
        }
        return total
      }
      return 1
    }

    /**
     * DSH marks the conversation shown in the main view by retaining it under
     * `retainedBy.mainView`. Root slot props do not expose the local current
     * Session binding, so this marker is the authoritative source here.
     */
    function mainViewCount(summary) {
      const retained = summary?.retainedBy
      if (retained === null || retained === undefined) return 0
      if (typeof retained === 'number') return 0
      const count = retained instanceof Map ? retained.get('mainView') : retained.mainView
      const numeric = Number(count)
      return Number.isFinite(numeric) ? numeric : 0
    }

    /**
     * The conversation currently shown in the main view. Rows from DSH 0.2.x
     * may not carry `mainView`; those fall back to the most recently updated
     * retained row so the older compatibility range keeps working.
     */
    function pickActive(state) {
      const ids = Array.isArray(state?.ids) ? state.ids : []
      const byId = state?.byId ?? {}
      const active = Object.values(byId).find((summary) => mainViewCount(summary) > 0)
      if (active) return active
      let best = null
      for (const id of ids) {
        const summary = byId[id]
        if (!summary || retainedCount(summary) <= 0) continue
        if (!best || (summary.updatedAt ?? 0) > (best.updatedAt ?? 0)) best = summary
      }
      return best
    }

    const EMPTY_SESSION_TABS = []

    /** Subscribe to one Cordis snapshot store (status / workspace list). */
    /**
     * Eye-care overlay. The old separate bundle wrote `dsh.eye-care.enabled`,
     * so keeping that key preserves the user's current choice across the merge.
     */
    const eyeCare = { on: false, listeners: new Set() }

    function readEyeCare() {
      try { return window.localStorage.getItem(EYE_KEY) === '1' } catch { return false }
    }

    function setEyeCare(on) {
      const next = Boolean(on)
      if (eyeCare.on === next) return
      eyeCare.on = next
      try { window.localStorage.setItem(EYE_KEY, next ? '1' : '0') } catch { /* private mode */ }
      for (const listener of [...eyeCare.listeners]) {
        try { listener() } catch { /* a stale subscriber must not break the toggle */ }
      }
    }

    function useEyeCare() {
      const [on, setOn] = React.useState(eyeCare.on)
      React.useEffect(() => {
        const listener = () => setOn(eyeCare.on)
        eyeCare.listeners.add(listener)
        return () => { eyeCare.listeners.delete(listener) }
      }, [])
      return on
    }

    /** The pill the old eye-care bundle put under the composer. */
    function EyeCarePill() {
      const on = useEyeCare()
      return h('button', {
        type: 'button',
        className: 'idea-eye-pill',
        title: on ? COPY.eyeOnHint : COPY.eyeOffHint,
        'aria-pressed': on ? 'true' : 'false',
        onClick: () => setEyeCare(!eyeCare.on),
        style: {
          display: 'inline-flex',
          alignItems: 'center',
          gap: '5px',
          flex: '0 0 auto',
          whiteSpace: 'nowrap',
          margin: 0,
          padding: '2px 9px 2px 7px',
          font: 'inherit',
          fontSize: '11px',
          lineHeight: '16px',
          fontWeight: 500,
          color: 'inherit',
          background: on ? 'rgba(232, 153, 58, 0.16)' : 'transparent',
          border: '1px solid ' + (on ? 'rgba(232, 153, 58, 0.55)' : 'rgba(128, 128, 128, 0.35)'),
          borderRadius: '999px',
          cursor: 'pointer',
          opacity: on ? 1 : 0.7,
          transition: 'opacity 120ms ease, background-color 120ms ease, border-color 120ms ease',
        },
      },
        h('svg', {
          width: 11,
          height: 11,
          viewBox: '0 0 24 24',
          'aria-hidden': true,
          style: { display: 'block', flex: 'none' },
        }, h('path', {
          d: ICONS.eye,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 2,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        })),
        on ? COPY.eyeOn : COPY.eyeOff,
      )
    }

/**
     * Session tab strip above the conversation. The dock owns the selection:
     * clicking a tab calls uiWorkspace.openSession, the same navigation the
     * shipped Workspace browser uses. Tabs are ordered only by latest activity,
     * so a session that just received a message (or finished a run) floats
     * forward; clicking an older tab highlights it without changing the order.
     * Tabs can be hidden from the strip without touching the Session, and
     * report activity: a pulsing dot while the session runs, a green mark once
     * its task finished unopened.
     */
    function SessionTabs(props) {
      const { useSessions, useSessionStatus, activeId, onSwitch, onRemoved } = props
      const useStatus = useSessionStatus ?? useNoSessionStatus
      const state = useSessions((value) => value)
      const statuses = useStatus((value) => value)
      const [closed, setClosed] = React.useState(readClosedTabs)
      const stripRef = React.useRef(null)
      const items = React.useMemo(() => {
        if (!state || !Array.isArray(state.ids) || !state.byId) return EMPTY_SESSION_TABS
        const rows = []
        for (const id of state.ids) {
          const summary = state.byId[id]
          if (!summary || summary.origin === 'subagent') continue
          if (closed.includes(id)) continue
          rows.push({
            id,
            title: String(summary.displayTitle || summary.title || id).trim() || id,
            updatedAt: Number(summary.updatedAt) || 0,
          })
        }
        return rows
      }, [state, closed])

      // Latest activity decides the order; selection is only a highlight. The
      // title is a stable tie-break when two rows report the same timestamp.
      const rows = React.useMemo(() => {
        const next = items.slice()
        next.sort((a, b) => {
          if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt
          return a.title.localeCompare(b.title)
        })
        return next
      }, [items])

      // With the active tab no longer pinned left, keep it in view when it is
      // selected from elsewhere (for example the workspace browser). Scrolling
      // never reorders the strip.
      React.useEffect(() => {
        const strip = stripRef.current
        if (!strip || !activeId) return
        const active = Array.from(strip.children).find((node) => node.getAttribute('data-active') !== null)
        if (!active) return
        const stripBox = strip.getBoundingClientRect()
        const activeBox = active.getBoundingClientRect()
        if (activeBox.left < stripBox.left) strip.scrollLeft -= stripBox.left - activeBox.left
        else if (activeBox.right > stripBox.right) strip.scrollLeft += activeBox.right - stripBox.right
      }, [activeId])

      // Navigating to a hidden Session from the workspace gives it its tab back.
      React.useEffect(() => {
        if (!activeId) return
        setClosed((previous) => {
          if (!previous.includes(activeId)) return previous
          const next = previous.filter((id) => id !== activeId)
          saveClosedTabs(next)
          return next
        })
      }, [activeId])

      const hide = React.useCallback((id, neighbourId) => {
        // Keep the visible conversation addressable: the open tab stays unless
        // another tab can take over.
        if (id === activeId && !neighbourId) return
        setClosed((previous) => {
          if (previous.includes(id)) return previous
          const next = [...previous, id]
          saveClosedTabs(next)
          return next
        })
        if (typeof onRemoved === 'function') onRemoved(id, neighbourId)
      }, [onRemoved, activeId])

      if (rows.length === 0) return null
      return h('div', {
        ref: stripRef,
        className: 'idea-session-tabs',
        role: 'tablist',
        'aria-label': COPY.tabsAria,
      },
        rows.map((item, index) => {
          const status = statuses instanceof Map ? statuses.get(item.id) : undefined
          const running = status ? status.running === true : false
          const done = !running && status ? status.completionUnread === true : false
          const active = item.id === activeId
          const neighbour = rows.length > 1 ? rows[(index + 1) % rows.length] : null
          return h('div', {
            key: item.id,
            className: 'idea-session-tabwrap',
            'data-active': active ? '' : undefined,
            'data-done': done ? '' : undefined,
          },
            h('button', {
              type: 'button',
              role: 'tab',
              className: 'idea-session-tab',
              'aria-selected': active ? 'true' : 'false',
              title: done ? item.title + ' · ' + COPY.tabDone : running ? item.title + ' · ' + COPY.tabRunning : item.title,
              onClick: () => onSwitch(item.id),
            },
              running ? h('span', { className: 'idea-tab-dot', 'data-state': 'running' }) : null,
              done ? h('span', { className: 'idea-tab-dot', 'data-state': 'done' }) : null,
              h('span', { className: 'idea-tab-name' }, item.title),
            ),
            h('button', {
              type: 'button',
              className: 'idea-tab-close',
              title: COPY.tabDelete,
              'aria-label': COPY.tabDelete + ': ' + item.title,
              onMouseDown: (event) => event.stopPropagation(),
              onClick: (event) => {
                event.stopPropagation()
                hide(item.id, neighbour ? neighbour.id : null)
              },
            }, '×'),
          )
        }),
      )
    }

    /** Two-letter porcelain state, condensed for the version-control list. */
    function gitBadge(entry) {
      if (entry.x === '?' && entry.y === '?') return '?'
      const x = entry.x === ' ' ? '' : entry.x
      const y = entry.y === ' ' ? '' : entry.y
      return (x + y) || 'M'
    }

    function gitGroup(entry) {
      if (entry.x === '?' && entry.y === '?') return 'untracked'
      if (entry.x === 'U' || entry.y === 'U'
        || (entry.x === 'A' && entry.y === 'A')
        || (entry.x === 'D' && entry.y === 'D')) return 'conflict'
      if (entry.x !== ' ') return 'staged'
      return 'changes'
    }

    function gitRollbackLabel(entry) {
      if (entry.x === '?' && entry.y === '?') return COPY.gitRollbackUntracked
      if (gitGroup(entry) === 'conflict') return COPY.gitRollbackConflict
      if (entry.x === 'A' || entry.y === 'A') return COPY.gitRollbackNew
      return COPY.gitRollback
    }

    function gitRollbackPrompt(entry) {
      const shown = entry.rel || entry.path
      const original = entry.origPath || ''
      if ((entry.x === 'R' || entry.y === 'R') && original && original !== entry.path) {
        return COPY.gitRollbackRenameConfirm.replace('{path}', shown).replace('{orig}', original)
      }
      if (entry.x === '?' && entry.y === '?') {
        return COPY.gitRollbackUntrackedConfirm.replace('{path}', shown)
      }
      if (entry.x === 'A' || entry.y === 'A') {
        return COPY.gitRollbackNewConfirm.replace('{path}', shown)
      }
      if (gitGroup(entry) === 'conflict') {
        return COPY.gitRollbackConflictConfirm.replace('{path}', shown)
      }
      return COPY.gitRollbackConfirm.replace('{path}', shown)
    }

    function GitRow({ entry, onOpen, onContextMenu }) {
      const path = entry.rel || entry.path
      const parts = path.split('/')
      const name = parts.pop() || path
      const dir = parts.join('/')
      const badge = gitBadge(entry)
      const deleted = entry.x === 'D' || entry.y === 'D'
      const openable = !entry.outside && !deleted
      return h('button', {
        type: 'button',
        className: 'idea-git-row',
        'data-code': badge,
        'aria-disabled': openable ? undefined : 'true',
        title: entry.outside ? COPY.gitOutside : deleted ? COPY.gitDeleted : COPY.gitOpen,
        onClick: openable ? () => onOpen(path) : undefined,
        onContextMenu: (event) => {
          event.preventDefault()
          event.stopPropagation()
          if (typeof onContextMenu === 'function') onContextMenu(event, entry)
        },
      },
        h('span', { className: 'idea-git-code', 'data-code': badge }, badge),
        h('span', { className: 'idea-git-name' }, name),
        dir ? h('span', { className: 'idea-git-dir' }, dir) : null,
        entry.origPath
          ? h('span', { className: 'idea-git-orig', title: entry.origPath }, '← ' + entry.origPath.split('/').pop())
          : null,
      )
    }

    /**
     * Version-control tab for the workspace tree. The Host half exposes
     * `GET /idea-shell/api/git?root=...`; this view renders the snapshot and
     * opens changed files in the center editor. It polls slowly while visible
     * so saves made in the same window show up without a manual refresh.
     */
    function GitStatusPanel(props) {
      const { cwd, refreshToken, onOpen, onRollback } = props
      const [snapshot, setSnapshot] = useState(null)
      const [error, setError] = useState(null)
      const [busy, setBusy] = useState(true)
      const [nonce, setNonce] = useState(0)
      const [menu, setMenu] = useState(null)
      const [rollingBack, setRollingBack] = useState(false)

      useEffect(() => {
        if (!cwd) {
          setSnapshot(null)
          setError(null)
          setBusy(false)
          return undefined
        }
        let live = true
        setBusy(true)
        setError(null)
        setSnapshot((current) => (current && current.cwd === cwd ? current : null))
        const url = new URL('idea-shell/api/git', document.baseURI)
        url.searchParams.set('root', cwd)
        fetch(url, { cache: 'no-store' })
          .then(async (response) => {
            const json = await response.json()
            if (!response.ok || !json || json.ok !== true) {
              throw new Error(json?.error?.message || ('HTTP ' + response.status))
            }
            return json.value
          })
          .then((value) => { if (live) setSnapshot(value) })
          .catch((cause) => { if (live) setError(cause instanceof Error ? cause.message : String(cause)) })
          .finally(() => { if (live) setBusy(false) })
        return () => { live = false }
      }, [cwd, nonce, refreshToken])

      useEffect(() => {
        const timer = setInterval(() => setNonce((value) => value + 1), 12000)
        return () => clearInterval(timer)
      }, [])

      useEffect(() => {
        setMenu(null)
      }, [cwd])

      useEffect(() => {
        if (!menu) return undefined
        const close = () => setMenu(null)
        const onKey = (event) => {
          if (event.key === 'Escape') {
            event.stopPropagation()
            close()
          }
        }
        const onDown = (event) => {
          const target = event.target
          if (target instanceof Element && target.closest('[data-idea-git-menu]') !== null) return
          close()
        }
        document.addEventListener('keydown', onKey, true)
        document.addEventListener('mousedown', onDown, true)
        window.addEventListener('blur', close)
        window.addEventListener('resize', close)
        return () => {
          document.removeEventListener('keydown', onKey, true)
          document.removeEventListener('mousedown', onDown, true)
          window.removeEventListener('blur', close)
          window.removeEventListener('resize', close)
        }
      }, [menu])

      const groups = useMemo(() => {
        const result = { conflict: [], staged: [], changes: [], untracked: [] }
        if (snapshot && Array.isArray(snapshot.entries)) {
          for (const entry of snapshot.entries) result[gitGroup(entry)].push(entry)
        }
        return result
      }, [snapshot])

      if (!cwd) return h('div', { className: 'idea-note' }, COPY.noWorkspace)
      if (error) {
        return h('div', { className: 'idea-git-state' },
          h('div', { className: 'idea-note' }, COPY.gitError + '：' + error),
          h('button', { className: 'idea-btn', onClick: () => setNonce((value) => value + 1) }, COPY.retry),
        )
      }
      if (!snapshot) return h('div', { className: 'idea-note' }, busy ? COPY.loading : COPY.gitError)
      if (!snapshot.isRepo) {
        const message = snapshot.code === 'git-not-found'
          ? COPY.gitNoGit
          : snapshot.code === 'not-a-repo'
            ? COPY.gitNotRepo
            : COPY.gitError + (snapshot.message ? '：' + snapshot.message : '')
        return h('div', { className: 'idea-git-state' },
          h('div', { className: 'idea-note' }, message),
          h('button', { className: 'idea-btn', onClick: () => setNonce((value) => value + 1) }, COPY.retry),
        )
      }

      const total = groups.conflict.length + groups.staged.length
        + groups.changes.length + groups.untracked.length
      const openContextMenu = (event, entry) => {
        event.preventDefault()
        event.stopPropagation()
        if (typeof onRollback !== 'function') return
        const width = 230
        const height = 42
        const left = Math.max(4, Math.min(event.clientX, (window.innerWidth || 1200) - width - 8))
        const top = Math.max(4, Math.min(event.clientY, (window.innerHeight || 800) - height - 8))
        setMenu({ left, top, entry, repoRoot: snapshot.root || cwd })
      }
      const performRollback = async () => {
        if (!menu || !menu.entry || menu.entry.outside || rollingBack || typeof onRollback !== 'function') return
        const entry = menu.entry
        const repoRoot = menu.repoRoot
        setMenu(null)
        setRollingBack(true)
        try {
          await onRollback(entry, repoRoot)
        } catch (cause) {
          console.error('[idea-shell] git rollback failed', cause)
        } finally {
          setRollingBack(false)
          setNonce((value) => value + 1)
        }
      }
      const section = (title, rows) => (rows.length === 0 ? null : h('div', { className: 'idea-git-section' },
        h('div', { className: 'idea-git-section-title' },
          h('span', null, title),
          h('span', { className: 'idea-git-section-count' }, rows.length),
        ),
        rows.map((entry, index) => h(GitRow, {
          key: entry.path + ':' + entry.x + entry.y + ':' + index,
          entry,
          onOpen,
          onContextMenu: openContextMenu,
        })),
      ))

      return h(React.Fragment, null, h('div', { className: 'idea-git' },
        h('div', { className: 'idea-git-head' },
          h('div', { className: 'idea-git-branch' },
            h('span', { className: 'idea-git-branchicon' }, '⎇'),
            h('span', { className: 'idea-git-branchname' }, snapshot.branch || COPY.gitDetached),
            snapshot.upstream ? h('span', { className: 'idea-git-upstream' }, snapshot.upstream) : null,
          ),
          h('div', { className: 'idea-git-counts' },
            snapshot.ahead ? h('span', { className: 'idea-git-ahead', title: COPY.gitAhead }, '↑' + snapshot.ahead) : null,
            snapshot.behind ? h('span', { className: 'idea-git-behind', title: COPY.gitBehind }, '↓' + snapshot.behind) : null,
            h('span', { className: 'idea-git-total', title: snapshot.root }, total),
          ),
        ),
        total === 0
          ? h('div', { className: 'idea-note' }, COPY.gitClean)
          : h('div', { className: 'idea-git-list' },
            section(COPY.gitConflicts, groups.conflict),
            section(COPY.gitStaged, groups.staged),
            section(COPY.gitChanges, groups.changes),
            section(COPY.gitUntracked, groups.untracked),
          ),
      ), menu ? h('div', {
        className: 'idea-node-menu',
        'data-idea-git-menu': '',
        role: 'menu',
        style: { left: menu.left, top: menu.top },
      }, h('button', {
        type: 'button',
        className: 'idea-node-menu-row',
        role: 'menuitem',
        disabled: menu.entry.outside || rollingBack,
        title: menu.entry.outside ? COPY.gitRollbackOutside : undefined,
        onClick: performRollback,
      }, gitRollbackLabel(menu.entry))) : null)
    }

    /* ── commit history ─────────────────────────────────────────────── */

    function gitWhen(value) {
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return String(value ?? '')
      const elapsed = Date.now() - date.getTime()
      if (elapsed >= 0 && elapsed < 60 * 1000) return '刚刚'
      if (elapsed >= 0 && elapsed < 60 * 60 * 1000) return Math.floor(elapsed / (60 * 1000)) + ' 分钟前'
      if (elapsed >= 0 && elapsed < 24 * 60 * 60 * 1000) return Math.floor(elapsed / (60 * 60 * 1000)) + ' 小时前'
      if (elapsed >= 0 && elapsed < 7 * 24 * 60 * 60 * 1000) return Math.floor(elapsed / (24 * 60 * 60 * 1000)) + ' 天前'
      const pad = (part) => String(part).padStart(2, '0')
      return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())
        + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes())
    }

    function gitRefLabel(ref) {
      return String(ref ?? '')
        .replace(/^HEAD -> /, '')
        .replace(/^tag: /, '')
        .replace(/^origin\//, '')
    }

    /**
     * Recent commits for the third explorer tab. The Host route is
     * `GET /idea-shell/api/gitlog?root=...`; history changes rarely, so this
     * view refreshes with the toolbar button and after a successful save.
     */
    function GitHistoryPanel(props) {
      const { cwd, refreshToken, onOpenCommit } = props
      const [snapshot, setSnapshot] = useState(null)
      const [error, setError] = useState(null)
      const [busy, setBusy] = useState(true)
      const [nonce, setNonce] = useState(0)
      const [limit, setLimit] = useState(80)
      const [filter, setFilter] = useState('')
      const [expanded, setExpanded] = useState(null)
      const [details, setDetails] = useState({})
      const [detailNonce, setDetailNonce] = useState(0)
      const [copied, setCopied] = useState(null)

      useEffect(() => {
        setLimit(80)
        setExpanded(null)
        setDetails({})
        setFilter('')
      }, [cwd])

      useEffect(() => {
        if (!cwd) {
          setSnapshot(null)
          setError(null)
          setBusy(false)
          return undefined
        }
        let live = true
        setBusy(true)
        setError(null)
        setSnapshot((current) => (current && current.cwd === cwd ? current : null))
        const url = new URL('idea-shell/api/gitlog', document.baseURI)
        url.searchParams.set('root', cwd)
        url.searchParams.set('limit', String(limit))
        fetch(url, { cache: 'no-store' })
          .then(async (response) => {
            const json = await response.json()
            if (!response.ok || !json || json.ok !== true) {
              throw new Error(json?.error?.message || ('HTTP ' + response.status))
            }
            return json.value
          })
          .then((value) => { if (live) setSnapshot(value) })
          .catch((cause) => { if (live) setError(cause instanceof Error ? cause.message : String(cause)) })
          .finally(() => { if (live) setBusy(false) })
        return () => { live = false }
      }, [cwd, nonce, refreshToken, limit])

      useEffect(() => {
        if (!expanded || !cwd) return undefined
        if (details[expanded]) return undefined
        let live = true
        setDetails((current) => ({ ...current, [expanded]: { status: 'loading', value: null, message: null } }))
        const url = new URL('idea-shell/api/gitcommit', document.baseURI)
        url.searchParams.set('root', cwd)
        url.searchParams.set('rev', expanded)
        fetch(url, { cache: 'no-store' })
          .then(async (response) => {
            const json = await response.json()
            if (!response.ok || !json || json.ok !== true) {
              throw new Error(json?.error?.message || ('HTTP ' + response.status))
            }
            return json.value
          })
          .then((value) => {
            if (live) setDetails((current) => ({ ...current, [expanded]: { status: 'ready', value, message: null } }))
          })
          .catch((cause) => {
            if (live) {
              setDetails((current) => ({
                ...current,
                [expanded]: { status: 'error', value: null, message: cause instanceof Error ? cause.message : String(cause) },
              }))
            }
          })
        return () => { live = false }
      }, [expanded, cwd, detailNonce])

      const copyHash = useCallback((hash) => {
        if (!hash) return
        Promise.resolve(navigator.clipboard?.writeText(hash))
          .then(() => {
            setCopied(hash)
            window.setTimeout(() => setCopied((current) => (current === hash ? null : current)), 1400)
          })
          .catch(() => {})
      }, [])

      if (!cwd) return h('div', { className: 'idea-note' }, COPY.noWorkspace)
      if (error) {
        return h('div', { className: 'idea-git-state' },
          h('div', { className: 'idea-note' }, COPY.gitHistoryError + '：' + error),
          h('button', { className: 'idea-btn', onClick: () => setNonce((value) => value + 1) }, COPY.retry),
        )
      }
      if (!snapshot) return h('div', { className: 'idea-note' }, busy ? COPY.loading : COPY.gitHistoryError)
      if (!snapshot.isRepo) {
        const message = snapshot.code === 'git-not-found'
          ? COPY.gitNoGit
          : snapshot.code === 'not-a-repo'
            ? COPY.gitNotRepo
            : COPY.gitHistoryError + (snapshot.message ? '：' + snapshot.message : '')
        return h('div', { className: 'idea-git-state' },
          h('div', { className: 'idea-note' }, message),
          h('button', { className: 'idea-btn', onClick: () => setNonce((value) => value + 1) }, COPY.retry),
        )
      }

      const commits = Array.isArray(snapshot.commits) ? snapshot.commits : []
      const needle = filter.trim().toLowerCase()
      const visible = needle === ''
        ? commits
        : commits.filter((commit) => [commit.subject, commit.author, commit.hash, commit.shortHash]
          .some((value) => String(value ?? '').toLowerCase().includes(needle)))

      const toggle = (hash) => setExpanded((current) => (current === hash ? null : hash))
      const retryDetail = (hash) => {
        setDetails((current) => {
          const next = { ...current }
          delete next[hash]
          return next
        })
        setDetailNonce((value) => value + 1)
      }

      const renderDetail = (commit) => {
        const entry = details[commit.hash]
        if (!entry || entry.status === 'loading') {
          return h('div', { className: 'idea-commit-body' }, h('div', { className: 'idea-note' }, COPY.gitHistoryLoading))
        }
        if (entry.status === 'error') {
          return h('div', { className: 'idea-commit-body' },
            h('div', { className: 'idea-note' }, COPY.gitHistoryDetailError + '：' + entry.message),
            h('button', { className: 'idea-btn', onClick: () => retryDetail(commit.hash) }, COPY.retry),
          )
        }
        const value = entry.value || {}
        const files = Array.isArray(value.files) ? value.files : []
        return h('div', { className: 'idea-commit-body' },
          value.body ? h('pre', { className: 'idea-commit-message' }, value.body) : null,
          h('div', { className: 'idea-commit-info' },
            h('span', null, COPY.gitHistoryAuthor + '：' + (value.author || '')),
            value.authorEmail ? h('span', null, '<' + value.authorEmail + '>') : null,
            h('span', null, COPY.gitHistoryCommitted + ' ' + (value.commitDate ? new Date(value.commitDate).toLocaleString() : '')),
          ),
          h('div', { className: 'idea-commit-hash-row' },
            h('code', null, value.hash || commit.hash),
            h('button', {
              className: 'idea-btn idea-iconbtn',
              title: COPY.gitHistoryCopyHash,
              onClick: () => copyHash(value.hash || commit.hash),
            }, copied === (value.hash || commit.hash) ? COPY.gitHistoryCopied : '⧉'),
          ),
          h('div', { className: 'idea-commit-files-head' },
            COPY.gitHistoryFiles,
            h('span', { className: 'idea-git-section-count' }, files.length),
          ),
          files.length === 0
            ? h('div', { className: 'idea-note' }, COPY.gitHistoryNoFiles)
            : h('div', { className: 'idea-commit-files' },
              files.map((file) => h('button', {
                key: (file.origPath || '') + ':' + file.path + ':' + file.status,
                type: 'button',
                className: 'idea-commit-file',
                title: COPY.gitHistoryDiff,
                onClick: () => onOpenCommit && onOpenCommit({
                  rev: value.hash || commit.hash,
                  shortHash: value.shortHash || commit.shortHash,
                  path: file.path,
                  subject: value.subject || commit.subject,
                }),
              },
                h('span', { className: 'idea-commit-filestatus', 'data-status': file.status }, file.status || 'M'),
                h('span', { className: 'idea-commit-filename' }, file.path),
                file.origPath ? h('span', { className: 'idea-commit-filefrom' }, '← ' + file.origPath) : null,
                h('span', { className: 'idea-commit-filecount' },
                  file.binary ? COPY.binary : '+' + (file.additions ?? 0) + ' −' + (file.deletions ?? 0)),
              )),
            ),
          h('button', {
            className: 'idea-btn idea-commit-diffbtn',
            onClick: () => onOpenCommit && onOpenCommit({
              rev: value.hash || commit.hash,
              shortHash: value.shortHash || commit.shortHash,
              path: files[0] ? files[0].path : '',
              subject: value.subject || commit.subject,
            }),
            disabled: files.length === 0,
          }, COPY.gitHistoryDiff),
        )
      }

      return h('div', { className: 'idea-history' },
        h('div', { className: 'idea-history-head' },
          h('span', { className: 'idea-history-branch' },
            h('span', { className: 'idea-git-branchicon' }, '⎇'),
            snapshot.branch || COPY.gitDetached,
          ),
          h('span', { className: 'idea-history-count' },
            visible.length + ' ' + COPY.gitHistoryCount
            + (needle ? ' / ' + commits.length : '')),
        ),
        h('div', { className: 'idea-history-filter' },
          h(Icon, { name: 'search', size: 12 }),
          h('input', {
            className: 'idea-history-input',
            value: filter,
            placeholder: COPY.gitHistoryFilter,
            spellCheck: false,
            'aria-label': COPY.gitHistoryFilter,
            onChange: (event) => setFilter(event.currentTarget.value),
          }),
          filter ? h('button', {
            className: 'idea-btn idea-iconbtn',
            title: COPY.close,
            onClick: () => setFilter(''),
          }, h(Icon, { name: 'close', size: 11 })) : null,
        ),
        commits.length === 0
          ? h('div', { className: 'idea-note' }, COPY.gitHistoryEmpty)
          : visible.length === 0
            ? h('div', { className: 'idea-note' }, COPY.gitHistoryNoMatch)
            : h('div', { className: 'idea-history-list' },
              visible.map((commit) => {
                const open = expanded === commit.hash
                return h('div', {
                  key: commit.hash,
                  className: 'idea-commit',
                  'data-open': open ? '' : undefined,
                },
                  h('button', {
                    type: 'button',
                    className: 'idea-commit-head',
                    title: commit.hash,
                    onClick: () => toggle(commit.hash),
                  },
                    h('div', { className: 'idea-commit-main' },
                      h('span', { className: 'idea-commit-subject' }, commit.subject || '(无提交说明)'),
                      h('span', { className: 'idea-commit-hash' }, commit.shortHash || commit.hash.slice(0, 7)),
                    ),
                    h('div', { className: 'idea-commit-meta' },
                      h('span', { className: 'idea-commit-author' }, commit.author || ''),
                      h('span', { className: 'idea-commit-time', title: commit.date }, gitWhen(commit.authorDate || commit.date)),
                      (commit.refs || []).map((ref) => h('span', {
                        key: ref,
                        className: 'idea-commit-ref',
                        'data-head': /HEAD/.test(ref) ? '' : undefined,
                      }, gitRefLabel(ref))),
                    ),
                  ),
                  h('button', {
                    type: 'button',
                    className: 'idea-commit-copy',
                    title: copied === commit.hash ? COPY.gitHistoryCopied : COPY.gitHistoryCopyHash,
                    onClick: () => copyHash(commit.hash),
                  }, copied === commit.hash ? '✓' : '⧉'),
                  open ? renderDetail(commit) : null,
                )
              }),
            ),
        snapshot.hasMore
          ? h('button', {
            className: 'idea-btn idea-history-more',
            disabled: busy,
            onClick: () => setLimit((value) => value + 80),
          }, busy ? COPY.loading : COPY.gitHistoryLoadMore)
          : null,
      )
    }

    /* ── task dock ──────────────────────────────────────────────────── */

    function taskStatusLabel(status) {
      if (status === 'active') return COPY.taskStatusActive
      if (status === 'paused') return COPY.taskStatusPaused
      if (status === 'pending') return COPY.taskStatusPending
      if (status === 'done') return COPY.taskStatusDone
      return String(status ?? '')
    }

    function taskStamp(value) {
      const time = Date.parse(String(value || ''))
      if (!Number.isFinite(time)) return ''
      const date = new Date(time)
      const pad = (number) => String(number).padStart(2, '0')
      return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())
        + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes())
    }

    function taskSorted(tasks) {
      return [...tasks].sort((left, right) => (
        (Date.parse(String(right.updatedAt || '')) || 0) - (Date.parse(String(left.updatedAt || '')) || 0)
      ))
    }

    function taskCompactBadge(task) {
      const compaction = task && task.compaction
      if (!compaction || typeof compaction !== 'object') return ''
      if (compaction.status === 'done') {
        const tokens = Number(compaction.tokens) || 0
        return tokens > 0 ? COPY.taskCompactBadge.replace('{tokens}', tokens.toLocaleString('en-US')) : ''
      }
      if (compaction.status === 'failed') return COPY.taskCompactFailedBadge
      return ''
    }

    /**
     * The only task surface left in the browser: a dock button that shows the
     * active card, can finish it with a handoff, and lists the read-only
     * history. Creation and updates belong to the Agent tool; project memory is
     * a plain file in the workspace.
     */
    function TaskDock(props) {
      const { sessionId } = props
      const [open, setOpen] = useState(false)
      const [state, setState] = useState(null)
      const [error, setError] = useState(null)
      const [busy, setBusy] = useState(false)
      const [nonce, setNonce] = useState(0)
      const [expanded, setExpanded] = useState('')
      const [pos, setPos] = useState(null)
      const rootRef = useRef(null)
      const buttonRef = useRef(null)

      useEffect(() => {
        setState(null)
        setError(null)
        setOpen(false)
        setExpanded('')
      }, [sessionId])

      // A cheap poll keeps the active dot truthful while the popover is closed.
      useEffect(() => {
        if (!sessionId) return undefined
        let alive = true
        const pull = async () => {
          try {
            const value = await fetchTaskState(sessionId)
            if (alive) {
              setState(value)
              setError(null)
            }
          } catch (cause) {
            if (alive) setError(cause instanceof Error ? cause.message : String(cause))
          }
        }
        pull()
        const timer = window.setInterval(() => {
          if (document.visibilityState === 'visible') pull()
        }, 20000)
        return () => {
          alive = false
          window.clearInterval(timer)
        }
      }, [sessionId, nonce])

      useEffect(() => {
        if (!open) return undefined
        const onPointer = (event) => {
          if (rootRef.current && !rootRef.current.contains(event.target)) {
            setOpen(false)
          }
        }
        const onKey = (event) => {
          if (event.key === 'Escape') {
            setOpen(false)
          }
        }
        const onScroll = (event) => {
          if (event.target instanceof Node && rootRef.current && rootRef.current.contains(event.target)) return
          setOpen(false)
        }
        window.addEventListener('mousedown', onPointer)
        window.addEventListener('keydown', onKey)
        window.addEventListener('scroll', onScroll, true)
        return () => {
          window.removeEventListener('mousedown', onPointer)
          window.removeEventListener('keydown', onKey)
          window.removeEventListener('scroll', onScroll, true)
        }
      }, [open])

      const tasks = state && Array.isArray(state.tasks) ? taskSorted(state.tasks) : []
      const active = tasks.find((task) => task.id === state.activeTaskId && (task.status === 'active' || task.status === 'pending'))
        || tasks.find((task) => task.status === 'active')
        || tasks.find((task) => task.status === 'pending')
        || null
      const history = tasks.filter((task) => !active || task.id !== active.id)

      const settings = {
        turnConfirm: 'always',
        autoCompact: true,
        autoConfirm: false,
        ...(state && state.settings && typeof state.settings === 'object' ? state.settings : {}),
      }

      const changeSettings = async (patch) => {
        await mutate('settings', { settings: { ...settings, ...patch } })
      }

      const mutate = async (name, body) => {
        if (busy || !sessionId) return undefined
        setBusy(true)
        setError(null)
        try {
          const value = await taskRequest(name, { sessionId, ...body })
          if (value && (Array.isArray(value.tasks) || value.settings)) {
            setState((previous) => {
              const base = previous || {}
              const next = Array.isArray(value.tasks) ? { ...base, ...value } : base
              return value.settings ? { ...next, settings: value.settings } : next
            })
          }
          setNonce((count) => count + 1)
          return value
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause))
          return undefined
        } finally {
          setBusy(false)
        }
      }

      const toggle = () => {
        if (open) {
          setOpen(false)
          return
        }
        const button = buttonRef.current
        if (button) {
          const rect = button.getBoundingClientRect()
          const top = Math.round(rect.bottom + 6)
          setPos({
            top,
            right: Math.round(Math.max(8, window.innerWidth - rect.right)),
            maxHeight: Math.max(180, Math.round(window.innerHeight - top - 12)),
          })
        }
        setNonce((count) => count + 1)
        setOpen(true)
      }

      return h('div', { className: 'idea-taskdock', ref: rootRef },
        h('button', {
          type: 'button',
          className: 'idea-btn idea-iconbtn idea-taskdock-btn',
          ref: buttonRef,
          title: COPY.taskDockHint,
          'aria-label': COPY.taskDock,
          'aria-expanded': open ? 'true' : 'false',
          'data-active': active ? '' : undefined,
          onClick: toggle,
        },
        h(Icon, { name: 'task' }),
        active ? h('span', { className: 'idea-taskdock-dot', 'aria-hidden': 'true' }) : null),
        open
          ? h('div', {
            className: 'idea-taskdock-pop',
            role: 'dialog',
            'aria-label': COPY.taskDock,
            style: pos
              ? { top: pos.top + 'px', right: pos.right + 'px', maxHeight: pos.maxHeight + 'px' }
              : undefined,
          },
            h('div', { className: 'idea-taskdock-head' },
              h('span', null, COPY.taskDock),
              h('button', {
                type: 'button',
                className: 'idea-btn idea-taskdock-close',
                title: COPY.taskCancel,
                'aria-label': COPY.taskCancel,
                onClick: () => setOpen(false),
              }, '✕')),
            error ? h('div', { className: 'idea-taskdock-error' }, error) : null,
            state === null && !error ? h('div', { className: 'idea-note' }, COPY.loading) : null,
            active
              ? h('div', { className: 'idea-taskdock-current' },
                h('div', { className: 'idea-taskdock-kicker' }, COPY.taskCurrent),
                h('div', { className: 'idea-taskdock-title', title: active.title || COPY.taskUntitled },
                  active.title || COPY.taskUntitled),
                h('div', { className: 'idea-taskdock-meta' },
                  h('span', { className: 'idea-task-status', 'data-status': active.status }, taskStatusLabel(active.status)),
                  active.updatedAt ? h('span', null, COPY.taskUpdatedAt + ' ' + taskStamp(active.updatedAt)) : null),
                active.status === 'pending'
                  ? h('div', { className: 'idea-taskdock-pending' }, COPY.taskDockPendingHint)
                  : h('div', { className: 'idea-taskdock-hint' }, COPY.taskDockCompleteHint))
              : h('div', { className: 'idea-note' }, COPY.taskEmpty),
            h('div', { className: 'idea-taskdock-history' },
              h('div', { className: 'idea-taskdock-kicker' }, COPY.taskHistory),
              history.length === 0
                ? h('div', { className: 'idea-taskdock-empty' }, COPY.taskNoHistory)
                : history.slice(0, 30).map((task) => h('div', { className: 'idea-taskdock-item', key: task.id },
                  h('button', {
                    type: 'button',
                    className: 'idea-taskdock-rowmain',
                    'aria-expanded': expanded === task.id ? 'true' : 'false',
                    onClick: () => setExpanded(expanded === task.id ? '' : task.id),
                },
                h('span', { className: 'idea-taskdock-rowname' }, task.title || COPY.taskUntitled),
                h('span', { className: 'idea-task-status', 'data-status': task.status }, taskStatusLabel(task.status)),
                taskCompactBadge(task)
                  ? h('span', { className: 'idea-taskdock-time' }, taskCompactBadge(task))
                  : null,
                h('span', { className: 'idea-taskdock-time' }, taskStamp(task.updatedAt))),
                  task.status === 'paused'
                    ? h('button', {
                      type: 'button',
                      className: 'idea-btn idea-taskdock-resume',
                      disabled: busy,
                      onClick: () => mutate('continue', { id: task.id }),
                    }, COPY.taskResume)
                    : null,
                  expanded === task.id
                    ? h('div', { className: 'idea-taskdock-handofftext' },
                      task.handoff ? task.handoff : COPY.taskHandoffHint)
                    : null))),
            h('div', { className: 'idea-taskdock-settings' },
              h('div', { className: 'idea-taskdock-kicker' }, COPY.settingsTitle),
              h('label', { className: 'idea-taskdock-field' },
                h('span', null, COPY.settingsTurnConfirm),
                h('select', {
                  value: settings.turnConfirm,
                  disabled: busy,
                  onChange: (change) => changeSettings({ turnConfirm: change.currentTarget.value }),
                },
                h('option', { value: 'always' }, COPY.settingsTurnConfirmAlways),
                h('option', { value: 'tools' }, COPY.settingsTurnConfirmTools),
                h('option', { value: 'off' }, COPY.settingsTurnConfirmOff))),
              h('label', { className: 'idea-taskdock-check' },
                h('input', {
                  type: 'checkbox',
                  checked: settings.autoCompact !== false,
                  disabled: busy,
                  onChange: (change) => changeSettings({ autoCompact: change.currentTarget.checked }),
                }),
                h('span', null, COPY.settingsAutoCompact)),
              h('label', { className: 'idea-taskdock-check' },
                h('input', {
                  type: 'checkbox',
                  checked: settings.autoConfirm !== false,
                  disabled: busy,
                  onChange: (change) => changeSettings({ autoConfirm: change.currentTarget.checked }),
                }),
                h('span', null, COPY.settingsAutoConfirm))),
            h('div', { className: 'idea-taskdock-foot' },
              h('span', null, COPY.taskMemoryFile),
              h('span', null, COPY.taskDockHint)))
          : null,
      )
    }

    /* ── task confirmation bar ──────────────────────────────────────── */

    /**
     * Sits directly above the composer. The Agent only marks a task "pending";
     * this bar is the one place where the user finalizes it. Confirming makes
     * the Host write the auto summary and compact the session.
     */
    function TaskConfirmBar(props) {
      const { sessionId } = props
      const [state, setState] = useState(null)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)
      const [watchId, setWatchId] = useState('')
      const [notice, setNotice] = useState(null)
      // Dismissing the failure bar must survive the recovery effect below: that
      // effect re-arms `watchId` as soon as it is cleared, so the "知道了"
      // click has to remember which phase it acknowledged.
      const [dismissed, setDismissed] = useState('')

      useEffect(() => {
        setState(null)
        setError(null)
        setWatchId('')
        setNotice(null)
        setDismissed('')
      }, [sessionId])

      useEffect(() => {
        if (!sessionId) return undefined
        let alive = true
        const pull = async () => {
          try {
            const value = await fetchTaskState(sessionId)
            if (!alive) return
            setState(value)
            setError(null)
          } catch (cause) {
            if (alive) setError(cause instanceof Error ? cause.message : String(cause))
          }
        }
        pull()
        const timer = window.setInterval(() => {
          if (document.visibilityState === 'visible') pull()
        }, 2500)
        return () => {
          alive = false
          window.clearInterval(timer)
        }
      }, [sessionId])

      useEffect(() => {
        if (!notice) return undefined
        const timer = window.setTimeout(() => setNotice(null), 4200)
        return () => window.clearTimeout(timer)
      }, [notice])

      const tasks = state && Array.isArray(state.tasks) ? taskSorted(state.tasks) : []
      // A card only becomes confirmable after the Agent finished the reply that
      // asks for confirmation; until then the bar stays out of the way.
      const pending = tasks.find((task) => task.status === 'pending' && task.pendingReady === true) || null
      const watched = watchId ? tasks.find((task) => task.id === watchId) || null : null
      const compaction = watched && watched.compaction && typeof watched.compaction === 'object'
        ? watched.compaction
        : null
      const phase = compaction && typeof compaction.status === 'string' ? compaction.status : ''

      // A finished task whose automatic compaction is still unfinished keeps a
      // bar across reloads, so "重试压缩" does not disappear with the page.
      const newest = tasks[0] || null
      const newestKey = newest && newest.compaction && typeof newest.compaction === 'object'
        ? `${newest.id}:${newest.compaction.status}`
        : ''
      const recoverable = !watchId
        && newestKey !== dismissed
        && newest
        && newest.status === 'done'
        && newest.compaction
        && typeof newest.compaction === 'object'
        && ['failed', 'queued', 'waiting', 'running'].includes(newest.compaction.status)
        && Date.now() - (Date.parse(String(newest.updatedAt || '')) || 0) < 2 * 60 * 60 * 1000
        ? newest
        : null
      const recoverableKey = recoverable ? newestKey : ''

      useEffect(() => {
        if (recoverable) setWatchId(recoverable.id)
      }, [recoverableKey])

      useEffect(() => {
        if (!watched || watched.status !== 'done' || (phase !== 'done' && phase !== '')) return undefined
        const timer = window.setTimeout(() => {
          setWatchId('')
          setNotice(null)
        }, 5000)
        return () => window.clearTimeout(timer)
      }, [watchId, watched ? watched.status : '', phase])

      const mutate = async (name, body) => {
        if (busy || !sessionId) return null
        setBusy(true)
        setError(null)
        try {
          const value = await taskRequest(name, { sessionId, ...body })
          if (value && Array.isArray(value.tasks)) setState(value)
          return value
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause))
          return null
        } finally {
          setBusy(false)
        }
      }

      const confirmTask = async (task) => {
        const value = await mutate('complete', { id: task.id })
        if (value) setWatchId(task.id)
      }

      const rejectTask = async (task) => {
        const value = await mutate('reject', { id: task.id })
        if (value) {
          setWatchId('')
          const discarded = value.task && value.task.discarded === true
          setNotice({ tone: 'ok', text: discarded ? COPY.taskConfirmClosed : COPY.taskConfirmRejected })
        }
      }

      const retryCompaction = async (task) => {
        const value = await mutate('compact', { id: task.id })
        if (value) setWatchId(task.id)
      }

      let bar = null
      if (pending) {
        bar = {
          tone: 'pending',
          title: COPY.taskConfirmTitle.replace('{title}', pending.title || COPY.taskUntitled),
          sub: pending.auto === true ? COPY.taskConfirmBodyAuto : COPY.taskConfirmBody,
          actions: [
            h('button', {
              type: 'button',
              className: 'idea-btn idea-btn-primary',
              disabled: busy,
              onClick: () => confirmTask(pending),
            }, busy ? COPY.loading : COPY.taskConfirmYes),
            h('button', {
              type: 'button',
              className: 'idea-btn',
              disabled: busy,
              onClick: () => rejectTask(pending),
            }, COPY.taskConfirmNo),
          ],
        }
      } else if (watched && watched.status === 'done') {
        if (phase === 'done' || !compaction) {
          bar = {
            tone: 'ok',
            title: compaction ? COPY.taskConfirmDone : COPY.taskConfirmFinished,
            sub: compaction && compaction.message ? compaction.message : '',
          }
        } else if (phase === 'failed') {
          bar = {
            tone: 'warn',
            title: COPY.taskConfirmFailed.replace('{message}', (compaction && compaction.message) || ''),
            sub: '',
            actions: [
              h('button', {
                type: 'button',
                className: 'idea-btn',
                disabled: busy,
                onClick: () => retryCompaction(watched),
              }, COPY.taskConfirmRetry),
              h('button', {
                type: 'button',
                className: 'idea-btn',
                disabled: busy,
                onClick: () => {
                  setDismissed(`${watched.id}:${phase}`)
                  setWatchId('')
                  setNotice(null)
                },
              }, COPY.taskConfirmDismiss),
            ],
          }
        } else {
          bar = {
            tone: 'busy',
            title: COPY.taskConfirmWorking,
            sub: compaction && compaction.message ? compaction.message : '',
          }
        }
      } else if (notice) {
        bar = { tone: notice.tone || 'ok', title: notice.text, sub: '' }
      } else if (error) {
        bar = { tone: 'warn', title: COPY.taskConfirmError + '：' + error, sub: '' }
      }

      if (!bar) return null
      return h('div', {
        className: 'idea-taskconfirm',
        'data-tone': bar.tone,
        role: 'region',
        'aria-live': 'polite',
        'aria-label': COPY.taskUntitled,
      },
        h('div', { className: 'idea-taskconfirm-text' },
          h('div', { className: 'idea-taskconfirm-title' }, bar.title),
          bar.sub ? h('div', { className: 'idea-taskconfirm-sub' }, bar.sub) : null,
          pending && error ? h('div', { className: 'idea-taskconfirm-error' }, error) : null),
        bar.actions && bar.actions.length > 0
          ? h('div', { className: 'idea-taskconfirm-actions' }, bar.actions)
          : null,
      )
    }

    /* ── version-control diff ────────────────────────────────────────── */

    /** One hunk row: both line numbers, the sign, then the text itself. */
    function DiffRow({ row, onJump }) {
      const target = row.newLine === null ? row.oldLine : row.newLine
      const jumpable = Boolean(onJump) && target !== null && target !== undefined
      return h('div', {
        className: 'idea-diffrow',
        'data-type': row.type,
        title: jumpable ? COPY.diffJumpHint : undefined,
        onClick: jumpable ? () => onJump(target) : undefined,
      },
        h('span', { className: 'idea-diffln' }, row.oldLine === null ? '' : String(row.oldLine)),
        h('span', { className: 'idea-diffln' }, row.newLine === null ? '' : String(row.newLine)),
        h('span', { className: 'idea-diffmark' }, row.type === 'add' ? '+' : row.type === 'del' ? '−' : ' '),
        h('span', { className: 'idea-difftext' }, row.text === '' ? '\u00a0' : row.text),
      )
    }

    /**
     * Unified diff for one workspace file, served by the Host half at
     * `GET /idea-shell/api/diff`. Every row carries the line it addresses in
     * the working tree, and clicking it hands that number back so the editor
     * can put the caret exactly on the change.
     */
    function DiffView({ cwd, path, revision, onJump }) {
      const [state, setState] = useState({ status: 'loading', value: null, message: null })
      const [nonce, setNonce] = useState(0)

      useEffect(() => {
        if (!cwd || !path) {
          setState({ status: 'error', value: null, message: COPY.noWorkspace })
          return undefined
        }
        let live = true
        setState((current) => ({ status: current.value ? 'ready' : 'loading', value: current.value, message: null }))
        const url = new URL('idea-shell/api/diff', document.baseURI)
        url.searchParams.set('root', cwd)
        url.searchParams.set('path', path)
        fetch(url, { cache: 'no-store' })
          .then(async (response) => {
            const json = await response.json()
            if (!response.ok || !json || json.ok !== true) {
              throw new Error(json?.error?.message || ('HTTP ' + response.status))
            }
            return json.value
          })
          .then((value) => { if (live) setState({ status: 'ready', value, message: null }) })
          .catch((cause) => {
            if (live) setState({ status: 'error', value: null, message: cause instanceof Error ? cause.message : String(cause) })
          })
        return () => { live = false }
      }, [cwd, path, revision, nonce])

      const refresh = useCallback(() => setNonce((value) => value + 1), [])
      const value = state.value

      let content
      if (state.status === 'loading') {
        content = h('div', { className: 'idea-note idea-note-center' }, COPY.diffLoading)
      } else if (state.status === 'error') {
        content = h('div', { className: 'idea-empty' },
          h(Icon, { name: 'file', size: 36 }),
          h('div', { className: 'idea-empty-title' }, COPY.diffFailed),
          h('div', { className: 'idea-empty-hint' }, state.message || ''),
          h('button', { className: 'idea-btn idea-retry', onClick: refresh }, COPY.retry),
        )
      } else if (!value) {
        content = h('div', { className: 'idea-note idea-note-center' }, COPY.diffEmpty)
      } else if (value.isRepo === false) {
        content = h('div', { className: 'idea-empty' },
          h(Icon, { name: 'file', size: 36 }),
          h('div', { className: 'idea-empty-title' }, COPY.diffNoRepo),
          value.message ? h('div', { className: 'idea-empty-hint' }, String(value.message)) : null,
          h('button', { className: 'idea-btn idea-retry', onClick: refresh }, COPY.retry),
        )
      } else if (value.outside) {
        content = h('div', { className: 'idea-note idea-note-center' }, COPY.diffOutside)
      } else if (value.binary) {
        content = h('div', { className: 'idea-note idea-note-center' }, COPY.diffBinary)
      } else if (value.tooLarge) {
        content = h('div', { className: 'idea-note idea-note-center' }, COPY.diffTooLarge)
      } else if (value.empty) {
        content = h('div', { className: 'idea-diffempty' },
          h('span', null, COPY.diffEmpty),
          h('button', { className: 'idea-btn', onClick: refresh }, COPY.refresh),
        )
      } else {
        content = h('div', { className: 'idea-diffscroll' },
          value.hunks.map((hunk, index) => h('div', { key: 'hunk-' + index, className: 'idea-diffhunk' },
            h('div', {
              className: 'idea-diffhead',
              title: COPY.diffJump,
              onClick: () => onJump(hunk.newStart || 1),
            },
              h('span', null, hunk.header),
              hunk.section ? h('span', { className: 'idea-diffhint' }, hunk.section) : null,
            ),
            hunk.lines.map((row, rowIndex) => h(DiffRow, {
              key: 'row-' + index + '-' + rowIndex,
              row,
              onJump,
            })),
          )),
        )
      }

      const code = value && value.status ? String(value.status.x) + String(value.status.y) : ''
      const bar = state.status === 'ready' && value && !value.binary && !value.tooLarge && value.isRepo !== false
        ? h('div', { className: 'idea-diffbar' },
          value.branch
            ? h('span', { className: 'idea-diffbranch', title: COPY.diffBranch }, '⎇ ' + value.branch)
            : null,
          code.trim() ? h('span', { className: 'idea-diffcode' }, code.replace(/ /g, '·')) : null,
          value.untracked ? h('span', null, COPY.diffUntracked) : null,
          value.hunks && value.hunks.length
            ? h('span', { className: 'idea-diffplus' }, '+' + value.added)
            : null,
          value.hunks && value.hunks.length
            ? h('span', { className: 'idea-diffminus' }, '−' + value.removed)
            : null,
          value.truncated ? h('span', { className: 'idea-diffhint' }, COPY.diffTruncated) : null,
          h('span', { className: 'idea-spacer' }),
          h('span', { className: 'idea-diffhint' }, COPY.diffJumpHint),
          h('button', { className: 'idea-btn idea-iconbtn', title: COPY.refresh, onClick: refresh }, h(Icon, { name: 'refresh' })),
        )
        : null

      return h('div', { className: 'idea-diffview' }, bar, content)
    }

    /**
     * Read-only diff of one file in a historical commit. The Host resolves
     * the first parent and returns the same hunk shape as the working-tree
     * diff, so the rows reuse DiffRow without caret navigation.
     */
    function CommitDiffView({ cwd, rev, path, shortHash }) {
      const [state, setState] = useState({ status: 'loading', value: null, message: null })
      const [nonce, setNonce] = useState(0)

      useEffect(() => {
        if (!cwd || !rev || !path) {
          setState({ status: 'error', value: null, message: COPY.noWorkspace })
          return undefined
        }
        let live = true
        setState((current) => ({ status: current.value ? 'ready' : 'loading', value: current.value, message: null }))
        const url = new URL('idea-shell/api/gitcommitdiff', document.baseURI)
        url.searchParams.set('root', cwd)
        url.searchParams.set('rev', rev)
        url.searchParams.set('path', path)
        fetch(url, { cache: 'no-store' })
          .then(async (response) => {
            const json = await response.json()
            if (!response.ok || !json || json.ok !== true) {
              throw new Error(json?.error?.message || ('HTTP ' + response.status))
            }
            return json.value
          })
          .then((value) => { if (live) setState({ status: 'ready', value, message: null }) })
          .catch((cause) => {
            if (live) setState({ status: 'error', value: null, message: cause instanceof Error ? cause.message : String(cause) })
          })
        return () => { live = false }
      }, [cwd, rev, path, nonce])

      const value = state.value
      let content
      if (state.status === 'loading') {
        content = h('div', { className: 'idea-note idea-note-center' }, COPY.diffLoading)
      } else if (state.status === 'error') {
        content = h('div', { className: 'idea-empty' },
          h(Icon, { name: 'file', size: 36 }),
          h('div', { className: 'idea-empty-title' }, COPY.diffFailed),
          h('div', { className: 'idea-empty-hint' }, state.message || ''),
          h('button', { className: 'idea-btn idea-retry', onClick: () => setNonce((n) => n + 1) }, COPY.retry),
        )
      } else if (!value || value.isRepo === false) {
        content = h('div', { className: 'idea-note idea-note-center' }, COPY.diffNoRepo)
      } else if (value.outside) {
        content = h('div', { className: 'idea-note idea-note-center' }, COPY.diffOutside)
      } else if (value.binary) {
        content = h('div', { className: 'idea-note idea-note-center' }, COPY.diffBinary)
      } else if (value.empty) {
        content = h('div', { className: 'idea-note idea-note-center' }, COPY.gitHistoryNoFiles)
      } else {
        content = h('div', { className: 'idea-diffscroll' },
          value.hunks.map((hunk, index) => h('div', { key: 'hunk-' + index, className: 'idea-diffhunk' },
            h('div', { className: 'idea-diffhead' },
              h('span', null, hunk.header),
              hunk.section ? h('span', { className: 'idea-diffhint' }, hunk.section) : null,
            ),
            hunk.lines.map((row, rowIndex) => h(DiffRow, {
              key: 'row-' + index + '-' + rowIndex,
              row,
            })),
          )),
        )
      }

      return h('div', { className: 'idea-diffview' },
        h('div', { className: 'idea-diffbar' },
          h('span', { className: 'idea-diffbranch' }, '⎇ ' + (shortHash || String(rev).slice(0, 7))),
          h('span', { className: 'idea-diffhint', title: COPY.gitHistoryDiffHint }, COPY.gitHistoryDiffHint),
          h('span', { className: 'idea-diffplus' }, '+' + (value?.added ?? 0)),
          h('span', { className: 'idea-diffminus' }, '−' + (value?.removed ?? 0)),
          h('span', { className: 'idea-spacer' }),
          h('button', {
            className: 'idea-btn idea-iconbtn',
            title: COPY.refresh,
            onClick: () => setNonce((n) => n + 1),
          }, h(Icon, { name: 'refresh' })),
        ),
        content,
      )
    }

    /** Fallbacks used when a sibling plugin has not published its root hooks yet. */
    const NO_PANEL_INFO = () => ({
      activePanelId: null,
      drawer: false,
      rightbar: { shown: false, width: 0, fullscreen: false },
    })
    const EMPTY_SESSIONS = { ids: [], byId: {} }
    const useNoSessions = (selector) => selector(EMPTY_SESSIONS)
    const EMPTY_SESSION_STATUS = new Map()
    const useNoSessionStatus = (selector) => selector(EMPTY_SESSION_STATUS)

    /* ── editor components ───────────────────────────────────────────── */

    function wordCount(text) {
      const source = String(text ?? '')
      const cjk = (source.match(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g) || []).length
      const latin = (source.replace(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g, ' ').match(/[A-Za-z0-9_]+/g) || []).length
      return cjk + latin
    }

    function CodeReadView({ text, language, wrap, scrollRef }) {
      const lines = useMemo(() => String(text ?? '').split('\n'), [text])
      const highlighted = useMemo(() => {
        if (!text || text.length > HIGHLIGHT_MAX_CHARS) return null
        if (!language || language === 'text') return null
        if (language === 'markdown') return null
        return highlightToLines(text, language)
      }, [text, language])
      return h('div', { className: 'idea-scroll', ref: scrollRef },
        h('div', { className: 'idea-codewrap' },
          wrap ? null : h('div', { className: 'idea-gutter' },
            h('div', null, lines.map((_, index) => h('div', { key: index }, index + 1)))),
          h('pre', { className: 'idea-code-layer', 'data-wrap': wrap ? '' : undefined },
            lines.map((line, index) => h('div', { key: index, className: 'idea-line' },
              highlighted
                ? (highlighted[index].length
                  ? tokensToNodes(highlighted[index], 'c' + index)
                  : '\u00A0')
                : (line === '' ? '\u00A0' : line)))),
        ),
      )
    }

    // All occurrences, capped so a one-character query cannot freeze the editor.
    const FIND_LIMIT = 5000
    function findMatches(text, query, caseSensitive) {
      if (!query) return []
      const haystack = caseSensitive ? text : text.toLowerCase()
      const needle = caseSensitive ? query : query.toLowerCase()
      const hits = []
      let from = 0
      while (hits.length < FIND_LIMIT) {
        const at = haystack.indexOf(needle, from)
        if (at === -1) break
        hits.push(at)
        from = at + Math.max(1, needle.length)
      }
      return hits
    }

    // Rendered preview/read modes do not have a textarea, so find results are
    // painted with the CSS Custom Highlight API instead of DOM mutation. That
    // keeps React's rendered markdown intact while still marking every hit.
    const FIND_SKIP = '.idea-findbar, .idea-gutter, .idea-pane-bar, button, input, textarea, script, style'

    function collectFindText(root) {
      const nodes = []
      if (!root || typeof document === 'undefined') return { nodes, text: '' }
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          if (!node.nodeValue) return NodeFilter.FILTER_REJECT
          const parent = node.parentElement
          if (!parent || parent.closest(FIND_SKIP)) return NodeFilter.FILTER_REJECT
          if (parent.closest('[aria-hidden="true"], [hidden]')) return NodeFilter.FILTER_REJECT
          const style = window.getComputedStyle(parent)
          if (style.display === 'none' || style.visibility === 'hidden') return NodeFilter.FILTER_REJECT
          return NodeFilter.FILTER_ACCEPT
        },
      })
      let text = ''
      while (walker.nextNode()) {
        const node = walker.currentNode
        const start = text.length
        text += node.nodeValue
        nodes.push({ node, start, end: text.length })
      }
      return { nodes, text }
    }

    function locateFindOffset(nodes, position) {
      let low = 0
      let high = nodes.length - 1
      let last = nodes[nodes.length - 1] || null
      while (low <= high) {
        const mid = (low + high) >> 1
        const entry = nodes[mid]
        if (position < entry.start) high = mid - 1
        else if (position > entry.end) low = mid + 1
        else {
          return { node: entry.node, offset: Math.min(entry.end, position) - entry.start }
        }
      }
      return last ? { node: last.node, offset: last.end - last.start } : null
    }

    function buildFindRanges(root, query, caseSensitive) {
      if (!root || !query) return []
      const { nodes, text } = collectFindText(root)
      if (!text) return []
      const haystack = caseSensitive ? text : text.toLowerCase()
      const needle = caseSensitive ? query : query.toLowerCase()
      const ranges = []
      let from = 0
      while (ranges.length < FIND_LIMIT) {
        const at = haystack.indexOf(needle, from)
        if (at === -1) break
        const start = locateFindOffset(nodes, at)
        const end = locateFindOffset(nodes, at + needle.length)
        if (start && end) {
          const range = document.createRange()
          range.setStart(start.node, start.offset)
          range.setEnd(end.node, end.offset)
          ranges.push(range)
        }
        from = at + Math.max(1, needle.length)
      }
      return ranges
    }

    function scrollFindRange(root, range) {
      if (!root || !range) return
      const rect = range.getBoundingClientRect()
      if (!rect || (rect.width === 0 && rect.height === 0)) return
      const box = root.getBoundingClientRect()
      if (rect.top >= box.top + 12 && rect.bottom <= box.bottom - 12) return
      root.scrollTop += rect.top - box.top - root.clientHeight / 2 + rect.height / 2
    }

    function FindBar(props) {
      const {
        query, onQueryChange, caseSensitive, onToggleCase, count, onPrev, onNext, onClose, focusNonce,
      } = props
      const inputRef = useRef(null)
      useEffect(() => {
        const element = inputRef.current
        if (!element) return
        element.focus()
        element.select()
      }, [focusNonce])
      return h('div', { className: 'idea-findbar', role: 'search' },
        h(Icon, { name: 'search', size: 13 }),
        h('input', {
          ref: inputRef,
          className: 'idea-findinput',
          value: query,
          placeholder: '在当前文件中查找',
          spellCheck: false,
          'aria-label': '在当前文件中查找',
          onChange: (event) => onQueryChange(event.currentTarget.value),
          onKeyDown: (event) => {
            if (event.key === 'Escape') {
              event.preventDefault()
              onClose()
            } else if (event.key === 'Enter') {
              event.preventDefault()
              if (event.shiftKey) onPrev()
              else onNext()
            }
          },
        }),
        h('span', { className: 'idea-findcount' }, count),
        h('button', {
          type: 'button',
          className: 'idea-btn idea-iconbtn',
          title: '上一个 (Shift+Enter)',
          onClick: onPrev,
          disabled: !query,
        }, '↑'),
        h('button', {
          type: 'button',
          className: 'idea-btn idea-iconbtn',
          title: '下一个 (Enter)',
          onClick: onNext,
          disabled: !query,
        }, '↓'),
        h('button', {
          type: 'button',
          className: 'idea-btn idea-findcase',
          title: caseSensitive ? '区分大小写（已开启）' : '区分大小写',
          'data-active': caseSensitive ? '' : undefined,
          onClick: onToggleCase,
        }, 'Aa'),
        h('button', {
          type: 'button',
          className: 'idea-btn idea-iconbtn',
          title: '关闭 (Esc)',
          onClick: onClose,
        }, h(Icon, { name: 'close', size: 12 })),
      )
    }

    function Editor(props) {
      const {
        value, onChange, language, wrap, onSave, onCaret, placeholder, goto, find,
      } = props
      const textareaRef = useRef(null)
      const gutterRef = useRef(null)
      const pendingSelection = useRef(null)
      const lines = useMemo(() => (value === '' ? [''] : value.split('\n')), [value])
      const indentUnit = language === 'python' ? '    ' : '  '

      useEffect(() => {
        if (!pendingSelection.current || !textareaRef.current) return
        const { start, end } = pendingSelection.current
        pendingSelection.current = null
        textareaRef.current.setSelectionRange(start, end)
      }, [value])

      // A click on a diff row asks for the caret at that line. Focusing the
      // textarea first lets the browser scroll the caret into view; the
      // explicit scrollTop keeps the context above the line readable.
      useEffect(() => {
        const element = textareaRef.current
        const target = goto && Number.isFinite(goto.line) ? goto.line : 0
        if (!element || target <= 0) return
        const text = element.value
        let offset = 0
        let line = 1
        while (line < target && offset < text.length) {
          const next = text.indexOf('\n', offset)
          if (next === -1) { offset = text.length; break }
          offset = next + 1
          line += 1
        }
        element.focus({ preventScroll: true })
        element.setSelectionRange(offset, offset)
        const style = window.getComputedStyle(element)
        const parsed = parseFloat(style.lineHeight)
        const fontSize = parseFloat(style.fontSize)
        const lineHeight = Number.isFinite(parsed) && parsed > 0
          ? parsed
          : (Number.isFinite(fontSize) ? fontSize * 1.6 : 22)
        const top = Math.max(0, (target - 1) * lineHeight - element.clientHeight / 2 + lineHeight / 2)
        element.scrollTop = top
        if (gutterRef.current) gutterRef.current.style.transform = 'translateY(' + (-top) + 'px)'
        if (onCaret) onCaret({ line: target, column: 1 })
      }, [goto])

      // Ctrl+F results are applied here: the parent picks the match index and
      // bumps `nonce`. Without focus a query keystroke must not steal focus
      // from the find input, so only an explicit next/previous scrolls.
      useEffect(() => {
        const element = textareaRef.current
        if (!element || !find || !Number.isFinite(find.start) || find.start < 0) return
        const start = Math.min(find.start, element.value.length)
        const end = Math.min(start + (find.length || 0), element.value.length)
        // Never take focus from the find input: Enter/Shift+Enter must keep
        // working. setSelectionRange and scrollTop do not need focus.
        element.setSelectionRange(start, end)
        if (!find.focus) return
        const style = window.getComputedStyle(element)
        const parsed = parseFloat(style.lineHeight)
        const fontSize = parseFloat(style.fontSize)
        const lineHeight = Number.isFinite(parsed) && parsed > 0
          ? parsed
          : (Number.isFinite(fontSize) ? fontSize * 1.6 : 22)
        const before = element.value.slice(0, start)
        const line = before.split('\n').length
        const top = Math.max(0, (line - 1) * lineHeight - element.clientHeight / 2 + lineHeight / 2)
        element.scrollTop = top
        if (gutterRef.current) gutterRef.current.style.transform = 'translateY(' + (-top) + 'px)'
        if (onCaret) {
          const column = start - before.lastIndexOf('\n')
          onCaret({ line, column })
        }
      }, [find && find.nonce])

      const reportCaret = useCallback((element) => {
        if (!onCaret || !element) return
        const position = element.selectionStart ?? 0
        const before = element.value.slice(0, position)
        const line = before.split('\n').length
        const column = position - before.lastIndexOf('\n')
        onCaret({ line, column })
      }, [onCaret])

      const commit = useCallback((nextValue, start, end) => {
        pendingSelection.current = { start, end }
        onChange(nextValue)
      }, [onChange])

      const handleKeyDown = useCallback((event) => {
        const element = event.currentTarget
        const modifier = event.ctrlKey || event.metaKey
        if (modifier && event.key.toLowerCase() === 's') {
          event.preventDefault()
          onSave()
          return
        }
        if (event.key === 'Tab') {
          event.preventDefault()
          const start = element.selectionStart
          const end = element.selectionEnd
          const currentValue = element.value
          if (start !== end) {
            const lineStart = currentValue.lastIndexOf('\n', start - 1) + 1
            const block = currentValue.slice(lineStart, end)
            const shifted = event.shiftKey
              ? block.split('\n').map((line) => line.startsWith(indentUnit) ? line.slice(indentUnit.length) : line.replace(/^\s{1,4}/, '')).join('\n')
              : block.split('\n').map((line) => indentUnit + line).join('\n')
            commit(currentValue.slice(0, lineStart) + shifted + currentValue.slice(end), lineStart, lineStart + shifted.length)
          } else if (event.shiftKey) {
            const lineStart = currentValue.lastIndexOf('\n', start - 1) + 1
            const line = currentValue.slice(lineStart, start)
            if (line.startsWith(indentUnit)) {
              commit(currentValue.slice(0, lineStart) + line.slice(indentUnit.length) + currentValue.slice(start), start - indentUnit.length, start - indentUnit.length)
            }
          } else {
            commit(currentValue.slice(0, start) + indentUnit + currentValue.slice(end), start + indentUnit.length, start + indentUnit.length)
          }
          return
        }
        if (modifier && event.key.toLowerCase() === 'b' && language === 'markdown') {
          event.preventDefault()
          const start = element.selectionStart
          const end = element.selectionEnd
          const selected = element.value.slice(start, end) || '粗体'
          const next = element.value.slice(0, start) + '**' + selected + '**' + element.value.slice(end)
          commit(next, start + 2, start + 2 + selected.length)
          return
        }
        if (modifier && event.key.toLowerCase() === 'i' && language === 'markdown') {
          event.preventDefault()
          const start = element.selectionStart
          const end = element.selectionEnd
          const selected = element.value.slice(start, end) || '斜体'
          const next = element.value.slice(0, start) + '*' + selected + '*' + element.value.slice(end)
          commit(next, start + 1, start + 1 + selected.length)
          return
        }
        if (event.key === 'Enter' && !event.shiftKey && !modifier) {
          const start = element.selectionStart
          if (start !== element.selectionEnd) return
          const currentValue = element.value
          const lineStart = currentValue.lastIndexOf('\n', start - 1) + 1
          const line = currentValue.slice(lineStart, start)
          const list = /^(\s*)([-*+]|\d{1,4}[.)])\s+(.*)$/.exec(line)
          if (list) {
            event.preventDefault()
            const [, indent, marker, content] = list
            if (content.trim() === '') {
              const next = currentValue.slice(0, lineStart) + indent + currentValue.slice(start)
              commit(next, lineStart + indent.length, lineStart + indent.length)
              return
            }
            let nextMarker = marker
            if (/^\d/.test(marker)) {
              const number = parseInt(marker, 10)
              nextMarker = String(number + 1) + marker.slice(-1)
            }
            const inserted = '\n' + indent + nextMarker + ' ' + (content.startsWith('[ ] ') ? '[ ] ' : '')
            const next = currentValue.slice(0, start) + inserted + currentValue.slice(element.selectionEnd)
            commit(next, start + inserted.length, start + inserted.length)
            return
          }
          const leading = /^\s*/.exec(line)[0]
          if (leading) {
            event.preventDefault()
            const inserted = '\n' + leading
            const next = currentValue.slice(0, start) + inserted + currentValue.slice(start)
            commit(next, start + inserted.length, start + inserted.length)
          }
        }
      }, [commit, indentUnit, language, onSave])

      const handleChange = useCallback((event) => {
        onChange(event.currentTarget.value)
        reportCaret(event.currentTarget)
      }, [onChange, reportCaret])

      const handleScroll = useCallback((event) => {
        if (gutterRef.current) {
          gutterRef.current.style.transform = 'translateY(' + (-event.currentTarget.scrollTop) + 'px)'
        }
      }, [])

      return h('div', { className: 'idea-editwrap' },
        wrap ? null : h('div', { className: 'idea-gutter idea-gutter-edit' },
          h('div', { ref: gutterRef }, lines.map((_, index) => h('div', { key: index }, index + 1)))),
        h('textarea', {
          ref: textareaRef,
          className: 'idea-textarea',
          value,
          'data-wrap': wrap ? '' : undefined,
          wrap: wrap ? 'soft' : 'off',
          spellCheck: false,
          autoCapitalize: 'off',
          autoCorrect: 'off',
          placeholder,
          onChange: handleChange,
          onKeyDown: handleKeyDown,
          onScroll: handleScroll,
          onClick: (event) => reportCaret(event.currentTarget),
          onKeyUp: (event) => reportCaret(event.currentTarget),
          onSelect: (event) => reportCaret(event.currentTarget),
        }),
      )
    }

    function ModeTabs({ options, value, onChange }) {
      return h('div', { className: 'idea-tabs', role: 'tablist' },
        options.map((option) => h('button', {
          key: option.value,
          type: 'button',
          className: 'idea-tab',
          role: 'tab',
          title: option.title,
          'data-active': value === option.value ? '' : undefined,
          onClick: () => onChange(option.value),
        }, option.label)))
    }

    function FontControl({ offset, onChange }) {
      return h('div', { className: 'idea-fontctl' },
        h('button', {
          type: 'button',
          className: 'idea-btn idea-fontbtn',
          title: COPY.fontSmaller + '（当前跟随对话）',
          onClick: () => onChange(clamp(offset - 1, FONT_MIN_OFFSET, FONT_MAX_OFFSET)),
        }, 'A−'),
        h('button', {
          type: 'button',
          className: 'idea-fontlabel',
          title: COPY.fontReset,
          onClick: () => onChange(0),
        }, offset === 0 ? 'Aa' : (offset > 0 ? '+' + offset : String(offset))),
        h('button', {
          type: 'button',
          className: 'idea-btn idea-fontbtn',
          title: COPY.fontLarger + '（当前跟随对话）',
          onClick: () => onChange(clamp(offset + 1, FONT_MIN_OFFSET, FONT_MAX_OFFSET)),
        }, 'A+'),
      )
    }

    function StatusBar({ path, kind, draft, lineCount, charCount, caret, dirty, saveStatus, saveError, mode }) {
      const languageLabel = kind.label
      const state = saveError ? 'error' : saveStatus === 'saving' ? 'saving' : dirty ? 'dirty' : 'saved'
      const label = saveError
        ? COPY.saveFailed
        : saveStatus === 'saving'
          ? COPY.saving
          : dirty
            ? COPY.unsaved
            : COPY.saved
      return h('div', { className: 'idea-statusbar' },
        h('span', { className: 'idea-stat idea-stat-path', title: path }, path),
        h('span', { className: 'idea-spacer' }),
        (mode === 'edit' || mode === 'split')
          ? h('span', { className: 'idea-stat' }, COPY.line + ' ' + caret.line + '，' + COPY.col + ' ' + caret.column)
          : null,
        h('span', { className: 'idea-stat' }, lineCount + ' ' + COPY.linesUnit),
        h('span', { className: 'idea-stat' }, wordCount(draft) + ' 字'),
        h('span', { className: 'idea-stat' }, COPY.utf8),
        h('span', { className: 'idea-stat' }, COPY.lf),
        h('span', { className: 'idea-stat' }, languageLabel),
        h('span', {
          className: 'idea-status',
          'data-state': state,
          title: saveError || undefined,
        }, label),
      )
    }

    function FileWorkspace(props) {
      const {
        remote, sessionId, cwd, path, treeHidden, onExpandTree, onClose, onOpenFile,
        onDirtyChange, mdMode, onMdModeChange, codeMode, onCodeModeChange,
        wrap, onWrapChange, fontOffset, onFontOffsetChange, diffHint, onSaved, commit,
        rightHidden, onToggleRight, onTogglePreview, previewHidden, onReveal,
      } = props
      const kind = useMemo(() => fileKind(path), [path])
      const inCommit = Boolean(commit && commit.rev)
      const [reloadToken, setReloadToken] = useState(0)
      const doc = useDocument(remote, sessionId, path, reloadToken)
      const [draft, setDraft] = useState('')
      const [baseline, setBaseline] = useState('')
      const [saveStatus, setSaveStatus] = useState('saved')
      const [saveError, setSaveError] = useState(null)
      const [caret, setCaret] = useState({ line: 1, column: 1 })
      const deferredDraft = useDebounced(draft, 140)

      const ready = doc.status === 'ready'
      const dirty = ready && draft !== baseline
      // The visible tab lives here and not in the shell because "变更" only
      // applies to this one file; the markdown/code choice still persists.
      const [mode, setModeState] = useState(() => (kind.markdown ? mdMode : codeMode))
      const [jump, setJump] = useState(null)
      const [revision, setRevision] = useState(0)
      const [findOpen, setFindOpen] = useState(false)
      const [findQuery, setFindQuery] = useState('')
      const [findCase, setFindCase] = useState(false)
      const [findIndex, setFindIndex] = useState(0)
      const [findFocus, setFindFocus] = useState(false)
      const [findNonce, setFindNonce] = useState(0)
      const [findOpenNonce, setFindOpenNonce] = useState(0)
      const splitRef = useRef(null)
      const previewScrollRef = useRef(null)
      const [tocOpen, setTocOpen] = useState(false)
      const changeTocOpen = useCallback((next) => {
        setTocOpen(next)
      }, [])

      const markdownPreview = useMemo(() => {
        if (!kind.markdown || !ready || inCommit || (mode !== 'preview' && mode !== 'split')) return null
        const text = (mode === 'split' ? deferredDraft : draft) || COPY.emptyFile
        return renderMarkdown(text, path, onOpenFile)
      }, [kind.markdown, ready, inCommit, mode, deferredDraft, draft, path, onOpenFile])

      useEffect(() => {
        if (!ready) return
        setDraft(doc.text)
        setBaseline(doc.text)
        setSaveStatus('saved')
        setSaveError(null)
        setCaret({ line: 1, column: 1 })
      }, [ready, doc.text])

      useEffect(() => {
        onDirtyChange(dirty)
      }, [dirty, onDirtyChange])

      useEffect(() => {
        if (!dirty) return undefined
        const handler = (event) => {
          event.preventDefault()
          event.returnValue = ''
        }
        window.addEventListener('beforeunload', handler)
        return () => window.removeEventListener('beforeunload', handler)
      }, [dirty])

      // A click in the version-control tab asks for this file's diff; the
      // nonce makes clicking the same file twice open the diff again.
      useEffect(() => {
        if (!diffHint || inCommit) return
        setModeState('diff')
      }, [diffHint, inCommit])

      const save = useCallback(async () => {
        if (!ready || !dirty || saveStatus === 'saving') return
        setSaveStatus('saving')
        setSaveError(null)
        try {
          await saveWorkspaceFile(cwd, path, draft)
          setBaseline(draft)
          setSaveStatus('saved')
          setRevision((value) => value + 1)
          if (onSaved) onSaved(path)
          onDirtyChange(false)
        } catch (error) {
          setSaveStatus('error')
          setSaveError(String(error?.message ?? error))
        }
      }, [ready, dirty, saveStatus, cwd, path, draft, onDirtyChange])

      const reload = useCallback(() => {
        if (dirty && !window.confirm(COPY.discard)) return false
        onDirtyChange(false)
        changeTocOpen(true)
        setReloadToken((value) => value + 1)
        return true
      }, [dirty, onDirtyChange, changeTocOpen])

      const refresh = useCallback(() => {
        if (!reload()) return
        if (onReveal) onReveal()
      }, [reload, onReveal])

      const close = useCallback(() => {
        if (dirty && !window.confirm(COPY.discard)) return
        onDirtyChange(false)
        onClose()
      }, [dirty, onDirtyChange, onClose])

      const lineCount = useMemo(() => (draft === '' ? 0 : draft.split('\n').length), [draft])
      const charCount = draft.length
      const displayPath = relativeTreePath(cwd, path) || path
      const name = displayPath.split('/').pop()
      const dir = displayPath.split('/').slice(0, -1).join('/')

      const matches = useMemo(
        () => findMatches(draft, findQuery, findCase),
        [draft, findQuery, findCase],
      )
      const activeMatch = matches.length ? Math.min(findIndex, matches.length - 1) : -1

      // Paint find hits in rendered preview/read panes. The registry is
      // global to the document, so clear it before every run and on unmount.
      useEffect(() => {
        const registry = window.CSS && window.CSS.highlights
        if (!registry || typeof window.Highlight !== 'function') return undefined
        registry.delete('idea-find')
        registry.delete('idea-find-active')
        const root = previewScrollRef.current
        if (!ready || !findOpen || !findQuery || !root) return undefined
        const ranges = buildFindRanges(root, findQuery, findCase)
        if (!ranges.length) return undefined
        registry.set('idea-find', new window.Highlight(...ranges))
        const current = ranges[Math.min(Math.max(findIndex, 0), ranges.length - 1)]
        if (current) {
          registry.set('idea-find-active', new window.Highlight(current))
          if (findFocus) scrollFindRange(root, current)
        }
        return () => {
          registry.delete('idea-find')
          registry.delete('idea-find-active')
        }
      }, [mode, ready, findOpen, findQuery, findCase, draft, findIndex, findFocus, findNonce])

      const closeFind = useCallback(() => {
        setFindOpen(false)
        setFindFocus(false)
      }, [])

      const changeFindQuery = useCallback((next) => {
        setFindQuery(next)
        setFindIndex(0)
        setFindFocus(false)
        setFindNonce((value) => value + 1)
      }, [])

      const toggleFindCase = useCallback(() => {
        setFindCase((value) => !value)
        setFindIndex(0)
        setFindFocus(false)
        setFindNonce((value) => value + 1)
      }, [])

      const goFind = useCallback((delta) => {
        if (!matches.length) return
        const current = activeMatch < 0 ? 0 : activeMatch
        const next = (current + delta + matches.length) % matches.length
        setFindIndex(next)
        setFindFocus(true)
        setFindNonce((value) => value + 1)
        // Diff has no highlightable text surface; every other mode either
        // selects in the textarea (edit/split) or paints CSS highlights.
        if (mode === 'diff') setModeState('edit')
      }, [matches.length, activeMatch, mode])

      useEffect(() => {
        if (findIndex >= matches.length && matches.length > 0) setFindIndex(matches.length - 1)
        else if (!matches.length && findIndex !== 0) setFindIndex(0)
      }, [matches.length, findIndex])

      // Split view: the textarea and the rendered preview scroll together.
      // Proportional mapping is the only stable option without source-line
      // anchors on every rendered block; it keeps top/bottom aligned and the
      // short ignore window stops the programmatic scroll from echoing back.
      useEffect(() => {
        if (!ready || mode !== 'split') return undefined
        const root = splitRef.current
        if (!root) return undefined
        const editor = root.querySelector('textarea.idea-textarea')
        const preview = root.querySelector('.idea-pane:last-child .idea-scroll')
        if (!editor || !preview) return undefined
        let source = null
        let ignoreUntil = 0
        const ratio = (element) => {
          const max = element.scrollHeight - element.clientHeight
          return max > 0 ? element.scrollTop / max : 0
        }
        const apply = (target, value) => {
          const max = target.scrollHeight - target.clientHeight
          if (max <= 0) return
          const next = value * max
          if (Math.abs(target.scrollTop - next) > 1) target.scrollTop = next
        }
        const onEditor = () => {
          const now = performance.now()
          if (source === 'preview' && now < ignoreUntil) return
          source = 'editor'
          ignoreUntil = now + 90
          apply(preview, ratio(editor))
        }
        const onPreview = () => {
          const now = performance.now()
          if (source === 'editor' && now < ignoreUntil) return
          source = 'preview'
          ignoreUntil = now + 90
          apply(editor, ratio(preview))
        }
        editor.addEventListener('scroll', onEditor, { passive: true })
        preview.addEventListener('scroll', onPreview, { passive: true })
        return () => {
          editor.removeEventListener('scroll', onEditor)
          preview.removeEventListener('scroll', onPreview)
        }
      }, [ready, mode])

      // Ctrl+F belongs to the open file. Capture phase keeps DSH's global
      // shortcut from opening a session search instead.
      useEffect(() => {
        if (!ready || inCommit || previewHidden) return undefined
        const handler = (event) => {
          if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'f') return
          event.preventDefault()
          event.stopPropagation()
          setFindOpen(true)
          setFindOpenNonce((value) => value + 1)
        }
        window.addEventListener('keydown', handler, true)
        return () => window.removeEventListener('keydown', handler, true)
      }, [ready, inCommit, previewHidden])

      useEffect(() => {
        if (!findOpen || previewHidden) return undefined
        const handler = (event) => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          event.stopPropagation()
          closeFind()
        }
        window.addEventListener('keydown', handler, true)
        return () => window.removeEventListener('keydown', handler, true)
      }, [findOpen, closeFind, previewHidden])

      const findTarget = findOpen && activeMatch >= 0
        ? {
          start: matches[activeMatch],
          length: findQuery.length,
          focus: findFocus,
          nonce: findNonce,
        }
        : null
      const findCount = !findQuery
        ? ''
        : (matches.length ? (activeMatch + 1) + ' / ' + matches.length : '无结果')

      const diffTab = { value: 'diff', label: COPY.modeDiff, title: COPY.gitViewDiff }
      const modeOptions = kind.markdown
        ? [
          { value: 'preview', label: COPY.modePreview, title: '渲染后的 Markdown' },
          { value: 'edit', label: COPY.modeEdit, title: '编辑 Markdown 源文' },
          { value: 'split', label: COPY.modeSplit, title: COPY.splitHint },
          diffTab,
        ]
        : [
          { value: 'read', label: COPY.modeRead, title: '带行号的只读源码' },
          { value: 'edit', label: COPY.modeEdit, title: '编辑文件' },
          diffTab,
        ]

      // Only the persistent panes are remembered; "变更" resets on reopen so a
      // file is never opened on a diff the user did not ask for.
      const setMode = useCallback((next) => {
        setModeState(next)
        if (next === 'diff') return
        if (kind.markdown) onMdModeChange(next)
        else onCodeModeChange(next)
      }, [kind.markdown, onMdModeChange, onCodeModeChange])

      let body
      if (inCommit) {
        body = h('div', { className: 'idea-preview-body' },
          h(CommitDiffView, {
            cwd,
            rev: commit.rev,
            path: commit.path || path,
            shortHash: commit.shortHash,
          }),
        )
      } else if (doc.status === 'loading') {
        body = h('div', { className: 'idea-preview-body' }, h('div', { className: 'idea-note idea-note-center' }, COPY.loading))
      } else if (doc.status === 'error') {
        const code = String(doc.error?.code ?? '')
        if (code === 'workspace-file/not-text' || kind.image) {
          body = h('div', { className: 'idea-preview-body' },
            h('div', { className: 'idea-empty' },
              h(Icon, { name: 'file', size: 40 }),
              h('div', { className: 'idea-empty-title' }, kind.image ? COPY.binary : COPY.notText),
              h('div', { className: 'idea-empty-hint' }, COPY.notTextHint),
              h(FileBadge, { kind }),
            ),
          )
        } else if (code === 'workspace-file/too-large') {
          body = h('div', { className: 'idea-preview-body' },
            h('div', { className: 'idea-banner' }, COPY.readonlyLarge),
            h(PreviewBody, { remote, sessionId, path }),
          )
        } else {
          body = h('div', { className: 'idea-preview-body' },
            h('div', { className: 'idea-empty' },
              h(Icon, { name: 'file', size: 40 }),
              h('div', { className: 'idea-empty-title' }, COPY.readFailed),
              h('div', { className: 'idea-empty-hint' }, errorText(doc.error)),
              h('button', { className: 'idea-btn idea-retry', onClick: reload }, COPY.retry),
            ),
          )
        }
      } else if (!ready) {
        body = h('div', { className: 'idea-preview-body' }, h('div', { className: 'idea-note idea-note-center' }, COPY.empty))
      } else if (mode === 'diff') {
        body = h('div', { className: 'idea-preview-body' },
          h(DiffView, {
            cwd,
            path,
            revision,
            onJump: (line) => {
              if (!Number.isFinite(line)) return
              setJump({ line, nonce: Date.now() })
              setModeState('edit')
            },
          }),
        )
      } else if (kind.markdown) {
        const isSplit = mode === 'split'
        if (mode === 'edit' || mode === 'split') {
          const editor = h(Editor, {
            value: draft,
            onChange: (next) => {
              setDraft(next)
              setSaveStatus('dirty')
              setSaveError(null)
            },
            language: 'markdown',
            wrap,
            onSave: save,
            onCaret: setCaret,
            placeholder: '# 开始书写 Markdown',
            goto: jump,
            find: findTarget,
          })
          if (!isSplit) {
            body = h('div', { className: 'idea-preview-body' }, editor)
          } else {
            body = h('div', { className: 'idea-preview-body' },
              h('div', { className: 'idea-split', ref: splitRef },
                h('div', { className: 'idea-pane' },
                  h('div', { className: 'idea-pane-bar' }, COPY.edit),
                  editor),
                h('div', { className: 'idea-split-sep' }),
                h('div', { className: 'idea-pane' },
                  h('div', { className: 'idea-pane-bar' }, COPY.modePreview),
                  h(MarkdownPreview, {
                    nodes: markdownPreview.nodes,
                    headings: markdownPreview.headings,
                    scrollRef: previewScrollRef,
                    tocOpen,
                    onCollapseToc: () => changeTocOpen(false),
                  })),
              ),
            )
          }
        } else {
          body = h('div', { className: 'idea-preview-body' },
            h(MarkdownPreview, {
              nodes: markdownPreview.nodes,
              headings: markdownPreview.headings,
              scrollRef: previewScrollRef,
              tocOpen,
              onCollapseToc: () => changeTocOpen(false),
            }),
          )
        }
      } else if (mode === 'edit') {
        body = h('div', { className: 'idea-preview-body' },
          h(Editor, {
            value: draft,
            onChange: (next) => {
              setDraft(next)
              setSaveStatus('dirty')
              setSaveError(null)
            },
            language: kind.language,
            wrap,
            onSave: save,
            onCaret: setCaret,
            placeholder: COPY.emptyFile,
            goto: jump,
            find: findTarget,
          }),
        )
      } else {
        body = h('div', { className: 'idea-preview-body' },
          h(CodeReadView, { text: draft, language: kind.language, wrap, scrollRef: previewScrollRef }),
        )
      }

      const statusbar = !inCommit && ready
        ? h(StatusBar, {
          path: displayPath,
          kind,
          draft,
          lineCount,
          charCount,
          caret,
          dirty,
          saveStatus,
          saveError,
          mode,
        })
        : null

      return h(React.Fragment, null,
        h('div', { className: 'idea-bar' },
          treeHidden ? iconButton('menu', COPY.expandTree, onExpandTree) : null,
          h(FileBadge, { kind }),
          dirty ? h('span', { className: 'idea-dirty', title: COPY.unsaved }, '●') : null,
          // The strip above already carries the file name; the bar keeps the
          // breadcrumb (the name itself when the file sits at the root).
          h('span', { className: 'idea-bar-path', title: path },
            (inCommit ? (commit.shortHash || String(commit.rev).slice(0, 7)) + ' · ' : '') + (dir || name)),
          h('span', { className: 'idea-spacer' }),
          ready && !inCommit ? h(ModeTabs, { options: modeOptions, value: mode, onChange: setMode }) : null,
          markdownPreview && markdownPreview.headings.length > 0
            ? iconButton('toc', tocOpen ? COPY.tocHide : COPY.tocShow, () => changeTocOpen(!tocOpen), {
              'data-active': tocOpen ? '' : undefined,
              'aria-expanded': tocOpen ? 'true' : 'false',
            })
            : null,
          !inCommit && ready ? iconButton('wrap', wrap ? COPY.wrapOn : COPY.wrapOff, () => onWrapChange(!wrap), {
            'data-active': wrap ? '' : undefined,
          }) : null,
          h(FontControl, { offset: fontOffset, onChange: onFontOffsetChange }),
          !inCommit && ready ? iconButton('save', COPY.save, save, {
            disabled: !dirty || saveStatus === 'saving' ? true : undefined,
            'data-dirty': dirty ? '' : undefined,
          }) : null,
          inCommit ? null : iconButton('refresh', COPY.refresh, refresh),
          iconButton('close', COPY.close, close),
          iconButton('expandChat', COPY.expandPreview, onTogglePreview, {
            'data-preview-toggle': 'file',
            'aria-controls': 'idea-session-pane',
            'aria-expanded': previewHidden ? 'true' : 'false',
          }),
          iconButton('panelRight', rightHidden ? COPY.expandRight : COPY.collapseRight, onToggleRight, {
            'aria-expanded': rightHidden ? 'false' : 'true',
            'data-right-toggle': 'file',
            'data-active': rightHidden ? '' : undefined,
          }),
        ),
        findOpen && ready && !inCommit ? h(FindBar, {
          query: findQuery,
          onQueryChange: changeFindQuery,
          caseSensitive: findCase,
          onToggleCase: toggleFindCase,
          count: findCount,
          onPrev: () => goFind(-1),
          onNext: () => goFind(1),
          onClose: closeFind,
          focusNonce: findOpenNonce,
        }) : null,
        body,
        statusbar,
      )
    }

    /** Adds or promotes an open-file tab; a preview tab is single and replaceable. */
    function mountTab(tabs, path, pin, root, sessionId) {
      const index = tabs.findIndex((tab) => tab.path === path)
      if (index >= 0) {
        if (!pin || !tabs[index].preview) return tabs
        const copy = tabs.slice()
        copy[index] = {
          ...tabs[index],
          preview: false,
          root: tabs[index].root ?? root,
          sessionId: tabs[index].sessionId ?? sessionId,
        }
        return copy
      }
      if (!pin) {
        const preview = tabs.findIndex((tab) => tab.preview)
        if (preview >= 0) {
          const copy = tabs.slice()
          copy[preview] = { path, preview: true, root, sessionId }
          return copy
        }
      }
      return [...tabs, { path, preview: !pin, root, sessionId }]
    }

    /** The open-file strip above the editor: activate, close, drag to reorder. */
    function FileTabs(props) {
      const { tabs, activeId, cwd, onActivate, onClose, onMove, onNodeMenu } = props
      const dragRef = useRef(null)
      const [dragPath, setDragPath] = useState(null)
      const [overPath, setOverPath] = useState(null)
      if (!tabs || tabs.length === 0) return null
      const drop = (target) => {
        const from = dragRef.current
        dragRef.current = null
        setDragPath(null)
        setOverPath(null)
        if (from !== null && from !== target) onMove(from, target)
      }
      return h('div', {
        className: 'idea-filetabs',
        role: 'tablist',
        'aria-label': COPY.fileTabsAria,
        onDragLeave: (event) => {
          if (event.currentTarget.contains(event.relatedTarget)) return
          setOverPath(null)
        },
      },
        tabs.map((tab) => {
          const name = String(tab.path.split('/').pop() || tab.path)
          const active = tab.path === activeId
          return h('div', {
            key: tab.path,
            className: 'idea-filetab',
            'data-active': active ? '' : undefined,
            'data-preview': tab.preview ? '' : undefined,
            'data-over': overPath === tab.path && dragPath !== tab.path ? '' : undefined,
            'data-dragging': dragPath === tab.path ? '' : undefined,
            draggable: true,
            title: tab.path + '\n' + (tab.preview ? COPY.fileTabPreview : COPY.fileTabPin),
            onDragStart: (event) => {
              dragRef.current = tab.path
              setDragPath(tab.path)
              try {
                event.dataTransfer.effectAllowed = 'move'
                event.dataTransfer.setData('text/plain', tab.path)
              } catch { /* older Chromium */ }
            },
            onDragEnter: () => {
              if (dragRef.current === null || dragRef.current === tab.path) return
              setOverPath(tab.path)
            },
            onDragOver: (event) => {
              event.preventDefault()
              try { event.dataTransfer.dropEffect = 'move' } catch { /* ignore */ }
            },
            onDrop: (event) => {
              event.preventDefault()
              drop(tab.path)
            },
            onDragEnd: () => {
              dragRef.current = null
              setDragPath(null)
              setOverPath(null)
            },
          },
            h('button', {
              type: 'button',
              role: 'tab',
              className: 'idea-filetab-name',
              'aria-selected': active ? 'true' : 'false',
              title: tab.path + '\n右键：' + COPY.revealFile,
              onClick: () => onActivate(tab.path),
              onDoubleClick: () => onActivate(tab.path, { pin: true }),
              onContextMenu: onNodeMenu
                ? (event) => onNodeMenu(event, absolutePath(tab.root || cwd, tab.path), tab.root || cwd)
                : undefined,
            }, name),
            h('button', {
              type: 'button',
              className: 'idea-filetab-close',
              title: COPY.fileTabClose,
              'aria-label': COPY.fileTabClose + ': ' + tab.path,
              draggable: false,
              onMouseDown: (event) => event.stopPropagation(),
              onClick: (event) => {
                event.stopPropagation()
                onClose(tab.path)
              },
            }, '×'),
          )
        }),
      )
    }

    /** A draggable divider between two panes; double-click restores the default. */
    function Splitter({ onPointerDown, onReset, title }) {
      return h('div', {
        className: 'idea-splitter',
        role: 'separator',
        'aria-orientation': 'vertical',
        title,
        onPointerDown,
        onDoubleClick: onReset,
      }, h('span', { className: 'idea-splitter-grip' }))
    }

    /** A horizontal divider between the workspace browser and session area. */
    function SplitterH({ onPointerDown, onReset, title }) {
      return h('div', {
        className: 'idea-splitter idea-splitter-h',
        role: 'separator',
        'aria-orientation': 'horizontal',
        title,
        onPointerDown,
        onDoubleClick: onReset,
      }, h('span', { className: 'idea-splitter-grip' }))
    }

    function EmptyPane({ treeHidden, onExpandTree, rightHidden, onToggleRight, onTogglePreview, previewHidden }) {
      return h(React.Fragment, null,
        h('div', { className: 'idea-bar' },
          treeHidden ? iconButton('menu', COPY.expandTree, onExpandTree) : null,
          h('span', { className: 'idea-bar-title' }, COPY.preview),
          h('span', { className: 'idea-spacer' }),
          iconButton('expandChat', COPY.expandPreview, onTogglePreview, {
            'data-preview-toggle': 'file',
            'aria-controls': 'idea-session-pane',
            'aria-expanded': previewHidden ? 'true' : 'false',
          }),
          iconButton('panelRight', rightHidden ? COPY.expandRight : COPY.collapseRight, onToggleRight, {
            'aria-expanded': rightHidden ? 'false' : 'true',
            'data-right-toggle': 'file',
            'data-active': rightHidden ? '' : undefined,
          }),
        ),
        h('div', { className: 'idea-preview-body' },
          h('div', { className: 'idea-empty' },
            h(Icon, { name: 'file', size: 44 }),
            h('div', { className: 'idea-empty-title' }, COPY.empty),
            h('div', { className: 'idea-empty-hint' }, COPY.emptyHint),
          ),
        ),
      )
    }

    /* ── stylesheet ──────────────────────────────────────────────────── */

    const STYLE = `
/* ── 护眼配色 ──────────────────────────────────────────────────────────
   The whole shell runs on a warm paper ramp. The platform builds every
   semantic alias (backgrounds, labels, borders, cards) from the neutral
   scale, so redefining that scale here recolours the docked conversation,
   the navigation sidebar and the composer too, without patching any host
   component. Both themes read the same ramp from opposite ends: the light
   theme takes the pale end, the dark theme the deep end, so the paper look
   survives a theme switch. */
#idea-shell-root {
  --dsw-static-neutral-00: #fbf6e9;
  --dsw-static-neutral-50: #f8f2e2;
  --dsw-static-neutral-100: #e9debe;
  --dsw-static-neutral-150: #e4d8b6;
  --dsw-static-neutral-200: #dccea9;
  --dsw-static-neutral-250: #d4c49a;
  --dsw-static-neutral-300: #c9b98d;
  --dsw-static-neutral-400: #ac9a6e;
  --dsw-static-neutral-500: #92805a;
  --dsw-static-neutral-550: #857450;
  --dsw-static-neutral-600: #776747;
  --dsw-static-neutral-700: #5e5136;
  --dsw-static-neutral-800: #423925;
  --dsw-static-neutral-850: #36301e;
  --dsw-static-neutral-900: #2a2516;
  --dsw-static-neutral-1000: #1e1a10;
  --dsw-static-neutral-bluish-00: #fbf6e9;
  --dsw-static-neutral-bluish-50: #f8f2e2;
  --dsw-static-neutral-bluish-55: #f6efdd;
  --dsw-static-neutral-bluish-60: #f5edd8;
  --dsw-static-neutral-bluish-75: #f1e8cf;
  --dsw-static-neutral-bluish-90: #ede3c5;
  --dsw-static-neutral-bluish-100: #e9debe;
  --dsw-static-neutral-bluish-150: #e4d8b6;
  --dsw-static-neutral-bluish-200: #dccea9;
  --dsw-static-neutral-bluish-300: #c9b98d;
  --dsw-static-neutral-bluish-310: #c4b387;
  --dsw-static-neutral-bluish-400: #ac9a6e;
  --dsw-static-neutral-bluish-500: #92805a;
  --dsw-static-neutral-bluish-600: #776747;
  --dsw-static-neutral-bluish-700: #5e5136;
  --dsw-static-neutral-bluish-750: #4e432c;
  --dsw-static-neutral-bluish-800: #423925;
  --dsw-static-neutral-bluish-850: #36301e;
  --dsw-static-neutral-bluish-875: #2f2a1a;
  --dsw-static-neutral-bluish-900: #2a2516;
  --dsw-static-neutral-bluish-950: #221e11;
  --dsw-static-neutral-bluish-1000: #1e1a10;
  --dsh-background: var(--dsw-alias-bg-base, #fbf6e9);
  --dsh-surface: var(--dsw-alias-bg-base, #fbf6e9);
}
#idea-shell-root {
  position: absolute; inset: 0; display: flex; flex-direction: column;
  min-height: 0; overflow: hidden; color: inherit; font: inherit;
  background: var(--dsw-alias-bg-base, #fbf6e9);
}
#idea-shell-root .idea-titlebar {
  flex: 0 0 auto; -webkit-app-region: drag; background: transparent;
}
#idea-shell-root .idea-top {
  display: flex; flex: 1 1 auto; min-height: 0; position: relative;
}
#idea-shell-root .idea-left {
  display: flex; flex-direction: column; flex: 0 0 auto; min-width: 0; min-height: 0;
  border-right: 1px solid color-mix(in srgb, currentColor 14%, transparent);
}
#idea-shell-root .idea-center {
  display: flex; flex-direction: column; flex: 1 1 auto; min-width: 0; min-height: 0;
  position: relative; overflow: hidden;
  background: var(--dsw-alias-bg-base, transparent);
}
#idea-shell-root .idea-rail {
  flex: 0 0 auto; width: ${LEFT_RAIL}px; display: flex; align-items: flex-start;
  justify-content: center; padding-top: 6px;
  border-right: 1px solid color-mix(in srgb, currentColor 14%, transparent);
}
#idea-shell-root .idea-bar {
  display: flex; align-items: center; gap: 4px; flex: 0 0 auto;
  height: 32px; padding: 0 6px 0 8px; font-size: 12px; user-select: none;
  background: color-mix(in srgb, currentColor 4%, transparent);
  border-bottom: 1px solid color-mix(in srgb, currentColor 12%, transparent);
}
#idea-shell-root .idea-bar-title {
  font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  max-width: 34%; flex: 0 0 auto;
}
#idea-shell-root .idea-bar-path {
  color: color-mix(in srgb, currentColor 52%, transparent); font-size: 11px;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  min-width: 0; flex: 0 1 auto;
}
#idea-shell-root .idea-spacer { flex: 1 1 auto; }
#idea-shell-root .idea-findbar {
  display: flex; align-items: center; gap: 4px; flex: 0 0 auto;
  height: 32px; padding: 0 6px 0 9px; font-size: 12px;
  background: color-mix(in srgb, currentColor 3%, transparent);
  border-bottom: 1px solid color-mix(in srgb, currentColor 12%, transparent);
}
#idea-shell-root .idea-findinput {
  flex: 1 1 auto; min-width: 60px; max-width: 360px; height: 24px;
  padding: 0 7px; border: 1px solid color-mix(in srgb, currentColor 22%, transparent);
  border-radius: 5px; background: transparent; color: inherit; font: inherit;
  font-size: 12px; outline: none;
}
#idea-shell-root .idea-findinput:focus {
  border-color: color-mix(in srgb, #b0742a 70%, transparent);
  box-shadow: 0 0 0 2px color-mix(in srgb, #b0742a 14%, transparent);
}
#idea-shell-root .idea-findcount {
  flex: 0 0 auto; min-width: 58px; text-align: center; font-size: 11px;
  opacity: .62; font-variant-numeric: tabular-nums;
}
::highlight(idea-find) {
  background-color: #f3d36b;
  color: #1f2328;
}
::highlight(idea-find-active) {
  background-color: #f0a53a;
  color: #1f2328;
}
#idea-shell-root .idea-findcase[data-active] {
  opacity: 1; background: color-mix(in srgb, #b0742a 20%, transparent);
  color: color-mix(in srgb, #b0742a 80%, currentColor);
}
#idea-shell-root .idea-dirty {
  flex: 0 0 auto; color: #e0a44a; font-size: 8px; line-height: 1; padding: 0 1px;
}
#idea-shell-root .idea-btn {
  flex: 0 0 auto; appearance: none; border: 1px solid transparent; background: transparent;
  color: inherit; font: inherit; font-size: 11px; line-height: 1; cursor: pointer;
  padding: 3px 6px; border-radius: 5px; opacity: .78;
}
#idea-shell-root .idea-btn:hover {
  opacity: 1; background: color-mix(in srgb, currentColor 10%, transparent);
}
#idea-shell-root .idea-iconbtn {
  display: flex; align-items: center; justify-content: center;
  width: 24px; height: 24px; padding: 0; opacity: .72;
}
#idea-shell-root .idea-btn[data-active] {
  opacity: 1; background: color-mix(in srgb, #b0742a 20%, transparent);
  color: color-mix(in srgb, #b0742a 80%, currentColor);
}
#idea-shell-root .idea-btn:disabled { opacity: .3; cursor: default; }
#idea-shell-root .idea-btn:disabled:hover { background: transparent; }
#idea-shell-root .idea-btn[data-dirty]:not(:disabled) {
  opacity: 1; color: #d99b3f;
}
#idea-shell-root .idea-btn[data-dirty]:not(:disabled):hover { background: color-mix(in srgb, #d99b3f 16%, transparent); }
#idea-shell-root .idea-btn-primary {
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary, #b0742a) 42%, transparent);
  color: color-mix(in srgb, var(--dsw-alias-brand-primary, #b0742a) 88%, currentColor);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, #b0742a) 12%, transparent);
  opacity: .96;
}
#idea-shell-root .idea-btn-primary:hover { background: color-mix(in srgb, var(--dsw-alias-brand-primary, #b0742a) 20%, transparent); }
#idea-shell-root .idea-tabs {
  display: flex; align-items: center; gap: 1px; padding: 2px;
  border-radius: 6px; background: color-mix(in srgb, currentColor 6%, transparent);
  flex: 0 0 auto;
}
#idea-shell-root .idea-tab {
  appearance: none; border: 1px solid transparent; background: transparent;
  color: inherit; font: inherit; font-size: 11px; line-height: 1; cursor: pointer;
  padding: 4px 7px; border-radius: 4px; opacity: .62; white-space: nowrap;
}
#idea-shell-root .idea-tab:hover { opacity: .9; }
#idea-shell-root .idea-tab[data-active] {
  opacity: 1; color: inherit;
  background: color-mix(in srgb, currentColor 10%, transparent);
  border-color: color-mix(in srgb, currentColor 14%, transparent);
}
#idea-shell-root .idea-fontctl {
  display: flex; align-items: center; gap: 0; flex: 0 0 auto;
  border: 1px solid color-mix(in srgb, currentColor 10%, transparent);
  border-radius: 5px; padding: 0; margin: 0 2px; opacity: .8;
}
#idea-shell-root .idea-fontbtn {
  border: 0; padding: 3px 4px; font-size: 10px; border-radius: 4px;
}
#idea-shell-root .idea-fontlabel {
  border: 0; background: transparent; color: inherit; font: inherit; font-size: 9.5px;
  min-width: 18px; padding: 3px 1px; opacity: .58; cursor: pointer; text-align: center;
  font-variant-numeric: tabular-nums;
}
#idea-shell-root .idea-fontlabel:hover { opacity: 1; }
#idea-shell-root .idea-ext {
  flex: 0 0 auto; width: 18px; height: 18px; border-radius: 4px;
  font-family: var(--dsh-font-family-code, ui-monospace, Menlo, monospace);
  font-size: 8px; font-weight: 700; line-height: 18px; text-align: center;
  letter-spacing: 0; color: color-mix(in srgb, currentColor 62%, transparent);
  background: color-mix(in srgb, currentColor 9%, transparent);
  overflow: hidden;
}
#idea-shell-root .idea-ext[data-ext="md"], #idea-shell-root .idea-ext[data-ext="markdown"] { color: #b0742a; background: color-mix(in srgb, #b0742a 17%, transparent); }
#idea-shell-root .idea-ext[data-ext="js"], #idea-shell-root .idea-ext[data-ext="json"], #idea-shell-root .idea-ext[data-ext="yaml"], #idea-shell-root .idea-ext[data-ext="yml"] { color: #b08a00; background: color-mix(in srgb, #d4a72c 18%, transparent); }
#idea-shell-root .idea-ext[data-ext="ts"], #idea-shell-root .idea-ext[data-ext="tsx"] { color: #2f74c0; background: color-mix(in srgb, #2f74c0 17%, transparent); }
#idea-shell-root .idea-ext[data-ext="css"], #idea-shell-root .idea-ext[data-ext="scss"], #idea-shell-root .idea-ext[data-ext="less"] { color: #a05ad6; background: color-mix(in srgb, #a05ad6 16%, transparent); }
#idea-shell-root .idea-ext[data-ext="html"], #idea-shell-root .idea-ext[data-ext="htm"], #idea-shell-root .idea-ext[data-ext="xml"], #idea-shell-root .idea-ext[data-ext="svg"] { color: #d4703a; background: color-mix(in srgb, #d4703a 16%, transparent); }
#idea-shell-root .idea-ext[data-ext="py"], #idea-shell-root .idea-ext[data-ext="java"], #idea-shell-root .idea-ext[data-ext="go"], #idea-shell-root .idea-ext[data-ext="rs"], #idea-shell-root .idea-ext[data-ext="c"], #idea-shell-root .idea-ext[data-ext="cpp"] { color: #3d8f8a; background: color-mix(in srgb, #3d8f8a 16%, transparent); }
#idea-shell-root .idea-explorer-bar { padding-left: 6px; }
#idea-shell-root .idea-explorer-tabs {
  display: flex; align-items: center; gap: 2px; height: 100%; min-width: 0;
  overflow: hidden;
}
#idea-shell-root .idea-explorer-tab {
  appearance: none; border: 0; background: transparent; color: inherit; font: inherit;
  font-size: 11.5px; height: 24px; padding: 0 8px; border-radius: 5px; cursor: pointer;
  opacity: .58; white-space: nowrap; position: relative;
}
#idea-shell-root .idea-explorer-tab:hover { opacity: .9; background: color-mix(in srgb, currentColor 7%, transparent); }
#idea-shell-root .idea-explorer-tab[data-active] {
  opacity: 1; background: color-mix(in srgb, currentColor 9%, transparent);
}
#idea-shell-root .idea-explorer-tab[data-active]::after {
  content: ''; position: absolute; left: 8px; right: 8px; bottom: 1px;
  height: 2px; border-radius: 1px; background: #b0742a;
}
#idea-shell-root .idea-git {
  flex: 1 1 auto; min-height: 0; overflow: auto; font-size: 12.5px;
}
#idea-shell-root .idea-git-head {
  display: flex; align-items: center; gap: 8px; padding: 8px 10px;
  border-bottom: 1px solid color-mix(in srgb, currentColor 9%, transparent);
  position: sticky; top: 0; z-index: 1;
  background: var(--dsw-alias-bg-base, #fff);
}
#idea-shell-root .idea-git-branch {
  display: flex; align-items: center; gap: 4px; min-width: 0;
}
#idea-shell-root .idea-git-branchicon { opacity: .55; }
#idea-shell-root .idea-git-branchname {
  font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
#idea-shell-root .idea-git-upstream {
  opacity: .45; font-size: 10.5px; overflow: hidden; text-overflow: ellipsis;
  white-space: nowrap; min-width: 0;
}
#idea-shell-root .idea-git-counts {
  margin-left: auto; display: flex; align-items: center; gap: 5px;
  font-variant-numeric: tabular-nums;
}
#idea-shell-root .idea-git-ahead { color: #3f9d5a; font-size: 10.5px; }
#idea-shell-root .idea-git-behind { color: #d05a5a; font-size: 10.5px; }
#idea-shell-root .idea-git-total {
  min-width: 18px; padding: 1px 5px; border-radius: 8px; text-align: center;
  font-size: 10.5px; background: color-mix(in srgb, currentColor 10%, transparent);
}
#idea-shell-root .idea-git-list { padding: 2px 0 10px; }
#idea-shell-root .idea-git-section-title {
  display: flex; align-items: center; gap: 6px; padding: 8px 10px 4px;
  font-size: 10.5px; text-transform: uppercase; letter-spacing: .04em; opacity: .55;
}
#idea-shell-root .idea-git-section-count { opacity: .7; font-variant-numeric: tabular-nums; }
#idea-shell-root .idea-git-row {
  display: flex; align-items: center; gap: 6px; width: 100%; height: 23px;
  padding: 0 10px; border: 0; background: none; color: inherit; font: inherit;
  font-size: 12.5px; text-align: left; cursor: pointer; white-space: nowrap; overflow: hidden;
}
#idea-shell-root .idea-git-row:hover { background: color-mix(in srgb, currentColor 7%, transparent); }
#idea-shell-root .idea-git-row:disabled { cursor: default; opacity: .5; }
#idea-shell-root .idea-git-row:disabled:hover { background: transparent; }
#idea-shell-root .idea-git-row[aria-disabled="true"] { cursor: default; opacity: .5; }
#idea-shell-root .idea-git-row[aria-disabled="true"]:hover { background: transparent; }
#idea-shell-root .idea-git-code {
  flex: 0 0 auto; width: 16px; text-align: center;
  font-family: var(--dsh-font-family-code, ui-monospace, Menlo, monospace);
  font-size: 10px; font-weight: 700;
}
#idea-shell-root .idea-git-code[data-code="?"] { color: color-mix(in srgb, currentColor 45%, transparent); }
#idea-shell-root .idea-git-code[data-code*="U"] { color: #d05a5a; }
#idea-shell-root .idea-git-code[data-code*="D"] { color: #d05a5a; }
#idea-shell-root .idea-git-code[data-code*="A"] { color: #3f9d5a; }
#idea-shell-root .idea-git-code[data-code*="R"] { color: #b0742a; }
#idea-shell-root .idea-git-code[data-code*="M"] { color: #d99b3f; }
#idea-shell-root .idea-git-name {
  flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis;
}
#idea-shell-root .idea-git-dir {
  flex: 0 1 auto; min-width: 0; margin-left: 2px; font-size: 11px;
  color: color-mix(in srgb, currentColor 45%, transparent);
  overflow: hidden; text-overflow: ellipsis;
}
#idea-shell-root .idea-git-orig {
  margin-left: auto; max-width: 40%; font-size: 10.5px; opacity: .45;
  overflow: hidden; text-overflow: ellipsis;
}
#idea-shell-root .idea-git-state { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; }
#idea-shell-root .idea-history {
  flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; overflow: hidden;
  font-size: 12.5px;
}
#idea-shell-root .idea-history-head {
  display: flex; align-items: center; gap: 8px; padding: 8px 10px;
  border-bottom: 1px solid color-mix(in srgb, currentColor 9%, transparent);
  flex: 0 0 auto;
  background: var(--dsw-alias-bg-base, #fff);
}
#idea-shell-root .idea-history-branch {
  display: flex; align-items: center; gap: 4px; min-width: 0;
  font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
#idea-shell-root .idea-history-count {
  margin-left: auto; opacity: .5; font-size: 10.5px; white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
#idea-shell-root .idea-history-filter {
  display: flex; align-items: center; gap: 5px; padding: 4px 8px;
  flex: 0 0 auto; border-bottom: 1px solid color-mix(in srgb, currentColor 7%, transparent);
  color: color-mix(in srgb, currentColor 55%, transparent);
}
#idea-shell-root .idea-history-input {
  flex: 1 1 auto; min-width: 0; height: 24px; padding: 0 6px;
  border: 1px solid color-mix(in srgb, currentColor 14%, transparent);
  border-radius: 5px; background: transparent; color: inherit; font: inherit;
  font-size: 11.5px; outline: none;
}
#idea-shell-root .idea-history-input:focus {
  border-color: color-mix(in srgb, #b0742a 55%, transparent);
}
#idea-shell-root .idea-history-list {
  flex: 1 1 auto; min-height: 0; overflow: auto; padding: 2px 0 10px;
}
#idea-shell-root .idea-commit {
  position: relative; border-bottom: 1px solid color-mix(in srgb, currentColor 5%, transparent);
}
#idea-shell-root .idea-commit[data-open] {
  background: color-mix(in srgb, currentColor 4%, transparent);
}
#idea-shell-root .idea-commit-head {
  appearance: none; display: block; width: 100%; padding: 6px 30px 6px 10px;
  border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer;
}
#idea-shell-root .idea-commit-head:hover { background: color-mix(in srgb, currentColor 6%, transparent); }
#idea-shell-root .idea-commit-copy {
  position: absolute; top: 5px; right: 6px; width: 20px; height: 20px;
  border: 0; border-radius: 5px; background: transparent; color: inherit;
  opacity: .35; cursor: pointer; font-size: 12px; line-height: 20px;
}
#idea-shell-root .idea-commit-copy:hover {
  opacity: .9; background: color-mix(in srgb, currentColor 8%, transparent);
}
#idea-shell-root .idea-commit-main {
  display: flex; align-items: baseline; gap: 8px; min-width: 0;
}
#idea-shell-root .idea-commit-subject {
  flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis;
  white-space: nowrap; font-size: 12.5px;
}
#idea-shell-root .idea-commit-hash {
  flex: 0 0 auto; font-family: var(--dsh-font-family-code, ui-monospace, Menlo, monospace);
  font-size: 10.5px; opacity: .45;
}
#idea-shell-root .idea-commit-meta {
  display: flex; align-items: center; gap: 6px; margin-top: 2px;
  font-size: 10.5px; opacity: .55; min-width: 0; white-space: nowrap;
}
#idea-shell-root .idea-commit-author {
  overflow: hidden; text-overflow: ellipsis; max-width: 45%;
}
#idea-shell-root .idea-commit-time { flex: 0 0 auto; }
#idea-shell-root .idea-commit-ref {
  flex: 0 0 auto; padding: 0 4px; border-radius: 6px;
  background: color-mix(in srgb, currentColor 8%, transparent);
  font-size: 9.5px; opacity: .85;
}
#idea-shell-root .idea-commit-ref[data-head] {
  color: #b0742a; background: color-mix(in srgb, #b0742a 16%, transparent);
}
#idea-shell-root .idea-commit-body {
  padding: 2px 10px 10px; border-top: 1px solid color-mix(in srgb, currentColor 6%, transparent);
  font-size: 11.5px;
}
#idea-shell-root .idea-commit-message {
  margin: 0 0 4px; padding: 0; white-space: pre-wrap; word-break: break-word;
  font: inherit; font-size: 11.5px; opacity: .9;
}
#idea-shell-root .idea-commit-info {
  display: flex; flex-wrap: wrap; gap: 2px 8px; opacity: .55; font-size: 10.5px;
  margin-bottom: 4px;
}
#idea-shell-root .idea-commit-hash-row {
  display: flex; align-items: center; gap: 4px; min-width: 0;
  font-family: var(--dsh-font-family-code, ui-monospace, Menlo, monospace);
  font-size: 10.5px; opacity: .75;
}
#idea-shell-root .idea-commit-hash-row code {
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
#idea-shell-root .idea-commit-files-head {
  display: flex; align-items: center; gap: 6px; margin: 8px 0 3px;
  font-weight: 600; font-size: 11.5px;
}
#idea-shell-root .idea-commit-files { display: flex; flex-direction: column; }
#idea-shell-root .idea-commit-file {
  appearance: none; display: flex; align-items: center; gap: 5px; width: 100%;
  padding: 3px 4px; border: 0; border-radius: 4px; background: none;
  color: inherit; font: inherit; font-size: 11.5px; text-align: left; cursor: pointer;
  min-width: 0;
}
#idea-shell-root .idea-commit-file:hover { background: color-mix(in srgb, currentColor 7%, transparent); }
#idea-shell-root .idea-commit-filestatus {
  flex: 0 0 auto; width: 13px; text-align: center; font-weight: 700; font-size: 10.5px;
  color: #2f7d4f;
}
#idea-shell-root .idea-commit-filestatus[data-status="D"] { color: #b04a4a; }
#idea-shell-root .idea-commit-filestatus[data-status="R"],
#idea-shell-root .idea-commit-filestatus[data-status="C"] { color: #8a6a2a; }
#idea-shell-root .idea-commit-filename {
  flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
#idea-shell-root .idea-commit-filefrom {
  flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis;
  white-space: nowrap; opacity: .45; font-size: 10.5px; max-width: 40%;
}
#idea-shell-root .idea-commit-filecount {
  flex: 0 0 auto; opacity: .55; font-size: 10.5px; white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
#idea-shell-root .idea-commit-diffbtn { margin-top: 7px; }
#idea-shell-root .idea-history-more {
  flex: 0 0 auto; margin: 6px 10px 10px; width: calc(100% - 20px);
}
#idea-shell-root .idea-taskdock { position: relative; flex: 0 0 auto; display: flex; }
#idea-shell-root .idea-taskdock-btn { position: relative; }
#idea-shell-root .idea-taskdock-btn[data-active] {
  color: color-mix(in srgb, #b0742a 86%, currentColor);
}
#idea-shell-root .idea-taskdock-dot {
  position: absolute; top: 4px; right: 4px; width: 5px; height: 5px; border-radius: 50%;
  background: #d99b3f; box-shadow: 0 0 0 1.5px var(--dsw-alias-bg-base, #fff);
}
#idea-shell-root .idea-taskdock-pop {
  position: fixed; z-index: 60; width: 330px;
  display: flex; flex-direction: column; overflow: hidden;
  border: 1px solid color-mix(in srgb, currentColor 14%, transparent);
  border-radius: 9px; background: var(--dsw-alias-bg-base, #fff);
  box-shadow: 0 12px 32px rgba(0, 0, 0, .18);
  font-size: 12px;
}
#idea-shell-root .idea-taskdock-head {
  flex: 0 0 auto; display: flex; align-items: center; justify-content: space-between;
  gap: 8px; padding: 8px 10px; font-weight: 600;
  border-bottom: 1px solid color-mix(in srgb, currentColor 9%, transparent);
}
#idea-shell-root .idea-taskdock-close { padding: 1px 6px; font-size: 11px; }
#idea-shell-root .idea-taskdock-error {
  flex: 0 0 auto; padding: 6px 10px; color: #d05a5a;
  background: color-mix(in srgb, #d05a5a 7%, transparent);
}
#idea-shell-root .idea-taskdock-current { flex: 0 0 auto; padding: 9px 10px; }
#idea-shell-root .idea-taskdock-kicker {
  margin-bottom: 5px; font-size: 10px; letter-spacing: .05em; text-transform: uppercase; opacity: .55;
}
#idea-shell-root .idea-taskdock-title { font-weight: 600; line-height: 1.45; overflow-wrap: anywhere; }
#idea-shell-root .idea-taskdock-meta {
  display: flex; align-items: center; gap: 8px; margin-top: 6px;
  font-size: 10.5px; opacity: .6;
}
#idea-shell-root .idea-taskdock-complete { margin-top: 8px; }
#idea-shell-root .idea-taskdock-confirmbox { margin-top: 9px; }
#idea-shell-root .idea-taskdock-confirm { display: flex; gap: 6px; margin-top: 7px; }
#idea-shell-root .idea-taskdock-input {
  width: 100%; box-sizing: border-box; resize: vertical; min-height: 52px;
  border: 1px solid color-mix(in srgb, currentColor 14%, transparent);
  border-radius: 5px; background: transparent; color: inherit;
  font: inherit; font-size: 11.5px; line-height: 1.55; padding: 5px 7px; outline: none;
}
#idea-shell-root .idea-taskdock-input:focus {
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary, #b0742a) 55%, transparent);
}
#idea-shell-root .idea-taskdock-hint {
  margin-top: 5px; font-size: 10.5px; line-height: 1.5; opacity: .52;
}
#idea-shell-root .idea-taskdock-history {
  flex: 1 1 auto; min-height: 0; overflow: auto;
  padding: 8px 10px 10px; border-top: 1px solid color-mix(in srgb, currentColor 9%, transparent);
}
#idea-shell-root .idea-taskdock-empty { font-size: 11.5px; opacity: .5; }
#idea-shell-root .idea-taskdock-item {
  padding: 5px 0; border-bottom: 1px solid color-mix(in srgb, currentColor 6%, transparent);
}
#idea-shell-root .idea-taskdock-item:last-child { border-bottom: 0; }
#idea-shell-root .idea-taskdock-rowmain {
  appearance: none; display: flex; align-items: center; gap: 6px; width: 100%;
  padding: 2px 0; border: 0; background: none; color: inherit;
  font: inherit; text-align: left; cursor: pointer; min-width: 0;
}
#idea-shell-root .idea-taskdock-rowmain:hover { color: color-mix(in srgb, currentColor 82%, transparent); }
#idea-shell-root .idea-taskdock-rowname {
  flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
#idea-shell-root .idea-taskdock-time { flex: 0 0 auto; font-size: 10px; opacity: .45; }
#idea-shell-root .idea-taskdock-resume { margin-top: 4px; padding: 2px 8px; font-size: 11px; }
#idea-shell-root .idea-taskdock-handofftext {
  margin-top: 5px; max-height: 160px; overflow: auto; padding: 6px 7px; border-radius: 5px;
  background: color-mix(in srgb, currentColor 5%, transparent);
  font-size: 10.5px; line-height: 1.55; white-space: pre-wrap; overflow-wrap: anywhere;
}
#idea-shell-root .idea-taskdock-foot {
  flex: 0 0 auto; display: flex; flex-direction: column; gap: 2px;
  padding: 7px 10px; font-size: 10px; opacity: .45;
  border-top: 1px solid color-mix(in srgb, currentColor 8%, transparent);
}
#idea-shell-root .idea-taskdock-settings {
  flex: 0 0 auto; display: flex; flex-direction: column; gap: 6px;
  padding: 8px 10px; border-top: 1px solid color-mix(in srgb, currentColor 9%, transparent);
}
#idea-shell-root .idea-taskdock-field {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  font-size: 11px;
}
#idea-shell-root .idea-taskdock-field select {
  max-width: 62%; padding: 2px 4px; border-radius: 5px; font: inherit; font-size: 11px;
  color: inherit; background: transparent;
  border: 1px solid color-mix(in srgb, currentColor 16%, transparent);
}
#idea-shell-root .idea-taskdock-field select:disabled { opacity: .5; }
#idea-shell-root .idea-taskdock-check {
  display: flex; align-items: center; gap: 6px; font-size: 11px; cursor: pointer;
}
#idea-shell-root .idea-taskdock-check input { accent-color: var(--dsw-alias-brand-primary, #b0742a); }
#idea-shell-root .idea-task-status {
  flex: 0 0 auto; padding: 1px 6px; border-radius: 8px; font-size: 10px; line-height: 1.5;
  background: color-mix(in srgb, currentColor 9%, transparent);
}
#idea-shell-root .idea-task-status[data-status="paused"] {
  color: #d99b3f; background: color-mix(in srgb, #d99b3f 13%, transparent);
}
#idea-shell-root .idea-task-status[data-status="pending"] {
  color: #4a79c0; background: color-mix(in srgb, #4a79c0 13%, transparent);
}
#idea-shell-root .idea-task-status[data-status="done"] {
  color: #6d8a45; background: color-mix(in srgb, #6d8a45 13%, transparent);
}
#idea-shell-root .idea-taskdock-pending {
  margin-top: 8px; padding: 6px 8px; border-radius: 5px;
  font-size: 10.5px; line-height: 1.55;
  color: #4a79c0; background: color-mix(in srgb, #4a79c0 9%, transparent);
}

/* task confirmation bar above the composer */
#idea-shell-root .idea-taskconfirm {
  display: flex; align-items: center; gap: 10px; margin: 0 0 8px;
  padding: 8px 10px; border-radius: 8px; font-size: 12px;
  border: 1px solid color-mix(in srgb, currentColor 12%, transparent);
  background: color-mix(in srgb, currentColor 3%, transparent);
}
#idea-shell-root .idea-taskconfirm[data-tone="pending"] {
  border-color: color-mix(in srgb, #4a79c0 38%, transparent);
  background: color-mix(in srgb, #4a79c0 8%, transparent);
}
#idea-shell-root .idea-taskconfirm[data-tone="busy"] {
  border-color: color-mix(in srgb, #d99b3f 38%, transparent);
  background: color-mix(in srgb, #d99b3f 9%, transparent);
}
#idea-shell-root .idea-taskconfirm[data-tone="ok"] {
  border-color: color-mix(in srgb, #6d8a45 38%, transparent);
  background: color-mix(in srgb, #6d8a45 9%, transparent);
}
#idea-shell-root .idea-taskconfirm[data-tone="warn"] {
  border-color: color-mix(in srgb, #d05a5a 38%, transparent);
  background: color-mix(in srgb, #d05a5a 8%, transparent);
}
#idea-shell-root .idea-taskconfirm-text { flex: 1 1 auto; min-width: 0; }
#idea-shell-root .idea-taskconfirm-title {
  font-weight: 600; line-height: 1.45; overflow-wrap: anywhere;
}
#idea-shell-root .idea-taskconfirm-sub {
  margin-top: 2px; font-size: 10.5px; line-height: 1.5;
  color: color-mix(in srgb, currentColor 55%, transparent);
}
#idea-shell-root .idea-taskconfirm-error { margin-top: 3px; font-size: 10.5px; color: #d05a5a; }
#idea-shell-root .idea-taskconfirm-actions { flex: 0 0 auto; display: flex; gap: 6px; }
#idea-shell-root .idea-task-complete .idea-task-input { min-height: 130px; }
#idea-shell-root .idea-tree {
  flex: 1 1 auto; min-height: 0; overflow: auto; font-size: 12.5px;
}
#idea-shell-root .idea-row {
  display: flex; align-items: center; gap: 4px; height: 22px; padding-right: 8px;
  cursor: pointer; white-space: nowrap; overflow: hidden; user-select: none;
}
#idea-shell-root .idea-row:hover { background: color-mix(in srgb, currentColor 7%, transparent); }
#idea-shell-root .idea-row:focus {
  outline: 2px solid color-mix(in srgb, var(--dsw-alias-brand-primary, #b0742a) 64%, transparent);
  outline-offset: -2px;
}
#idea-shell-root .idea-row[data-selected] {
  background: color-mix(in srgb, #b0742a 22%, transparent);
}
#idea-shell-root .idea-row[data-dir] { font-weight: 500; }
#idea-shell-root .idea-caret {
  flex: 0 0 auto; width: 12px; text-align: center; opacity: .55; font-size: 8px;
  transition: transform .12s ease;
}
#idea-shell-root .idea-caret[data-open] { transform: rotate(90deg); }
#idea-shell-root .idea-diricon {
  flex: 0 0 auto; width: 18px; display: flex; align-items: center; justify-content: center;
  color: color-mix(in srgb, currentColor 55%, transparent);
}
#idea-shell-root .idea-name { overflow: hidden; text-overflow: ellipsis; }
#idea-shell-root .idea-note {
  padding: 10px; font-size: 12px; color: color-mix(in srgb, currentColor 58%, transparent);
}
#idea-shell-root .idea-note-center {
  margin: auto; padding: 24px; font-size: 12.5px;
}

/* preview / editor frame */
#idea-shell-root .idea-preview-body {
  flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column;
  overflow: hidden; position: relative;
}
#idea-shell-root .idea-scroll {
  flex: 1 1 auto; min-height: 0; overflow: auto; overscroll-behavior: contain;
}
#idea-shell-root .idea-empty {
  flex: 1 1 auto; display: flex; flex-direction: column; align-items: center;
  justify-content: center; gap: 9px; padding: 24px;
  color: color-mix(in srgb, currentColor 55%, transparent); text-align: center;
}
#idea-shell-root .idea-empty svg { opacity: .3; }
#idea-shell-root .idea-empty-title { font-size: 13px; font-weight: 500; color: color-mix(in srgb, currentColor 72%, transparent); }
#idea-shell-root .idea-empty-hint { font-size: 11.5px; opacity: .68; max-width: 380px; line-height: 1.7; }
#idea-shell-root .idea-banner {
  flex: 0 0 auto; padding: 6px 12px; font-size: 11px; color: #d99b3f;
  background: color-mix(in srgb, #d99b3f 10%, transparent);
  border-bottom: 1px solid color-mix(in srgb, #d99b3f 25%, transparent);
}
#idea-shell-root .idea-retry { margin-top: 4px; border-color: color-mix(in srgb, currentColor 22%, transparent); }

/* status bar */
#idea-shell-root .idea-statusbar {
  flex: 0 0 auto; display: flex; align-items: center; gap: 10px;
  height: 24px; padding: 0 10px; font-size: 10.5px;
  color: color-mix(in srgb, currentColor 52%, transparent);
  background: color-mix(in srgb, currentColor 3%, transparent);
  border-top: 1px solid color-mix(in srgb, currentColor 10%, transparent);
  user-select: none; overflow: hidden; white-space: nowrap;
}
#idea-shell-root .idea-stat { flex: 0 0 auto; }
#idea-shell-root .idea-stat-path {
  flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis;
  direction: ltr; opacity: .8;
}
#idea-shell-root .idea-status[data-state="dirty"] { color: #d99b3f; }
#idea-shell-root .idea-status[data-state="saving"] { color: #b0742a; }
#idea-shell-root .idea-status[data-state="saved"] { color: color-mix(in srgb, #6d8a45 80%, currentColor); }
#idea-shell-root .idea-status[data-state="error"] { color: #e06a6a; max-width: 42%; overflow: hidden; text-overflow: ellipsis; }

/* code read view */
#idea-shell-root .idea-codewrap {
  display: flex; align-items: flex-start; min-width: max-content; min-height: 100%;
}
#idea-shell-root .idea-gutter {
  flex: 0 0 auto; padding: 10px 8px 40px 12px; text-align: right;
  color: color-mix(in srgb, currentColor 30%, transparent);
  background: color-mix(in srgb, currentColor 3%, transparent);
  border-right: 1px solid color-mix(in srgb, currentColor 9%, transparent);
  font-family: var(--dsh-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: var(--idea-font-size, 14px); line-height: 1.6; user-select: none;
  position: sticky; left: 0; z-index: 1;
}
#idea-shell-root .idea-gutter > div { will-change: transform; }
#idea-shell-root .idea-gutter-edit {
  position: static; overflow: hidden; align-self: stretch;
  padding-top: 10px; padding-bottom: 40px;
}
#idea-shell-root .idea-code-layer {
  margin: 0; flex: 1 1 auto; min-width: 0; padding: 10px 20px 40px;
  font-family: var(--dsh-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: var(--idea-font-size, 14px); line-height: 1.6; tab-size: 4;
  white-space: pre; color: inherit;
}
#idea-shell-root .idea-line { min-height: 1.6em; white-space: pre; }
#idea-shell-root .idea-code-layer[data-wrap] .idea-line { white-space: pre-wrap; overflow-wrap: anywhere; }
#idea-shell-root .idea-code {
  margin: 0; padding: 8px 10px 16px;
  font-size: var(--dsh-code-font-size, 12px);
  font-family: var(--dsh-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);
  line-height: 1.5; tab-size: 4; white-space: pre; color: inherit;
}
#idea-shell-root .idea-code .idea-ln {
  display: inline-block; width: 3.2em; margin-right: 11px; text-align: right;
  color: color-mix(in srgb, currentColor 38%, transparent); user-select: none;
}
#idea-shell-root .idea-code[data-wrap] { white-space: pre-wrap; overflow-wrap: anywhere; }

/* editor */
#idea-shell-root .idea-editwrap {
  flex: 1 1 auto; min-height: 0; display: flex; align-items: stretch;
  background: transparent;
}
#idea-shell-root .idea-textarea {
  flex: 1 1 auto; min-width: 0; min-height: 0; width: 100%; box-sizing: border-box;
  margin: 0; padding: 10px 20px 40px; border: 0; outline: none; resize: none;
  background: transparent; color: inherit; caret-color: #b0742a;
  font-family: var(--dsh-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: var(--idea-font-size, 14px); line-height: 1.6; tab-size: 4;
  white-space: pre; overflow: auto; overscroll-behavior: contain;
}
#idea-shell-root .idea-textarea[data-wrap] { white-space: pre-wrap; overflow-wrap: anywhere; }
#idea-shell-root .idea-textarea::selection { background: color-mix(in srgb, #b0742a 36%, transparent); }
#idea-shell-root .idea-textarea::placeholder { color: color-mix(in srgb, currentColor 32%, transparent); }

/* split */
#idea-shell-root .idea-split { flex: 1 1 auto; min-height: 0; display: flex; }
#idea-shell-root .idea-pane {
  flex: 1 1 0; min-width: 0; min-height: 0; display: flex; flex-direction: column;
}
#idea-shell-root .idea-split-sep {
  flex: 0 0 1px; background: color-mix(in srgb, currentColor 12%, transparent);
}
#idea-shell-root .idea-pane-bar {
  flex: 0 0 auto; height: 24px; display: flex; align-items: center; padding: 0 12px;
  font-size: 10px; letter-spacing: .04em; text-transform: uppercase;
  color: color-mix(in srgb, currentColor 38%, transparent);
  border-bottom: 1px solid color-mix(in srgb, currentColor 8%, transparent);
  user-select: none;
}

/* markdown */
#idea-shell-root .idea-doc {
  font-size: var(--idea-font-size, 14px); line-height: 1.78;
  max-width: var(--dsh-chat-content-width, 760px); margin: 0 auto;
  padding: 26px 40px 96px; word-wrap: break-word; overflow-wrap: break-word;
}
#idea-shell-root .idea-doc > :first-child { margin-top: 0; }
#idea-shell-root .idea-doc h1,
#idea-shell-root .idea-doc h2,
#idea-shell-root .idea-doc h3,
#idea-shell-root .idea-doc h4,
#idea-shell-root .idea-doc h5,
#idea-shell-root .idea-doc h6 {
  font-weight: 650; line-height: 1.4; margin: 1.45em 0 .6em; color: inherit;
  scroll-margin-top: 16px;
}
#idea-shell-root .idea-doc h1 { font-size: 1.6em; padding-bottom: .32em; border-bottom: 1px solid color-mix(in srgb, currentColor 13%, transparent); }
#idea-shell-root .idea-doc h2 { font-size: 1.32em; }
#idea-shell-root .idea-doc h3 { font-size: 1.14em; }
#idea-shell-root .idea-doc h4 { font-size: 1.02em; }
#idea-shell-root .idea-doc h5, #idea-shell-root .idea-doc h6 { font-size: 1em; color: color-mix(in srgb, currentColor 78%, transparent); }
#idea-shell-root .idea-doc p { margin: .72em 0; }
#idea-shell-root .idea-doc a {
  color: #b0742a; text-decoration: none;
  border-bottom: 1px solid color-mix(in srgb, #b0742a 32%, transparent);
}
#idea-shell-root .idea-doc a:hover { border-bottom-color: currentColor; }
#idea-shell-root .idea-doc strong { font-weight: 650; }
#idea-shell-root .idea-doc code {
  font-family: var(--dsh-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: .88em; padding: .16em .38em; border-radius: 4px;
  background: color-mix(in srgb, currentColor 8%, transparent);
  border: 1px solid color-mix(in srgb, currentColor 6%, transparent);
}
#idea-shell-root .idea-doc ul, #idea-shell-root .idea-doc ol { margin: .6em 0; padding-left: 1.55em; }
#idea-shell-root .idea-doc li { margin: .24em 0; }
#idea-shell-root .idea-doc li > p { margin: .25em 0; }
#idea-shell-root .idea-doc li > ul, #idea-shell-root .idea-doc li > ol { margin: .2em 0; }
#idea-shell-root .idea-doc li input[type="checkbox"] {
  margin: 0 .45em 0 0; vertical-align: -1px; pointer-events: none;
}
#idea-shell-root .idea-doc blockquote {
  margin: 1em 0; padding: .1em 0 .1em 15px;
  border-left: 3px solid color-mix(in srgb, #b0742a 52%, transparent);
  color: color-mix(in srgb, currentColor 76%, transparent);
}
#idea-shell-root .idea-doc blockquote > :first-child { margin-top: 0; }
#idea-shell-root .idea-doc blockquote > :last-child { margin-bottom: 0; }
#idea-shell-root .idea-doc hr {
  border: 0; border-top: 1px solid color-mix(in srgb, currentColor 14%, transparent);
  margin: 1.8em 0;
}
#idea-shell-root .idea-doc table {
  border-collapse: collapse; display: block; overflow-x: auto; max-width: 100%;
  margin: 1em 0; font-size: .96em;
}
#idea-shell-root .idea-doc th, #idea-shell-root .idea-doc td {
  border: 1px solid color-mix(in srgb, currentColor 15%, transparent);
  padding: 6px 11px; vertical-align: top;
}
#idea-shell-root .idea-doc th {
  background: color-mix(in srgb, currentColor 5%, transparent); font-weight: 600;
}
#idea-shell-root .idea-doc img { max-width: 100%; border-radius: 6px; }
#idea-shell-root .idea-img-fallback {
  display: inline-block; padding: 1px 6px; border-radius: 4px; font-size: .9em;
  color: color-mix(in srgb, currentColor 55%, transparent);
  background: color-mix(in srgb, currentColor 6%, transparent);
}
#idea-shell-root .idea-frontmatter {
  margin: 0 0 1.2em; padding: 10px 14px; border-radius: 7px;
  font-family: var(--dsh-font-family-code, ui-monospace, Menlo, monospace);
  font-size: .82em; line-height: 1.55; color: color-mix(in srgb, currentColor 55%, transparent);
  background: color-mix(in srgb, currentColor 4%, transparent);
  border: 1px solid color-mix(in srgb, currentColor 8%, transparent);
  white-space: pre-wrap;
}
/* markdown table of contents */
#idea-shell-root .idea-md-layout {
  position: relative; flex: 1 1 auto; min-height: 0; min-width: 0; display: flex;
  container-type: inline-size;
}
#idea-shell-root .idea-md-main {
  flex: 1 1 auto; min-width: 0; min-height: 0; display: flex; flex-direction: column;
}
#idea-shell-root .idea-md-toc {
  flex: 0 0 clamp(150px, 24%, 220px); min-width: 0; min-height: 0;
  display: flex; flex-direction: column;
  border-right: 1px solid color-mix(in srgb, currentColor 10%, transparent);
  background: color-mix(in srgb, currentColor 2%, transparent);
}
#idea-shell-root .idea-md-toc-head {
  flex: 0 0 auto; display: flex; align-items: center; justify-content: space-between;
  height: 34px; padding: 0 6px 0 13px;
  font-size: 10.5px; font-weight: 600; letter-spacing: .05em; text-transform: uppercase;
  color: color-mix(in srgb, currentColor 46%, transparent);
  border-bottom: 1px solid color-mix(in srgb, currentColor 7%, transparent);
  user-select: none;
}
#idea-shell-root .idea-md-toc-close {
  appearance: none; display: inline-flex; align-items: center; justify-content: center;
  width: 22px; height: 22px; padding: 0; border: 0; border-radius: 5px;
  background: transparent; color: inherit; cursor: pointer; opacity: .65;
}
#idea-shell-root .idea-md-toc-close:hover {
  background: color-mix(in srgb, currentColor 9%, transparent); opacity: 1;
}
#idea-shell-root .idea-md-toc-list {
  flex: 1 1 auto; min-height: 0; overflow: auto; overscroll-behavior: contain;
  padding: 6px 6px 24px;
}
#idea-shell-root .idea-md-toc-row {
  display: block; width: 100%; padding: 4px 8px; border: 0; border-radius: 5px;
  background: transparent; color: color-mix(in srgb, currentColor 72%, transparent);
  font: inherit; font-size: 12px; line-height: 1.45; text-align: left; cursor: pointer;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
#idea-shell-root .idea-md-toc-row:hover {
  background: color-mix(in srgb, currentColor 7%, transparent); color: inherit;
}
#idea-shell-root .idea-md-toc-row[data-active] {
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, #b0742a) 14%, transparent);
  color: var(--dsw-alias-brand-primary, #b0742a); font-weight: 600;
}
#idea-shell-root .idea-md-toc-close:focus-visible,
#idea-shell-root .idea-md-toc-row:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary, #b0742a); outline-offset: -2px;
}
@container (max-width: 480px) {
  #idea-shell-root .idea-md-toc {
    position: absolute; inset: 0 auto 0 0; z-index: 5;
    width: min(200px, 72%); flex: 0 0 auto;
    background: var(--dsw-alias-bg-layer-1, Canvas);
    box-shadow: 4px 0 18px color-mix(in srgb, currentColor 12%, transparent);
  }
  #idea-shell-root .idea-doc { padding-left: 24px; padding-right: 24px; }
}
/* markdown fenced code */
#idea-shell-root .idea-md-codeblock { margin: 1em 0; }
#idea-shell-root .idea-md-codehead {
  display: flex; align-items: center; justify-content: space-between;
  height: 24px; padding: 0 4px 0 12px; font-size: 10px;
  color: color-mix(in srgb, currentColor 42%, transparent);
  text-transform: lowercase; letter-spacing: .03em; user-select: none;
}
#idea-shell-root .idea-copybtn {
  appearance: none; border: 0; background: transparent; color: inherit; font: inherit;
  font-size: 10px; cursor: pointer; padding: 3px 6px; border-radius: 4px; opacity: .8;
}
#idea-shell-root .idea-copybtn:hover { background: color-mix(in srgb, currentColor 10%, transparent); opacity: 1; }
#idea-shell-root .idea-md-pre {
  margin: 0; padding: 12px 14px; border-radius: 8px; overflow: auto;
  background: color-mix(in srgb, currentColor 5%, transparent);
  border: 1px solid color-mix(in srgb, currentColor 9%, transparent);
  font-family: var(--dsh-font-family-code, ui-monospace, Menlo, monospace);
  font-size: .86em; line-height: 1.55; tab-size: 4;
}
#idea-shell-root .idea-md-pre code { background: transparent; border: 0; padding: 0; font-size: 1em; }
#idea-shell-root .idea-md-pre .idea-line { white-space: pre; }

/* Three-column frame: explorer / preview / workspace browser + session area.
   The native sidebar is reused inside .idea-work; no browser UI is rebuilt. */
#idea-shell-root .idea-right {
  flex: 0 0 auto; display: flex; flex-direction: column; min-width: 0; min-height: 0;
  overflow: hidden; background: var(--dsw-alias-bg-base, transparent);
  border-left: 1px solid color-mix(in srgb, currentColor 16%, transparent);
}
#idea-shell-root .idea-right[data-expanded] { border-left: 0; }
#idea-shell-root .idea-right-body {
  flex: 1 1 auto; display: flex; flex-direction: column; min-width: 0; min-height: 0;
}
#idea-shell-root .idea-rightrail {
  flex: 1 1 auto; display: flex; flex-direction: column; align-items: center; gap: 8px;
  min-height: 0; overflow: hidden; padding-top: 8px;
}
#idea-shell-root .idea-rightrail-dot {
  width: 7px; height: 7px; border-radius: 50%; flex: 0 0 auto;
  background: #b0742a; animation: idea-tab-pulse 1.1s ease-in-out infinite;
}
#idea-shell-root .idea-work {
  flex: 0 0 auto; display: flex; flex-direction: column; min-width: 0; min-height: 0;
  overflow: hidden; background: color-mix(in srgb, currentColor 3%, transparent);
}
#idea-shell-root .idea-work > .idea-nav-body {
  flex: 1 1 auto; display: flex; flex-direction: column; min-height: 0; min-width: 0; overflow: hidden;
}
#idea-shell-root .idea-nav-body > * { flex: 1 1 auto; min-height: 0; min-width: 0; }
/* The shipped workspace browser is kept, but its navigation rail and New
   Session row are replaced by this shell's tab strip and "…" launcher. */
#idea-shell-root .idea-nav-body [data-sidebar-scrollport] > nav[aria-label] { display: none !important; }
#idea-shell-root .idea-nav-body [class*="panelList"] { display: none !important; }
#idea-shell-root .idea-nav-body [class*="newSession"] { display: none !important; }
#idea-shell-root .idea-dock {
  display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; min-width: 0;
}
#idea-shell-root .idea-nav-more { flex: 0 0 auto; display: flex; align-items: center; }
#idea-shell-root .idea-nav-more-compact .idea-more-btn { padding: 0 5px; }
#idea-shell-root .idea-more-btn {
  display: inline-flex; align-items: center; gap: 6px; max-width: 100%;
  height: 24px; padding: 0 8px; border: 0; border-radius: 6px; background: transparent;
  color: inherit; font: inherit; font-size: 12px; cursor: pointer; opacity: .78;
}
#idea-shell-root .idea-more-btn:hover { opacity: 1; background: color-mix(in srgb, currentColor 9%, transparent); }
#idea-shell-root .idea-more-btn[aria-expanded="true"] { opacity: 1; background: color-mix(in srgb, currentColor 12%, transparent); }
#idea-shell-root .idea-more-dots { font-size: 13px; line-height: 1; letter-spacing: 1px; }
#idea-shell-root .idea-more-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#idea-shell-root .idea-more-menu {
  min-width: 172px; max-width: 288px; padding: 4px; border-radius: 8px;
  background: var(--dsh-surface, canvas); color: inherit;
  border: 1px solid color-mix(in srgb, currentColor 16%, transparent);
  box-shadow: 0 12px 32px rgba(0, 0, 0, .22);
  display: flex; flex-direction: column; gap: 1px;
}
#idea-shell-root .idea-more-row {
  display: flex; align-items: center; gap: 8px; width: 100%;
  padding: 5px 8px; border: 0; border-radius: 5px; background: transparent;
  color: inherit; font: inherit; font-size: 12.5px; text-align: left; cursor: pointer; opacity: .9;
}
#idea-shell-root .idea-more-row:hover { background: color-mix(in srgb, currentColor 10%, transparent); opacity: 1; }
#idea-shell-root .idea-more-plus { width: 12px; text-align: center; opacity: .6; }
#idea-shell-root .idea-more-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#idea-shell-root .idea-more-empty { padding: 6px 8px; font-size: 12px; opacity: .55; }
#idea-shell-root .idea-node-menu {
  position: fixed; z-index: 2147482600; min-width: 190px; padding: 4px;
  border-radius: 8px; background: var(--dsh-surface, canvas); color: inherit;
  border: 1px solid color-mix(in srgb, currentColor 16%, transparent);
  box-shadow: 0 12px 32px rgba(0, 0, 0, .22);
}
#idea-shell-root .idea-node-menu-row {
  display: flex; align-items: center; width: 100%; padding: 6px 9px;
  border: 0; border-radius: 5px; background: transparent; color: inherit;
  font: inherit; font-size: 12.5px; text-align: left; cursor: pointer; opacity: .92;
}
#idea-shell-root .idea-node-menu-row:hover {
  background: color-mix(in srgb, currentColor 10%, transparent); opacity: 1;
}
#idea-shell-root .idea-node-menu-row:disabled {
  cursor: default; opacity: .4;
}
#idea-shell-root .idea-node-menu-row:disabled:hover { background: transparent; }
#idea-shell-root .idea-node-menu-row.idea-node-menu-danger { color: #c94a42; }
#idea-shell-root .idea-copy-toast {
  position: fixed; left: 50%; bottom: 26px; transform: translateX(-50%);
  z-index: 2147482600; padding: 7px 12px; border-radius: 8px;
  max-width: min(80vw, 720px); white-space: normal; text-align: center;
  line-height: 1.45; background: #1f2328; color: #fff; font-size: 12px;
  pointer-events: none; box-shadow: 0 6px 20px rgba(0, 0, 0, .2);
}
/* Two compact rows. Row 1 is our session tab strip. Row 2 (directly under it)
   carries the shipped header: session title, mode and the chat view tabs, all
   on one line. The shipped header normally stacks the title row over a second
   tabs row; collapsing those two into one row removes the empty band the user
   marked. Structural selectors only: the shipped CSS-module names change
   between builds. */
#idea-shell-root .idea-dock-main {
  flex: 1 1 auto; display: grid; grid-template-columns: minmax(0, 1fr) auto;
  grid-template-rows: 33px 38px minmax(0, 1fr); min-width: 0; min-height: 0;
}
#idea-shell-root .idea-dock-main > .idea-dock-bar {
  grid-column: 1 / -1; grid-row: 1; height: 33px; min-height: 33px;
  padding: 0 6px 0 0; align-items: center; overflow: hidden;
}
#idea-shell-root .idea-dock-bar .idea-session-tabs { height: 33px; min-height: 33px; align-items: center; }
#idea-shell-root .idea-dock-main > .idea-dock-conversation {
  grid-column: 1 / -1; grid-row: 3;
  display: flex; flex-direction: column; min-height: 0; min-width: 0;
}
/* Settings/plugin pages are rendered through the same conversation slot. They
   have no conversation header, so keep them as a normal full-size page instead
   of feeding their <section> into the chat header/body grid. */
#idea-shell-root .idea-dock-conversation:not(:has([data-slot="conversation.session.header"])) > div,
#idea-shell-root .idea-dock-conversation:not(:has([data-slot="conversation.session.header"])) > div > div {
  display: contents;
}
#idea-shell-root .idea-dock-conversation:not(:has([data-slot="conversation.session.header"])) > section,
#idea-shell-root .idea-dock-conversation:not(:has([data-slot="conversation.session.header"])) > div > div > section {
  flex: 1 1 auto; min-height: 0; min-width: 0; width: 100%;
}
/* Chat keeps the two-row dock layout: the slots are flattened so the shipped
   header and transcript body become items of .idea-dock-main. */
#idea-shell-root .idea-dock-main > .idea-dock-conversation:has([data-slot="conversation.session.header"]) { display: contents; }
#idea-shell-root .idea-dock-conversation:has([data-slot="conversation.session.header"]) > div,
#idea-shell-root .idea-dock-conversation:has([data-slot="conversation.session.header"]) > div > div,
#idea-shell-root .idea-dock-conversation:has([data-slot="conversation.session.header"]) > div > div > div { display: contents; }
#idea-shell-root .idea-dock-conversation:has([data-slot="conversation.session.header"]) header {
  grid-column: 1; grid-row: 2; display: flex; align-items: center; gap: 14px;
  height: 38px; min-height: 38px; padding: 0 8px; border: 0;
  background: transparent; min-width: 0; overflow: hidden;
}
#idea-shell-root .idea-dock-conversation:has([data-slot="conversation.session.header"]) header > div:first-child { flex: 0 0 auto; }
/* The shipped header slot is a display:contents wrapper, so its two children
   (title row, view-tab row) become the real flex items. Match those children,
   not the wrapper: matching the wrapper makes the title row collapse to zero
   width and lets the tabs draw over it. */
#idea-shell-root .idea-dock-conversation:has([data-slot="conversation.session.header"]) header > div[data-slot="conversation.session.header"] > div:not(:has([role="tablist"])) {
  flex: 1 1 auto; min-width: 0; display: flex; align-items: center; height: 30px;
}
#idea-shell-root .idea-dock-conversation:has([data-slot="conversation.session.header"]) header > div[data-slot="conversation.session.header"] > div:has([role="tablist"]) {
  flex: 0 0 auto; width: max-content; max-width: 60%; margin: 0; padding: 0;
  height: auto; align-self: center; flex-wrap: nowrap; overflow: hidden;
}
#idea-shell-root .idea-dock-conversation:has([data-slot="conversation.session.header"]) header [role="tablist"] {
  gap: 18px; flex-wrap: nowrap; min-height: 25px;
}
#idea-shell-root .idea-dock-conversation:has([data-slot="conversation.session.header"]) > div > div > div > div:last-child {
  grid-column: 1 / -1; grid-row: 3; min-height: 0; min-width: 0;
  overflow: auto; height: auto;
}
/* Newer ui-conversation builds wrap the body in an extra display:contents
   slot, so the real grid item is [data-conversation-content] itself. Without
   this rule it auto-places beside the header and the composer overflows the
   transcript. */
#idea-shell-root .idea-dock-conversation:has([data-slot="conversation.session.header"]) [data-conversation-content] {
  grid-column: 1 / -1; grid-row: 3; min-height: 0; min-width: 0;
  overflow: hidden; height: auto;
}
/* The shipped running row sits in the transcript, above the composer, and
   used to reserve the band marked "1". Its state is mirrored beside the title
   instead, so hide the in-flow copy without losing the status service. */
#idea-shell-root [data-chat-running] { display: none !important; }
#idea-shell-root .idea-run-status {
  grid-column: 2; grid-row: 2; align-self: center; justify-self: end;
  display: flex; align-items: center; gap: 6px; height: 24px; padding: 0 8px;
  margin-right: 4px; border-radius: 999px; white-space: nowrap;
  font-size: 12px; line-height: 1; color: color-mix(in srgb, currentColor 64%, transparent);
  background: color-mix(in srgb, currentColor 6%, transparent);
}
#idea-shell-root .idea-run-dot {
  width: 7px; height: 7px; border-radius: 50%; flex: 0 0 auto;
  background: #b0742a; animation: idea-tab-pulse 1.1s ease-in-out infinite;
}
#idea-shell-root .idea-dock-bar { cursor: default; }
#idea-shell-root .idea-bottom-seat { flex: 0 0 auto; display: flex; flex-direction: column; }
/* Draggable dividers: a 6px hit strip with a grip pill. The neighbouring
   pane already draws its border, so the strip stays quiet until hover. */
#idea-shell-root .idea-splitter {
  flex: 0 0 6px; align-self: stretch; position: relative; z-index: 15;
  cursor: col-resize; touch-action: none; -webkit-app-region: no-drag;
  background: transparent;
}
#idea-shell-root .idea-splitter::before {
  content: ''; position: absolute; top: 0; bottom: 0; left: 50%; width: 2px;
  transform: translateX(-50%); background: transparent;
  transition: background .12s ease;
}
#idea-shell-root .idea-splitter-grip {
  position: absolute; top: 50%; left: 50%; width: 6px; height: 30px;
  transform: translate(-50%, -50%); border-radius: 3px; opacity: .38;
  background: color-mix(in srgb, currentColor 24%, transparent);
  transition: opacity .12s ease, background .12s ease;
}
#idea-shell-root .idea-splitter:hover::before,
#idea-shell-root .idea-splitter[data-active]::before {
  background: #b0742a;
}
#idea-shell-root .idea-splitter:hover .idea-splitter-grip,
#idea-shell-root .idea-splitter[data-active] .idea-splitter-grip {
  opacity: 1; background: color-mix(in srgb, #b0742a 78%, transparent);
}
#idea-shell-root .idea-splitter-h { flex: 0 0 6px; cursor: row-resize; }
#idea-shell-root .idea-splitter-h::before {
  top: 50%; bottom: auto; left: 0; right: 0; width: auto; height: 2px;
  transform: translateY(-50%);
}
#idea-shell-root .idea-splitter-h .idea-splitter-grip { width: 30px; height: 6px; }
/* Unified diff in the 变更 tab: a sticky hunk header, then clickable rows. */
#idea-shell-root .idea-diffview { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; }
#idea-shell-root .idea-diffbar {
  flex: 0 0 auto; display: flex; align-items: center; gap: 8px;
  height: 28px; padding: 0 10px; font-size: 11px; overflow: hidden;
  color: color-mix(in srgb, currentColor 58%, transparent);
  border-bottom: 1px solid color-mix(in srgb, currentColor 8%, transparent);
  user-select: none;
}
#idea-shell-root .idea-diffcode {
  font-family: var(--dsh-font-family-code, ui-monospace, Menlo, monospace);
  font-size: 10.5px; padding: 1px 6px; border-radius: 4px;
  background: color-mix(in srgb, currentColor 9%, transparent);
}
#idea-shell-root .idea-diffbranch {
  flex: 0 0 auto; max-width: 40%; overflow: hidden; text-overflow: ellipsis;
  white-space: nowrap; color: color-mix(in srgb, currentColor 74%, transparent);
}
#idea-shell-root .idea-diffplus { color: #6d8a45; }
#idea-shell-root .idea-diffminus { color: #c2604e; }
#idea-shell-root .idea-diffhint {
  min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
#idea-shell-root .idea-diffscroll { flex: 1 1 auto; min-height: 0; overflow: auto; overscroll-behavior: contain; }
#idea-shell-root .idea-diffhunk { border-bottom: 1px solid color-mix(in srgb, currentColor 7%, transparent); }
#idea-shell-root .idea-diffhead {
  position: sticky; top: 0; z-index: 2; cursor: pointer;
  display: flex; align-items: baseline; gap: 8px; padding: 3px 10px;
  font-family: var(--dsh-font-family-code, ui-monospace, Menlo, monospace);
  font-size: 11px; color: color-mix(in srgb, #b0742a 80%, currentColor);
  background: color-mix(in srgb, #b0742a 10%, var(--dsw-alias-bg-base, Canvas));
}
#idea-shell-root .idea-diffhead:hover { background: color-mix(in srgb, #b0742a 20%, transparent); }
#idea-shell-root .idea-diffrow {
  display: grid; grid-template-columns: 46px 46px 14px minmax(0, 1fr);
  align-items: baseline; cursor: pointer;
  font-family: var(--dsh-font-family-code, ui-monospace, Menlo, monospace);
  font-size: var(--idea-font-size, 14px); line-height: 1.6;
}
#idea-shell-root .idea-diffrow:hover { background: color-mix(in srgb, currentColor 7%, transparent); }
#idea-shell-root .idea-diffrow[data-type="add"] { background: color-mix(in srgb, #6d8a45 13%, transparent); }
#idea-shell-root .idea-diffrow[data-type="del"] { background: color-mix(in srgb, #c2604e 14%, transparent); }
#idea-shell-root .idea-diffrow[data-type="add"]:hover { background: color-mix(in srgb, #6d8a45 24%, transparent); }
#idea-shell-root .idea-diffrow[data-type="del"]:hover { background: color-mix(in srgb, #c2604e 26%, transparent); }
#idea-shell-root .idea-diffln {
  padding: 0 6px; text-align: right; user-select: none;
  font-size: 11.5px; color: color-mix(in srgb, currentColor 34%, transparent);
}
#idea-shell-root .idea-diffmark {
  text-align: center; user-select: none;
  color: color-mix(in srgb, currentColor 50%, transparent);
}
#idea-shell-root .idea-diffrow[data-type="add"] .idea-diffmark { color: #6d8a45; }
#idea-shell-root .idea-diffrow[data-type="del"] .idea-diffmark { color: #c2604e; }
#idea-shell-root .idea-difftext {
  min-width: 0; padding: 0 12px 0 2px;
  white-space: pre-wrap; overflow-wrap: anywhere;
}
#idea-shell-root .idea-diffempty {
  flex: 1 1 auto; display: flex; flex-direction: column; align-items: center;
  justify-content: center; gap: 10px; font-size: 12.5px;
  color: color-mix(in srgb, currentColor 58%, transparent);
}
#idea-shell-root .idea-overlay {
  position: absolute; inset: 0; z-index: 40; pointer-events: none;
}
#idea-shell-root .idea-overlay > * { pointer-events: auto; }
#idea-shell-root .idea-drawer-mask {
  position: absolute; inset: 0; z-index: 50; background: rgb(0 0 0 / .28);
}
#idea-shell-root .idea-drawer {
  position: absolute; top: 0; bottom: 0; left: 0; z-index: 51; width: 320px;
  display: flex; flex-direction: column; overflow: hidden;
  background: var(--dsh-background, Canvas);
  border-right: 1px solid color-mix(in srgb, currentColor 18%, transparent);
  box-shadow: 0 8px 30px rgb(0 0 0 / .22);
}
#idea-shell-root .idea-drawer > * { flex: 1 1 auto; min-height: 0; }
#idea-shell-root .idea-rightbar-cover {
  position: absolute; top: 0; bottom: 0; right: 0; z-index: 5; max-width: 100%;
  display: flex; flex-direction: column; overflow: hidden;
  background: var(--dsh-background, Canvas);
  border-left: 1px solid color-mix(in srgb, currentColor 18%, transparent);
  box-shadow: -8px 0 24px rgb(0 0 0 / .16);
}
#idea-shell-root .idea-rightbar-cover > * { flex: 1 1 auto; min-height: 0; }

/* syntax colors (light) */
#idea-shell-root .tok-k { color: #cf222e; }
#idea-shell-root .tok-s { color: #0a3069; }
#idea-shell-root .tok-c { color: #6e7781; font-style: italic; }
#idea-shell-root .tok-n { color: #0550ae; }
#idea-shell-root .tok-f { color: #8250df; }
#idea-shell-root .tok-t { color: #953800; }
#idea-shell-root .tok-tag { color: #116329; }
#idea-shell-root .tok-a { color: #0550ae; }
#idea-shell-root .tok-p { color: color-mix(in srgb, currentColor 60%, transparent); }
body[data-ds-dark-theme] #idea-shell-root .tok-k { color: #ff7b72; }
body[data-ds-dark-theme] #idea-shell-root .tok-s { color: #a5d6ff; }
body[data-ds-dark-theme] #idea-shell-root .tok-c { color: #8b949e; }
body[data-ds-dark-theme] #idea-shell-root .tok-n { color: #79c0ff; }
body[data-ds-dark-theme] #idea-shell-root .tok-f { color: #d2a8ff; }
body[data-ds-dark-theme] #idea-shell-root .tok-t { color: #ffa657; }
body[data-ds-dark-theme] #idea-shell-root .tok-tag { color: #7ee787; }
body[data-ds-dark-theme] #idea-shell-root .tok-a { color: #79c0ff; }

/* The shipped brand row duplicates the product mark; the tree header already
   carries the workspace identity, so the 60px logo block is dead space here. */
#idea-shell-root .idea-nav-body [class*="logoRow"] { display: none !important; }

/* Session-opened previews and the docked conversation both use the full
   width of the center/dock columns. The conversation width is a CSS variable
   set on [data-conversation-content]; the inline width controls are hidden
   because the idea-shell column is no longer user-resizable. */
#idea-shell-root .idea-dock [data-conversation-content] {
  /* This axis feeds registered <length> properties in newer ui-conversation
     builds; a percentage makes them invalid and resolves to 0px, which in
     turn lets the native session panel reserve most of the dock. The measured
     viewport length keeps the conversation full-width instead. */
  --dsh-chat-user-width: var(--dsh-conversation-viewport-width) !important;
  --dsh-chat-content-width: 100% !important;
  --dsh-composer-card-max-width: 100% !important;
  --dsh-composer-side-clearance: 0px !important;
  --dsh-composer-dock-inset: 0px !important;
}
#idea-shell-root .idea-dock [data-conversation-content] *:has(> [data-chat-flow]) {
  padding-left: 0 !important;
  padding-right: 0 !important;
}
#idea-shell-root .idea-dock [data-conversation-content] [class*="widthHandle"] { display: none !important; }

#idea-shell-root .idea-work-toggle {
  display: inline-flex; align-items: center; gap: 3px; flex: 0 0 auto;
  height: 24px; padding: 0 6px; opacity: .76; white-space: nowrap;
  font-size: 11px;
}
#idea-shell-root .idea-work-toggle:hover { opacity: 1; }
#idea-shell-root .idea-work-toggle-icon { display: inline-flex; transition: transform .12s ease; }
#idea-shell-root .idea-work-toggle[data-open] .idea-work-toggle-icon { transform: rotate(90deg); }

#idea-shell-root .idea-session-tabs {
  display: flex; align-items: center; gap: 2px; min-width: 0; flex: 0 1 auto;
  overflow-x: auto; overflow-y: hidden; scrollbar-width: none;
}
#idea-shell-root .idea-session-tabs::-webkit-scrollbar { display: none; }
#idea-shell-root .idea-session-tabwrap {
  position: relative; display: inline-flex; align-items: center;
  flex: 0 0 auto; max-width: 190px; min-width: 0;
}
#idea-shell-root .idea-session-tab {
  flex: 0 1 auto; min-width: 0; max-width: 190px;
  display: inline-flex; align-items: center; gap: 5px;
  padding: 3px 9px; border: 1px solid transparent; border-radius: 5px;
  font: inherit; font-size: 12px; line-height: 18px;
  color: var(--dsh-alias-label-secondary, inherit);
  background: transparent; cursor: pointer;
}
#idea-shell-root .idea-tab-name {
  min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
#idea-shell-root .idea-session-tab:hover { background: color-mix(in srgb, currentColor 7%, transparent); }
#idea-shell-root .idea-session-tabwrap[data-active] .idea-session-tab {
  color: var(--dsh-alias-label-primary, inherit);
  background: var(--dsh-alias-bg-layer-1, color-mix(in srgb, currentColor 5%, transparent));
  border-color: var(--dsh-alias-border-l2, transparent);
}
#idea-shell-root .idea-tab-dot {
  flex: 0 0 auto; width: 6px; height: 6px; border-radius: 50%;
  background: currentColor; opacity: .55;
}
#idea-shell-root .idea-tab-dot[data-state="done"] { background: #6d8a45; opacity: 1; box-shadow: 0 0 0 2px color-mix(in srgb, #6d8a45 22%, transparent); }
#idea-shell-root .idea-tab-dot[data-state="running"] {
  background: #b0742a; opacity: 1; animation: idea-tab-pulse 1.1s ease-in-out infinite;
}
@keyframes idea-tab-pulse { 0%, 100% { opacity: 1; } 50% { opacity: .28; } }
#idea-shell-root .idea-tab-close {
  position: absolute; right: 2px; top: 50%; transform: translateY(-50%);
  width: 15px; height: 15px; padding: 0; border: 0; border-radius: 4px;
  display: grid; place-items: center;
  font: inherit; font-size: 12px; line-height: 1;
  color: var(--dsh-alias-label-secondary, inherit);
  background: var(--dsh-alias-bg-layer-1, #fff); cursor: pointer;
  opacity: 0; pointer-events: none; transition: opacity .12s ease;
}
#idea-shell-root .idea-session-tabwrap:hover .idea-tab-close,
#idea-shell-root .idea-tab-close:focus-visible { opacity: .62; pointer-events: auto; }
#idea-shell-root .idea-tab-close:hover { opacity: 1; background: color-mix(in srgb, currentColor 16%, transparent); }
#idea-shell-root .idea-session-tabwrap { cursor: grab; }
#idea-shell-root .idea-session-tabwrap:active { cursor: grabbing; }
#idea-shell-root .idea-session-tabwrap[data-dragging] { opacity: .4; }
#idea-shell-root .idea-session-tabwrap[data-over] .idea-session-tab {
  border-color: #b0742a;
  background: color-mix(in srgb, #b0742a 14%, transparent);
}

/* Open-file strip above the editor. A preview tab is italic and is the one
   that yields to the next single click in the tree; pinned tabs stay. */
#idea-shell-root .idea-filetabs {
  display: flex; align-items: stretch; gap: 1px; flex: 0 0 auto;
  min-height: 29px; overflow-x: auto; overflow-y: hidden; scrollbar-width: thin;
  background: color-mix(in srgb, currentColor 4%, transparent);
  border-bottom: 1px solid color-mix(in srgb, currentColor 12%, transparent);
}
#idea-shell-root .idea-filetabs::-webkit-scrollbar { height: 5px; }
#idea-shell-root .idea-filetab {
  position: relative; display: inline-flex; align-items: center; flex: 0 0 auto;
  max-width: 210px; min-width: 0; padding: 0 3px 0 9px;
  border-right: 1px solid color-mix(in srgb, currentColor 10%, transparent);
  color: var(--dsh-alias-label-secondary, inherit);
  font-size: 12px; line-height: 27px; cursor: grab; user-select: none;
}
#idea-shell-root .idea-filetab:active { cursor: grabbing; }
#idea-shell-root .idea-filetab[data-active] {
  color: var(--dsh-alias-label-primary, inherit);
  background: var(--dsh-alias-bg-base, #fbf6e9);
  box-shadow: inset 0 2px 0 #b0742a;
}
#idea-shell-root .idea-filetab[data-preview] .idea-filetab-name { font-style: italic; }
#idea-shell-root .idea-filetab[data-over] { box-shadow: inset 2px 0 0 #b0742a; }
#idea-shell-root .idea-filetab[data-dragging] { opacity: .45; }
#idea-shell-root .idea-filetab-name {
  min-width: 0; max-width: 180px; padding: 0; border: 0; background: transparent;
  color: inherit; font: inherit; cursor: inherit;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
#idea-shell-root .idea-filetab-close {
  flex: 0 0 auto; width: 15px; height: 15px; margin-left: 2px; padding: 0;
  border: 0; border-radius: 4px; display: grid; place-items: center;
  font: inherit; font-size: 12px; line-height: 1; color: inherit;
  background: transparent; cursor: pointer; opacity: 0; transition: opacity .12s ease;
}
#idea-shell-root .idea-filetab:hover .idea-filetab-close,
#idea-shell-root .idea-filetab-close:focus-visible { opacity: .6; }
#idea-shell-root .idea-filetab-close:hover { opacity: 1; background: color-mix(in srgb, currentColor 16%, transparent); }
`

    /* ── shell plugin ────────────────────────────────────────────────── */

    return {
      inject: ['slots', 'theme', 'sessions', 'remote', 'remote.workspaceFiles'],
      apply(ctx) {
        const remote = ctx.remote
        const tree = createTreeStore(remote)

        // Session file links are addressed through sidebarRight. The shipped
        // column previews them read-only on the right; this shell routes the
        // same address into its own editable center workspace instead. The
        // signal lets the React root follow a click without owning the service.
        const centerPreview = {
          value: null,
          listeners: new Set(),
          offer(entry) {
            this.value = entry
            for (const listener of [...this.listeners]) listener()
          },
        }

        // Replace the navigation controller's file entry point. Session file
        // links and edited-file review cards both reach it; other kinds
        // (browser, guide, terminal) still travel through the shipped column.
        // This plugin owns the layout service the sidebar and workspace need,
        // so those services must be awaited lazily: injecting them up front
        // would deadlock every plugin waiting for `layout`.
        ctx.inject(['sidebarRight'], (scope) => {
          try {
            const service = scope.sidebarRight
            const original = service.openResource
            if (typeof original !== 'function') return
            const intercepted = function (address, options) {
              const file = previewAddressFile(address)
              if (file) {
                const kind = fileKind(file.path)
                if (!kind.image && !BINARY_PREVIEW_EXTS.has(kind.ext)) {
                  centerPreview.offer({
                    sessionId: file.sessionId,
                    path: file.path,
                    line: options && options.params && options.params.line ? options.params.line : null,
                    token: Date.now() + Math.random(),
                  })
                  return
                }
              }
              if (previewAddressChanges(address)) {
                const args = arguments
                const params = options && options.params
                const index = params && Number.isSafeInteger(params.index) && params.index >= 0
                  ? params.index
                  : 0
                const openInSidebar = () => original.apply(service, args)
                previewChangesTarget(address, index).then((entry) => {
                  if (entry) centerPreview.offer(entry)
                  else openInSidebar()
                }, openInSidebar)
                return
              }
              return original.apply(this, arguments)
            }
            service.openResource = intercepted
            scope.effect(() => () => {
              if (service.openResource === intercepted) service.openResource = original
            }, 'idea-shell: restore sidebarRight.openResource')
          } catch (cause) {
            console.warn('[idea-shell] cannot route file previews to the center pane', cause)
          }
        })

        // Session-tab navigation also depends on the layout service through
        // uiWorkspace, so resolve it after activation as well.
        let openWorkspaceSession = null
        let startWorkspaceSession = null
        ctx.inject(['uiWorkspace'], (scope) => {
          openWorkspaceSession = (sessionId) => scope.uiWorkspace.openSession(sessionId)
          startWorkspaceSession = (workspaceId) => scope.uiWorkspace.startSession(workspaceId)
          scope.effect(() => () => {
            openWorkspaceSession = null
            startWorkspaceSession = null
          }, 'idea-shell: uiWorkspace navigation')
        })

        // ── theme presenter (ui-layout used to own this; without it the token
        //    variables, dark palette attribute and font axes never reach the DOM)
        const FONT_SIZE_VARIABLES = {
          text: '--dsh-content-font-size',
          code: '--dsh-code-font-size',
          terminal: '--dsh-terminal-font-size',
        }
        const FONT_FAMILY_VARIABLES = {
          text: '--dsh-font-family-text',
          code: '--dsh-font-family-code',
          terminal: '--dsh-font-family-terminal',
        }
        const presenter = {
          appliedTokens: [],
          themeColorMeta: null,
          apply(snapshot) {
            if (!snapshot || !snapshot.active) return
            const scheme = snapshot.active.colorScheme
            document.documentElement.style.colorScheme = scheme
            document.documentElement.setAttribute('data-ds-theme-source', snapshot.preference === 'system' ? 'system' : scheme)
            const body = document.body
            if (scheme === 'dark') body.setAttribute('data-ds-dark-theme', '')
            else body.removeAttribute('data-ds-dark-theme')
            for (const [role, name] of Object.entries(FONT_SIZE_VARIABLES)) {
              if (snapshot.fontSizes && snapshot.fontSizes[role] !== undefined) {
                body.style.setProperty(name, `${snapshot.fontSizes[role]}px`)
              }
            }
            for (const [role, name] of Object.entries(FONT_FAMILY_VARIABLES)) {
              const list = snapshot.fontFamilies?.[role]
              if (typeof list !== 'string') continue
              if (list === '') body.style.removeProperty(name)
              else body.style.setProperty(name, list)
            }
            for (const name of this.appliedTokens) body.style.removeProperty(name)
            this.appliedTokens = []
            for (const [name, value] of Object.entries(snapshot.active.tokens ?? {})) {
              body.style.setProperty(name, String(value))
              this.appliedTokens.push(name)
            }
            if (!this.themeColorMeta) {
              const meta = document.createElement('meta')
              meta.name = 'theme-color'
              this.themeColorMeta = meta
            }
            this.themeColorMeta.content = getComputedStyle(body).backgroundColor
            if (!this.themeColorMeta.isConnected) document.head.append(this.themeColorMeta)
          },
          dispose() {
            document.documentElement.style.removeProperty('color-scheme')
            document.documentElement.removeAttribute('data-ds-theme-source')
            const body = document.body
            body.removeAttribute('data-ds-dark-theme')
            for (const name of Object.values(FONT_SIZE_VARIABLES)) body.style.removeProperty(name)
            for (const name of Object.values(FONT_FAMILY_VARIABLES)) body.style.removeProperty(name)
            for (const name of this.appliedTokens) body.style.removeProperty(name)
            this.appliedTokens = []
            this.themeColorMeta?.remove()
          },
        }

        // ── ctx.layout replacement (panel selection, drawer, right sidebar)
        const listeners = new Set()
        let snapshot = {
          activePanelId: null,
          drawer: false,
          rightbar: { shown: false, width: 0, fullscreen: false },
        }
        let navigation = new AbortController()
        const emit = (next) => {
          snapshot = next
          for (const listener of [...listeners]) listener()
        }
        const eligible = (panelId) => ctx.slots
          .entries('main')
          .some((entry) => entry.options && entry.options.key === panelId)
        const layout = {
          panelInfo: {
            getSnapshot: () => snapshot,
            subscribe: (listener) => {
              listeners.add(listener)
              return () => listeners.delete(listener)
            },
          },
          selectPanel(panelId) {
            if (panelId !== null && !eligible(panelId)) {
              throw new Error(`layout.selectPanel: main panel "${panelId}" is not registered`)
            }
            navigation.abort()
            navigation = new AbortController()
            emit({ ...snapshot, activePanelId: panelId })
          },
          beginNavigation() {
            navigation.abort()
            navigation = new AbortController()
            return navigation.signal
          },
          toggleSidebar() {
            emit({ ...snapshot, drawer: !snapshot.drawer })
          },
          setDrawer(open) {
            if (snapshot.drawer === Boolean(open)) return
            emit({ ...snapshot, drawer: Boolean(open) })
          },
          openRightbar(track, fullscreen) {
            emit({
              ...snapshot,
              drawer: false,
              rightbar: {
                shown: true,
                width: snapshot.rightbar.width > 0 ? snapshot.rightbar.width : Math.max(320, Math.round(window.innerWidth * 0.42)),
                fullscreen: Boolean(fullscreen),
                track: Boolean(track),
              },
            })
          },
          closeRightbar() {
            emit({ ...snapshot, rightbar: { ...snapshot.rightbar, shown: false, fullscreen: false, track: false } })
          },
          dispose() {
            navigation.abort()
          },
        }

        const styleElement = document.createElement('style')
        styleElement.setAttribute('data-idea-shell', '')
        styleElement.textContent = STYLE
        document.head.append(styleElement)

        ctx.effect(() => () => styleElement.remove(), 'idea-shell: stylesheet')

        // Eye-care is owned here now (the old @local/eye-care bundle only
        // painted the overlay and registered the composer pill). The overlay
        // is document-level, so it lives outside the root slot and is cleaned
        // up with this plugin.
        eyeCare.on = readEyeCare()
        const eyeOverlay = document.createElement('div')
        eyeOverlay.id = 'idea-eye-overlay'
        eyeOverlay.setAttribute('aria-hidden', 'true')
        eyeOverlay.style.cssText = [
          'position:fixed', 'inset:0', 'pointer-events:none', 'z-index:2147482000',
          'background:#ffb454', 'opacity:0.18', 'mix-blend-mode:multiply',
          'display:' + (eyeCare.on ? 'block' : 'none'),
        ].join(';')
        document.body.appendChild(eyeOverlay)
        const syncEyeOverlay = () => { eyeOverlay.style.display = eyeCare.on ? 'block' : 'none' }
        eyeCare.listeners.add(syncEyeOverlay)
        ctx.effect(() => () => {
          eyeCare.listeners.delete(syncEyeOverlay)
          eyeOverlay.remove()
        }, 'idea-shell: eye-care overlay')

        // Keep the pill in the shipped composer dock. The usage strip below the
        // input is part of the bottom bar the user wants left unchanged.
        ctx.effect(() => ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'idea-eye-care',
          order: 40,
        }, EyeCarePill)), 'idea-shell: eye-care pill')

        // The Agent's "complete" request only marks a task pending; this bar
        // above the composer is where the user finalizes it. Confirming also
        // starts the Host-side auto summary + session compaction.
        ctx.effect(() => ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
          name: 'conversation.input.dock',
          id: 'idea-task-confirm',
          order: 15,
          inject: (ownerSessionId) => ({ sessionId: ownerSessionId }),
        }, TaskConfirmBar)), 'idea-shell: task confirmation bar')

        ctx.effect(() => {
          const presenterEffect = (() => {
            try {
              presenter.apply(ctx.theme.getTheme())
              const off = ctx.on('theme/change', (next) => presenter.apply(next))
              return () => {
                off()
                presenter.dispose()
              }
            } catch (cause) {
              console.error('[idea-shell] theme presenter failed', cause)
              return () => presenter.dispose()
            }
          })()
          ctx.reflect.provide('layout', layout)
          ctx.slots.provideRoot({ hooks: { panelInfo: layout.panelInfo } })
          return () => {
            presenterEffect()
          }
        }, 'idea-shell: layout service + theme presenter')

        // ── the navigation column's single "More" launcher
        // The shipped sidebar pins its global panel launchers (plugins,
        // scheduled tasks… ) above the session list and keeps New Session in
        // its own row, which spreads four separate entries across the column.
        // This frame folds all of them into one bottom-left "…" menu: the rows
        // are read from the very slot the sidebar would have rendered, so a
        // panel added by any other plugin shows up here without extra wiring.
        const panelEntries = { version: 0, listeners: new Set(), cache: [] }
        const readPanelEntries = () => {
          let entries = []
          try {
            entries = ctx.slots.entriesOfSlot('sidebar.panellist').map((entry) => {
              const options = entry.options || {}
              const id = typeof options.id === 'string' ? options.id : ''
              if (!id) return null
              let label = options.label
              if (typeof label === 'function') {
                try { label = label() } catch { label = null }
              }
              return {
                id,
                order: typeof options.order === 'number' ? options.order : 0,
                label: typeof label === 'string' && label.trim() !== '' ? label : id,
              }
            }).filter(Boolean)
          } catch (cause) {
            console.warn('[idea-shell] cannot read sidebar.panellist', cause)
            entries = []
          }
          entries.sort((a, b) => a.order - b.order)
          panelEntries.cache = entries
          panelEntries.version += 1
          for (const listener of [...panelEntries.listeners]) {
            try { listener() } catch (cause) { console.error('[idea-shell] more-menu listener failed', cause) }
          }
        }
        ctx.effect(() => {
          try {
            return ctx.slots.subscribe('sidebar.panellist', readPanelEntries)
          } catch (cause) {
            console.warn('[idea-shell] cannot subscribe to sidebar.panellist', cause)
            return () => {}
          }
        }, 'idea-shell: panel entries')
        readPanelEntries()

        /** Rows the sidebar plugin is not publishing (slot not declared yet, or
         *  the sidebar plugin is disabled): keeps the menu useful regardless. */
        const FALLBACK_PANELS = [
          { id: 'plugins', label: COPY.pluginPanel },
          { id: 'schedules', label: COPY.schedulePanel },
        ]

        function NavMore(props) {
          const [open, setOpen] = useState(false)
          const [position, setPosition] = useState(null)
          const buttonRef = useRef(null)
          const version = useSyncExternalStore(
            useCallback((listener) => {
              panelEntries.listeners.add(listener)
              return () => { panelEntries.listeners.delete(listener) }
            }, []),
            () => panelEntries.version,
            () => 0,
          )
          const panels = useMemo(() => {
            const list = panelEntries.cache.slice()
            return list.length > 0 ? list : FALLBACK_PANELS
          }, [version])
          const close = useCallback(() => {
            setOpen(false)
            setPosition(null)
          }, [])
          useEffect(() => {
            if (!open) return undefined
            const onKey = (event) => {
              if (event.key === 'Escape') { event.stopPropagation(); close() }
            }
            const onDown = (event) => {
              const target = event.target
              if (buttonRef.current && target instanceof Node && buttonRef.current.contains(target)) return
              if (target instanceof Element && target.closest('[data-idea-more-menu]') !== null) return
              close()
            }
            document.addEventListener('keydown', onKey, true)
            document.addEventListener('mousedown', onDown, true)
            return () => {
              document.removeEventListener('keydown', onKey, true)
              document.removeEventListener('mousedown', onDown, true)
            }
          }, [open, close])
          const toggle = () => {
            if (open) { close(); return }
            const rect = buttonRef.current ? buttonRef.current.getBoundingClientRect() : null
            const viewportWidth = window.innerWidth || 1200
            const viewportHeight = window.innerHeight || 800
            setPosition(rect
              ? {
                left: Math.max(8, Math.min(Math.round(rect.left), viewportWidth - 300)),
                top: Math.min(Math.round(rect.bottom + 6), Math.max(8, viewportHeight - 240)),
              }
              : { left: 12, top: 48 })
            setOpen(true)
          }
          const openPanel = (id) => {
            close()
            try {
              layout.selectPanel(id)
            } catch (cause) {
              console.error('[idea-shell] panel select failed', cause)
            }
          }
          const rows = panels.map((panel) => h('button', {
            key: panel.id,
            type: 'button',
            role: 'menuitem',
            className: 'idea-more-row',
            title: panel.label,
            onClick: () => openPanel(panel.id),
          },
          h('span', { className: 'idea-more-plus', 'aria-hidden': 'true' }, '·'),
          h('span', { className: 'idea-more-label' }, panel.label)))
          if (panels.length === 0) {
            rows.push(h('div', { key: 'empty', className: 'idea-more-empty' }, COPY.noEntries))
          }
          return h('div', { className: 'idea-nav-more' + (props.compact ? ' idea-nav-more-compact' : '') },
            h('button', {
              ref: buttonRef,
              type: 'button',
              className: 'idea-more-btn',
              title: COPY.navMoreTitle,
              'aria-label': COPY.navMoreTitle,
              'aria-haspopup': 'menu',
              'aria-expanded': open ? 'true' : 'false',
              onClick: toggle,
            },
            h('span', { className: 'idea-more-dots', 'aria-hidden': 'true' }, '…'),
            props.compact ? null : h('span', { className: 'idea-more-text' }, COPY.navMore)),
            open
              ? h('div', {
                className: 'idea-more-menu',
                'data-idea-more-menu': '',
                role: 'menu',
                style: {
                  position: 'fixed',
                  left: (position ? position.left : 12) + 'px',
                  top: (position ? position.top : 48) + 'px',
                  maxHeight: Math.max(80, (window.innerHeight || 800) - (position ? position.top : 48) - 8) + 'px',
                  overflowY: 'auto',
                  zIndex: 2147482000,
                },
              }, rows)
              : null,
          )
        }

        function IdeaShell(props) {
          const { renderSlot } = props
          const panelHook = props.usePanelInfo ?? NO_PANEL_INFO
          const sessionsHook = props.useSessions ?? useNoSessions
          const info = panelHook((value) => value)
          const panelId = info?.activePanelId ?? null
          const sessionId = sessionsHook((state) => pickActive(state)?.id ?? null)
          const cwd = sessionsHook((state) => pickActive(state)?.cwd ?? null)
          const running = sessionsHook((state) => pickActive(state)?.running === true)
          const runStart = useRef(0)
          const [runTick, setRunTick] = useState(0)
          useEffect(() => {
            runStart.current = 0
            setRunTick(0)
          }, [sessionId])
          useEffect(() => {
            if (!running) {
              runStart.current = 0
              setRunTick(0)
              return undefined
            }
            if (!runStart.current) runStart.current = Date.now()
            const timer = window.setInterval(() => setRunTick((value) => value + 1), 1000)
            return () => window.clearInterval(timer)
          }, [running])
          const runSeconds = running && runStart.current
            ? Math.max(0, Math.floor((Date.now() - runStart.current) / 1000))
            : 0

          const initial = useMemo(() => readLayout(), [])
          const [left, setLeft] = useState(() => clamp(initial?.left ?? LEFT_DEFAULT, LEFT_MIN, LEFT_MAX))
          const [treeHidden, setTreeHidden] = useState(Boolean(initial?.treeHidden))
          const [rightWidth, setRightWidth] = useState(() => clamp(initial?.right ?? RIGHT_DEFAULT, RIGHT_MIN, RIGHT_MAX))
          const [rightHidden, setRightHidden] = useState(Boolean(initial?.rightHidden))
          // "Expand space" hides the file preview so the right column (workspace
          // browser + conversation) can grow into it. It is independent from
          // hiding the whole right column, and the preview stays mounted so an
          // unsaved draft is never lost while it is out of sight.
          const [previewHidden, setPreviewHidden] = useState(() => (
            Boolean(initial?.previewHidden) && !Boolean(initial?.rightHidden)
          ))
          const dockPreviewToggleRef = useRef(null)
          const toggleRight = useCallback(() => {
            const next = !rightHidden
            setRightHidden(next)
            if (next) setPreviewHidden(false)
          }, [rightHidden])
          const togglePreview = useCallback(() => {
            const next = !previewHidden
            setPreviewHidden(next)
            if (next) {
              setRightHidden(false)
              // Expanding the conversation closes a transient native preview
              // overlay instead of letting it force the center pane back open.
              try { layout.closeRightbar() } catch {}
              // The preview toggle that was clicked disappears with the center
              // pane; keep keyboard focus on the equivalent dock control.
              window.requestAnimationFrame(() => {
                const target = dockPreviewToggleRef.current
                if (target && typeof target.focus === 'function') target.focus()
              })
            }
          }, [previewHidden])
          // A native preview (image/PDF/Office) opens as an overlay inside the
          // center pane, so bring that pane back whenever one is requested.
          useEffect(() => {
            if (info?.rightbar?.shown) setPreviewHidden(false)
          }, [info?.rightbar?.shown])
          const [workHeight, setWorkHeight] = useState(() => (
            Number.isFinite(initial?.work)
              ? initial.work
              : Math.round((window.innerHeight || 800) * WORK_RATIO)
          ))
          const [workHidden, setWorkHidden] = useState(Boolean(initial?.workHidden))
          const [selected, setSelected] = useState(null)
          const [tabs, setTabs] = useState([])
          const [fontOffset, setFontOffset] = useState(() => readNumberPreference(FONT_KEY, 0))
          const [wrap, setWrap] = useState(() => readPreference(WRAP_KEY, '0') === '1')
          const [mdMode, setMdMode] = useState(() => {
            const stored = readPreference(MD_MODE_KEY, 'preview')
            return stored === 'edit' || stored === 'split' ? stored : 'preview'
          })
          const [codeMode, setCodeMode] = useState(() => (readPreference(CODE_MODE_KEY, 'read') === 'edit' ? 'edit' : 'read'))
          const [view, setView] = useState(() => {
            const stored = readPreference(EXPLORER_VIEW_KEY, 'files')
            return stored === 'git' || stored === 'history' ? stored : 'files'
          })
          const [gitNonce, setGitNonce] = useState(0)
          const [historyNonce, setHistoryNonce] = useState(0)
          const [revealNonce, setRevealNonce] = useState(0)
          const [diffTarget, setDiffTarget] = useState(null)
          const [commitView, setCommitView] = useState(null)
          const [fileReloadNonce, setFileReloadNonce] = useState(0)
          const dirtyRef = useRef(false)
          const [incomingPreview, setIncomingPreview] = useState(null)
          const [nodeMenu, setNodeMenu] = useState(null)
          const [notice, setNotice] = useState('')
          const noticeTimer = useRef(0)
          const tabsRef = useRef(tabs)
          const selectedRef = useRef(selected)
          tabsRef.current = tabs
          selectedRef.current = selected
          const changeView = useCallback((next) => {
            setView(next)
            savePreference(EXPLORER_VIEW_KEY, next)
          }, [])
          const bumpReveal = useCallback(() => setRevealNonce((value) => value + 1), [])

          useEffect(() => () => {
            if (noticeTimer.current) window.clearTimeout(noticeTimer.current)
          }, [])

          // The tree cache only used to refresh on an explicit click. Keep the
          // visible part of the active workspace in sync while the Files view is
          // on screen, and pause as soon as it is hidden or the page is away.
          useEffect(() => {
            if (view !== 'files' || treeHidden || !sessionId || !cwd) return undefined
            let cancelled = false
            let running = false
            let timer = 0
            const tick = () => {
              if (cancelled || running) return
              if (document.visibilityState !== 'visible') {
                timer = window.setTimeout(tick, TREE_POLL_MS)
                return
              }
              running = true
              void tree.syncVisible(sessionId, cwd).catch(() => {}).finally(() => {
                running = false
                if (!cancelled) timer = window.setTimeout(tick, TREE_POLL_MS)
              })
            }
            const wake = () => {
              if (cancelled || document.visibilityState !== 'visible') return
              window.clearTimeout(timer)
              tick()
            }
            const onVisibility = () => {
              if (document.visibilityState === 'visible') wake()
            }
            document.addEventListener('visibilitychange', onVisibility)
            window.addEventListener('focus', wake)
            wake()
            return () => {
              cancelled = true
              window.clearTimeout(timer)
              document.removeEventListener('visibilitychange', onVisibility)
              window.removeEventListener('focus', wake)
            }
          }, [view, treeHidden, sessionId, cwd, tree])

          useEffect(() => {
            if (!nodeMenu) return undefined
            const close = () => setNodeMenu(null)
            const onKey = (event) => {
              if (event.key === 'Escape') {
                event.stopPropagation()
                close()
              }
            }
            const onDown = (event) => {
              const target = event.target
              if (target instanceof Element && target.closest('[data-idea-node-menu]') !== null) return
              close()
            }
            document.addEventListener('keydown', onKey, true)
            document.addEventListener('mousedown', onDown, true)
            window.addEventListener('blur', close)
            window.addEventListener('resize', close)
            return () => {
              document.removeEventListener('keydown', onKey, true)
              document.removeEventListener('mousedown', onDown, true)
              window.removeEventListener('blur', close)
              window.removeEventListener('resize', close)
            }
          }, [nodeMenu])

          const openNodeMenu = (event, absolute, root, options) => {
            event.preventDefault()
            event.stopPropagation()
            const width = 260
            const relative = options && typeof options.relative === 'string' ? options.relative : ''
            const height = relative ? 144 : 76
            const left = Math.max(4, Math.min(event.clientX, (window.innerWidth || 1200) - width - 8))
            const top = Math.max(4, Math.min(event.clientY, (window.innerHeight || 800) - height - 8))
            setNodeMenu({ left, top, path: absolute, root: root || cwd, relative })
          }

          const showNotice = useCallback((text, duration = 1600) => {
            setNotice(text)
            if (noticeTimer.current) window.clearTimeout(noticeTimer.current)
            noticeTimer.current = window.setTimeout(() => setNotice(''), duration)
          }, [])

          const revealPath = useCallback((target, explicit) => {
            if (!target) return
            changeView('files')
            if (relativeTreePath(cwd, target) == null) {
              if (explicit) showNotice(COPY.revealOutside, 2800)
              return
            }
            bumpReveal()
          }, [cwd, changeView, bumpReveal, showNotice])
          const activeTab = useMemo(
            () => tabs.find((tab) => tab.path === selected) || null,
            [tabs, selected],
          )
          const activeRoot = activeTab?.root || cwd
          const activeSessionId = activeTab?.sessionId || sessionId
          const revealSelected = useCallback(() => {
            if (!selected) return
            if (activeTab && activeTab.root && cwd
              && previewAbsolutePath('', activeTab.root) !== previewAbsolutePath('', cwd)) return
            revealPath(selected, true)
          }, [selected, activeTab, cwd, revealPath])
          const treeSelected = useMemo(() => relativeTreePath(cwd, selected), [cwd, selected])

          const writeClipboard = async (text) => {
            try {
              if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(text)
                return
              }
            } catch (cause) {
              console.warn('[idea-shell] clipboard API failed, using fallback', cause)
            }
            const area = document.createElement('textarea')
            area.value = text
            area.style.position = 'fixed'
            area.style.opacity = '0'
            document.body.appendChild(area)
            try {
              area.select()
              if (!document.execCommand('copy')) throw new Error('execCommand(copy) returned false')
            } finally {
              area.remove()
            }
          }

          const copyNodePath = async () => {
            if (!nodeMenu) return
            const text = nodeMenu.path
            setNodeMenu(null)
            try {
              await writeClipboard(text)
              showNotice(COPY.copiedPath)
            } catch (cause) {
              console.error('[idea-shell] copy absolute path failed', cause)
            }
          }

          const copyRelativePath = async (relative) => {
            if (!relative) return
            try {
              await writeClipboard(relative)
              showNotice(COPY.copiedRelativePath + '：' + relative, 2000)
            } catch (cause) {
              console.error('[idea-shell] copy relative path failed', cause)
            }
          }

          const copyRelativeNodePath = async () => {
            if (!nodeMenu || !nodeMenu.relative) return
            const relative = nodeMenu.relative
            setNodeMenu(null)
            await copyRelativePath(relative)
          }

          const revealNodePath = async () => {
            if (!nodeMenu) return
            const target = nodeMenu.path
            const root = nodeMenu.root || cwd
            setNodeMenu(null)
            showNotice(COPY.revealingFile, 8000)
            try {
              await revealWorkspacePath(root, target)
              showNotice(COPY.revealedFile, 2600)
            } catch (cause) {
              console.error('[idea-shell] reveal in file manager failed', cause)
              const detail = cause instanceof Error && cause.message ? '：' + cause.message : ''
              showNotice(COPY.revealFailed + detail, 6000)
            }
          }

          const deleteNodePath = async () => {
            if (!nodeMenu || !nodeMenu.relative) return
            const root = nodeMenu.root || cwd
            const relative = nodeMenu.relative
            const tabPath = previewAbsolutePath(root, relative)
            setNodeMenu(null)
            if (!tabPath) return
            const openTab = tabsRef.current.some((tab) => tab.path === tabPath)
            const affectsSelected = selectedRef.current === tabPath
            let message = COPY.deleteFileConfirm.replace('{path}', relative)
            if (openTab) message += '\n\n' + COPY.deleteFileOpen
            if (affectsSelected && dirtyRef.current) message += '\n\n' + COPY.deleteFileUnsaved
            message += '\n\n' + COPY.deleteFileConfirmSuffix
            if (!window.confirm(message)) return
            try {
              await deleteWorkspaceFile(root, relative)
            } catch (cause) {
              console.error('[idea-shell] delete file failed', cause)
              const detail = cause instanceof Error && cause.message ? '：' + cause.message : ''
              showNotice(COPY.deleteFailed + detail, 6000)
              return
            }
            const latestTabs = tabsRef.current
            const latestSelected = selectedRef.current
            const index = latestTabs.findIndex((tab) => tab.path === tabPath)
            if (index >= 0) {
              const rest = latestTabs.filter((tab) => tab.path !== tabPath)
              setTabs(rest)
              if (latestSelected === tabPath) {
                const neighbour = rest[index] || rest[index - 1] || null
                setSelected(neighbour ? neighbour.path : null)
                setCommitView(null)
                dirtyRef.current = false
              }
            } else if (latestSelected === tabPath) {
              // Keep the editor consistent even if a stale selection has no tab.
              setSelected(null)
              setCommitView(null)
              dirtyRef.current = false
            }
            setGitNonce((value) => value + 1)
            tree.refreshVisible(sessionId, cwd)
            showNotice(COPY.deletedFile + '：' + relative, 2200)
          }

          // A file link clicked in the conversation is offered by the
          // sidebarRight interception above; show it in the center workspace.
          useEffect(() => {
            const read = () => setIncomingPreview(centerPreview.value)
            centerPreview.listeners.add(read)
            read()
            return () => { centerPreview.listeners.delete(read) }
          }, [])

          useEffect(() => {
            if (!incomingPreview) return
            centerPreview.value = null
            setIncomingPreview(null)
            if (incomingPreview.sessionId !== sessionId) return
            if (dirtyRef.current && !window.confirm(COPY.discard)) return
            dirtyRef.current = false
            setCommitView(null)
            setPreviewHidden(false)
            const target = previewAbsolutePath(cwd, incomingPreview.path)
            if (!target) return
            setTabs((previous) => mountTab(previous, target, true, cwd, sessionId))
            setSelected(target)
            revealPath(target, false)
            try { layout.closeRightbar() } catch {}
          }, [incomingPreview, sessionId, cwd, revealPath])

          const switchSession = useCallback((nextId) => {
            if (!nextId || nextId === sessionId) return
            if (dirtyRef.current && !window.confirm(COPY.discard)) return
            dirtyRef.current = false
            setCommitView(null)
            try {
              if (openWorkspaceSession !== null) openWorkspaceSession(nextId)
              else console.warn('[idea-shell] uiWorkspace is not ready yet')
            } catch (cause) {
              console.error('[idea-shell] session switch failed', cause)
            }
          }, [sessionId])

          const createSession = useCallback(() => {
            try {
              if (startWorkspaceSession !== null) startWorkspaceSession()
              else console.warn('[idea-shell] uiWorkspace is not ready yet')
            } catch (cause) {
              console.error('[idea-shell] new session failed', cause)
            }
          }, [])

          // Closing a tab only detaches it from the strip; the Session stays
          // in the workspace and regains a tab when it is opened again.
          const hideSessionTab = useCallback((id, neighbourId) => {
            if (!id || id !== sessionId) return
            if (neighbourId && neighbourId !== id) switchSession(neighbourId)
          }, [sessionId, switchSession])

          useEffect(() => {
            saveLayout({
              left,
              treeHidden,
              right: rightWidth,
              rightHidden,
              previewHidden,
              work: workHeight,
              workHidden,
            })
          }, [left, treeHidden, rightWidth, rightHidden, previewHidden, workHeight, workHidden])

          const onLeftStart = useCallback(() => left, [left])
          const onLeftMove = useCallback((start, dx) => {
            setLeft(clamp(start + dx, LEFT_MIN, LEFT_MAX))
          }, [])
          const onRightStart = useCallback(() => rightWidth, [rightWidth])
          const onRightMove = useCallback((start, dx) => {
            setRightWidth(clamp(start - dx, RIGHT_MIN, RIGHT_MAX))
          }, [])
          const onWorkStart = useCallback(() => workHeight, [workHeight])
          const onWorkMove = useCallback((start, _dx, dy) => {
            const maximum = Math.max(WORK_MIN, Math.round((window.innerHeight || 800) * WORK_MAX_RATIO))
            setWorkHeight(clamp(start + dy, WORK_MIN, maximum))
          }, [])
          const leftHandle = useDrag(onLeftStart, onLeftMove)
          const rightHandle = useDrag(onRightStart, onRightMove)
          const workHandle = useDrag(onWorkStart, onWorkMove, 'y')

          const changeFontOffset = useCallback((next) => {
            const value = clamp(next, FONT_MIN_OFFSET, FONT_MAX_OFFSET)
            setFontOffset(value)
            savePreference(FONT_KEY, value)
          }, [])

          const changeWrap = useCallback((next) => {
            setWrap(next)
            savePreference(WRAP_KEY, next ? '1' : '0')
          }, [])

          const changeMdMode = useCallback((next) => {
            setMdMode(next)
            savePreference(MD_MODE_KEY, next)
          }, [])

          const changeCodeMode = useCallback((next) => {
            setCodeMode(next)
            savePreference(CODE_MODE_KEY, next)
          }, [])

          const openFile = useCallback((next, options) => {
            if (!next) return
            const wantsDiff = Boolean(options && options.diff)
            const pin = Boolean(options && options.pin)
            const keepView = Boolean(options && options.keepView)
            const ownerRoot = (options && options.root) || cwd
            const ownerSession = (options && options.sessionId) || sessionId
            const target = previewAbsolutePath(ownerRoot, next)
            if (!target) return
            setCommitView(null)
            if (target === selected) {
              // Still honour the request when the file is already open.
              setPreviewHidden(false)
              if (pin) setTabs((previous) => mountTab(previous, target, true, ownerRoot, ownerSession))
              if (wantsDiff) setDiffTarget({ path: target, nonce: Date.now() })
              if (!keepView) revealPath(target, false)
              return
            }
            if (dirtyRef.current && !window.confirm(COPY.discard)) return
            dirtyRef.current = false
            setPreviewHidden(false)
            setTabs((previous) => mountTab(previous, target, pin, ownerRoot, ownerSession))
            setSelected(target)
            if (wantsDiff) setDiffTarget({ path: target, nonce: Date.now() })
            if (!keepView) revealPath(target, false)
          }, [selected, revealPath, cwd, sessionId])

          const openLinkedFile = useCallback((next) => openFile(next, {
            root: activeRoot,
            sessionId: activeSessionId,
          }), [openFile, activeRoot, activeSessionId])

          const rollbackGit = useCallback(async (entry, repoRoot) => {
            if (!entry || entry.outside || !repoRoot) return false
            const display = entry.rel || entry.path
            const target = previewAbsolutePath(repoRoot, entry.path)
            const original = entry.origPath ? previewAbsolutePath(repoRoot, entry.origPath) : ''
            const checkedSelected = selectedRef.current
            const affectsSelected = Boolean(checkedSelected)
              && (checkedSelected === target || (original !== '' && checkedSelected === original))
            let message = gitRollbackPrompt(entry)
            if (affectsSelected && dirtyRef.current) message += '\n\n' + COPY.gitRollbackUnsaved
            message += '\n\n' + COPY.gitRollbackConfirmSuffix
            if (!window.confirm(message)) return false
            let result
            try {
              const response = await fetch(new URL('idea-shell/api/gitrollback', document.baseURI), {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ root: cwd, path: entry.path }),
              })
              const json = await response.json()
              if (!response.ok || !json || json.ok !== true) {
                throw new Error(json?.error?.message || ('HTTP ' + response.status))
              }
              result = json.value
            } catch (cause) {
              const detail = cause instanceof Error && cause.message ? '：' + cause.message : ''
              showNotice(COPY.gitRollbackFailed + detail, 6000)
              return false
            }
            const affected = Array.isArray(result?.affected) ? result.affected : []
            const currentSelected = selectedRef.current
            const removed = new Set()
            let reloadSelected = false
            for (const item of affected) {
              const absolute = previewAbsolutePath(repoRoot, item.path)
              if (!absolute) continue
              if (item.exists) {
                if (absolute === currentSelected) reloadSelected = true
              } else {
                removed.add(absolute)
              }
            }
            if (removed.size > 0) {
              const currentTabs = tabsRef.current
              const index = currentTabs.findIndex((tab) => tab.path === currentSelected)
              const rest = currentTabs.filter((tab) => !removed.has(tab.path))
              if (rest.length !== currentTabs.length) setTabs(rest)
              if (removed.has(currentSelected)) {
                const neighbour = index >= 0
                  ? (rest[index] || rest[index - 1] || null)
                  : (rest[0] || null)
                setSelected(neighbour ? neighbour.path : null)
                setCommitView(null)
                dirtyRef.current = false
              }
            }
            if (reloadSelected) {
              dirtyRef.current = false
              setCommitView(null)
              setFileReloadNonce((value) => value + 1)
            }
            setGitNonce((value) => value + 1)
            tree.refreshVisible(sessionId, cwd)
            showNotice(COPY.gitRolledBack + '：' + display, 2200)
            return true
          }, [cwd, sessionId, showNotice, tree])

          /** Activation from the strip itself: switches without adding a tab. */
          const activateTab = useCallback((next, options) => {
            if (!next) return
            if (options && options.pin) {
              setTabs((previous) => {
                const tab = previous.find((item) => item.path === next)
                return mountTab(previous, next, true, tab?.root || cwd, tab?.sessionId || sessionId)
              })
            }
            if (next === selected) {
              setPreviewHidden(false)
              revealPath(next, false)
              return
            }
            if (dirtyRef.current && !window.confirm(COPY.discard)) return
            dirtyRef.current = false
            setPreviewHidden(false)
            setCommitView(null)
            setSelected(next)
            revealPath(next, false)
          }, [selected, revealPath, cwd, sessionId])

          /** Open one changed file of a historical commit in the center pane. */
          const openCommitFile = useCallback((target) => {
            if (!target || !target.path || !target.rev) return
            const commitPath = previewAbsolutePath(cwd, target.path)
            if (!commitPath) return
            if (dirtyRef.current && !window.confirm(COPY.discard)) return
            dirtyRef.current = false
            setPreviewHidden(false)
            setTabs((previous) => mountTab(previous, commitPath, true, cwd, sessionId))
            setSelected(commitPath)
            setCommitView({
              rev: target.rev,
              shortHash: target.shortHash || String(target.rev).slice(0, 7),
              path: commitPath,
              subject: target.subject || '',
              nonce: Date.now(),
            })
            revealPath(commitPath, false)
          }, [revealPath, cwd, sessionId])

          const closeTab = useCallback((target) => {
            const index = tabs.findIndex((tab) => tab.path === target)
            if (index < 0) return
            if (target === selected && dirtyRef.current && !window.confirm(COPY.discard)) return
            const rest = tabs.filter((tab) => tab.path !== target)
            dirtyRef.current = false
            setTabs(rest)
            if (target === selected) setCommitView(null)
            if (target !== selected) return
            const neighbour = rest[index] || rest[index - 1] || null
            setSelected(neighbour ? neighbour.path : null)
          }, [tabs, selected])

          const moveTab = useCallback((fromPath, toPath) => {
            setTabs((previous) => {
              const from = previous.findIndex((tab) => tab.path === fromPath)
              const to = previous.findIndex((tab) => tab.path === toPath)
              if (from < 0 || to < 0) return previous
              const next = previous.slice()
              next.splice(to, 0, next.splice(from, 1)[0])
              return next
            })
          }, [])

          const closeFile = useCallback(() => {
            if (selected) closeTab(selected)
          }, [selected, closeTab])

          const markDirty = useCallback((value) => {
            dirtyRef.current = Boolean(value)
          }, [])

          const windowsTitlebar = typeof document !== 'undefined'
            && document.documentElement.hasAttribute('data-windows-titlebar')

          const height = window.innerHeight || 800
          const workMaximum = Math.max(WORK_MIN, Math.round(height * WORK_MAX_RATIO))
          const work = clamp(workHeight, WORK_MIN, workMaximum)
          const leftWidth = treeHidden ? 0 : left

          const conversation = renderSlot('main', {}, { entryKey: panelId ?? 'conversation' })
          const overlays = renderSlot('shell.overlay', {})
          const bottomSeat = renderSlot('shell.bottom', {})
          const rail = h('div', { className: 'idea-rail' },
            h('button', {
              className: 'idea-btn',
              title: COPY.expandTree,
              onClick: () => setTreeHidden(false),
            }, '›'),
          )

          const treePane = h('div', {
            className: 'idea-left',
            style: { width: leftWidth },
          },
            h('div', { className: 'idea-bar idea-explorer-bar' },
              h('div', { className: 'idea-explorer-tabs', role: 'tablist', 'aria-label': COPY.files },
                h('button', {
                  type: 'button',
                  role: 'tab',
                  className: 'idea-explorer-tab',
                  'data-active': view === 'files' ? '' : undefined,
                  'aria-selected': view === 'files' ? 'true' : 'false',
                  onClick: () => changeView('files'),
                }, COPY.files),
                h('button', {
                  type: 'button',
                  role: 'tab',
                  className: 'idea-explorer-tab',
                  'data-active': view === 'git' ? '' : undefined,
                  'aria-selected': view === 'git' ? 'true' : 'false',
                  onClick: () => changeView('git'),
                }, COPY.git),
                h('button', {
                  type: 'button',
                  role: 'tab',
                  className: 'idea-explorer-tab',
                  'data-active': view === 'history' ? '' : undefined,
                  'aria-selected': view === 'history' ? 'true' : 'false',
                  onClick: () => changeView('history'),
                  title: COPY.gitHistoryHint,
                }, COPY.gitHistory),
              ),
              h('span', { className: 'idea-spacer' }),
              h('button', {
                className: 'idea-btn idea-iconbtn',
                title: view === 'git'
                  ? COPY.git + ' — ' + COPY.refresh
                  : view === 'history'
                    ? COPY.gitHistory + ' — ' + COPY.refresh
                    : COPY.refresh,
                onClick: () => {
                  if (view === 'git') setGitNonce((value) => value + 1)
                  else if (view === 'history') setHistoryNonce((value) => value + 1)
                  else tree.refreshVisible(sessionId, cwd)
                },
              }, h(Icon, { name: 'refresh' })),
              h('button', {
                className: 'idea-btn idea-iconbtn',
                title: COPY.collapseTree,
                onClick: () => setTreeHidden(true),
              }, h(Icon, { name: 'chevron' })),
            ),
            view === 'git'
              ? h(GitStatusPanel, {
                cwd,
                refreshToken: gitNonce,
                onOpen: (next) => openFile(next, { diff: true, pin: true, keepView: true }),
                onRollback: rollbackGit,
              })
              : view === 'history'
                ? h(GitHistoryPanel, {
                  cwd,
                  refreshToken: historyNonce,
                  onOpenCommit: openCommitFile,
                })
                : !sessionId
                ? h('div', { className: 'idea-note' }, COPY.noWorkspace)
                : !cwd
                  ? h('div', { className: 'idea-note' }, COPY.noWorkspace)
                  : h('div', { className: 'idea-tree', role: 'tree' },
                    h(TreeList, {
                      key: 'tree:' + cwd,
                      store: tree,
                      sessionId,
                      cwd,
                      path: ROOT,
                      depth: 0,
                      selected: treeSelected,
                      revealNonce,
                      onOpen: openFile,
                      onNodeMenu: openNodeMenu,
                      onCopyRelativePath: copyRelativePath,
                    }),
                  ),
          )

          const fontStyle = {
            '--idea-font-size': 'calc(var(--dsh-content-font-size, 14px) + ' + fontOffset + 'px)',
          }

          const rightbar = info?.rightbar?.shown
            ? h('aside', {
              className: 'idea-rightbar-cover',
              style: { width: info.rightbar.width || 420 },
            }, renderSlot('rightbar', {
              width: info.rightbar.width || 420,
              viewportWidth: window.innerWidth,
              canShow: true,
            }))
            : null

          const previewPane = h('div', {
            className: 'idea-center',
            style: previewHidden ? { ...fontStyle, display: 'none' } : fontStyle,
          },
            h(FileTabs, {
              tabs,
              activeId: selected,
              cwd: activeRoot,
              onActivate: activateTab,
              onClose: closeTab,
              onMove: moveTab,
              onNodeMenu: openNodeMenu,
            }),
            selected && activeSessionId && activeRoot
              ? h(FileWorkspace, {
                key: activeSessionId + ':' + selected + ':' + (commitView && commitView.path === selected ? commitView.rev : '') + ':' + fileReloadNonce,
                remote,
                sessionId: activeSessionId,
                cwd: activeRoot,
                path: selected,
                commit: commitView && commitView.path === selected ? commitView : null,
                treeHidden,
                onExpandTree: () => setTreeHidden(false),
                onClose: closeFile,
                onOpenFile: openLinkedFile,
                onDirtyChange: markDirty,
                mdMode,
                onMdModeChange: changeMdMode,
                codeMode,
                onCodeModeChange: changeCodeMode,
                wrap,
                onWrapChange: changeWrap,
                fontOffset,
                onFontOffsetChange: changeFontOffset,
                diffHint: diffTarget && diffTarget.path === selected ? diffTarget.nonce : 0,
                rightHidden,
                onToggleRight: toggleRight,
                onTogglePreview: togglePreview,
                previewHidden,
                onReveal: revealSelected,
                onSaved: () => {
                  setGitNonce((value) => value + 1)
                  setHistoryNonce((value) => value + 1)
                },
              })
              : h(EmptyPane, {
                treeHidden,
                onExpandTree: () => setTreeHidden(false),
                rightHidden,
                onToggleRight: toggleRight,
                onTogglePreview: togglePreview,
                previewHidden,
              }),
            rightbar,
          )

          const renderNav = () => {
            try {
              return renderSlot('sidebar', { collapsed: false, width: rightWidth, drawer: true })
            } catch (cause) {
              console.error('[idea-shell] sidebar slot failed', cause)
              return h('div', { className: 'idea-note' }, '侧边栏加载失败: ' + String(cause && cause.message ? cause.message : cause))
            }
          }

          const workspace = workHidden
            ? null
            : h('section', { className: 'idea-work', style: { height: work } },
              h('div', { className: 'idea-nav-body' }, renderNav()),
            )

          const sessionPane = h('section', { className: 'idea-dock', id: 'idea-session-pane' },
            h('div', { className: 'idea-dock-main' },
              h('div', { className: 'idea-bar idea-dock-bar', 'aria-label': COPY.tabsAria },
                h('button', {
                  type: 'button',
                  className: 'idea-btn idea-work-toggle',
                  title: workHidden ? COPY.expandWork : COPY.collapseWork,
                  'aria-expanded': workHidden ? 'false' : 'true',
                  'data-open': workHidden ? undefined : '',
                  onClick: () => setWorkHidden(!workHidden),
                },
                h('span', { className: 'idea-work-toggle-icon' }, h(Icon, { name: 'chevron' })),
                h('span', null, COPY.workspace)),
                h(SessionTabs, {
                  useSessions: sessionsHook,
                  useSessionStatus: props.useSessionStatus,
                  activeId: sessionId,
                  onSwitch: switchSession,
                  onRemoved: hideSessionTab,
                }),
                sessionId ? h(TaskDock, { key: 'taskdock:' + sessionId, sessionId }) : null,
                h('button', {
                  type: 'button',
                  className: 'idea-btn idea-iconbtn',
                  title: COPY.newSession,
                  'aria-label': COPY.newSession,
                  onClick: createSession,
                }, h(Icon, { name: 'plus' })),
                // A global panel opened from the "…" menu takes over the
                // session area; this chip is the way back to the conversation.
                panelId !== null
                  ? h('button', {
                    className: 'idea-btn',
                    title: COPY.backToChat,
                    onClick: () => { try { layout.selectPanel(null) } catch (cause) { console.error('[idea-shell] back to chat failed', cause) } },
                  }, '✕ ' + COPY.backToChat)
                  : null,
                h('span', { className: 'idea-spacer' }),
                h(NavMore, { compact: true }),
                h('button', {
                  type: 'button',
                  className: 'idea-btn idea-iconbtn',
                  title: previewHidden ? COPY.restorePreview : COPY.expandPreview,
                  'aria-label': previewHidden ? COPY.restorePreview : COPY.expandPreview,
                  'aria-expanded': previewHidden ? 'true' : 'false',
                  'aria-controls': 'idea-session-pane',
                  'data-preview-toggle': 'dock',
                  'data-active': previewHidden ? '' : undefined,
                  ref: dockPreviewToggleRef,
                  onClick: togglePreview,
                }, h(Icon, { name: 'expandChat' })),
                h('button', {
                  type: 'button',
                  className: 'idea-btn idea-iconbtn',
                  title: COPY.collapseRight,
                  'aria-label': COPY.collapseRight,
                  'aria-expanded': 'true',
                  'data-right-toggle': 'dock',
                  onClick: toggleRight,
                }, h(Icon, { name: 'panelRight' })),
              ),
              h('div', { className: 'idea-dock-conversation' }, conversation),
              running
                ? h('div', {
                  className: 'idea-run-status',
                  title: COPY.tabRunning,
                },
                h('span', { className: 'idea-run-dot', 'aria-hidden': 'true' }),
                h('span', null, COPY.runStatus + (runSeconds > 0 ? ' · ' + runSeconds + ' 秒' : '')))
                : null,
            ),
          )

          const rightPane = h('aside', {
            className: 'idea-right',
            'data-expanded': previewHidden ? '' : undefined,
            style: rightHidden
              ? { width: RIGHT_RAIL }
              : previewHidden
                ? { width: 'auto', flex: '1 1 auto' }
                : { width: rightWidth },
          },
            rightHidden
              ? h('div', { className: 'idea-rightrail' },
                h('button', {
                  type: 'button',
                  className: 'idea-btn idea-iconbtn',
                  title: COPY.expandRight + (running ? ' · ' + COPY.tabRunning : ''),
                  'aria-label': COPY.expandRight,
                  'aria-expanded': 'false',
                  'data-right-toggle': 'rail',
                  onClick: toggleRight,
                }, h(Icon, { name: 'panelRight' })),
                running ? h('span', { className: 'idea-rightrail-dot', 'aria-hidden': 'true' }) : null,
              )
              : null,
            h('div', {
              className: 'idea-right-body',
              style: rightHidden ? { display: 'none' } : undefined,
            },
              workspace,
              workHidden ? null : h(SplitterH, {
                onPointerDown: workHandle,
                onReset: () => setWorkHeight(Math.round((window.innerHeight || 800) * WORK_RATIO)),
                title: COPY.resizeWork,
              }),
              sessionPane,
            ),
          )

          return h('div', { id: 'idea-shell-root' },
            windowsTitlebar ? h('div', { className: 'idea-titlebar', style: { height: 34 } }) : null,
            h('div', { className: 'idea-top' },
              treeHidden ? rail : treePane,
              treeHidden ? null : h(Splitter, {
                onPointerDown: leftHandle,
                onReset: () => setLeft(LEFT_DEFAULT),
                title: COPY.resizeTree,
              }),
              previewPane,
              rightHidden || previewHidden ? null : h(Splitter, {
                onPointerDown: rightHandle,
                onReset: () => setRightWidth(RIGHT_DEFAULT),
                title: COPY.resizeRight,
              }),
              rightPane,
            ),
            bottomSeat ? h('div', { className: 'idea-bottom-seat' }, bottomSeat) : null,
            nodeMenu
              ? h('div', {
                className: 'idea-node-menu',
                'data-idea-node-menu': '',
                role: 'menu',
                style: { left: nodeMenu.left, top: nodeMenu.top },
              },
              nodeMenu.relative ? h('button', {
                className: 'idea-node-menu-row',
                type: 'button',
                role: 'menuitem',
                onClick: copyRelativeNodePath,
              }, COPY.copyRelativePath) : null,
              h('button', {
                className: 'idea-node-menu-row',
                type: 'button',
                role: 'menuitem',
                onClick: revealNodePath,
              }, COPY.revealFile),
              h('button', {
                className: 'idea-node-menu-row',
                type: 'button',
                role: 'menuitem',
                onClick: copyNodePath,
              }, COPY.copyPath),
              nodeMenu.relative ? h('button', {
                className: 'idea-node-menu-row idea-node-menu-danger',
                type: 'button',
                role: 'menuitem',
                onClick: deleteNodePath,
              }, COPY.deleteFile) : null)
              : null,
            notice
              ? h('div', { className: 'idea-copy-toast', role: 'status' }, notice)
              : null,
            h('div', { className: 'idea-overlay' }, overlays),
          )
        }

        ctx.effect(() => ctx.slots.register({
          name: 'root',
          children: {
            sidebar: { kind: 'single', scope: 'root' },
            main: { kind: 'keyed', scope: 'root' },
            rightbar: { kind: 'single', scope: 'root' },
            'shell.bottom': { kind: 'single', scope: 'root' },
            'shell.overlay': { kind: 'list', scope: 'root' },
            'shell.leading': { kind: 'single', scope: 'root' },
          },
        }, IdeaShell), 'idea-shell: root frame')
      },
    }
  },
})
