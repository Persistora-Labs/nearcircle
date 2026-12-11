# Account-level resources, applied once before any environment.

# ----- GitHub Actions OIDC ---------------------------------------------------------------------
# Each environment's deploy role trusts this provider for exactly
# repo:<owner>/<repo>:environment:<env> (see modules/nearcircle/iam.tf). AWS validates GitHub's
# certificate itself, so no thumbprint is pinned.

resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

# ----- Monthly cost budget ---------------------------------------------------------------------
# The first two budgets in an account are free.

locals {
  budget_notifications = [
    { type = "ACTUAL", threshold = 50 },
    { type = "ACTUAL", threshold = 80 },
    { type = "ACTUAL", threshold = 100 },
    { type = "FORECASTED", threshold = 100 },
  ]
}

resource "aws_budgets_budget" "monthly" {
  name         = "nearcircle-monthly"
  budget_type  = "COST"
  limit_amount = format("%.1f", var.monthly_budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  dynamic "notification" {
    for_each = local.budget_notifications
    content {
      comparison_operator        = "GREATER_THAN"
      threshold                  = notification.value.threshold
      threshold_type             = "PERCENTAGE"
      notification_type          = notification.value.type
      subscriber_email_addresses = var.budget_alert_emails
    }
  }
}

# ----- Cost Anomaly Detection (free) -----------------------------------------------------------

resource "aws_ce_anomaly_monitor" "services" {
  count = var.create_anomaly_monitor ? 1 : 0

  name              = "nearcircle-services"
  monitor_type      = "DIMENSIONAL"
  monitor_dimension = "SERVICE"
}

resource "aws_ce_anomaly_subscription" "email" {
  name      = "nearcircle-cost-anomalies"
  frequency = "DAILY" # email subscribers require DAILY or WEEKLY

  monitor_arn_list = [var.create_anomaly_monitor ? one(aws_ce_anomaly_monitor.services[*].arn) : var.existing_anomaly_monitor_arn]

  dynamic "subscriber" {
    for_each = toset(var.budget_alert_emails)
    content {
      type    = "EMAIL"
      address = subscriber.value
    }
  }

  threshold_expression {
    dimension {
      key           = "ANOMALY_TOTAL_IMPACT_ABSOLUTE"
      match_options = ["GREATER_THAN_OR_EQUAL"]
      values        = [tostring(var.anomaly_threshold_usd)]
    }
  }
}
