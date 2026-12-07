# CleanSweep

CleanSweep is a Windows application uninstaller, leftover cleaner, startup manager, and snapshot-based install tracker.

## Language

### Uninstallation & Cleanup

**Standard Uninstall**:
An interactive removal flow that launches an installed application's own uninstaller, waits for removal to complete, and then offers a leftover scan.
_Avoid_: Normal uninstall, basic uninstall

**Silent Uninstall**:
An unattended removal flow that invokes an application's quiet uninstall command without interactive wizard prompts.
_Avoid_: Quiet uninstall, background uninstall

**Force Remove**:
A fallback removal flow that bypasses a missing or broken native uninstaller and directly scans and removes an application's leftover files and registry entries.
_Avoid_: Hard delete, manual uninstall

**Uninstall Session**:
The active lifecycle of a single standard or silent uninstall, from launching the native uninstaller through completion verification and handoff to leftover cleanup.
_Avoid_: Uninstall task, uninstall job

**Completion Gate**:
The post-uninstaller verification check confirming that an application is no longer registered as installed before automatically opening a leftover scan.
_Avoid_: Exit check, post-uninstall check

**Leftover Scan**:
An inspection of filesystem paths and registry locations associated with an uninstalled application that surfaces remaining items with risk classifications.
_Avoid_: Deep scan, cleanup scan
