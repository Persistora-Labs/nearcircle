output "github_oidc_provider_arn" {
  description = "Pass to the environment roots as github_oidc_provider_arn (they derive the same ARN by default)."
  value       = aws_iam_openid_connect_provider.github.arn
}

output "budget_name" {
  description = "Name of the monthly cost budget."
  value       = aws_budgets_budget.monthly.name
}

output "anomaly_monitor_arn" {
  description = "Cost anomaly monitor the subscription uses."
  value       = var.create_anomaly_monitor ? one(aws_ce_anomaly_monitor.services[*].arn) : var.existing_anomaly_monitor_arn
}
