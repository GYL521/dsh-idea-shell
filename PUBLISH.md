# Publishing dsh-idea-shell

The package in this folder is ready to publish. It is a snapshot of the local
`@local/idea-shell` plugin with the package id renamed and the `ui-layout`
disable included in its own bundle patch.

## 1. Create the GitHub repository

Create a **public** repository named `dsh-idea-shell` under `GYL521`
(no README, no .gitignore — this folder already has both):

- https://github.com/new?owner=GYL521&name=dsh-idea-shell

Then add the repository topic `dsh-plugin` (repo page → About → gear → Topics).

Push this folder:

```powershell
cd publish\dsh-idea-shell
git remote add origin https://github.com/GYL521/dsh-idea-shell.git
git push -u origin main
git push origin v0.1.1
```

The catalog requires the repository to be at least **1 day old**, so submit the
listing PR the next day even if everything else is finished today.

## 2. Publish to npm (optional, recommended)

Publishing to npm gives the market a download count and avoids build approval.
The npm package's `repository` field already points at the repo above.

```powershell
npm login
npm publish
```

Verify the artifact before submitting the listing:

```powershell
npm view dsh-idea-shell dist-tags.latest dist.tarball
```

`dist-tags.latest` must be `0.1.1` and the tarball URL must download. A brand-new
package name can briefly serve a `0.0.0-stage` placeholder; re-publish the same
version or wait for the registry to settle.

## 3. Optional: GitHub release tarball

If you prefer GitHub-only installs, create release `v0.1.1` and attach
`dsh-idea-shell-0.1.1.tgz`. The listing can then use:

```yaml
tarball: https://github.com/GYL521/dsh-idea-shell/releases/download/v0.1.1/dsh-idea-shell-0.1.1.tgz
```

Keep the asset name version-free if you use `releases/latest/download/...`.

## 4. Submit the catalog entry

Fork https://github.com/awesome-dsh-plugin/awesome-dsh-plugin, add
`data/plugins/GYL521__dsh-idea-shell.yml` with the content in
`../awesome-entry.yml`, and open a PR. Do not edit the generated READMEs.

The entry:

```yaml
url: https://github.com/GYL521/dsh-idea-shell
name: GYL521/dsh-idea-shell
category: ui
description:
  en: An IDE-style shell with a file tree, editable file preview, Markdown rendering, Git status, and session tabs.
  zh: 类 IDEA 的三栏工作台，提供文件树、可编辑文件预览、Markdown 渲染、Git 状态与会话标签。
```

CI checks the filename slug, `url` shape, `category`, and `description.en`.
The PR needs the repo to declare `dsh.bundle` (it does), to be at least one day
old, and to carry the `dsh-plugin` topic.

## Notes

- This folder is a copy. After changing the live plugin, re-sync `client.js`,
  `index.js`, `speed-policy.js`, `cordis.patch.yml`, `package.json`, `README.md`,
  `locale/`, and the icon before the next publish.
- The plugin disables `ui-layout` and replaces the shell. Say so in the PR body
  and README so reviewers understand it is a full-shell plugin.
- npm publishing is not required for listing; the catalog can install directly
  from the GitHub repository.
