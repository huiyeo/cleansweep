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

/// Expands Windows-style `%ENVVAR%` placeholders using the provided case-insensitive lookup.
/// Unresolved placeholders and lone `%` characters are preserved verbatim.
pub fn expand_env_vars_with<F>(input: &str, lookup: F) -> String
where
    F: Fn(&str) -> Option<String>,
{
    let mut out = String::with_capacity(input.len());
    let mut rest = input;

    while let Some(start) = rest.find('%') {
        out.push_str(&rest[..start]);
        let after_open = &rest[start + 1..];

        if let Some(end) = after_open.find('%') {
            let name = &after_open[..end];
            if !name.is_empty() {
                if let Some(val) = lookup(name) {
                    out.push_str(&val);
                    rest = &after_open[end + 1..];
                    continue;
                }
            }
        }

        out.push('%');
        rest = after_open;
    }

    out.push_str(rest);
    out
}

fn lookup_env_case_insensitive(name: &str) -> Option<String> {
    if let Ok(val) = std::env::var(name) {
        return Some(val);
    }
    std::env::vars()
        .find(|(k, _)| k.eq_ignore_ascii_case(name))
        .map(|(_, v)| v)
}

/// Expands Windows-style `%ENVVAR%` placeholders against the current process environment.
pub fn expand_env_vars(input: &str) -> String {
    expand_env_vars_with(input, lookup_env_case_insensitive)
}

fn is_msiexec_executable(exe: &str) -> bool {
    let base = exe
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or(exe)
        .trim_matches('"');
    base.eq_ignore_ascii_case("msiexec") || base.eq_ignore_ascii_case("msiexec.exe")
}

fn normalize_msi_uninstall_args(exe: &str, mut args: Vec<String>) -> Vec<String> {
    if !is_msiexec_executable(exe) {
        return args;
    }

    for i in 0..args.len() {
        let arg = &args[i];
        let bytes = arg.as_bytes();
        if bytes.len() > 2
            && (bytes[0] == b'/' || bytes[0] == b'-')
            && bytes[1].eq_ignore_ascii_case(&b'i')
            && bytes[2] == b'{'
        {
            args[i] = format!("/X{}", &arg[2..]);
            continue;
        }

        if (arg.eq_ignore_ascii_case("/I") || arg.eq_ignore_ascii_case("-I"))
            && args.get(i + 1).is_some_and(|next| next.starts_with('{'))
        {
            args[i] = "/X".into();
        }
    }

    args
}

/// Parses a Windows uninstall command string into `(executable, args)` after expanding
/// `%ENVVAR%` placeholders via `lookup` and normalizing MSI `/I{GUID}` flags to `/X{GUID}`.
pub fn parse_command_line_with_env<F>(cmd: &str, lookup: F) -> Result<(String, Vec<String>)>
where
    F: Fn(&str) -> Option<String>,
{
    let expanded = expand_env_vars_with(cmd, lookup);
    let trimmed = expanded.trim();
    if trimmed.is_empty() {
        return Err(CleanSweepError::InvalidInput(
            "Empty command line".into(),
        ));
    }

    let (exe, args) = if let Some(rest) = trimmed.strip_prefix('"') {
        if let Some(end_quote) = rest.find('"') {
            let exe = rest[..end_quote].to_string();
            let args_str = rest[end_quote + 1..].trim();
            (exe, split_args(args_str))
        } else {
            let parts = split_args(trimmed);
            if parts.is_empty() {
                return Err(CleanSweepError::InvalidInput(
                    "Unable to parse executable from command line".into(),
                ));
            }
            (parts[0].clone(), parts[1..].to_vec())
        }
    } else {
        let lower = trimmed.to_lowercase();
        if let Some(exe_idx) = lower.find(".exe") {
            let split_pos = exe_idx + 4;
            let exe = trimmed[..split_pos].trim().to_string();
            let args_str = trimmed[split_pos..].trim();
            (exe, split_args(args_str))
        } else {
            let parts = split_args(trimmed);
            if parts.is_empty() {
                return Err(CleanSweepError::InvalidInput(
                    "Unable to parse executable from command line".into(),
                ));
            }
            (parts[0].clone(), parts[1..].to_vec())
        }
    };

    let normalized_args = normalize_msi_uninstall_args(&exe, args);
    Ok((exe, normalized_args))
}

/// Parses a Windows uninstall command string into `(executable, args)`, expanding
/// `%ENVVAR%` environment variables and normalizing MSI `/I{GUID}` to `/X{GUID}`.
pub fn parse_command_line(cmd: &str) -> Result<(String, Vec<String>)> {
    parse_command_line_with_env(cmd, lookup_env_case_insensitive)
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

fn quote_windows_arg(arg: &str) -> String {
    if !arg.is_empty()
        && !arg
            .chars()
            .any(|c| matches!(c, ' ' | '\t' | '\n' | '\x0b' | '"'))
    {
        return arg.to_string();
    }

    let mut out = String::with_capacity(arg.len() + 2);
    out.push('"');
    let mut backslashes = 0usize;

    for ch in arg.chars() {
        match ch {
            '\\' => backslashes += 1,
            '"' => {
                for _ in 0..(backslashes * 2 + 1) {
                    out.push('\\');
                }
                out.push('"');
                backslashes = 0;
            }
            _ => {
                for _ in 0..backslashes {
                    out.push('\\');
                }
                backslashes = 0;
                out.push(ch);
            }
        }
    }

    for _ in 0..(backslashes * 2) {
        out.push('\\');
    }
    out.push('"');
    out
}

/// Formats an argument slice into a Windows command-line parameter string following
/// Microsoft `CommandLineToArgvW` quoting rules.
pub fn format_windows_args(args: &[String]) -> String {
    args.iter()
        .map(|arg| quote_windows_arg(arg))
        .collect::<Vec<_>>()
        .join(" ")
}

/// Formats an executable path and argument slice into a full Windows `CreateProcessW`
/// command-line string.
pub fn format_windows_command_line(exe: &str, args: &[String]) -> String {
    let quoted_exe = quote_windows_arg(exe);
    if args.is_empty() {
        quoted_exe
    } else {
        format!("{quoted_exe} {}", format_windows_args(args))
    }
}

/// Escapes a string for safe interpolation inside a PowerShell single-quoted literal.
pub fn escape_powershell_single_quoted(value: &str) -> String {
    value.replace('\'', "''")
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

    #[test]
    fn normalizes_msi_install_flag_to_uninstall_flag() {
        // Guards against MSI UninstallString entries that use /I{GUID} (repair/modify wizard)
        // instead of /X{GUID} (uninstall).
        let (exe, args) =
            parse_command_line("MsiExec.exe /I{12345678-1234-1234-1234-1234567890AB}").unwrap();
        assert_eq!(exe, "MsiExec.exe");
        assert_eq!(args, vec!["/X{12345678-1234-1234-1234-1234567890AB}"]);

        let (exe2, args2) = parse_command_line(
            r"C:\Windows\System32\msiexec.exe /i {12345678-1234-1234-1234-1234567890AB} /qn",
        )
        .unwrap();
        assert_eq!(exe2, r"C:\Windows\System32\msiexec.exe");
        assert_eq!(
            args2,
            vec!["/X", "{12345678-1234-1234-1234-1234567890AB}", "/qn"]
        );

        let (exe3, args3) =
            parse_command_line("msiexec -i{12345678-1234-1234-1234-1234567890AB}").unwrap();
        assert_eq!(exe3, "msiexec");
        assert_eq!(args3, vec!["/X{12345678-1234-1234-1234-1234567890AB}"]);

        // Non-MSI executables must not have their /I flags rewritten.
        let (exe4, args4) =
            parse_command_line(r#""C:\Program Files\MyApp\uninstall.exe" /I{KEEP}"#).unwrap();
        assert_eq!(exe4, r"C:\Program Files\MyApp\uninstall.exe");
        assert_eq!(args4, vec!["/I{KEEP}"]);
    }

    #[test]
    fn expands_windows_env_vars_before_parsing_and_normalizing() {
        let lookup = |name: &str| match name.to_ascii_lowercase().as_str() {
            "programfiles" => Some(r"C:\Program Files".to_string()),
            "programfiles(x86)" => Some(r"C:\Program Files (x86)".to_string()),
            "systemroot" => Some(r"C:\Windows".to_string()),
            "temp" => Some(r"C:\Users\Alice\AppData\Local\Temp".to_string()),
            _ => None,
        };

        let (exe, args) = parse_command_line_with_env(
            r#""%ProgramFiles(x86)%\Acme App\unins000.exe" /LOG="%TEMP%\uninstall.log""#,
            lookup,
        )
        .unwrap();
        assert_eq!(exe, r"C:\Program Files (x86)\Acme App\unins000.exe");
        assert_eq!(args, vec![r"/LOG=C:\Users\Alice\AppData\Local\Temp\uninstall.log"]);

        let (msi_exe, msi_args) = parse_command_line_with_env(
            r"%SYSTEMROOT%\System32\MsiExec.exe /I{AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE}",
            lookup,
        )
        .unwrap();
        assert_eq!(msi_exe, r"C:\Windows\System32\MsiExec.exe");
        assert_eq!(
            msi_args,
            vec!["/X{AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE}"]
        );

        assert_eq!(
            expand_env_vars_with(r"100% done %UNKNOWN% %TEMP%", lookup),
            r"100% done %UNKNOWN% C:\Users\Alice\AppData\Local\Temp"
        );
    }

    #[test]
    fn formats_windows_command_line_and_args_with_quoting_rules() {
        // Guards CreateProcessW / ShellExecuteExW argument fidelity for paths with spaces,
        // embedded quotes, and trailing backslashes (Microsoft CommandLineToArgvW rules).
        assert_eq!(
            format_windows_command_line(
                r"C:\Program Files\Acme App\unins000.exe",
                &[
                    "/VERYSILENT".into(),
                    r"/DIR=C:\Program Files\Acme App\".into(),
                    r#"quote"inside"#.into(),
                    "".into(),
                ],
            ),
            r#""C:\Program Files\Acme App\unins000.exe" /VERYSILENT "/DIR=C:\Program Files\Acme App\\" "quote\"inside" """#
        );

        assert_eq!(
            format_windows_args(&["/X{1234}".into(), "/qn".into(), "/norestart".into()]),
            "/X{1234} /qn /norestart"
        );
        assert_eq!(format_windows_args(&[]), "");
    }

    #[test]
    fn escapes_powershell_single_quoted_strings() {
        // Prevents PowerShell single-quoted string breakout when querying UWP packages.
        assert_eq!(
            escape_powershell_single_quoted("Contoso.App_1.0_x64__abc"),
            "Contoso.App_1.0_x64__abc"
        );
        assert_eq!(
            escape_powershell_single_quoted("O'Reilly.App'; Remove-Item C:\\"),
            "O''Reilly.App''; Remove-Item C:\\"
        );
    }
}
