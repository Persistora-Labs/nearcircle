variable "monthly_budget_usd" {
  description = "Monthly cost budget for the whole account, in USD."
  type        = number
  default     = 50

  validation {
    condition     = var.monthly_budget_usd > 0
    error_message = "monthly_budget_usd must be positive."
  }
}

variable "budget_alert_emails" {
  description = "Addresses notified by the budget (50/80/100% actual, 100% forecasted) and by cost anomaly alerts."
  type        = list(string)

  validation {
    condition     = length(var.budget_alert_emails) > 0 && length(var.budget_alert_emails) <= 10
    error_message = "Provide between 1 and 10 email addresses."
  }
}

variable "anomaly_threshold_usd" {
  description = "Only anomalies whose total cost impact is at least this many USD are emailed."
  type        = number
  default     = 5
}

variable "create_anomaly_monitor" {
  description = "Create a SERVICE cost anomaly monitor. Set false if the account already has one (AWS allows one dimensional SERVICE monitor and creates a default one in many accounts) and pass existing_anomaly_monitor_arn."
  type        = bool
  default     = true
}

variable "existing_anomaly_monitor_arn" {
  description = "ARN of an existing cost anomaly monitor to subscribe to when create_anomaly_monitor is false."
  type        = string
  default     = null

  validation {
    condition     = var.create_anomaly_monitor || var.existing_anomaly_monitor_arn != null
    error_message = "existing_anomaly_monitor_arn is required when create_anomaly_monitor is false."
  }
}
