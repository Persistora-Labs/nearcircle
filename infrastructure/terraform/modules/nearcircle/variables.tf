# ---------------------------------------------------------------------------------------------
# Environment identity
# ---------------------------------------------------------------------------------------------

variable "environment" {
  description = "Deployed stage. Becomes the API's STAGE and part of every resource name."
  type        = string

  validation {
    condition     = contains(["staging", "production"], var.environment)
    error_message = "environment must be \"staging\" or \"production\" (the API refuses other deployed stages)."
  }
}

variable "github_repository" {
  description = "GitHub repository (owner/name) whose deployment workflow may assume the deploy role."
  type        = string
  default     = "Persistora-Labs/nearcircle"
}

variable "github_oidc_subject_prefix" {
  description = "The repository's OIDC subject prefix, as GitHub reports it in sub_claim_prefix from GET /repos/<owner>/<repo>/actions/oidc/customization/sub. With immutable subjects it is repo:<owner>@<owner_id>/<repo>@<repo_id>. Null means the name-based repo:<github_repository>."
  type        = string
  default     = null

  validation {
    condition     = var.github_oidc_subject_prefix == null || can(regex("^repo:[^:]+$", var.github_oidc_subject_prefix))
    error_message = "github_oidc_subject_prefix must look like repo:<owner>[@id]/<repo>[@id], without the :environment part."
  }
}

variable "github_oidc_provider_arn" {
  description = "ARN of the account-level GitHub Actions OIDC provider (created by envs/account)."
  type        = string

  validation {
    condition     = can(regex("^arn:aws[a-z-]*:iam::[0-9]{12}:oidc-provider/token\\.actions\\.githubusercontent\\.com$", var.github_oidc_provider_arn))
    error_message = "github_oidc_provider_arn must be the ARN of the token.actions.githubusercontent.com OIDC provider."
  }
}

# ---------------------------------------------------------------------------------------------
# Domain / DNS (optional)
# ---------------------------------------------------------------------------------------------

variable "manage_dns" {
  description = "Create the ACM certificate, Route 53 records, custom domains (site, api., auth.) and the SES identity. Requires site_domain and hosted_zone_id. Off by default: the site then uses the CloudFront and API Gateway default hostnames."
  type        = bool
  default     = false
}

variable "site_domain" {
  description = "Hostname of the web app when manage_dns is true, e.g. nearcircle.com or staging.nearcircle.com. The API is served at api.<site_domain> and Cognito at auth.<site_domain>."
  type        = string
  default     = null

  validation {
    condition     = !var.manage_dns || (var.site_domain != null && can(regex("^([a-z0-9]([a-z0-9-]*[a-z0-9])?\\.)+[a-z]{2,}$", coalesce(var.site_domain, "-"))))
    error_message = "site_domain must be a lower-case hostname when manage_dns is true."
  }
}

variable "hosted_zone_id" {
  description = "ID of the existing Route 53 public hosted zone that contains site_domain (required when manage_dns is true)."
  type        = string
  default     = null

  validation {
    condition     = !var.manage_dns || (var.hosted_zone_id != null && var.hosted_zone_id != "")
    error_message = "hosted_zone_id is required when manage_dns is true."
  }
}

variable "cognito_custom_domain_enabled" {
  description = "When manage_dns is true, serve the Cognito hosted UI at auth.<site_domain> instead of the Cognito prefix domain."
  type        = bool
  default     = true
}

variable "ses_identity_enabled" {
  description = "When manage_dns is true, create an SES domain identity for site_domain with Easy DKIM records."
  type        = bool
  default     = true
}

variable "local_dev_origins" {
  description = "Extra browser origins allowed by CORS and as Cognito callback/logout bases, e.g. [\"http://localhost:5173\"]. Use only for staging."
  type        = list(string)
  default     = []

  validation {
    condition     = alltrue([for o in var.local_dev_origins : can(regex("^https?://[^/]+$", o))])
    error_message = "Each origin must be scheme://host[:port] without a path or trailing slash."
  }
}

# ---------------------------------------------------------------------------------------------
# Staging protection
# ---------------------------------------------------------------------------------------------

variable "basic_auth_b64" {
  description = "If set, CloudFront requires HTTP Basic Auth on every request. Value: base64 of \"user:password\" (the part after \"Basic \"). Supply via an uncommitted terraform.tfvars."
  type        = string
  default     = null
  sensitive   = true

  validation {
    condition     = var.basic_auth_b64 == null || (can(regex("^[A-Za-z0-9+/]{8,}={0,2}$", var.basic_auth_b64)) && strcontains(try(base64decode(var.basic_auth_b64), ""), ":"))
    error_message = "basic_auth_b64 must be the base64 encoding of \"user:password\"."
  }
}

# ---------------------------------------------------------------------------------------------
# Data
# ---------------------------------------------------------------------------------------------

variable "dynamodb_deletion_protection" {
  description = "Enable DynamoDB deletion protection on the table."
  type        = bool
  default     = true
}

variable "s3_force_destroy" {
  description = "Allow Terraform to delete non-empty web/media buckets. Keep false outside throwaway environments."
  type        = bool
  default     = false
}

# ---------------------------------------------------------------------------------------------
# API / Lambda
# ---------------------------------------------------------------------------------------------

variable "lambda_memory_mb" {
  description = "API Lambda memory size (MB)."
  type        = number
  default     = 512
}

variable "lambda_timeout_seconds" {
  description = "API Lambda timeout (seconds). API Gateway HTTP APIs cap integrations at 30 s."
  type        = number
  default     = 10

  validation {
    condition     = var.lambda_timeout_seconds >= 1 && var.lambda_timeout_seconds <= 29
    error_message = "lambda_timeout_seconds must be between 1 and 29 (HTTP API integration limit is 30 s)."
  }
}

variable "lambda_reserved_concurrency" {
  description = "Reserved concurrency for the API function (a hard cap on parallel executions). null leaves it unreserved."
  type        = number
  default     = null
}

variable "purge_max_receive_count" {
  description = "Attempts at an account purge before its message moves to the dead-letter queue (alarmed). Each attempt keeps its progress, so more attempts finish larger accounts."
  type        = number
  default     = 10

  validation {
    condition     = var.purge_max_receive_count >= 2 && var.purge_max_receive_count <= 20
    error_message = "purge_max_receive_count must be between 2 and 20."
  }
}

variable "log_retention_days" {
  description = "CloudWatch Logs retention for the Lambda and API access log groups."
  type        = number
  default     = 30
}

variable "api_throttling_burst_limit" {
  description = "API Gateway default-route burst limit (requests)."
  type        = number
  default     = 100
}

variable "api_throttling_rate_limit" {
  description = "API Gateway default-route steady-state rate limit (requests per second)."
  type        = number
  default     = 50
}

# ---------------------------------------------------------------------------------------------
# Cognito
# ---------------------------------------------------------------------------------------------

variable "cognito_user_pool_tier" {
  description = "Cognito feature plan: LITE (classic hosted UI, lowest cost), ESSENTIALS or PLUS."
  type        = string
  default     = "LITE"

  validation {
    condition     = contains(["LITE", "ESSENTIALS", "PLUS"], var.cognito_user_pool_tier)
    error_message = "cognito_user_pool_tier must be LITE, ESSENTIALS or PLUS."
  }
}

variable "cognito_managed_login_version" {
  description = "1 = classic hosted UI (works on every tier, used with LITE). 2 = new managed login (ESSENTIALS or PLUS only; a default style is created)."
  type        = number
  default     = 1

  validation {
    condition     = contains([1, 2], var.cognito_managed_login_version) && !(var.cognito_managed_login_version == 2 && var.cognito_user_pool_tier == "LITE")
    error_message = "cognito_managed_login_version must be 1 or 2, and 2 needs the ESSENTIALS or PLUS tier."
  }
}

variable "cognito_deletion_protection" {
  description = "Enable deletion protection on the Cognito user pool."
  type        = bool
  default     = true
}

variable "cognito_domain_prefix" {
  description = "Prefix for the Cognito prefix domain (<prefix>.auth.<region>.amazoncognito.com). Must be globally unique in the region. Defaults to nearcircle-<environment>."
  type        = string
  default     = null

  validation {
    condition     = var.cognito_domain_prefix == null || can(regex("^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$", coalesce(var.cognito_domain_prefix, "x")))
    error_message = "cognito_domain_prefix may contain only lower-case letters, digits and hyphens."
  }
}

variable "cognito_email_from" {
  description = "Optional From address (e.g. \"NearCircle <no-reply@nearcircle.com>\") to send Cognito email through the SES identity instead of COGNITO_DEFAULT. Needs manage_dns, a verified SES identity and SES production access; set it in a second apply."
  type        = string
  default     = null
}

variable "google_client_id" {
  description = "Google OAuth client ID. The Google identity provider is created only when this and google_client_secret are set."
  type        = string
  default     = ""
}

variable "google_client_secret" {
  description = "Google OAuth client secret (secret; supply via uncommitted terraform.tfvars)."
  type        = string
  default     = null
  sensitive   = true
}

variable "apple_services_id" {
  description = "Sign in with Apple Services ID (client ID). The Apple identity provider is created only when this and the other apple_* values are set."
  type        = string
  default     = ""
}

variable "apple_team_id" {
  description = "Apple developer Team ID."
  type        = string
  default     = ""
}

variable "apple_key_id" {
  description = "Sign in with Apple private key ID."
  type        = string
  default     = ""
}

variable "apple_private_key" {
  description = "Sign in with Apple private key (PEM contents; secret; supply via uncommitted terraform.tfvars)."
  type        = string
  default     = null
  sensitive   = true
}

# ---------------------------------------------------------------------------------------------
# Edge / monitoring
# ---------------------------------------------------------------------------------------------

variable "cloudfront_price_class" {
  description = "CloudFront price class."
  type        = string
  default     = "PriceClass_100"
}

variable "alarm_email" {
  description = "Email address subscribed to the alarm SNS topic (the subscription must be confirmed from the inbox). null = no subscription."
  type        = string
  default     = null
}

variable "alarms_enabled" {
  description = "Create the CloudWatch alarms (about $1.30/month per environment)."
  type        = bool
  default     = true
}
