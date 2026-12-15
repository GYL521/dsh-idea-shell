# dsh-idea-shell

给 DeepSeek Harness Web UI 用的 **IDEA 风格三栏工作台**：左侧工作区文件树，中间是可查看/可编辑的文件区，右侧是工作区浏览器和会话栏。

> An IDEA-style three-pane shell for the DeepSeek Harness web UI: workspace tree on the left, an editable file/Markdown editor in the center, and the workspace browser plus conversation in a right column.

## 功能

- **速度优先**：Host 侧自动将每个 Agent 的推理强度锁定为 `low`，保留现有 provider/model；手动选择 `off`/`high`/`max` 会被纠正，模型不支持 `low` 时跳过并告警。该策略由插件代码提供，随插件加载生效，无需修改 profile 默认值或全局 `AGENTS.md`。
- **中间文件区**：语法高亮只读视图 + 纯文本编辑；行号、Tab/Shift-Tab 缩进、列表回车续行、`Ctrl+S` 保存。
- **对话文件卡片**：对话里的文件引用、已交付文件卡片和已编辑文件卡片，点「在侧边栏预览」都在中间文件区打开对应文件；已编辑文件卡片通过当前会话的变更摘要解析路径，图片/二进制或摘要不可用时保留 DSH 原生预览。
- **资源管理器自动定位**：中间文件区当前文件变化、重新打开或点击刷新时，自动展开父目录、滚动并高亮；刷新会同时重新加载文件内容。工作区内的绝对路径同样能定位。资源管理器收起时保持收起，重新展开后再定位；手动折叠的目录在当前文件未变化时保持折叠。打开文件时若左侧处于「版本控制 / Git 历史」，会自动切回「文件」。文件树、版本控制和 Git 历史随当前会话的工作目录切换；同一工作目录的多个会话共享目录缓存和展开状态，不同工作目录互不串用；当前会话工作区以外的文件不定位。
- **Markdown**：预览 / 编辑 / 分栏三种模式；标题、表格、任务列表、引用、围栏代码、相对链接、图片语法等自包含渲染，不依赖外部 Markdown 库。
- **字号跟随对话**：文件区文字使用 `--dsh-content-font-size`，和聊天正文一致；可再整体微调。
- **右侧工作区**：复用 DSH 原生工作区浏览器，默认展开，可收起，也可拖拽调整高度。
- **会话栏**：右侧会话标签列出所有已打开会话，按最近活跃时间倒序排列；点击旧会话只高亮，不改变顺序，当前标签会自动滚入可见范围。标签条末尾提供「+」新建会话。文件预览顶栏和标签条末尾都能隐藏整个右侧栏，隐藏后可在文件预览顶栏或右缘窄条一键展开，状态会记住。
- **扩充会话空间**：文件预览顶栏和会话标签栏新增一键开关；开启后收起中间的文件预览/编辑区，让右侧工作区与会话区向左扩展占满空出的宽度，再点一次恢复原三栏布局。预览区保持挂载，未保存的编辑、打开的文件与宽度不会丢失，状态随布局一起保存。
- **版本控制页**：资源管理器内的 Git 状态（分支、ahead/behind、暂存/更改/未跟踪/冲突），12 秒轮询刷新。
- **复制绝对路径**：在资源管理器的文件或目录上右键，选择「复制绝对路径」，直接得到系统绝对路径。
- **打开所在目录**：在预览区的文件标签上右键，选择「文件资源管理器打开」，直接打开该文件所在的 Windows 目录。
- **Git 历史页**：提交列表、提交说明/作者/时间、变更文件与增删行数；点文件可在中间区查看该提交相对父提交的只读差异。
- **编辑器内查找**：文件区 `Ctrl+F` 打开查找条，支持上一个/下一个、区分大小写与 `Esc` 关闭；预览/只读模式下匹配文本会直接高亮。
- **护眼滤镜**：输入框下方的「护眼」按钮，状态保存在本地。
- **保存**：通过插件自带的 Host 路由写回当前工作区文件，不会写到工作区之外。

## 兼容性（重要）

- 支持 DSH `^0.2.2-rc.5` 与 `^0.3.0-rc.2`。
- 本插件占用 `root` 槽位，**会替换默认布局**，因此安装包自带的补丁会禁用内置的 `ui-layout`。不要同时启用其它占用 `root`/整壳替换的布局插件。
- 本包**不再捆绑** `dshmarket`、`dsh-better-sidebar` 和 `billion-context`。这些包的依赖与补丁会随 DSH 大版本变化（例如旧版 `dshmarket@1.85.1` 不支持 DSH 0.3.0），因此改为由用户按当前 DSH 版本单独安装。只安装本插件也能独立工作。
- 只改侧边栏的插件（如 `dsh-better-sidebar`）可以与本插件同时使用，但请安装与当前 DSH 兼容的版本；任何其它占用 `root` 的整壳布局插件都不要同时启用。
- 文本文件上限约 200 万字符 / 60 页；图片、PDF、Office 文件仍交给 DSH 自带预览，但改为覆盖在中间文件区，不再占用单独的第四栏。

## 速度优先策略（默认启用）

从 `0.1.15` 开始，本插件不只提供界面，还在 Host 侧执行速度优先标准：

- 监听 `agent/created`（`startup` / `resume` / `clear` / `compact`），在 DSH 放行首次请求前写入显式 `reasoningEffort: low`。
- 监听会话的 `model/selection`；手动切到 `off`、`high` 或 `max` 后，在当前事件提交完成后把选择改回 `low`。
- 只改 `reasoningEffort`，不改变会话当前的 `provider` 和 `model`，也不保存全局默认模型。
- 模型路由不支持 `low` 时保持原状，并在 Host 日志中告警；不会用 `off` 代替。
- 插件加载时处理当时已活跃的 Agent；休眠会话不主动唤醒，下次恢复时处理。
- 策略随插件包分发，不依赖本机 profile 的 `agent-default-model` 或 `~/.dsh/AGENTS.md`。其它设备安装或更新到包含该策略的版本并重启/重载 DSH 后自动生效；只对启用了本插件的 profile 生效。

旧版本没有 Host 策略，仅升级界面文件不会获得该行为。

## 安装

> 全新 CLI profile 还需要 `@deepseek-ai/dsh-web-app` 才有 Web UI；DSH Desktop 的 profile 已自带，无需额外安装。

已有 web 应用的 profile（Desktop 默认就是这样）中执行：

```sh
dsh plugin --profile <你的 profile> add https://github.com/GYL521/dsh-idea-shell
```

### DSH Desktop

1. 打开 **插件 → 添加插件**。
2. 填入 `https://github.com/GYL521/dsh-idea-shell`（如果已发布到 npm，也可以填 `dsh-idea-shell`）。
3. 按提示重启/刷新 DeepSeek Harness。

桌面端 profile 由 Electron 应用独占管理，请用应用内的插件页安装，不要直接改 `profiles/desktop`。

### 可选配套插件

需要插件市场、更强侧边栏或 `billion-context` 压缩策略时，请另行安装与当前 DSH 兼容的版本。例如在 DSH 0.3.0-rc.2 上可以使用 `dshmarket@1.88.2`、`dsh-better-sidebar@0.35.1`、`billion-context@0.1.219`；具体以各包声明的 DSH 兼容范围为准。它们由各自的 bundle 补丁启用，本插件不再挂载或配置它们。

## 使用

- 左侧树选择文件；`.md` 文件默认进入预览，可切到编辑/分栏。
- `Ctrl+S` 保存，未保存时关闭/切换文件会提示。
- 对话里点文件引用或文件卡片，预览会直接打开到中间文件区。
- 文件预览顶栏的刷新按钮会重新读取文件，并再次把资源管理器定位到该文件。
- 右侧顶部是原生工作区浏览器（可折叠、可拖拽高度），下方会话标签切换所有已打开会话；资源管理器的「版本控制」页签查看 Git 状态，「Git 历史」页签浏览提交并打开提交差异。

## 权限与安全

- Host 侧注册 `/idea-shell/api/*` 路由，并监听 `agent/created` 与 `session/event` 以执行速度优先策略。路由读取/写入限制在当前会话工作区内，写请求要求同源；Git 页只执行 `git status`、`git log`、`git show` 等只读命令，不做 checkout/reset/commit/push。
- 速度优先策略只修改当前会话的 `reasoningEffort`，不切换 provider/model，不写入用户级的模型默认值或 `AGENTS.md`。
- 没有外部网络请求，没有构建脚本，没有原生依赖。

## 开发

纯 JavaScript，无编译步骤：

- `index.js`：Host 半部分（写文件、Git 状态路由）。
- `speed-policy.js`：Host 侧速度优先策略（锁定 `low`、生命周期监听、模型能力校验）。
- `client.js`：Web 客户端（布局、文件树、编辑器、Markdown、Git 页、护眼）。
- `cordis.patch.yml`：禁用 `ui-layout` 并插入本插件。

## License

MIT
