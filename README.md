# Zotero LocalLink 本地文献关联助手

[![Zotero 中文社区 · 已收录](https://zotero-chinese.com/badges/listed.svg)](https://zotero-chinese.com/plugins/)
[![最新 GitHub Release](https://img.shields.io/github/v/release/wwwzj26/zotero-locallink?label=Release)](https://github.com/wwwzj26/zotero-locallink/releases/latest)
[![GitHub Release 累计下载量](https://img.shields.io/github/downloads/wwwzj26/zotero-locallink/total?label=%E7%B4%AF%E8%AE%A1%E4%B8%8B%E8%BD%BD)](https://github.com/wwwzj26/zotero-locallink/releases)
[![GitHub Stars](https://img.shields.io/github/stars/wwwzj26/zotero-locallink?label=Stars)](https://github.com/wwwzj26/zotero-locallink/stargazers)
[![兼容 Zotero 10.x](https://img.shields.io/badge/Zotero-10.x-bf2230)](#缓存离线与兼容性)
[![免费使用](https://img.shields.io/badge/%E4%BB%B7%E6%A0%BC-%E5%85%8D%E8%B4%B9-287a50)](#免费使用与隐私)

LocalLink 在 Zotero 本机解析 PDF 的参考文献，自动匹配已入库条目。你可以展开多级引文、查看「本文引用」和「引用本文」，也可以从 PDF 高亮直接跳到相关文献。

**[下载最新版 XPI](https://github.com/wwwzj26/zotero-locallink/releases/latest)** · [安装与使用](#安装使用和卸载) · [中文社区插件商店](https://zotero-chinese.com/plugins/)

## 核心功能

- **引文层级排列**　按引用方向展开多级文献，也可独立展开每条文献的 PDF、附件和笔记。
- **参考文献高亮跳转**　阅读器标出能在本地库中找到的参考文献，点击高亮即可打开对应 PDF 或定位 Zotero 条目。
- **本地自动关联**　使用 Zotero 随附的 PDF.js 解析 PDF，按 DOI、标题等信息匹配文献，随着文献导入或修改更新正向和反向引文关系。
- **Style 兼容**　层级视图在能对应 Zotero 原生行时复用其渲染，可显示 Style 的期刊标签、阅读状态等自定义列，也可随时切回普通列表。

## 界面截图

![深色主题：引文层级已选中，显示范围、共享引用和排序工具](docs/images/locallink-view-modes-dark.png)

![浅色主题：普通列表已选中，上方搜索框保持可见](docs/images/locallink-view-modes-light.png)

## 安装、使用和卸载

1. 在 Zotero 10 打开「工具 → 插件」。点击齿轮，选择「从文件安装插件」，选中从 [GitHub Releases](https://github.com/wwwzj26/zotero-locallink/releases/latest) 下载的 `Zotero-LocalLink-1.1.4.xpi`。可覆盖安装旧版，沿用插件 ID、PDF 解析缓存、层级设置和关联归属文件。
2. 在文献列表中选中一个带本机 PDF 的条目。右侧展开「库内引文关系」。第一次建立索引时，可在「设置 → LocalLink 本地文献关联」查看进度。
3. 也可以从文献或分类右键菜单扫描、重解析、查看匹配依据。表中点击标题定位条目，点击「打开 PDF」打开本机附件。阅读器中悬停显示文献信息，点击高亮打开 PDF。没有本机 PDF 时跳至条目。
4. 在插件管理器中禁用或移除 LocalLink。已同步的原生关联会保留。如需撤销，先从 LocalLink 右键菜单撤销选中文献中由 LocalLink 创建的关联，再卸载。卸载后如需回收解析缓存空间，可关闭 Zotero，再删除上述插件专用目录下的 `state.json`。

## 使用引文层级

1. 选择左侧分类，在中央文献区工具栏下方直接点「普通列表」或「引文层级」。选中的模式以底色和加粗文字标记。也可按 Tab 聚焦选项，再按 Enter 或空格切换。Zotero 重启后会恢复上次所选模式。
2. 点击左侧三角展开引用。点击标题旁的回形针，可在论文下方展开 PDF、其他附件和笔记。它们显示在下级引用之前，两个展开状态各自保存。单击行可查看右侧 Zotero 原生详情，双击附件或笔记可打开对应条目。待分析、需 OCR 和无 PDF 的状态显示在文献信息旁。
3. 默认按当前分类范围排布。选择「整个当前文献库」可显示同一书库中的其他分类及未分类条目。分类名显示在对应文献旁。快速搜索和标签仍由 Zotero 计算，层级视图额外保留上级路径。要搜索整个库，请先点左侧书库根节点。跨分类节点和纯路径节点可查看右侧详情。
4. 默认「去重显示」，每篇文献有一个完整入口，其他引用者下有带箭头的共享入口。「多分支显示」允许独立展开各分支，循环边会显示 ↻ 并在该处停止展开。
5. 用工具条控制展开深度、同级排序和定位。在文献右键菜单的「LocalLink 文献关联」中可固定核心文献、取消固定、查看引用本文的条目、展开下级链或重新分析。筛选路径或跨分类条目的右键菜单提供适用于当前条目的 LocalLink 操作。
6. 键盘用上下键在可见行间移动，左右键折叠和展开，Enter 打开 PDF，Shift+F10 打开所选行的菜单。
7. 拖动表头分隔线可调整列宽，双击可按当前渲染的内容适宽，拖动列名可换序。右键表头可打开 Zotero 的列菜单。列配置自动保存，需要同时看原标题和译文时，可保留标题列并开启 Translate for Zotero 的标题翻译列。
8. 列宽超过视口时，可用底部滚动条查看右侧列。顶部的「固定标题列」可在横向滚动时保留标题。窗口太窄时会暂时解除固定，给其他列留出查看空间。原生固定宽度列也能在层级视图调整，其宽度独立保存。

固定文献和切换模式是本机设置。分类各自保存展开、范围、排序和共享策略，文件位于 LocalLink 数据目录的 `hierarchy.json`。引用缩进基于 LocalLink 的有向索引，实际 Zotero 附件、笔记、分类和条目归属保持原状。

## 已实现功能

- 从明确的参考文献标题之后提取条目，在附录、资金声明等后续节标题处停止。处理常见编号或作者年份格式、双栏、跨行和跨页，保留 PDF 原生坐标。
- 优先按 DOI 精确匹配，其次匹配完整标题。相似标题还需作者和年份一致，排除自引、重复 DOI、同名或难以区分的候选。每个条目只与所在文献库的元数据匹配。
- 无批注的临时高亮、悬停信息、原文定位、打开或复用 PDF 标签页。绘制跟随阅读器的缩放、滚动、旋转和重绘。
- 同时维护正向和反向引用索引。在默认实时匹配模式下，新增、改动、移入回收站或删除条目后更新受影响的引用。未匹配的参考文献保持原样。
- 默认关闭原生关联同步。开启后，唯一 DOI 或与作者、年份一致的完整标题可触发同步。插件跳过已有关系，单独记录引用方向与关联归属。撤销时同步开关会关闭，重新启用后跳过已经撤销的关系。
- 扫描状态、暂停、取消、继续、颜色、匹配级别、1–3 个 PDF 并发和最近错误日志。暂停会等待在途 PDF 完成，取消会停止后续页面和任务。

## 免费使用与隐私

LocalLink 所有现有功能均免费，无订阅、买断、用量收费或付费 API。插件在本机解析 PDF 和匹配引文，不上传论文或文献元数据，不依赖在线学术数据库或独立服务器。

## 缓存、离线与兼容性

- 缓存位于 Zotero 数据目录的 `locallink` 子目录。解析记录使用版本化的 `state.json`，按附件路径、大小和修改时间校验缓存。遇到其他缓存版本时，插件会先备份再重建。`native-ownership.json` 独立记录由插件创建的 Zotero 关联。「清理缓存」保留该归属记录。
- Zotero 10 要求扩展清单带 HTTPS 更新地址，因此 LocalLink 使用仅指向本机的回环占位地址，且关闭该扩展的后台自动更新。手动更新时直接安装较新的 XPI。
- 支持范围为 Zotero 10.x。阅读器公开接口支持注册事件，但没有参考文献几何覆盖层接口，因此将 PDF 视图访问集中在 `reader.js`。若 Zotero 更改内部视图结构，应更新适配层及对应的真实阅读器测试。
- 中央层级面板在能核对真实原生条目及行索引时，复用原生单元格渲染器及其插件钩子。跨分类、筛选后仅为路径的节点，或尚未在原生列表展开的附件，可能只显示安全可读的基本字段或无行索引的自定义数据。依赖原生容器的 DOM 装饰继续使用普通列表。回收站、重复条目及订阅视图使用原生列表。
- 首次打开分类或该范围的拓扑改变时，会重新计算层级入口。展开时只生成可见分支，窗口只挂载当前视口和少量缓冲行。高度交叠的多分支视图一次显示最多 12,000 个虚拟节点，可缩小展开范围或用去重显示。
- PDF 必须有可用文本层。扫描件先 OCR。无明确参考文献节标题、复杂混排、加密、特殊排版或大于 160 MB 的 PDF 可能被跳过或只识别部分条目。格式支持为启发式匹配，未逐一认证所有期刊和 CSL 样式。
- 如果在 Zotero 外部覆盖一个已有的链接 PDF，使用右键「重新解析选中文献」可以立即更新缓存。后台扫描或再次打开 PDF 时也会检查附件文件的变化。
- 阅读器接入参考了 [Reference Linker](https://github.com/ottersem/zotero-reference-linker) 的公开思路与 [Zotero 插件文档](https://www.zotero.org/support/dev/zotero_7_for_developers)。

## 社区收录

LocalLink 已收录于 Zotero 中文社区插件商店，分类为「界面交互」和「阅读器增强」。[插件页面](https://zotero-chinese.com/plugins/wwwzj26/zotero-locallink) · [插件商店](https://zotero-chinese.com/plugins/) · [收录记录 PR #470](https://github.com/zotero-chinese/zotero-plugins/pull/470)

## 从源码构建与维护

`addon/` 是完整的运行时源码。最终用户只需 Zotero。开发环境使用 Node.js 执行单元测试，使用 PowerShell 7 构建 XPI。

```powershell
node --test tests/core.test.cjs tests/hierarchy.test.cjs
pwsh -NoProfile -File build.ps1
```

构建包位于 `dist/Zotero-LocalLink.xpi`。发布新版本时保留插件 ID，更新 `addon/manifest.json` 的版本号，先在隔离配置测试再打包。若更改缓存结构，在 `app.js` 中更新 schema 并提供迁移或备份策略。

隔离集成测试可使用 Python 3.10+ 的标准库。在 Windows 上指定已安装的 Zotero 可执行文件和 XPI，测试运行器在工作目录复制 Zotero 并只向副本加入测试入口，不修改正式的 Zotero 安装或文献库。

```powershell
$zoteroExe = Join-Path $env:ProgramFiles "Zotero/zotero.exe"
python tests/zotero-test.py --zotero $zoteroExe --xpi "dist/Zotero-LocalLink.xpi" --work "test-run"
python tests/zotero-test.py --zotero $zoteroExe --xpi "dist/Zotero-LocalLink.xpi" --work "test-run" --resume
```

第一条命令可加 `--style <Style 的 XPI 路径>` 验证同时启用，再加 `--style-graph` 检查 Style 6.1.7 的图谱能否显示同步的关联。可加 `--upgrade-from <1.0.0 XPI 路径>` 测试原位升级及旧解析缓存复用。第二条在同一隔离配置中检查层级恢复、缓存和卸载。结果分别写入 `test-run/integration.json` 和 `test-run/restart.json`。
