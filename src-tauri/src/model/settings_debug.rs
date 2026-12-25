use {
    log::warn,
    serde::{Deserialize, Serialize},
    serde_json::Value,
    smbcloud_wallet_core_model::models::environment::Environment,
    tsync::tsync,
};

#[derive(Serialize, Deserialize, Debug)]
#[tsync]
#[serde(rename_all = "lowercase")]
pub enum AirdropEnvironment {
    Development,
    Production,
}

impl std::fmt::Display for AirdropEnvironment {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        let env = match self {
            AirdropEnvironment::Development => "development",
            AirdropEnvironment::Production => "production",
        };
        write!(f, "{}", env)
    }
}

impl AirdropEnvironment {
    pub fn from_value(value: Value) -> Self {
        let env = match serde_json::from_value::<String>(value) {
            Ok(env) => env,
            Err(e) => {
                warn!("Cannot determine airdrop environment: {}", e);
                return AirdropEnvironment::Production;
            }
        };
        match env.as_str() {
            "development" => AirdropEnvironment::Development,
            "production" => AirdropEnvironment::Production,
            _ => {
                warn!(
                    "Cannot determine airdrop environment from '{}'. Default to production.",
                    env
                );
                AirdropEnvironment::Production
            }
        }
    }

    pub fn base_url(&self) -> &'static str {
        match self {
            AirdropEnvironment::Development => dotenv!("API_BASE_URL_LOCAL"),
            AirdropEnvironment::Production => dotenv!("API_BASE_URL"),
        }
    }
}

#[derive(Serialize, Deserialize, Debug)]
#[tsync]
#[serde(rename_all = "lowercase")]
pub enum XlpEnvironment {
    Development,
    Production,
}

impl std::fmt::Display for XlpEnvironment {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        let env = match self {
            XlpEnvironment::Development => "development",
            XlpEnvironment::Production => "production",
        };
        write!(f, "{}", env)
    }
}

impl XlpEnvironment {
    pub fn from_value(value: Value) -> Self {
        let env = match serde_json::from_value::<String>(value) {
            Ok(env) => env,
            Err(e) => {
                warn!("Cannot determine xlp environment: {}", e);
                return XlpEnvironment::Production;
            }
        };
        match env.as_str() {
            "development" => XlpEnvironment::Development,
            "production" => XlpEnvironment::Production,
            _ => {
                warn!(
                    "Cannot determine xlp environment from '{}'. Default to production.",
                    env
                );
                XlpEnvironment::Production
            }
        }
    }

    pub fn base_url(&self) -> &'static str {
        match self {
            XlpEnvironment::Development => dotenv!("XLP_BASE_URL_LOCAL"),
            XlpEnvironment::Production => dotenv!("XLP_BASE_URL"),
        }
    }
}

/// The data API reads mainnet with a live key and devnet with a test key.
pub fn xlp_api_key(network: &Environment) -> &'static str {
    match network {
        Environment::Mainnet => dotenv!("XLP_API_KEY"),
        _ => dotenv!("XLP_API_KEY_TEST"),
    }
}
