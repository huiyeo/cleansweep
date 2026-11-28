# CleanSweep

**CleanSweep** 是一款基于 **Rust + Tauri v2 + React** 打造的开源 Windows 应用程序卸载与系统清理工具，定位为 **Uninstall Tool** 的现代开源平替。

## 宣传片预览

https://github.com/user-attachments/assets/ccffb805-0608-4333-8e2c-b366e17a9f32

> 48 秒安检 X 光风格宣传片：展示标准卸载残留透视、`safety.rs` 系统核心安全护栏、`StartupApproved` 无损启动项管理以及 3D CT 快照对比一键回滚。

## 核心功能

1. **高速应用卸载器 (Uninstaller)**
   - 直接读取 Windows 注册表（`HKLM` 64位 / `WOW6432Node` 32位 / `HKCU` 当前用户）及 Microsoft Store (UWP) 应用列表
   - 支持按名称/发行商/大小/安装日期实时搜索与排序，支持桌面软件、Store 应用、系统组件与已追踪安装分类筛选
   - 支持**标准卸载**、**静默卸载**（自动识别 `QuietUninstallString` 及 MSI `/qn` 参数）、**强制移除**（跳过损坏的卸载程序并直接清理注册表与残留）
   - 支持一键在资源管理器中打开安装目录、在 `Regedit` 中直接定位卸载注册表键

2. **残留深度扫描向导 (Leftover Scanner / Uninstall Wizard)**
   - 卸载后自动或手动触发，并行扫描 `Program Files`、`Program Files (x86)`、`AppData\Local`、`AppData\Roaming`、`ProgramData`、开始菜单快捷方式以及 `HKCU/HKLM\SOFTWARE`
   - 内置启发式匹配与风险分级（`安全清理` / `常规残留` / `建议人工确认`），默认仅勾选高置信度项目
   - **内置系统安全护栏 (`safety.rs`)**：严格拦截对 `C:\Windows`、`System32`、`Program Files` 根目录、用户根目录以及 `HKLM\SYSTEM` / `HKLM\SOFTWARE\Microsoft` 等关键路径与注册表根键的误删操作

3. **启动项管理器 (Startup Manager)**
   - 扫描 `HKCU/HKLM` 的 `Run`、`RunOnce`、`WOW6432Node\...\Run` 以及用户/公共启动文件夹
   - 通过 Windows 原生 `Explorer\StartupApproved` 机制实现**无损启用/禁用**（与任务管理器完全一致，可随时恢复），并支持永久删除

4. **快照式安装跟踪器 (Install Tracker)**
   - 安装新软件前对关键系统目录与注册表建立基线快照，可选自动启动 `.exe` / `.msi` 安装包
   - 安装完成后对比前后差异，精确记录新增目录、文件与注册表键并持久化到本地 JSON
   - 支持展开审查所有变更项，以及**一键彻底回滚卸载**

## 项目架构

```text
cleansweep/
├── src/                                  # React + TypeScript + Fluent Vanilla CSS 前端
│   ├── api/backend.ts                    # Tauri invoke 封装（非 Tauri 环境自动降级为预览仿真）
│   └── components/                       # Sidebar, UninstallerView, LeftoverModal, StartupView, TrackerView
├── src-tauri/
│   ├── src/                              # Tauri v2 桌面入口与命令绑定
│   └── crates/cleansweep-core/           # 零 GUI 依赖的纯 Rust 核心引擎
│       ├── src/safety.rs                 # 系统路径与注册表防误删白名单 + 命令行解析
│       ├── src/scanner.rs                # 残留启发式评分与匹配引擎
│       ├── src/tracker.rs                # 快照 Diff 算法与追踪记录持久化
│       └── src/platform/
│           ├── windows.rs                # Windows 原生实现 (winreg, MSI/UWP, StartupApproved)
│           └── mock.rs                   # 非 Windows 开发与自动化测试仿真后端
└── .github/workflows/build-windows.yml   # 自动测试并构建 Windows NSIS (.exe) / MSI 安装包
```

## 本地开发与构建

### 前置依赖
- Node.js 20+
- Rust 1.80+
- Windows 构建需要 MSVC Build Tools 与 WebView2（Windows 10/11 通常已自带）

### 常用命令

```bash
# 安装前端依赖
npm install

# 运行 Rust 核心引擎单元测试（跨平台）
cd src-tauri && cargo test -p cleansweep-core

# 在 Windows 上启动 Tauri 桌面开发模式
npm run tauri dev

# 在 Windows 上构建安装包 (.exe / .msi)
npm run tauri build
```

## 开源协议

基于 [MIT License](./LICENSE) 开源。
