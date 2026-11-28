use crate::error::{CleanSweepError, Result};

/// Protected Windows system directories that must NEVER be deleted directly.
const PROTECTED_FS_PATHS: &[&str] = &[
    "c:",
    "c:\\",
    "c:\\windows",
    "c:\\windows\\system32",
    "c:\\windows\\syswow64",
    "c:\\windows\\winsxs",
    "c:\\program files",
    "c:\\program files (x86)",
    "c:\\program files\\common files",
    "c:\\program files (x86)\\common files",
    "c:\\programdata",
    "c:\\programdata\\microsoft",
    "c:\\users",
    "c:\\users\\public",
    "c:\\users\\default",
    "c:\\boot",
    "c:\\recovery",
    "/",
    "/bin",
    "/boot",
    "/etc",
    "/home",
    "/lib",
    "/opt",
    "/root",
    "/sbin",
    "/sys",
    "/usr",
    "/var",
];

/// Protected generic folder names that are too broad to delete as a whole.
const PROTECTED_LEAF_NAMES: &[&str] = &[
    "windows",
    "system32",
    "syswow64",
    "microsoft",
    "common files",
    "appdata",
    "local",
    "locallow",
    "roaming",
    "temp",
    "desktop",
    "documents",
    "downloads",
    "start menu",
    "programs",
    "startup",
];

/// Protected registry roots that must NEVER be deleted.
const PROTECTED_REG_KEYS: &[&str] = &[
    "hklm",
    "hkcu",
    "hkcr",
    "hku",
    "hklm\\software",
    "hkcu\\software",
    "hklm\\system",
    "hklm\\security",
    "hklm\\sam",
    "hklm\\hardware",
    "hklm\\software\\microsoft",
    "hkcu\\software\\microsoft",
    "hklm\\software\\wow6432node",
    "hklm\\software\\wow6432node\\microsoft",
    "hklm\\software\\microsoft\\windows",
    "hkcu\\software\\microsoft\\windows",
    "hklm\\software\\microsoft\\windows\\currentversion",
    "hkcu\\software\\microsoft\\windows\\currentversion",
    "hklm\\software\\microsoft\\windows\\currentversion\\uninstall",
    "hkcu\\software\\microsoft\\windows\\currentversion\\uninstall",
    "hklm\\software\\microsoft\\windows\\currentversion\\run",
    "hkcu\\software\\microsoft\\windows\\currentversion\\run",
    "hklm\\software\\wow6432node\\microsoft\\windows\\currentversion\\uninstall",
    "hklm\\software\\wow6432node\\microsoft\\windows\\currentversion\\run",
];

fn normalize_windows_path(raw: &str) -> String {
    let trimmed = raw.trim().trim_matches('"');
    let replaced = trimmed.replace('/', "\\");
    let mut normalized = replaced.to_lowercase();
    while normalized.len() > 3 && normalized.ends_with('\\') {
        normalized.pop();
    }
    normalized
}

fn normalize_registry_path(raw: &str) -> String {
    let mut s = raw.trim().replace('/', "\\").to_lowercase();
    s = s
        .replace("hkey_local_machine\\", "hklm\\")
        .replace("hkey_current_user\\", "hkcu\\")
        .replace("hkey_classes_root\\", "hkcr\\")
        .replace("hkey_users\\", "hku\\");
    while s.ends_with('\\') {
        s.pop();
    }
    s
}

/// Validates that a filesystem path is safe to delete (not a system root, OS directory, or generic container).
pub fn validate_safe_fs_delete(path: &str) -> Result<()> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err(CleanSweepError::SafetyBlocked(
            "Empty path cannot be deleted".into(),
        ));
    }

    if trimmed.contains("..") {
        return Err(CleanSweepError::SafetyBlocked(format!(
            "Path traversal sequence blocked: {trimmed}"
        )));
    }

    let norm = normalize_windows_path(trimmed);
    let unix_norm = trimmed.trim_end_matches('/').to_lowercase();

    for protected in PROTECTED_FS_PATHS {
        if norm == *protected || unix_norm == *protected {
            return Err(CleanSweepError::SafetyBlocked(format!(
                "Protected system path cannot be deleted: {trimmed}"
            )));
        }
    }

    // Block Windows system directory subpaths (except Temp if ever needed, still block Windows core)
    if norm.starts_with("c:\\windows\\") && !norm.starts_with("c:\\windows\\temp\\") {
        return Err(CleanSweepError::SafetyBlocked(format!(
            "Windows OS directory subpath blocked: {trimmed}"
        )));
    }

    // Ensure at least 3 segments on Windows paths (e.g. C:\Program Files\AppName)
    let segments: Vec<&str> = norm
        .split('\\')
        .filter(|s| !s.is_empty())
        .collect();

    if norm.contains(':') && segments.len() < 3 {
        return Err(CleanSweepError::SafetyBlocked(format!(
            "Path depth too shallow for safe deletion: {trimmed}"
        )));
    }

    // Block deleting direct user profile folder like C:\Users\Alice
    if segments.len() == 3 && segments[0] == "c:" && segments[1] == "users" {
        return Err(CleanSweepError::SafetyBlocked(format!(
            "User profile root cannot be deleted: {trimmed}"
        )));
    }

    // Block generic container leaf names
    if let Some(leaf) = segments.last() {
        if PROTECTED_LEAF_NAMES.contains(leaf) {
            return Err(CleanSweepError::SafetyBlocked(format!(
                "Protected container directory '{leaf}' cannot be deleted: {trimmed}"
            )));
        }
    }

    Ok(())
}

/// Validates that a registry key path is safe to delete.
pub fn validate_safe_registry_delete(key_path: &str) -> Result<()> {
    let trimmed = key_path.trim();
    if trimmed.is_empty() {
        return Err(CleanSweepError::SafetyBlocked(
            "Empty registry key cannot be deleted".into(),
        ));
    }

    let norm = normalize_registry_path(trimmed);

    for protected in PROTECTED_REG_KEYS {
        if norm == *protected {
            return Err(CleanSweepError::SafetyBlocked(format!(
                "Protected registry key cannot be deleted: {trimmed}"
            )));
        }
    }

    let segments: Vec<&str> = norm.split('\\').filter(|s| !s.is_empty()).collect();
    if segments.len() < 3 {
        return Err(CleanSweepError::SafetyBlocked(format!(
            "Registry key depth too shallow for safe deletion: {trimmed}"
        )));
    }

    // Only allow deleting under HKCU\Software or HKLM\Software
    let is_allowed_hive = matches!(segments[0], "hkcu" | "hklm");
    let is_software = segments.get(1).copied() == Some("software");
    if !is_allowed_hive || !is_software {
        return Err(CleanSweepError::SafetyBlocked(format!(
            "Registry deletion restricted to HKCU/HKLM\\Software: {trimmed}"
        )));
    }

    // Never allow deleting direct HKLM\Software\Microsoft\<anything> unless it's inside Uninstall
    if segments.get(2).copied() == Some("microsoft") {
        let is_uninstall_entry = norm.contains("\\currentversion\\uninstall\\")
            && segments.len() >= 6;
        if !is_uninstall_entry {
            return Err(CleanSweepError::SafetyBlocked(format!(
                "Protected Microsoft registry branch blocked: {trimmed}"
            )));
        }
    }

    Ok(())
}

/// Parses a Windows uninstall command string into (executable, args).
/// Handles both quoted paths (`"C:\Program Files\App\unins000.exe" /SILENT`)
/// and unquoted paths (`MsiExec.exe /X{GUID}` or `C:\Program Files\App\uninstall.exe /S`).
pub fn parse_command_line(cmd: &str) -> Result<(String, Vec<String>)> {
    let trimmed = cmd.trim();
    if trimmed.is_empty() {
        return Err(CleanSweepError::InvalidInput(
            "Empty command line".into(),
        ));
    }

    if let Some(rest) = trimmed.strip_prefix('"') {
        if let Some(end_quote) = rest.find('"') {
            let exe = rest[..end_quote].to_string();
            let args_str = rest[end_quote + 1..].trim();
            let args = split_args(args_str);
            return Ok((exe, args));
        }
    }

    // Handle unquoted paths containing `.exe` (e.g. `C:\Program Files\Foo\uninstall.exe /S`)
    let lower = trimmed.to_lowercase();
    if let Some(exe_idx) = lower.find(".exe") {
        let split_pos = exe_idx + 4;
        let exe = trimmed[..split_pos].trim().to_string();
        let args_str = trimmed[split_pos..].trim();
        let args = split_args(args_str);
        return Ok((exe, args));
    }

    // Fallback whitespace split
    let parts = split_args(trimmed);
    if parts.is_empty() {
        return Err(CleanSweepError::InvalidInput(
            "Unable to parse executable from command line".into(),
        ));
    }
    Ok((parts[0].clone(), parts[1..].to_vec()))
}

fn split_args(input: &str) -> Vec<String> {
    let mut args = Vec::new();
    let mut current = String::new();
    let mut in_quotes = false;

    for ch in input.chars() {
        match ch {
            '"' => {
                in_quotes = !in_quotes;
            }
            c if c.is_whitespace() && !in_quotes => {
                if !current.is_empty() {
                    args.push(std::mem::take(&mut current));
                }
            }
            _ => current.push(ch),
        }
    }
    if !current.is_empty() {
        args.push(current);
    }
    args
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_critical_fs_paths() {
        assert!(validate_safe_fs_delete("C:\\").is_err());
        assert!(validate_safe_fs_delete("C:\\Windows").is_err());
        assert!(validate_safe_fs_delete("C:\\Windows\\System32\\drivers").is_err());
        assert!(validate_safe_fs_delete("C:\\Program Files").is_err());
        assert!(validate_safe_fs_delete("C:\\Users\\Alice").is_err());
        assert!(validate_safe_fs_delete("C:\\Users\\Alice\\AppData\\Roaming").is_err());
        assert!(validate_safe_fs_delete("C:\\Program Files\\Foo\\..\\Bar").is_err());
    }

    #[test]
    fn allows_specific_app_folders() {
        assert!(validate_safe_fs_delete("C:\\Program Files\\7-Zip").is_ok());
        assert!(validate_safe_fs_delete("C:\\Users\\Alice\\AppData\\Roaming\\Discord").is_ok());
        assert!(validate_safe_fs_delete("C:\\ProgramData\\AcmeApp").is_ok());
    }

    #[test]
    fn blocks_critical_registry_keys() {
        assert!(validate_safe_registry_delete("HKLM\\SOFTWARE").is_err());
        assert!(validate_safe_registry_delete("HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft").is_err());
        assert!(validate_safe_registry_delete("HKLM\\SYSTEM\\CurrentControlSet").is_err());
        assert!(validate_safe_registry_delete(
            "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall"
        )
        .is_err());
    }

    #[test]
    fn allows_specific_app_registry_keys() {
        assert!(validate_safe_registry_delete("HKCU\\Software\\7-Zip").is_ok());
        assert!(validate_safe_registry_delete(
            "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\7-Zip"
        )
        .is_ok());
    }

    #[test]
    fn parses_quoted_and_unquoted_uninstall_commands() {
        let (exe, args) =
            parse_command_line("\"C:\\Program Files\\Foo Bar\\unins000.exe\" /VERYSILENT /NORESTART")
                .unwrap();
        assert_eq!(exe, "C:\\Program Files\\Foo Bar\\unins000.exe");
        assert_eq!(args, vec!["/VERYSILENT", "/NORESTART"]);

        let (exe2, args2) =
            parse_command_line("MsiExec.exe /X{12345678-1234-1234-1234-1234567890AB}").unwrap();
        assert_eq!(exe2, "MsiExec.exe");
        assert_eq!(args2, vec!["/X{12345678-1234-1234-1234-1234567890AB}"]);

        let (exe3, args3) =
            parse_command_line("C:\\Program Files\\MyApp\\uninstall.exe /S").unwrap();
        assert_eq!(exe3, "C:\\Program Files\\MyApp\\uninstall.exe");
        assert_eq!(args3, vec!["/S"]);
    }
}
