# 更新日志 (Changelog)

本文档记录 CleanSweep 各版本的主要变更。

## [v0.2.0] - 2026-12-07

### 新增与改进

- **双层可靠卸载完成检测（#2, #4, #5）**
  - 引入 Windows Job Object + IOCP 进程树等待，完整跟踪子进程与安装/卸载向导，避免父进程提前退出导致误判；
  - 遇到 `ERROR_ELEVATION_REQUIRED` 时自动通过 `ShellExecuteExW("runas")` 触发 UAC 提权回退，并正确处理用户取消提权；
  - 新增 Completion Gate（卸载完成门禁），在进程树退出后二次核验注册表与 UWP 包存在性；
  - 支持卸载命令行 `%ENVVAR%` 环境变量展开与 MSI `/I{GUID}` → `/X{GUID}` 自动归一化，强化 Win32 / PowerShell 参数转义。
- **非阻塞卸载会话体验（#6）**
  - 新增顶部内联 Uninstall Session 状态横幅与单会话并发锁，卸载期间可自由切换标签页；
  - 若 Completion Gate 检测到应用仍在列表中，自动抑制过早弹出的残留扫描，并以 2 秒间隔轮询状态，同时提供“我已完成卸载，扫描残留”与“取消”操作；
  - 缺失原生卸载命令的应用自动禁用标准卸载并提供“强制移除”引导。
- **Fluent 2 桌面工作区与安全确认（#3, #7）**
  - 移除外部 Google Fonts CDN 依赖，改用本地 Windows Fluent 字体栈（`Segoe UI Variable` / `Cascadia Mono`）；
  - 支持浅色/深色主题持久化（`localStorage` + `prefers-color-scheme` 默认跟随系统）及 `success` / `warning` / `error` 分级提示条；
  - 收拢工具栏与右侧详情面板职责，4 个可排序列新增升降序方向指示器；
  - 为“强制移除”“删除启动项”“回滚追踪安装”三类高危操作新增统一 `ConfirmDialog` 二次确认与错误反馈。
- **残留深度扫描弹窗升级（#8）**
  - 新增“全选”“仅选推荐项”“取消全选”批量选择控件，以及“全部 / 文件系统 / 注册表”分类筛选标签；
  - 候选列表变更时自动同步选中态；清理执行期间锁定遮罩点击、`Escape` 与关闭按钮防止误关。
- **测试与 CI 基础设施（#3, CI）**
  - 新增 Vitest + React Testing Library 前端测试框架与可注入 `BackendApi` seam（27 条前端集成测试）及 18 条 Rust 核心测试；
  - CI 补齐前端 `npm test`、`cargo clippy -D warnings` 并升级全部 GitHub Actions 至原生 Node.js 24 版本。

## [v0.1.0] - 2026-12-06

- 首个公开版本：支持应用卸载器、残留深度扫描向导、基于 `StartupApproved` 的启动项管理与快照式安装跟踪器，并提供 Windows NSIS / MSI 自动构建发布。
