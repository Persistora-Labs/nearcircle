# Staging inputs. Secrets (marked sensitive) go in an uncommitted terraform.tfvars only.

variable "staging_basic_auth_b64" {
  description = "SECRET. base64 of \"user:password\" required by CloudFront on every staging request, e.g. printf '%s' 'user:long-random-password' | base64. Required: staging is never public."
  type        = string
  sensitive   = true

  validation {
    condition     = can(regex("^[A-Za-z0-9+/]{8,}={0,2}$", var.staging_basic_auth_b64)) && strcontains(try(base64decode(var.staging_basic_auth_b64), ""), ":")
    error_message = "staging_basic_auth_b64 must be the base64 encoding of \"user:password\"."
  }
}

variable "local_dev_origins" {
  description = "Origins of local dev servers allowed to sign in against staging Cognito and call the staging API (CORS + callback/logout URLs). Set [] to disable."
  type        = list(string)
  default     = ["http://localhost:5173"]
}

variable "github_oidc_provider_arn" {
  description = "ARN of the GitHub OIDC provider from envs/account. null = derive it from the current account (arn:aws:iam::<account>:oidc-provider/token.actions.githubusercontent.com)."
  type        = string
  default     = null
}

variable "github_repository" {
  description = "Repository allowed to deploy (name-based subject; see github_oidc_subject_prefix)."
  type        = string
  default     = "Persistora-Labs/nearcircle"
}

variable "github_oidc_subject_prefix" {
  description = "OIDC subject prefix GitHub uses for the repository (sub_claim_prefix from GET /repos/<owner>/<repo>/actions/oidc/customization/sub). The deploy role trusts <prefix>:environment:staging."
  type        = string
  default     = "repo:Persistora-Labs@364960938/nearcircle@1492153283"
}

variable "manage_dns" {
  description = "Manage ACM, Route 53 records, custom domains and SES for site_domain. Verify domain ownership first."
  type        = bool
  default     = false
}

variable "site_domain" {
  description = "Staging hostname when manage_dns is true (e.g. staging.nearcircle.com)."
  type        = string
  default     = null
}

variable "hosted_zone_id" {
  description = "Existing Route 53 hosted zone containing site_domain (when manage_dns is true)."
  type        = string
  default     = null
}

variable "cognito_custom_domain_enabled" {
  description = "Use auth.<site_domain> for the hosted UI when manage_dns is true."
  type        = bool
  default     = true
}

variable "ses_identity_enabled" {
  description = "Create the SES domain identity + DKIM records when manage_dns is true."
  type        = bool
  default     = true
}

variable "cognito_user_pool_tier" {
  description = "Cognito feature plan (LITE, ESSENTIALS, PLUS)."
  type        = string
  default     = "LITE"
}

variable "cognito_managed_login_version" {
  description = "1 = classic hosted UI (LITE); 2 = managed login (ESSENTIALS/PLUS)."
  type        = number
  default     = 1
}

variable "cognito_domain_prefix" {
  description = "Cognito prefix domain (globally unique per region). null = nearcircle-staging."
  type        = string
  default     = null
}

variable "cognito_email_from" {
  description = "From address for Cognito email via SES (second apply, after SES verification). null = COGNITO_DEFAULT."
  type        = string
  default     = null
}

variable "google_client_id" {
  description = "Google OAuth client ID (empty = no Google sign-in)."
  type        = string
  default     = ""
}

variable "google_client_secret" {
  description = "SECRET. Google OAuth client secret."
  type        = string
  default     = null
  sensitive   = true
}

variable "apple_services_id" {
  description = "Sign in with Apple Services ID (empty = no Apple sign-in)."
  type        = string
  default     = ""
}

variable "apple_team_id" {
  description = "Apple Team ID."
  type        = string
  default     = ""
}

variable "apple_key_id" {
  description = "Sign in with Apple key ID."
  type        = string
  default     = ""
}

variable "apple_private_key" {
  description = "SECRET. Sign in with Apple private key (PEM)."
  type        = string
  default     = null
  sensitive   = true
}

variable "lambda_memory_mb" {
  description = "API Lambda memory (MB)."
  type        = number
  default     = 512
}

variable "lambda_timeout_seconds" {
  description = "API Lambda timeout (s)."
  type        = number
  default     = 10
}

variable "lambda_reserved_concurrency" {
  description = "Reserved concurrency for the API function (null = unreserved)."
  type        = number
  default     = null
}

variable "api_throttling_burst_limit" {
  description = "API Gateway burst limit."
  type        = number
  default     = 20
}

variable "api_throttling_rate_limit" {
  description = "API Gateway steady-state requests per second."
  type        = number
  default     = 10
}

variable "alarm_email" {
  description = "Email for alarm notifications (null = none)."
  type        = string
  default     = null
}

variable "alarms_enabled" {
  description = "Create CloudWatch alarms (about $1.20/month)."
  type        = bool
  default     = true
}

variable "dynamodb_deletion_protection" {
  description = "DynamoDB deletion protection (off in staging so it can be torn down)."
  type        = bool
  default     = false
}

variable "cognito_deletion_protection" {
  description = "Cognito user pool deletion protection."
  type        = bool
  default     = false
}

variable "s3_force_destroy" {
  description = "Allow destroying non-empty buckets."
  type        = bool
  default     = false
}
