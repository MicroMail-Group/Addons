use micromail_sdk::prelude::*;
use serde::Deserialize;

#[derive(Debug, Deserialize)]
struct PhishingConfig {
    #[serde(default = "default_threshold")]
    quarantine_threshold: f64,
    #[serde(default = "default_true")]
    check_threat_intel: bool,
}

impl Default for PhishingConfig {
    fn default() -> Self {
        Self {
            quarantine_threshold: default_threshold(),
            check_threat_intel: true,
        }
    }
}

fn default_threshold() -> f64 {
    0.75
}

fn default_true() -> bool {
    true
}

fn extract_email_domain(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    let candidate = if let (Some(start), Some(end)) = (trimmed.rfind('<'), trimmed.rfind('>')) {
        if end > start {
            &trimmed[start + 1..end]
        } else {
            trimmed
        }
    } else {
        trimmed
    };
    let at = candidate.rfind('@')?;
    let dom = candidate[at + 1..]
        .trim()
        .trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != '.' && c != '-')
        .to_ascii_lowercase();
    if dom.is_empty() {
        None
    } else {
        Some(dom.strip_prefix("www.").unwrap_or(&dom).to_string())
    }
}

fn extract_url_host(raw_url: &str) -> Option<String> {
    let lower = raw_url.trim().to_ascii_lowercase();
    let rest = lower
        .strip_prefix("https://")
        .or_else(|| lower.strip_prefix("http://"))?;
    let host_port = rest.split(['/', '?', '#']).next()?;
    let host = host_port.split(':').next()?.trim();
    if host.is_empty() {
        None
    } else {
        Some(host.strip_prefix("www.").unwrap_or(host).to_string())
    }
}

fn is_ipv4_host(host: &str) -> bool {
    let parts: Vec<&str> = host.split('.').collect();
    if parts.len() != 4 {
        return false;
    }
    parts.iter().all(|p| p.parse::<u8>().is_ok())
}

fn push_unique_tag(tags: &mut Vec<String>, tag: &str) {
    if !tags.iter().any(|t| t == tag) {
        tags.push(tag.to_string());
    }
}

fn evaluate_email(email: InboundEmail, config: PhishingConfig) -> HookOutput {
    let mut score = 0.0;
    let mut tags = Vec::new();

    let threshold = if config.quarantine_threshold > 0.0 {
        config.quarantine_threshold
    } else {
        0.75
    };

    // Community threat-intel feeds synced by MicroMail host (OpenPhish, URLhaus, Phishing.Database)
    if config.check_threat_intel {
        if let Some(intel) = email.headers.get("X-MicroMail-Threat-Intel") {
            if !intel.trim().is_empty() {
                score += 0.85;
                push_unique_tag(&mut tags, "threat-intel-hit");
                push_unique_tag(&mut tags, "phishing-threat");
            }
        }
    }

    // SPF / DKIM failures
    if let Some(auth_results) = email.headers.get("Authentication-Results") {
        let lower = auth_results.to_ascii_lowercase();
        if lower.contains("dkim=fail") {
            score += 0.35;
            push_unique_tag(&mut tags, "dkim-fail");
        }
        if lower.contains("spf=fail") {
            score += 0.35;
            push_unique_tag(&mut tags, "spf-fail");
        }
    }

    // Reply-To vs From domain mismatch
    if let Some(reply_to) = email.headers.get("Reply-To") {
        if let (Some(from_dom), Some(reply_dom)) =
            (extract_email_domain(&email.from), extract_email_domain(reply_to))
        {
            if from_dom != reply_dom {
                score += 0.30;
                push_unique_tag(&mut tags, "spoof-mismatch");
            }
        }
    }

    let html_links = email
        .headers
        .get("X-MicroMail-HTML-Links")
        .map(String::as_str)
        .unwrap_or("");

    // Punycode lookalike domains (xn--)
    let combined_domains = format!(
        "{} {} {} {}",
        email.from,
        email.headers.get("Reply-To").map(String::as_str).unwrap_or(""),
        email.body_text,
        html_links
    )
    .to_ascii_lowercase();
    if combined_domains.contains("xn--") {
        score += 0.40;
        push_unique_tag(&mut tags, "punycode-lookalike");
    }

    // IP-literal URLs and deceptive HTML link mismatches
    for line in html_links.lines() {
        if let Some((href, anchor_text)) = line.split_once('|') {
            if let Some(href_host) = extract_url_host(href) {
                if is_ipv4_host(&href_host) {
                    score += 0.40;
                    push_unique_tag(&mut tags, "ip-url");
                }
                if let Some(text_host) = extract_url_host(anchor_text) {
                    if text_host != href_host && !href_host.ends_with(&format!(".{}", text_host)) {
                        score += 0.55;
                        push_unique_tag(&mut tags, "link-mismatch");
                        push_unique_tag(&mut tags, "phishing-threat");
                    }
                }
            }
        }
    }

    // Also scan plain-text body for IP-literal HTTP/HTTPS links
    for token in email.body_text.split_whitespace() {
        if let Some(host) = extract_url_host(token) {
            if is_ipv4_host(&host) {
                score += 0.40;
                push_unique_tag(&mut tags, "ip-url");
                break;
            }
        }
    }

    // High-risk executable/script attachments
    let dangerous_exts = [
        ".exe", ".scr", ".bat", ".cmd", ".vbs", ".js", ".hta", ".iso", ".lnk", ".ps1",
    ];
    for att in &email.attachments {
        let lower_name = att.filename.to_ascii_lowercase();
        if dangerous_exts.iter().any(|ext| lower_name.ends_with(ext)) {
            score += 0.60;
            push_unique_tag(&mut tags, "dangerous-attachment");
            break;
        }
    }

    if score > 1.0 {
        score = 1.0;
    }

    if score >= 0.35 {
        push_unique_tag(&mut tags, "phishing-threat");
    }

    if score >= threshold {
        HookOutput::spam(score).with_tags(tags)
    } else {
        HookOutput::accept().with_score(score).with_tags(tags)
    }
}

micromail_sdk::main_inbound_pre_store!(evaluate_email, PhishingConfig);

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn base_email() -> InboundEmail {
        InboundEmail {
            from: "Support <support@trusted.com>".to_string(),
            to: vec!["user@example.com".to_string()],
            subject: "Account Notice".to_string(),
            headers: HashMap::new(),
            body_text: "Hello".to_string(),
            raw_blob_path: None,
            attachments: vec![],
        }
    }

    #[test]
    fn flags_community_threat_intel_hit() {
        let mut email = base_email();
        email.headers.insert(
            "X-MicroMail-Threat-Intel".to_string(),
            "openphish:host=evil-login.example".to_string(),
        );
        let out = evaluate_email(email, PhishingConfig::default());
        assert_eq!(out.action, Action::Spam);
        assert!(out.tags.contains(&"threat-intel-hit".to_string()));
        assert!(out.tags.contains(&"phishing-threat".to_string()));
    }

    #[test]
    fn flags_link_mismatch_and_reply_to_spoof() {
        let mut email = base_email();
        email.headers.insert("Reply-To".to_string(), "scam@evil.org".to_string());
        email.headers.insert(
            "X-MicroMail-HTML-Links".to_string(),
            "https://evil-login.org/signin|https://paypal.com/signin".to_string(),
        );
        let out = evaluate_email(email, PhishingConfig::default());
        assert_eq!(out.action, Action::Spam);
        assert!(out.tags.contains(&"spoof-mismatch".to_string()));
        assert!(out.tags.contains(&"link-mismatch".to_string()));
    }

    #[test]
    fn accepts_clean_email() {
        let out = evaluate_email(base_email(), PhishingConfig::default());
        assert_eq!(out.action, Action::Accept);
        assert!(out.tags.is_empty());
    }
}
