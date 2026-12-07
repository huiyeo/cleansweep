# CleanSweep

**CleanSweep** 是一款基于 **Rust + Tauri v2 + React** 打造的开源 Windows 应用程序卸载与系统清理工具，定位为 **Uninstall Tool** 的现代开源平替。

> 当前版本：**`v0.2.0`** · 查看完整版本说明：[CHANGELOG.md](./CHANGELOG.md)

## 宣传片预览

https://github.com/user-attachments/assets/ccffb805-0608-4333-8e2c-b366e17a9f32

> 48 秒安检 X 光风格宣传片：展示标准卸载残留透视、`safety.rs` 系统核心安全护栏、`StartupApproved` 无损启动项管理以及 3D CT 快照对比一键回滚。

## 核心功能

1. **高速应用卸载器 (Uninstaller)**
   - 直接读取 Windows 注册表（`HKLM` 64位 / `WOW6432Node` 32位 / `HKCU` 当前用户）及 Microsoft Store (UWP) 应用列表
   - 支持按名称 / 发行商 / 大小 / 安装日期实时搜索与升降序排序（带清晰方向指示器），支持桌面软件、Store 应用、系统组件与已追踪安装分类筛选
   - **双层可靠卸载完成检测**：基于 Windows **Job Object + IOCP** 跟踪完整卸载进程树（自动 UAC `runas` 提权回退、自动展开 `%ENVVAR%` 与归一化 MSI `/I` → `/X`），退出后再经 **Completion Gate** 核验应用真实存在性，避免向导未完成就误弹残留扫描
   - **非阻塞卸载会话**：卸载期间顶部内联状态栏持续追踪进度、不阻塞标签页切换；若应用仍停留在列表则自动每 2 秒轮询并支持手动确认或取消；缺失卸载命令时自动禁用标准卸载并引导使用“强制移除”
   - 支持**标准卸载**、**静默卸载**（自动识别 `QuietUninstallString` 及 MSI `/qn` 参数）、**强制移除**（带二次确认弹窗），以及一键打开安装目录 / 在 `Regedit` 中定位注册表键

2. **残留深度扫描向导 (Leftover Scanner / Uninstall Wizard)**
   - 卸载确认完成后自动或手动触发，并行扫描 `Program Files`、`Program Files (x86)`、`AppData\Local`、`AppData\Roaming`、`ProgramData`、开始菜单快捷方式以及 `HKCU/HKLM\SOFTWARE`
   - 内置启发式匹配与风险分级（`安全清理` / `常规残留` / `建议人工确认`），支持**全选 / 仅选推荐项 / 取消全选**、**全部 / 文件系统 / 注册表**分类筛选，清理执行期间锁定弹窗防止误关
   - **内置系统安全护栏 (`safety.rs`)**：严格拦截对 `C:\Windows`、`System32`、`Program Files` 根目录、用户根目录以及 `HKLM\SYSTEM` / `HKLM\SOFTWARE\Microsoft` 等关键路径与注册表根键的误删操作

3. **启动项管理器 (Startup Manager)**
   - 扫描 `HKCU/HKLM` 的 `Run`、`RunOnce`、`WOW6432Node\...\Run` 以及用户/公共启动文件夹
   - 通过 Windows 原生 `Explorer\StartupApproved` 机制实现**无损启用/禁用**（与任务管理器完全一致，可随时恢复），永久删除前提供二次确认弹窗

4. **快照式安装跟踪器 (Install Tracker)**
   - 安装新软件前对关键系统目录与注册表建立基线快照，可选自动启动 `.exe` / `.msi` 安装包
   - 安装完成后对比前后差异，精确记录新增目录、文件与注册表键并持久化到本地 JSON
   - 支持展开审查所有变更项，以及带二次确认的**一键彻底回滚卸载**

5. **本地 Fluent 2 桌面体验**
   - 零外部字体 CDN 依赖，使用本地 Windows Fluent 字体栈（`Segoe UI Variable` / `Cascadia Mono`）
   - 支持浅色 / 深色主题（默认跟随系统并持久化至 `localStorage`）与 `success` / `warning` / `error` 分级通知

## 项目架构

```text
cleansweep/
├── src/                                  # React + TypeScript + Fluent Vanilla CSS 前端
│   ├── api/backend.ts                    # BackendApi 接口与 Tauri invoke 封装（非 Tauri 环境自动降级为预览仿真）
│   ├── components/                       # Sidebar, UninstallerView, LeftoverModal, ConfirmDialog, StartupView, TrackerView
│   ├── test/                             # Vitest + React Testing Library 测试夹具与 fakeBackend
│   └── *.test.tsx                        # 前端集成测试套件
├── src-tauri/
│   ├── src/                              # Tauri v2 桌面入口与命令绑定
│   └── crates/cleansweep-core/           # 零 GUI 依赖的纯 Rust 核心引擎
│       ├── src/lib.rs                    # CleanSweepEngine、单活跃 Uninstall Session 锁与 Completion Gate
│       ├── src/safety.rs                 # 系统路径/注册表防误删白名单、命令行归一化与转义
│       ├── src/scanner.rs                # 残留启发式评分与匹配引擎
│       ├── src/tracker.rs                # 快照 Diff 算法与追踪记录持久化
│       └── src/platform/
│           ├── windows.rs                # Windows 原生实现 (Job Object/IOCP, UAC runas, winreg, MSI/UWP, StartupApproved)
│           └── mock.rs                   # 非 Windows 开发与自动化测试仿真后端
├── CHANGELOG.md                          # 版本更新说明
└── .github/workflows/build-windows.yml   # 自动测试 (Vitest + Clippy + Rust) 并构建发布 Windows NSIS / MSI 安装包
```

## 本地开发与构建

### 前置依赖
- Node.js 20+（推荐 22+）
- Rust 1.80+
- Windows 构建需要 MSVC Build Tools 与 WebView2（Windows 10/11 通常已自带）

### 常用命令

```bash
# 安装前端依赖
npm ci

# 前端类型检查、构建与单元测试
npm run build
npm test

# 运行 Rust 核心引擎静态检查与单元测试（跨平台）
cd src-tauri && cargo clippy -p cleansweep-core --all-targets -- -D warnings
cd src-tauri && cargo test -p cleansweep-core

# 在 Windows 上启动 Tauri 桌面开发模式
npm run tauri dev

# 在 Windows 上构建安装包 (.exe / .msi)
npm run tauri build
```

## 开源协议

基于 [MIT License](./LICENSE) 开源。
