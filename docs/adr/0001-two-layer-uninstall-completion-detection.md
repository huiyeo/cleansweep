---
status: accepted
---

# Two-Layer Uninstall Completion Detection

Standard Uninstall and Silent Uninstall use a two-layer completion mechanism: a Windows Job Object waits for the native uninstaller's entire process tree to exit, followed by a Completion Gate that checks whether the application is still registered as installed (registry `Uninstall` key or UWP package). Only when the Completion Gate confirms the application has been removed does CleanSweep automatically open the Leftover Scan; if the application is still present, the Uninstall Session transitions to a non-blocking waiting/manual-confirmation state (with 2-second background presence polling) instead of opening leftover cleanup.

## Considered Options

- **Single-process wait (`Command::status()`)**: Rejected because common Windows installers (Inno Setup, NSIS, Electron/Squirrel, InstallShield) use a bootstrapper stub that spawns a child uninstaller and exits immediately, causing Leftover Scan to open while the real uninstaller is still running.
- **Job Object process-tree wait only**: Rejected because UAC-elevated child processes (`ShellExecuteExW` / `runas`) or installers using `CREATE_BREAKAWAY_FROM_JOB` can escape the Job Object, and user-cancelled uninstalls can still exit cleanly or non-zero while leaving the application installed.
- **Always require manual user confirmation before Leftover Scan**: Rejected because it adds unnecessary friction to straightforward uninstalls where process exit and registration removal are unambiguous.

## Consequences

- Prevents destructive races where an in-progress uninstaller or cancelled uninstall has its active installation directory and registry keys pre-selected as `Safe` leftovers.
- Requires the backend to expose application presence checks and non-blocking session progress/states to the frontend, and limits CleanSweep to one active Uninstall Session at a time (also avoiding Windows MSI Error 1618 concurrency conflicts).
- When `Command` fails with OS error `740` (`ERROR_ELEVATION_REQUIRED`), falling back to `ShellExecuteExW("runas")` still remains safe because the Completion Gate and background polling cover cases where the elevated process spawns detached children.
