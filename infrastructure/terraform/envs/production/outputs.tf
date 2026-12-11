# CI reads these exact names (see ../../README.md, "Wiring CI").

output "site_url" {
  value = module.nearcircle.site_url
}

output "api_url" {
  value = module.nearcircle.api_url
}

output "web_bucket_name" {
  value = module.nearcircle.web_bucket_name
}

output "cloudfront_distribution_id" {
  value = module.nearcircle.cloudfront_distribution_id
}

output "api_function_name" {
  value = module.nearcircle.api_function_name
}

output "api_alias_name" {
  value = module.nearcircle.api_alias_name
}

output "media_base_url" {
  value = module.nearcircle.media_base_url
}

output "cognito_user_pool_id" {
  value = module.nearcircle.cognito_user_pool_id
}

output "cognito_client_id" {
  value = module.nearcircle.cognito_client_id
}

output "cognito_domain" {
  value = module.nearcircle.cognito_domain
}

output "deploy_role_arn" {
  value = module.nearcircle.deploy_role_arn
}

# Extra, for operators.

output "dynamodb_table_name" {
  value = module.nearcircle.dynamodb_table_name
}

output "media_bucket_name" {
  value = module.nearcircle.media_bucket_name
}

output "cloudfront_domain_name" {
  value = module.nearcircle.cloudfront_domain_name
}

output "alarm_topic_arn" {
  value = module.nearcircle.alarm_topic_arn
}

output "purge_queue_url" {
  value = module.nearcircle.purge_queue_url
}

output "purge_dlq_url" {
  value = module.nearcircle.purge_dlq_url
}
