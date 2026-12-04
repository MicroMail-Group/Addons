use micromail_sdk::prelude::*;
use serde::Deserialize;

#[derive(Debug, Deserialize)]
struct AntivirusConfig {
    #[serde(default = "default_true")]
    block_executables: bool,
    #[serde(default = "default_true")]
    block_macros: bool,
    #[serde(default = "default_max_mb")]
    max_attachment_mb: f64,
    #[serde(default)]
    custom_blocked_extensions: String,
    #[serde(default = "default_action")]
    action_on_threat: String, // "reject" or "spam"
}

impl Default for AntivirusConfig {
    fn default() -> Self {
        Self {
            block_executables: true,
            block_macros: true,
            max_attachment_mb: default_max_mb(),
            custom_blocked_extensions: String::new(),
            action_on_threat: default_action(),
        }
    }
}

fn default_true() -> bool {
    true
}

fn default_max_mb() -> f64 {
    25.0
}

fn default_action() -> String {
    "reject".to_string()
}

// Dangerous executable & script extensions commonly used for malware delivery
const RISKY_EXTENSIONS: &[&str] = &[
    ".exe", ".bat", ".cmd", ".scr", ".vbs", ".js", ".hta", ".pif",
    ".cpl", ".iso", ".img", ".jar", ".wsf", ".ps1", ".reg", ".lnk", ".msi",
];

const MACRO_EXTENSIONS: &[&str] = &[".docm", ".xlsm", ".pptm", ".dotm", ".xltm"];

// Standard EICAR anti-virus test signature
const EICAR_SIGNATURE: &str = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";

fn push_unique(tags: &mut Vec<String>, tag: String) {
    if !tags.contains(&tag) {
        tags.push(tag);
    }
}

fn scan_email_for_threats(email: InboundEmail, config: AntivirusConfig) -> HookOutput {
    let mut threat_detected = false;
    let mut threat_tags = Vec::new();

    // Community MalwareBazaar SHA-256 hash hits injected by MicroMail host
    if let Some(malware_hits) = email.headers.get("X-MicroMail-Malware-Hashes") {
        if !malware_hits.trim().is_empty() {
            threat_detected = true;
            push_unique(&mut threat_tags, "virus-detected:malwarebazaar-hash".to_string());
        }
    }

    // Scan for EICAR anti-virus test file signature in email body
    if email.body_text.contains(EICAR_SIGNATURE) {
        threat_detected = true;
        push_unique(&mut threat_tags, "virus-detected:EICAR-Test-Signature".to_string());
    }

    let custom_exts: Vec<String> = config
        .custom_blocked_extensions
        .split(',')
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .map(|s| if s.starts_with('.') { s } else { format!(".{}", s) })
        .collect();

    let max_bytes = if config.max_attachment_mb > 0.0 {
        (config.max_attachment_mb * 1024.0 * 1024.0) as i64
    } else {
        0
    };

    // Scan attachments for policy violations, dangerous extensions & evasion techniques
    for att in &email.attachments {
        let name_lower = att.filename.trim().to_ascii_lowercase();

        if max_bytes > 0 && att.size > max_bytes {
            threat_detected = true;
            push_unique(&mut threat_tags, "policy-blocked:size-limit".to_string());
        }

        for ext in &custom_exts {
            if name_lower.ends_with(ext) {
                threat_detected = true;
                push_unique(&mut threat_tags, format!("policy-blocked:{}", ext));
            }
        }

        if config.block_macros {
            for ext in MACRO_EXTENSIONS {
                if name_lower.ends_with(ext) {
                    threat_detected = true;
                    push_unique(&mut threat_tags, format!("policy-blocked:macro-{}", ext));
                    break;
                }
            }
        }

        if config.block_executables {
            for ext in RISKY_EXTENSIONS {
                if name_lower.ends_with(ext) {
                    threat_detected = true;
                    push_unique(&mut threat_tags, format!("blocked-executable:{}", ext));
                    break;
                }
            }

            // Check double extensions evasion (e.g., "invoice.pdf.exe" or "doc.docx.scr")
            let parts: Vec<&str> = name_lower.split('.').collect();
            if parts.len() > 2 {
                let last_ext = format!(".{}", parts.last().unwrap_or(&""));
                let prev_ext = parts[parts.len() - 2];
                if RISKY_EXTENSIONS.contains(&last_ext.as_str())
                    && matches!(prev_ext, "pdf" | "doc" | "docx" | "xls" | "xlsx" | "jpg" | "png")
                {
                    threat_detected = true;
                    push_unique(&mut threat_tags, "evasion:double-extension".to_string());
                }
            }
        }
    }

    if threat_detected {
        if config.action_on_threat == "reject" {
            HookOutput::reject()
                .with_tags(threat_tags)
                .with_tag("malware-blocked")
        } else {
            HookOutput::spam(1.0)
                .with_tags(threat_tags)
                .with_tag("malware-quarantine")
        }
    } else {
        HookOutput::accept().with_tag("antivirus-clean")
    }
}

micromail_sdk::main_inbound_pre_store!(scan_email_for_threats, AntivirusConfig);

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn base_email() -> InboundEmail {
        InboundEmail {
            from: "sender@example.com".to_string(),
            to: vec!["me@example.com".to_string()],
            subject: "Files".to_string(),
            headers: HashMap::new(),
            body_text: "Attached.".to_string(),
            raw_blob_path: None,
            attachments: vec![],
        }
    }

    #[test]
    fn blocks_malwarebazaar_hash_hit() {
        let mut email = base_email();
        email.headers.insert(
            "X-MicroMail-Malware-Hashes".to_string(),
            "malwarebazaar:sha256=deadbeef".to_string(),
        );
        let out = scan_email_for_threats(email, AntivirusConfig::default());
        assert_eq!(out.action, Action::Reject);
        assert!(out.tags.contains(&"virus-detected:malwarebazaar-hash".to_string()));
    }

    #[test]
    fn enforces_attachment_size_and_macro_policy() {
        let mut email = base_email();
        email.attachments.push(micromail_sdk::AttachmentData {
            filename: "report.xlsm".to_string(),
            content_type: "application/vnd.ms-excel.sheet.macroEnabled.12".to_string(),
            size: 30 * 1024 * 1024,
            path: "2026/12/report.xlsm".to_string(),
        });
        let out = scan_email_for_threats(email, AntivirusConfig::default());
        assert_eq!(out.action, Action::Reject);
        assert!(out.tags.contains(&"policy-blocked:size-limit".to_string()));
        assert!(out.tags.contains(&"policy-blocked:macro-.xlsm".to_string()));
    }
}
