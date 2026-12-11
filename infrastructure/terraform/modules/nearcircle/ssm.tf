# Application secrets read by apps/api/src/lambda.ts at cold start (SECRET_PARAMETERS).
# Generated here, so nobody has to handle them; the values also live in the (encrypted,
# access-restricted) Terraform state. Standard tier parameters are free.

resource "random_password" "cursor_secret" {
  length  = 64
  special = false
}

resource "random_password" "ip_hash_salt" {
  length  = 64
  special = false
}

resource "aws_ssm_parameter" "cursor_secret" {
  name        = "${local.ssm_prefix}/cursor-secret"
  description = "HMAC key for pagination cursors (CURSOR_SECRET). Rotating it invalidates open cursors only."
  type        = "SecureString"
  tier        = "Standard"
  value       = random_password.cursor_secret.result
}

resource "aws_ssm_parameter" "ip_hash_salt" {
  name        = "${local.ssm_prefix}/ip-hash-salt"
  description = "Salt for hashing client IPs (IP_HASH_SALT). Rotating it breaks correlation with older hashes."
  type        = "SecureString"
  tier        = "Standard"
  value       = random_password.ip_hash_salt.result
}
