use micromail_sdk::prelude::*;
use serde::Deserialize;

#[derive(Debug, Deserialize)]
struct SpamAndPhishingConfig {
    #[serde(default = "default_threshold")]
    threshold: f64,
    #[serde(default = "default_true")]
    enable_spam_heuristics: bool,
    #[serde(default = "default_true")]
    enable_phishing_guard: bool,
    #[serde(default = "default_true")]
    check_threat_intel: bool,
}

impl Default for SpamAndPhishingConfig {
    fn default() -> Self {
        Self {
            threshold: default_threshold(),
            enable_spam_heuristics: true,
            enable_phishing_guard: true,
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

fn evaluate_email(email: InboundEmail, config: SpamAndPhishingConfig) -> HookOutput {
    let mut score = 0.0;
    let mut tags = Vec::new();
    let mut phishing_score = 0.0;

    let threshold = if config.threshold > 0.0 {
        config.threshold
    } else {
        0.75
    };

    // Authentication checks (used by both spam heuristics and phishing guard)
    if let Some(auth_results) = email.headers.get("Authentication-Results") {
        let lower = auth_results.to_ascii_lowercase();
        if lower.contains("dkim=pass") && config.enable_spam_heuristics {
            push_unique_tag(&mut tags, "verified-sender");
            score -= 0.1;
        } else if lower.contains("dkim=fail") {
            push_unique_tag(&mut tags, "dkim-fail");
            if config.enable_spam_heuristics || config.enable_phishing_guard {
                score += 0.35;
            }
            if config.enable_phishing_guard {
                phishing_score += 0.35;
            }
        }
        if lower.contains("spf=fail") && config.enable_phishing_guard {
            push_unique_tag(&mut tags, "spf-fail");
            score += 0.35;
            phishing_score += 0.35;
        }
    }

    // Spam keyword heuristics (can be toggled off independently)
    if config.enable_spam_heuristics {
        let content = format!("{} {}", email.subject, email.body_text).to_lowercase();
        let spam_phrases = [
            "cryptocurrency investment",
            "wire transfer immediately",
            "claim your prize",
            "nigerian prince",
            "viagra",
        ];

        for phrase in &spam_phrases {
            if content.contains(phrase) {
                push_unique_tag(&mut tags, "spam-keyword");
                score += 0.45;
            }
        }
    }

    // Phishing & Spoof Guard checks (can be toggled off independently)
    if config.enable_phishing_guard {
        if config.check_threat_intel {
            if let Some(intel) = email.headers.get("X-MicroMail-Threat-Intel") {
                if !intel.trim().is_empty() {
                    score += 0.85;
                    phishing_score += 0.85;
                    push_unique_tag(&mut tags, "threat-intel-hit");
                    push_unique_tag(&mut tags, "phishing-threat");
                }
            }
        }

        if let Some(reply_to) = email.headers.get("Reply-To") {
            if let (Some(from_dom), Some(reply_dom)) =
                (extract_email_domain(&email.from), extract_email_domain(reply_to))
            {
                if from_dom != reply_dom {
                    score += 0.30;
                    phishing_score += 0.30;
                    push_unique_tag(&mut tags, "spoof-mismatch");
                }
            }
        }

        let html_links = email
            .headers
            .get("X-MicroMail-HTML-Links")
            .map(String::as_str)
            .unwrap_or("");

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
            phishing_score += 0.40;
            push_unique_tag(&mut tags, "punycode-lookalike");
        }

        for line in html_links.lines() {
            if let Some((href, anchor_text)) = line.split_once('|') {
                if let Some(href_host) = extract_url_host(href) {
                    if is_ipv4_host(&href_host) {
                        score += 0.40;
                        phishing_score += 0.40;
                        push_unique_tag(&mut tags, "ip-url");
                    }
                    if let Some(text_host) = extract_url_host(anchor_text) {
                        if text_host != href_host
                            && !href_host.ends_with(&format!(".{}", text_host))
                        {
                            score += 0.55;
                            phishing_score += 0.55;
                            push_unique_tag(&mut tags, "link-mismatch");
                            push_unique_tag(&mut tags, "phishing-threat");
                        }
                    }
                }
            }
        }

        for token in email.body_text.split_whitespace() {
            if let Some(host) = extract_url_host(token) {
                if is_ipv4_host(&host) {
                    score += 0.40;
                    phishing_score += 0.40;
                    push_unique_tag(&mut tags, "ip-url");
                    break;
                }
            }
        }

        let dangerous_exts = [
            ".exe", ".scr", ".bat", ".cmd", ".vbs", ".js", ".hta", ".iso", ".lnk", ".ps1",
        ];
        for att in &email.attachments {
            let lower_name = att.filename.to_ascii_lowercase();
            if dangerous_exts.iter().any(|ext| lower_name.ends_with(ext)) {
                score += 0.60;
                phishing_score += 0.60;
                push_unique_tag(&mut tags, "dangerous-attachment");
                break;
            }
        }

        if phishing_score >= 0.35 {
            push_unique_tag(&mut tags, "phishing-threat");
        }
    }

    if score < 0.0 {
        score = 0.0;
    } else if score > 1.0 {
        score = 1.0;
    }

    if score >= threshold {
        HookOutput::spam(score).with_tags(tags)
    } else {
        HookOutput::accept().with_score(score).with_tags(tags)
    }
}

micromail_sdk::main_inbound_pre_store!(evaluate_email, SpamAndPhishingConfig);

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn base_email() -> InboundEmail {
        InboundEmail {
            from: "Support <support@trusted.com>".to_string(),
            to: vec!["user@example.com".to_string()],
            subject: "Hello".to_string(),
            headers: HashMap::new(),
            body_text: "Normal message".to_string(),
            raw_blob_path: None,
            attachments: vec![],
        }
    }

    #[test]
    fn flags_phishing_when_enabled_and_skips_when_disabled() {
        let mut email = base_email();
        email.headers.insert(
            "X-MicroMail-Threat-Intel".to_string(),
            "openphish:host=evil.example".to_string(),
        );

        let out_enabled = evaluate_email(email.clone(), SpamAndPhishingConfig::default());
        assert_eq!(out_enabled.action, Action::Spam);
        assert!(out_enabled.tags.contains(&"threat-intel-hit".to_string()));

        let mut cfg = SpamAndPhishingConfig::default();
        cfg.enable_phishing_guard = false;
        let out_disabled = evaluate_email(email, cfg);
        assert_eq!(out_disabled.action, Action::Accept);
        assert!(!out_disabled.tags.contains(&"threat-intel-hit".to_string()));
    }

    #[test]
    fn flags_spam_keywords_and_respects_toggle() {
        let mut email = base_email();
        email.body_text = "Claim your prize with wire transfer immediately".to_string();

        let out_enabled = evaluate_email(email.clone(), SpamAndPhishingConfig::default());
        assert_eq!(out_enabled.action, Action::Spam);

        let mut cfg = SpamAndPhishingConfig::default();
        cfg.enable_spam_heuristics = false;
        let out_disabled = evaluate_email(email, cfg);
        assert_eq!(out_disabled.action, Action::Accept);
    }
}
