//! Amounts are integers in the smallest unit. They cross into JavaScript as
//! strings, because token amounts pass 2^53 quickly.

use serde::{de::Error, Deserialize, Deserializer, Serializer};

pub fn serialize<S: Serializer>(value: &u64, serializer: S) -> Result<S::Ok, S::Error> {
    serializer.serialize_str(&value.to_string())
}

pub fn deserialize<'de, D: Deserializer<'de>>(deserializer: D) -> Result<u64, D::Error> {
    let text = String::deserialize(deserializer)?;
    // u64::from_str accepts a leading "+", which an amount field should not.
    if text.is_empty() || !text.bytes().all(|b| b.is_ascii_digit()) {
        return Err(D::Error::custom("amount must be a whole number"));
    }
    text.parse().map_err(D::Error::custom)
}
