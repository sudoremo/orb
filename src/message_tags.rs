//! Tags on mail.
//!
//! A message has the tags its highlight rules give it (`tags:` on a rule,
//! worked out as the message is shown and stored nowhere) and the tags put on
//! it by hand, which it carries as IMAP keywords so that every machine and
//! every other client sees them. A tag is a name here, the one a task's tag
//! has: a task made from the message takes the tags of that name.
//!
//! A keyword is an atom: ASCII, no spaces, none of `( ) { % * " \ ]`. A tag
//! name is anything a person types. So the keyword is [`KEYWORD_PREFIX`] and
//! the name's UTF-8, letters, digits and `-` as they are and every other byte
//! as `_` and two hex digits: `Über uns` is `OrbTag__c3_9cber_20uns`. Servers
//! compare keywords without regard to case and some hand them back in the
//! case they first saw, so tags are compared the same way.

/// What every tag keyword starts with.
pub const KEYWORD_PREFIX: &str = "OrbTag_";

/// The keyword that carries the tag `name`, or `None` for a name of nothing
/// but space.
pub fn keyword(name: &str) -> Option<String> {
    let name = name.trim();
    if name.is_empty() {
        return None;
    }
    let mut keyword = String::from(KEYWORD_PREFIX);
    for byte in name.bytes() {
        if byte.is_ascii_alphanumeric() || byte == b'-' {
            keyword.push(char::from(byte));
        } else {
            keyword.push_str(&format!("_{byte:02x}"));
        }
    }
    Some(keyword)
}

/// The tag a keyword carries, or `None` for a flag that is no tag of ours or
/// not one this build can read.
pub fn name_of(flag: &str) -> Option<String> {
    let head = flag.get(..KEYWORD_PREFIX.len())?;
    if !head.eq_ignore_ascii_case(KEYWORD_PREFIX) {
        return None;
    }
    let mut bytes = Vec::new();
    let mut rest = flag[KEYWORD_PREFIX.len()..].bytes();
    while let Some(byte) = rest.next() {
        if byte == b'_' {
            let hex = [rest.next()?, rest.next()?];
            bytes.push(u8::from_str_radix(std::str::from_utf8(&hex).ok()?, 16).ok()?);
        } else if byte.is_ascii_alphanumeric() || byte == b'-' {
            bytes.push(byte);
        } else {
            return None;
        }
    }
    let name = String::from_utf8(bytes).ok()?;
    (!name.trim().is_empty()).then_some(name)
}

/// The tags a message's flags carry, in the order of the flags.
pub fn names(flags: &[String]) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    for name in flags.iter().filter_map(|flag| name_of(flag)) {
        add(&mut names, &name);
    }
    names
}

/// Whether two names are the same tag.
pub fn same(a: &str, b: &str) -> bool {
    a.trim().to_lowercase() == b.trim().to_lowercase()
}

/// Add a tag to a list that does not have it yet.
pub fn add(names: &mut Vec<String>, name: &str) {
    let name = name.trim();
    if !name.is_empty() && !names.iter().any(|have| same(have, name)) {
        names.push(name.to_string());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_survives_the_keyword_whatever_it_holds() {
        for name in [
            "work",
            "Über uns",
            "a_b",
            "2026-Q4",
            "to do (later)",
            "100%",
            "日本",
        ] {
            let keyword = keyword(name).expect("a keyword");
            assert!(
                keyword
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'),
                "{keyword} is an atom"
            );
            assert_eq!(name_of(&keyword).as_deref(), Some(name));
        }
        assert_eq!(keyword("work").as_deref(), Some("OrbTag_work"));
        assert_eq!(
            keyword(" Über uns ").as_deref(),
            Some("OrbTag__c3_9cber_20uns")
        );
        assert_eq!(keyword("  "), None);
    }

    #[test]
    fn only_a_keyword_of_ours_that_can_be_read_is_a_tag() {
        assert_eq!(name_of("\\Seen"), None);
        assert_eq!(name_of("$Forwarded"), None);
        assert_eq!(name_of("OrbTag_"), None);
        assert_eq!(name_of("OrbTag__zz"), None);
        assert_eq!(name_of("OrbTag__c"), None);
        assert_eq!(name_of("OrbTag__ff"), None, "not UTF-8");
        assert_eq!(name_of("OrbTag_a.b"), None);
        // As a server that folds the case hands it back.
        assert_eq!(name_of("orbtag_work").as_deref(), Some("work"));
        assert_eq!(name_of("ORBTAG__C3_9CBER").as_deref(), Some("ÜBER"));
    }

    #[test]
    fn the_tags_of_a_message_are_those_its_flags_carry_once_each() {
        let flags: Vec<String> = [
            "\\Seen",
            "OrbTag_work",
            "$Forwarded",
            "orbtag_WORK",
            "OrbTag_home",
        ]
        .iter()
        .map(|f| f.to_string())
        .collect();
        assert_eq!(names(&flags), vec!["work", "home"]);
        assert!(same(" Work", "work "));
        assert!(same("Über", "über"));
        assert!(!same("work", "works"));
    }
}
