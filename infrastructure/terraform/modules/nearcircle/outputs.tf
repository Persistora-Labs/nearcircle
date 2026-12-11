# Names below are read by CI (see README, "Wiring CI"). Do not rename them.

output "site_url" {
  description = "Public URL of the web app (no trailing slash)."
  value       = local.site_url
}

output "api_url" {
  description = "Base URL of the API without /v1 (the web app appends it). Use as VITE_API_URL."
  value       = local.api_url
}

output "web_bucket_name" {
  description = "S3 bucket that CI syncs apps/web/dist into."
  value       = aws_s3_bucket.this["web"].id
}

output "cloudfront_distribution_id" {
  description = "Distribution to invalidate after a web deploy."
  value       = aws_cloudfront_distribution.this.id
}

output "api_function_name" {
  description = "Lambda function that CI updates (UpdateFunctionCode + PublishVersion)."
  value       = aws_lambda_function.api.function_name
}

output "api_alias_name" {
  description = "Lambda alias that serves traffic; CI moves it to the published version."
  value       = aws_lambda_alias.live.name
}

output "media_base_url" {
  description = "Base URL media keys are served from (MEDIA_BASE_URL)."
  value       = local.media_base_url
}

output "cognito_user_pool_id" {
  description = "Cognito user pool ID."
  value       = aws_cognito_user_pool.this.id
}

output "cognito_client_id" {
  description = "Public app client ID. Use as VITE_COGNITO_CLIENT_ID."
  value       = aws_cognito_user_pool_client.web.id
}

output "cognito_domain" {
  description = "Hosted UI hostname without scheme. Use as VITE_COGNITO_DOMAIN."
  value       = local.custom_auth_domain ? one(aws_cognito_user_pool_domain.custom[*].domain) : "${one(aws_cognito_user_pool_domain.prefix[*].domain)}.auth.${local.region}.amazoncognito.com"
}

output "deploy_role_arn" {
  description = "IAM role GitHub Actions assumes for this environment."
  value       = aws_iam_role.deploy.arn
}

# ----- Extra (not read by CI) -----------------------------------------------------------------

output "dynamodb_table_name" {
  description = "Main DynamoDB table."
  value       = aws_dynamodb_table.main.name
}

output "media_bucket_name" {
  description = "Private media bucket."
  value       = aws_s3_bucket.this["media"].id
}

output "cloudfront_domain_name" {
  description = "CloudFront default hostname (useful before DNS is managed)."
  value       = aws_cloudfront_distribution.this.domain_name
}

output "alarm_topic_arn" {
  description = "SNS topic for alarms."
  value       = aws_sns_topic.alarms.arn
}

output "secret_parameter_names" {
  description = "SSM SecureString parameters the API reads at cold start."
  value       = [aws_ssm_parameter.cursor_secret.name, aws_ssm_parameter.ip_hash_salt.name]
}

output "purge_queue_url" {
  description = "SQS queue the API sends account purges to (runbook: resume a pending purge)."
  value       = aws_sqs_queue.purge.url
}

output "purge_dlq_url" {
  description = "Dead-letter queue for account purges that failed repeatedly (runbook: redrive)."
  value       = aws_sqs_queue.purge_dlq.url
}
