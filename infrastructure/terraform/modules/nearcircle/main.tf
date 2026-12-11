data "aws_region" "current" {}

resource "random_id" "suffix" {
  byte_length = 3
}

locals {
  name       = "nearcircle-${var.environment}"
  region     = data.aws_region.current.region
  is_staging = var.environment == "staging"

  # Bucket names must be globally unique; a random suffix avoids putting the account ID in names.
  web_bucket_name   = "${local.name}-web-${random_id.suffix.hex}"
  media_bucket_name = "${local.name}-media-${random_id.suffix.hex}"

  # Lambda function name is fixed so log group, alarms and IAM can reference it without cycles.
  function_name = "${local.name}-api"
  alias_name    = "live"

  # ----- Hostnames --------------------------------------------------------------------------
  # With manage_dns every hostname is derived from variables. Without it the site uses the
  # CloudFront default hostname, which is only known after the distribution exists.
  site_host   = var.manage_dns ? var.site_domain : aws_cloudfront_distribution.this.domain_name
  site_origin = "https://${local.site_host}"
  site_url    = local.site_origin

  allowed_origins = distinct(concat([local.site_origin], var.local_dev_origins))

  api_custom_host = var.manage_dns ? "api.${var.site_domain}" : null
  api_url         = var.manage_dns ? "https://${local.api_custom_host}" : aws_apigatewayv2_api.http.api_endpoint

  custom_auth_domain    = var.manage_dns && var.cognito_custom_domain_enabled
  cognito_domain_prefix = coalesce(var.cognito_domain_prefix, local.name)
  cognito_host          = local.custom_auth_domain ? "auth.${var.site_domain}" : "${local.cognito_domain_prefix}.auth.${local.region}.amazoncognito.com"

  # Media is served by the same CloudFront distribution under /media/<key>.
  media_base_url = "${local.site_origin}/media"

  # ----- Content Security Policy -----------------------------------------------------------
  # Must not reference the distribution or the API resource (the API's CORS config depends on
  # the distribution's hostname). Without a custom API domain the exact execute-api hostname
  # is not known here, so connect-src allows the regional execute-api wildcard instead.
  csp_api_source = var.manage_dns ? "https://api.${var.site_domain}" : "https://*.execute-api.${local.region}.amazonaws.com"

  web_csp = join("; ", [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self' ${local.csp_api_source} https://${local.cognito_host}",
    "manifest-src 'self'",
    "worker-src 'self'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "upgrade-insecure-requests",
  ])

  # Mirrors the headers the local media server sets (apps/api/src/modules/media.ts).
  media_csp = "default-src 'none'; img-src 'self'; frame-ancestors 'none'"

  permissions_policy = "accelerometer=(), camera=(), geolocation=(self), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()"

  basic_auth_b64 = var.basic_auth_b64 == null ? "" : var.basic_auth_b64

  # ----- Secrets (SSM) ---------------------------------------------------------------------
  # lambda.ts maps the last path segment to an env var: cursor-secret -> CURSOR_SECRET.
  ssm_prefix = "/nearcircle/${var.environment}"

  # ----- Identity providers ----------------------------------------------------------------
  google_enabled = var.google_client_id != ""
  apple_enabled  = var.apple_services_id != "" && var.apple_team_id != "" && var.apple_key_id != ""

  ses_enabled      = var.manage_dns && var.ses_identity_enabled
  cognito_uses_ses = local.ses_enabled && var.cognito_email_from != null
}
