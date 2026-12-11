# Cognito user pool for apps/web/src/lib/auth.ts: Authorization Code + PKCE against the hosted
# UI (/oauth2/authorize, /oauth2/token, /logout), redirect <origin>/auth/callback, logout to
# <origin>/. The API verifies access tokens (issuer, token_use=access, client_id).

resource "aws_cognito_user_pool" "this" {
  name           = local.name
  user_pool_tier = var.cognito_user_pool_tier

  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]

  username_configuration {
    case_sensitive = false
  }

  deletion_protection = var.cognito_deletion_protection ? "ACTIVE" : "INACTIVE"
  mfa_configuration   = "OFF"

  password_policy {
    minimum_length                   = 12
    require_lowercase                = true
    require_uppercase                = true
    require_numbers                  = true
    require_symbols                  = true
    temporary_password_validity_days = 3
  }

  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }

  admin_create_user_config {
    allow_admin_create_user_only = false
  }

  verification_message_template {
    default_email_option = "CONFIRM_WITH_CODE"
  }

  user_attribute_update_settings {
    attributes_require_verification_before_update = ["email"]
  }

  schema {
    name                     = "email"
    attribute_data_type      = "String"
    required                 = true
    mutable                  = true
    developer_only_attribute = false

    string_attribute_constraints {
      min_length = 0
      max_length = 2048
    }
  }

  # COGNITO_DEFAULT is limited to a small number of emails per day (see README). Switch to SES
  # by setting cognito_email_from once the SES identity is verified and out of the sandbox.
  email_configuration {
    email_sending_account = local.cognito_uses_ses ? "DEVELOPER" : "COGNITO_DEFAULT"
    source_arn            = local.cognito_uses_ses ? one(aws_sesv2_email_identity.domain[*].arn) : null
    from_email_address    = local.cognito_uses_ses ? var.cognito_email_from : null
  }

  user_pool_add_ons {
    advanced_security_mode = "OFF"
  }
}

# ----- Social identity providers (only when configured) ---------------------------------------
# Names must match the identity_provider values the web app sends: "Google", "SignInWithApple".

resource "aws_cognito_identity_provider" "google" {
  count = local.google_enabled ? 1 : 0

  user_pool_id  = aws_cognito_user_pool.this.id
  provider_name = "Google"
  provider_type = "Google"

  provider_details = {
    client_id        = var.google_client_id
    client_secret    = var.google_client_secret
    authorize_scopes = "openid email profile"
  }

  attribute_mapping = {
    email          = "email"
    email_verified = "email_verified"
    username       = "sub"
  }

  lifecycle {
    precondition {
      condition     = var.google_client_secret != null
      error_message = "google_client_secret must be set when google_client_id is set."
    }
  }
}

resource "aws_cognito_identity_provider" "apple" {
  count = local.apple_enabled ? 1 : 0

  user_pool_id  = aws_cognito_user_pool.this.id
  provider_name = "SignInWithApple"
  provider_type = "SignInWithApple"

  provider_details = {
    client_id        = var.apple_services_id
    team_id          = var.apple_team_id
    key_id           = var.apple_key_id
    private_key      = var.apple_private_key
    authorize_scopes = "email name"
  }

  attribute_mapping = {
    email          = "email"
    email_verified = "email_verified"
    username       = "sub"
  }

  lifecycle {
    precondition {
      condition     = var.apple_private_key != null
      error_message = "apple_private_key must be set when the other apple_* values are set."
    }
  }
}

# ----- Public app client for the web app ------------------------------------------------------

resource "aws_cognito_user_pool_client" "web" {
  name         = "${local.name}-web"
  user_pool_id = aws_cognito_user_pool.this.id

  generate_secret                      = false
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_scopes                 = ["openid", "email", "profile"]

  callback_urls = [for o in local.allowed_origins : "${o}/auth/callback"]
  logout_urls   = [for o in local.allowed_origins : "${o}/"]

  supported_identity_providers = concat(
    ["COGNITO"],
    aws_cognito_identity_provider.google[*].provider_name,
    aws_cognito_identity_provider.apple[*].provider_name,
  )

  # The hosted UI handles sign-in; the SPA only exchanges codes and refresh tokens.
  explicit_auth_flows = ["ALLOW_REFRESH_TOKEN_AUTH"]

  enable_token_revocation       = true
  prevent_user_existence_errors = "ENABLED"

  access_token_validity  = 60
  id_token_validity      = 60
  refresh_token_validity = 30

  token_validity_units {
    access_token  = "minutes"
    id_token      = "minutes"
    refresh_token = "days"
  }
}

# ----- Hosted UI domain -----------------------------------------------------------------------
# Prefix domain by default; auth.<site_domain> instead when DNS is managed. Only one of the two
# is created so switching is an explicit replacement.

resource "aws_cognito_user_pool_domain" "prefix" {
  count = local.custom_auth_domain ? 0 : 1

  domain                = local.cognito_domain_prefix
  user_pool_id          = aws_cognito_user_pool.this.id
  managed_login_version = var.cognito_managed_login_version
}

resource "aws_cognito_user_pool_domain" "custom" {
  count = local.custom_auth_domain ? 1 : 0

  domain                = "auth.${var.site_domain}"
  user_pool_id          = aws_cognito_user_pool.this.id
  certificate_arn       = aws_acm_certificate_validation.this[0].certificate_arn
  managed_login_version = var.cognito_managed_login_version

  # Cognito requires the parent domain (site_domain) to resolve before a custom domain is added.
  depends_on = [aws_route53_record.site]
}

# Managed login (version 2) renders only after a style exists for the app client.
resource "aws_cognito_managed_login_branding" "web" {
  count = var.cognito_managed_login_version == 2 ? 1 : 0

  user_pool_id                = aws_cognito_user_pool.this.id
  client_id                   = aws_cognito_user_pool_client.web.id
  use_cognito_provided_values = true
}
