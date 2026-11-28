# <img src="design/sizhi-logo-10e-with-slogan.svg" width="420" alt="思枝。和 AI 一起，让思想开枝散叶。">

思枝是一款面向 macOS、Windows 和 Linux 的开源思维导图应用。导图以 `.smm` 文件保存在所选位置，可以离线编辑。连接同一台电脑上的 Codex 后，可以请它修改画布，由你检查并保存。

各平台都提供本机浏览器入口。Apple Silicon Mac 还提供桌面版，支持 Markdown 导入、历史版本，以及 PNG、PDF、交互式 HTML 和 Markdown 导出。项目目前处于本机验证阶段。

## 从源码运行

准备 Git、`tar`、默认浏览器和带 npm 的 Node.js。支持 Node.js 22.22.2 或更新的 22.x、24.15.0 或更新的 24.x，以及 26 或更新版本。首次准备依赖需要联网。

```sh
git clone https://github.com/dujiajucode/local-mindmap.git
cd local-mindmap
npm ci
npm run setup
npm run web
```

| 平台 | 启动方式 |
| --- | --- |
| macOS | `npm run web`，Apple Silicon Mac 还可运行 `npm run desktop`。 |
| Windows | `npm run web`，也可[关联 `.smm` 文件](#浏览器入口)后从资源管理器打开。 |
| Linux | `npm run web`。 |

Windows 和 Linux 的浏览器入口尚待实机验证。浏览器默认打开示例目录。可以先复制 [项目计划.smm](examples/项目计划.smm)，再运行 `npm run open -- "<副本路径>"` 练习。

## macOS 桌面应用

桌面开发和打包需要 Apple Silicon Mac（macOS 13.5 或更新版本）、Xcode 命令行工具和含 Node-API 头文件的 arm64 Node.js。按[构建与验证](#构建与验证)生成 `build/desktop/思枝-darwin-arm64/思枝.app`。先退出正在运行的旧应用，再在访达中双击生成的 `思枝.app`，即可本机验收。

1. 如需安装，将 `思枝.app` 拖进访达的「应用程序」，再双击打开。由「本机思维导图」升级时，思枝会继续使用原来的最近文件、偏好设置和历史版本。
2. 从首页选择「新建导图」「打开导图」「从模板新建」或「导入 Markdown」。最近文件最多记录 20 份最近成功打开或保存的导图，显示文件位置和最近修改时间，可按文件名或路径搜索。每个文件的菜单提供文件大小、「在访达中显示」和「从最近文件移除」。可通过「管理最近文件 → 清除最近记录」清空列表。每份打开的导图使用自己的窗口，再次打开同一文件会切到已有窗口。
3. 如需在访达中双击打开 `.smm`，选中一份 `.smm` 文件并按 `⌘I` 打开「显示简介」。在「打开方式」里选 `/Applications/思枝.app`，再点「全部更改」。只需打开一次时，可用访达的「打开方式」菜单。[Apple 的文件关联说明](https://support.apple.com/zh-sg/guide/mac-help/mh35597/27/mac/27)

思枝可继续打开已有 `.smm`。含本机附件的导图如需在旧「本机思维导图」中打开，请先创建副本。该旧版重存会清除本机附件路径。

应用菜单、首页和编辑器的「文件操作」都可打开「关于思枝」，查看版本、构建日期、版权和开源许可证。

从浏览器版迁移时，先在原标签页保存或下载副本，再关闭标签页并退出旧的本机服务。如果桌面版仍提示旧服务在运行，可用 `lsof -nP -iTCP:43176 -sTCP:LISTEN` 查找进程。将 `PID` 替换为查到的进程号，先用 `ps -p PID -o command=` 确认该进程指向本项目的 `server.mjs`，再用 `kill -TERM PID` 退出并启动桌面版。若用过自定义端口，请替换 `43176`。

## 编辑与保存

下文以 macOS 桌面应用为例。

- 新建空白导图后，中心主题自动进入标题编辑。也可双击任意节点编辑标题。在画布内选中节点后，按 `Tab` 添加子节点，按 `Enter` 添加同级节点。可拖动节点更改分支层级、折叠或展开分支，以及缩放画布。`⌘Z` 撤销，`⌘⇧Z` 重做。
- `⌘F` 打开大纲中的查找，结果会显示匹配节点所属的分支。点「替换」可修改匹配的标题，双击大纲行也可编辑标题。顶部「属性」面板包含「节点样式」「布局与主题」和「节点备注」。底部工具栏提供「适应画布」、小地图、只读、专注和全屏演示。更多按键见「文件操作 → 键盘快捷键」。
- `⌘S` 保存，`⌘⇧S` 另存为。新导图首次保存时，保存面板默认采用中心节点标题作为文件名，你可以修改名称和位置。关闭有未保存修改的窗口时可选择保存、放弃修改或取消。原文件被其他程序改写时，可另存为新文件。若本机服务断开，可使用「文件 → 保存副本」保留当前画布。
- `.smm` 支持裸节点树和完整 JSON。裸树编辑节点后按裸树保存。改变布局或主题后可确认转换为完整格式，转换前会保留历史版本。
- 首页的「导入 Markdown」将 `.md` 或 `.markdown` 转成一份未命名导图，保留原文件。按 `⌘S` 即可保存为 `.smm`。已保存的导图可通过「文件操作 → 导入并替换」载入 `.smm` 或 Markdown。确认后，应用先备份当前画布，再将选定文件载入当前窗口。点「保存」才会写入当前文件。
- 在已保存导图的「文件操作 → 历史版本」中，点「创建版本」保存当前画布。导入替换和旧格式转换也会生成备份。「打开副本」在新窗口展示完整版本。「恢复…」会先备份当前画布及未保存的修改，再把选中的版本载入当前窗口。检查后手动保存即可写回文件。历史按文件的保存路径索引。在访达改名或移动导图后，将文件放回原路径再打开，即可查看原有记录。
- 首页的「偏好设置 → 通用」可将界面外观切换为浅色、深色或跟随系统。「文件与备份」中的自动保存默认关闭，开启后，已有保存路径的完整 `.smm` 会在停止编辑片刻后保存。导入替换、恢复版本和 Codex 待确认的修改需手动保存。「通用」和「文件与备份」可各自恢复默认，点击「保存设置」时生效。「编辑」提供常用快捷键，「集成」可打开 Codex 连接配置。

### 备注、图片与附件

- 选中节点后，在「属性 → 节点备注」中输入 Markdown。通过「插入 → 备注表格…」可在备注开头插入表格，或重新编辑开头已有的简单表格。表格支持一行表头、最多 6 行数据和 5 列。点「应用表格」写入节点备注，其余备注正文会保留。保存导图后，备注随 `.smm` 文件保存。
- 「插入」还可添加超链接、嵌入本机图片，或在富文本导图的节点中插入公式。可从首页选择「从模板新建 → 含公式的空白导图」。嵌入的图片随 `.smm` 文件保存。
- 「插入 → 节点附件…」可添加 HTTP(S) 网页链接，或通过系统面板选择本机文件或文件夹。本机附件以路径引用独立的文件或文件夹。对已保存的导图，可在选取本机附件后勾选「使用相对于导图的路径」，以 `.smm` 所在目录为起点记录附件的位置。应用另存到其他目录时会将相对引用转换成绝对路径，仍指向原附件。通过访达手动移动导图和附件时，需要保持原有相对目录结构。点击节点上的回形针时，系统会显示本机附件的实际打开路径，确认后再打开。

## 导出

从标题栏选择「导出」。PNG 和 PDF 预览反映当前展开的分支。PDF 有「整图一页」和「A4 横向分页」两种版式。选择 A4 分页时，最多可导出 24 页，源图上限为 2400 万像素。PDF 以页面图像输出，节点文字和链接都会栅格化。

选择「交互式 HTML」可保存单个网页文件。用浏览器离线打开后，点击分支标题即可展开或折叠。文件包含全部分支，并保留导出时的折叠状态。网页以层级树展示节点标题和备注文本，保留嵌入位图和网页链接。远程图片与本机附件路径不会写入网页。

选择「导图文件」可另存可编辑的 `.smm` 副本。「更多格式」中的 Markdown 预览显示大纲开头，导出会按节点标题和层级写入完整大纲。预览确认后可通过系统面板选文件名和位置。写入成功后点击「在访达中显示」即可找到成品。

导图上限为 32 MiB、1 万个节点或 128 层，单张嵌入图片上限为 8 MiB 的编码文本。打开和保存时会检查格式。节点富文本保留常用格式和公式。

首次保存、另存为或导出到新文件时，目标存储位置需支持硬链接，例如 Mac 内置的 APFS 磁盘。覆盖保存以新文件替换原路径并保留普通权限位。自定义 ACL 和扩展属性需要另行保留。

## 连接 Codex

以下步骤使用[构建好的思枝应用包](#构建与验证)。打开 `思枝.app` 后，首页可以生成当前应用对应的连接配置。

1. 从桌面首页点击「连接 Codex」。选择「复制注册命令」并在本机终端执行，或选择「复制 TOML 配置」并将其加入本机 Codex 的 `~/.codex/config.toml`。要限于某个可信项目，可加入该项目的 `.codex/config.toml`。也可在 Codex 的「设置 → MCP 服务器」中添加同样的 STDIO 命令和参数，保存后按提示重启。[Codex 的 MCP 配置说明](https://learn.chatgpt.com/docs/extend/mcp?surface=desktop)
2. 启动桌面版，打开想编辑的导图，在同一台 Mac 上新开本机 Codex 聊天。终端中可用 `codex mcp get local_mindmap_desktop` 检查注册。此条目使用应用包内的 Node.js 和 MCP 脚本。移动应用后请用新位置重新生成配置。
3. 可用 `examples/项目计划.smm` 练习。应用包里的样例位于 `Contents/Resources/local-mindmap/examples/`，先将样例复制到工作目录，再打开副本并在 Codex 中输入下面这一段。

   > 用 `local_mindmap_desktop` 找到已打开的《项目计划.smm》。确认目标路径是「项目计划 → 里程碑 → 发布准备」，用 `add_child` 添加「检查安装包」。我会在画布上检查并保存。

`list_open_documents` 只列出当前桌面会话里已打开的导图。`read_document` 和 `find_nodes` 返回节点 ID、分支路径和修订号，`add_child` 添加一个子节点，`apply_node_operations` 可批量添加、改名、移动和删除。一批操作可一次撤销。标题栏显示「Codex 的修改待确认」时，请在画布上检查结果，再用 `⌘S` 写入文件。若节点正在编辑或修订号已变化，先完成当前操作，再让 Codex 重新读取。

## 构建与验证

完成[从源码运行](#从源码运行)中的依赖安装和画布资源准备后，可在各平台运行 `npm test`。在 Apple Silicon Mac 上，还可运行以下命令构建桌面应用。打包需要联网。

```sh
npm run package:mac
```

打包使用 Electron 45.5.0 和 Electron Forge 8.0.1，并校验随包 Node.js 24.22.3 归档的 SHA-256。应用包内含 SimpleMindMap 画布、Node.js 和 MCP。输出位于 `build/desktop/思枝-darwin-arm64/思枝.app`，采用 ad-hoc 签名，供本机验收。若要在 Mac App Store 外分发，需另行准备 Developer ID 签名和 Apple 公证。[Apple 的分发说明](https://developer.apple.com/documentation/xcode/packaging-mac-software-for-distribution)

```sh
codesign --verify --deep --strict --verbose=2 \
  "build/desktop/思枝-darwin-arm64/思枝.app"
```

`npm run setup` 下载固定提交 `5ee941d` 并校验 SHA-256，也可通过 `npm run setup -- "<归档路径.tar.gz>"` 使用同一归档。[SimpleMindMap 源码](https://github.com/wanglin2/mind-map/tree/5ee941de4aa135057383af47f08b4e1b7e172c26)

画布集成可参考 SimpleMindMap 文档中的节点树结构、布局与视图选项，以及异步渲染事件 `node_tree_render_end`。[基本使用](https://wanglin2.github.io/mind-map-docs/course/course1.html) · [构造选项](https://wanglin2.github.io/mind-map-docs/api/constructor/constructor-options.html)

## 浏览器入口

在 macOS、Windows 和 Linux 上，运行 `npm run web -- --root "<导图目录>"` 可在默认浏览器中打开自己的目录，运行 `npm run open -- "<文件路径.smm>"` 可直接打开一份导图。编辑器由本机服务提供，导图保存在本机。一次性链接会在当前标签页建立授权，刷新可继续编辑。另开独立标签页时，请通过原命令打开。

在 Windows 上，可以从项目目录运行以下 PowerShell 命令注册浏览器启动器，再在资源管理器的「打开方式」里选择「思枝」。

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install-windows.ps1
```

在 macOS 上，`npm run install:mac` 会生成 `build/思枝 浏览器启动器.app`。

浏览器模式沿用项目的 [`local_mindmap` 配置](.codex/config.toml)。如需从其他本机工作区使用浏览器入口，可运行 `codex mcp add local_mindmap -- node "<项目绝对路径>/mcp.mjs"`。同一用户的默认连接位置一次由一个思维导图服务使用。切换前请先在当前应用保存并退出服务。

## 开源许可

思枝项目使用 [MIT 许可证](LICENSE)，由 [@dujiajucode](https://github.com/dujiajucode) 维护。复制或再分发时须保留版权声明和许可证正文。

思维导图编辑功能基于 SimpleMindMap。第三方组件适用各自的许可证。在桌面应用的「关于思枝 → 第三方开源许可」可离线查询 Electron、Chromium、Node.js、SimpleMindMap 及用到的 npm 运行依赖。SimpleMindMap 的 MIT 许可证位于 `vendor/LICENSE`，预构建编辑器的上游依赖声明位于 `licenses/`。
