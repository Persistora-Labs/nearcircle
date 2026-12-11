# NearCircle staging: same module as production, protected by edge Basic Auth and noindex.

data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}

locals {
  github_oidc_provider_arn = coalesce(
    var.github_oidc_provider_arn,
    "arn:${data.aws_partition.current.partition}:iam::${data.aws_caller_identity.current.account_id}:oidc-provider/token.actions.githubusercontent.com",
  )
}

module "nearcircle" {
  source = "../../modules/nearcircle"

  environment                = "staging"
  github_repository          = var.github_repository
  github_oidc_subject_prefix = var.github_oidc_subject_prefix
  github_oidc_provider_arn   = local.github_oidc_provider_arn

  basic_auth_b64    = var.staging_basic_auth_b64
  local_dev_origins = var.local_dev_origins

  manage_dns                    = var.manage_dns
  site_domain                   = var.site_domain
  hosted_zone_id                = var.hosted_zone_id
  cognito_custom_domain_enabled = var.cognito_custom_domain_enabled
  ses_identity_enabled          = var.ses_identity_enabled

  dynamodb_deletion_protection = var.dynamodb_deletion_protection
  cognito_deletion_protection  = var.cognito_deletion_protection
  s3_force_destroy             = var.s3_force_destroy

  lambda_memory_mb            = var.lambda_memory_mb
  lambda_timeout_seconds      = var.lambda_timeout_seconds
  lambda_reserved_concurrency = var.lambda_reserved_concurrency
  log_retention_days          = 14
  api_throttling_burst_limit  = var.api_throttling_burst_limit
  api_throttling_rate_limit   = var.api_throttling_rate_limit

  cognito_user_pool_tier        = var.cognito_user_pool_tier
  cognito_managed_login_version = var.cognito_managed_login_version
  cognito_domain_prefix         = var.cognito_domain_prefix
  cognito_email_from            = var.cognito_email_from
  google_client_id              = var.google_client_id
  google_client_secret          = var.google_client_secret
  apple_services_id             = var.apple_services_id
  apple_team_id                 = var.apple_team_id
  apple_key_id                  = var.apple_key_id
  apple_private_key             = var.apple_private_key

  cloudfront_price_class = "PriceClass_100"
  alarm_email            = var.alarm_email
  alarms_enabled         = var.alarms_enabled
}
