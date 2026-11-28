use crate::error::Result;
use crate::models::{SystemSnapshot, TrackedInstallation};
use chrono::Utc;
use std::fs;
use std::path::{Path, PathBuf};
use uuid::Uuid;

/// Computes the filesystem and registry delta between a baseline snapshot and a post-install snapshot.
pub fn compute_snapshot_diff(
    app_name: String,
    installer_path: String,
    before: &SystemSnapshot,
    after: &SystemSnapshot,
) -> TrackedInstallation {
    let mut created_directories = Vec::new();
    let mut created_files = Vec::new();
    let mut total_size_bytes: u64 = 0;

    for (path, size) in &after.fs_entries {
        if !before.fs_entries.contains_key(path) {
            if *size == 0 && looks_like_dir(path, &after.fs_entries) {
                created_directories.push(path.clone());
            } else {
                created_files.push(path.clone());
                total_size_bytes = total_size_bytes.saturating_add(*size);
            }
        }
    }

    let created_registry_keys: Vec<String> = after
        .registry_keys
        .difference(&before.registry_keys)
        .cloned()
        .collect();

    TrackedInstallation {
        id: Uuid::new_v4().to_string(),
        app_name,
        installer_path,
        tracked_at: Utc::now(),
        created_directories,
        created_files,
        created_registry_keys,
        total_size_bytes,
    }
}

fn looks_like_dir(path: &str, entries: &std::collections::BTreeMap<String, u64>) -> bool {
    let prefix_win = format!("{path}\\");
    let prefix_unix = format!("{path}/");
    entries
        .keys()
        .any(|k| k.starts_with(&prefix_win) || k.starts_with(&prefix_unix))
        || Path::new(path).extension().is_none()
}

/// Manages persistence of tracked installation records in JSON.
pub struct TrackerStore {
    store_path: PathBuf,
}

impl TrackerStore {
    pub fn new(store_path: PathBuf) -> Self {
        Self { store_path }
    }

    pub fn default_path() -> PathBuf {
        let base = dirs::data_local_dir().unwrap_or_else(|| PathBuf::from("."));
        base.join("CleanSweep").join("tracked_installations.json")
    }

    pub fn load_all(&self) -> Result<Vec<TrackedInstallation>> {
        if !self.store_path.exists() {
            return Ok(Vec::new());
        }
        let raw = fs::read_to_string(&self.store_path)?;
        if raw.trim().is_empty() {
            return Ok(Vec::new());
        }
        let items: Vec<TrackedInstallation> = serde_json::from_str(&raw)?;
        Ok(items)
    }

    pub fn save_all(&self, items: &[TrackedInstallation]) -> Result<()> {
        if let Some(parent) = self.store_path.parent() {
            fs::create_dir_all(parent)?;
        }
        let json = serde_json::to_string_pretty(items)?;
        fs::write(&self.store_path, json)?;
        Ok(())
    }

    pub fn add(&self, item: TrackedInstallation) -> Result<TrackedInstallation> {
        let mut items = self.load_all()?;
        items.insert(0, item.clone());
        self.save_all(&items)?;
        Ok(item)
    }

    pub fn remove(&self, id: &str) -> Result<Option<TrackedInstallation>> {
        let mut items = self.load_all()?;
        let pos = items.iter().position(|x| x.id == id);
        if let Some(idx) = pos {
            let removed = items.remove(idx);
            self.save_all(&items)?;
            Ok(Some(removed))
        } else {
            Ok(None)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::{BTreeMap, BTreeSet};

    #[test]
    fn computes_diff_and_persists_tracked_installs() {
        let mut before_fs = BTreeMap::new();
        before_fs.insert("C:\\Program Files\\ExistingApp".into(), 0);
        before_fs.insert("C:\\Program Files\\ExistingApp\\app.exe".into(), 1024);

        let mut after_fs = before_fs.clone();
        after_fs.insert("C:\\Program Files\\NewTool".into(), 0);
        after_fs.insert("C:\\Program Files\\NewTool\\tool.exe".into(), 4096);
        after_fs.insert("C:\\Program Files\\NewTool\\config.ini".into(), 256);

        let mut before_reg = BTreeSet::new();
        before_reg.insert("HKCU\\Software\\ExistingApp".into());

        let mut after_reg = before_reg.clone();
        after_reg.insert("HKCU\\Software\\NewTool".into());

        let before = SystemSnapshot {
            taken_at: Utc::now(),
            watch_paths: vec!["C:\\Program Files".into()],
            fs_entries: before_fs,
            registry_keys: before_reg,
        };
        let after = SystemSnapshot {
            taken_at: Utc::now(),
            watch_paths: vec!["C:\\Program Files".into()],
            fs_entries: after_fs,
            registry_keys: after_reg,
        };

        let diff = compute_snapshot_diff(
            "NewTool".into(),
            "C:\\Downloads\\NewToolSetup.exe".into(),
            &before,
            &after,
        );

        assert_eq!(diff.created_directories, vec!["C:\\Program Files\\NewTool"]);
        assert_eq!(diff.created_files.len(), 2);
        assert_eq!(diff.created_registry_keys, vec!["HKCU\\Software\\NewTool"]);
        assert_eq!(diff.total_size_bytes, 4352);

        let dir = tempfile::tempdir().unwrap();
        let store = TrackerStore::new(dir.path().join("tracked.json"));
        store.add(diff.clone()).unwrap();
        let loaded = store.load_all().unwrap();
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].app_name, "NewTool");

        store.remove(&diff.id).unwrap();
        assert!(store.load_all().unwrap().is_empty());
    }
}
