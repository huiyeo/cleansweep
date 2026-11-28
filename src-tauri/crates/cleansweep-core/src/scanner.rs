use crate::models::{InstalledApp, RiskLevel};

/// Generic tokens that should never be used alone for leftover matching.
const STOP_WORDS: &[&str] = &[
    "app",
    "application",
    "client",
    "corp",
    "corporation",
    "desktop",
    "edition",
    "free",
    "inc",
    "installer",
    "llc",
    "ltd",
    "microsoft",
    "pro",
    "professional",
    "runtime",
    "setup",
    "software",
    "studio",
    "system",
    "tool",
    "tools",
    "update",
    "updater",
    "version",
    "windows",
    "x64",
    "x86",
    "64-bit",
    "32-bit",
];

/// Normalized search profile derived from an InstalledApp for leftover scanning.
#[derive(Debug, Clone)]
pub struct MatchProfile {
    pub exact_names: Vec<String>,
    pub publisher_names: Vec<String>,
    pub significant_tokens: Vec<String>,
    pub install_dir_name: Option<String>,
}

/// Result of scoring a candidate directory/file/registry name against an app's MatchProfile.
#[derive(Debug, Clone)]
pub struct MatchDecision {
    pub risk: RiskLevel,
    pub reason: String,
    pub selected_by_default: bool,
}

pub fn normalize_name(raw: &str) -> String {
    let mut cleaned = String::with_capacity(raw.len());
    for ch in raw.chars() {
        if ch.is_alphanumeric() {
            cleaned.push(ch.to_ascii_lowercase());
        } else if ch.is_whitespace() || ch == '-' || ch == '_' || ch == '.' {
            cleaned.push(' ');
        }
    }
    cleaned
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn strip_version_suffix(name: &str) -> String {
    let tokens: Vec<&str> = name.split_whitespace().collect();
    let mut out = Vec::new();
    for token in tokens {
        let is_ver = token
            .trim_start_matches('v')
            .chars()
            .all(|c| c.is_ascii_digit() || c == '.');
        if is_ver && token.chars().any(|c| c.is_ascii_digit()) {
            continue;
        }
        out.push(token);
    }
    out.join(" ")
}

pub fn build_match_profile(app: &InstalledApp) -> MatchProfile {
    let mut exact_names = Vec::new();

    let norm_full = normalize_name(&app.name);
    if norm_full.len() >= 3 {
        exact_names.push(norm_full.clone());
    }

    let stripped = strip_version_suffix(&norm_full);
    if stripped.len() >= 3 && !exact_names.contains(&stripped) {
        exact_names.push(stripped.clone());
    }

    let compact = stripped.replace(' ', "");
    if compact.len() >= 3 && !exact_names.contains(&compact) {
        exact_names.push(compact);
    }

    let install_dir_name = app.install_location.as_deref().and_then(|loc| {
        let trimmed = loc.trim_end_matches(['\\', '/']);
        trimmed
            .rsplit(['\\', '/'])
            .next()
            .map(normalize_name)
            .filter(|s| s.len() >= 3 && !STOP_WORDS.contains(&s.as_str()))
    });

    if let Some(dir_name) = &install_dir_name {
        if !exact_names.contains(dir_name) {
            exact_names.push(dir_name.clone());
        }
    }

    let mut publisher_names = Vec::new();
    let norm_pub = normalize_name(&app.publisher);
    if norm_pub.len() >= 4 && !STOP_WORDS.contains(&norm_pub.as_str()) {
        let pub_first = norm_pub
            .split_whitespace()
            .filter(|w| !STOP_WORDS.contains(w))
            .collect::<Vec<_>>()
            .join(" ");
        if pub_first.len() >= 4 {
            publisher_names.push(pub_first);
        }
    }

    let significant_tokens = stripped
        .split_whitespace()
        .filter(|w| w.len() >= 4 && !STOP_WORDS.contains(w))
        .map(String::from)
        .collect();

    MatchProfile {
        exact_names,
        publisher_names,
        significant_tokens,
        install_dir_name,
    }
}

/// Evaluates whether a candidate folder or registry key name belongs to the uninstalled app.
pub fn evaluate_candidate(candidate_name: &str, profile: &MatchProfile) -> Option<MatchDecision> {
    let norm = normalize_name(candidate_name);
    if norm.len() < 3 || STOP_WORDS.contains(&norm.as_str()) {
        return None;
    }
    let compact = norm.replace(' ', "");

    // 1. Exact match with app name or install directory name -> High confidence (Safe)
    if profile
        .exact_names
        .iter()
        .any(|e| *e == norm || e.replace(' ', "") == compact)
    {
        return Some(MatchDecision {
            risk: RiskLevel::Safe,
            reason: "与应用名称或安装目录完全匹配".into(),
            selected_by_default: true,
        });
    }

    // 2. Candidate contains the full app name (e.g., "DiscordPTB" or "7-Zip Cache") -> Moderate
    if profile
        .exact_names
        .iter()
        .any(|e| e.len() >= 5 && (norm.contains(e) || compact.contains(&e.replace(' ', ""))))
    {
        return Some(MatchDecision {
            risk: RiskLevel::Moderate,
            reason: "名称包含完整应用标识".into(),
            selected_by_default: true,
        });
    }

    // 3. Significant token match -> Needs manual review (not checked by default)
    if let Some(tok) = profile
        .significant_tokens
        .iter()
        .find(|t| t.len() >= 5 && norm.split_whitespace().any(|w| w == t.as_str()))
    {
        return Some(MatchDecision {
            risk: RiskLevel::Review,
            reason: format!("匹配到关联关键词 \"{tok}\"，建议人工确认"),
            selected_by_default: false,
        });
    }

    // 4. Publisher directory match -> Needs manual review (other apps from same publisher may live here)
    if let Some(pub_name) = profile
        .publisher_names
        .iter()
        .find(|p| *p == &norm)
    {
        return Some(MatchDecision {
            risk: RiskLevel::Review,
            reason: format!("匹配到发行商目录 \"{pub_name}\"，请确认无其他同厂商软件"),
            selected_by_default: false,
        });
    }

    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::AppSource;

    fn sample_app() -> InstalledApp {
        InstalledApp {
            id: "test-1".into(),
            name: "Visual Studio Code 1.96.2".into(),
            version: "1.96.2".into(),
            publisher: "Microsoft Corporation".into(),
            install_date: Some("2026-01-15".into()),
            install_location: Some("C:\\Users\\Dev\\AppData\\Local\\Programs\\Microsoft VS Code".into()),
            uninstall_string: None,
            quiet_uninstall_string: None,
            registry_key: "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\VSCode".into(),
            estimated_size_kb: 380_000,
            source: AppSource::RegistryCurrentUser,
            is_system_component: false,
            is_windows_installer: false,
            url_info_about: None,
            tracked_install_id: None,
        }
    }

    #[test]
    fn matches_exact_and_ignores_stop_words() {
        let profile = build_match_profile(&sample_app());
        let exact = evaluate_candidate("Microsoft VS Code", &profile).unwrap();
        assert_eq!(exact.risk, RiskLevel::Safe);
        assert!(exact.selected_by_default);

        // "Microsoft" alone is a stop word and must NOT match
        assert!(evaluate_candidate("Microsoft", &profile).is_none());
        assert!(evaluate_candidate("Windows", &profile).is_none());
    }
}
