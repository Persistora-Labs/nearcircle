# Small alarm set: each standard alarm costs about $0.10 per metric per month; the DynamoDB
# alarm uses metric math over 8 metrics (about $0.80); the purge DLQ alarm is in queue.tf.
# Total about $1.30/month/environment.
# The SNS topic is unencrypted on purpose: CloudWatch cannot publish to a topic that uses the
# AWS managed SNS key, and alarm notifications carry no user data.

resource "aws_sns_topic" "alarms" {
  name = "${local.name}-alarms"
}

resource "aws_sns_topic_subscription" "alarm_email" {
  count = var.alarm_email == null ? 0 : 1

  topic_arn = aws_sns_topic.alarms.arn
  protocol  = "email"
  endpoint  = var.alarm_email
}

locals {
  alarm_actions = [aws_sns_topic.alarms.arn]

  # DynamoDB publishes ThrottledRequests and SystemErrors per operation only. Four hot operations
  # x two metrics + one expression keeps the alarm within the 10-metric limit.
  ddb_alarm_operations = ["GetItem", "Query", "UpdateItem", "TransactWriteItems"]
  ddb_alarm_metrics = flatten([
    for metric in ["ThrottledRequests", "SystemErrors"] : [
      for op in local.ddb_alarm_operations : {
        id     = lower("${substr(metric, 0, 1)}_${op}")
        metric = metric
        op     = op
      }
    ]
  ])
}

resource "aws_cloudwatch_metric_alarm" "lambda_errors" {
  count = var.alarms_enabled ? 1 : 0

  alarm_name          = "${local.function_name}-errors"
  alarm_description   = "API function invocations failed (unhandled errors, timeouts, init failures)."
  namespace           = "AWS/Lambda"
  metric_name         = "Errors"
  dimensions          = { FunctionName = aws_lambda_function.api.function_name }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 5
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
}

resource "aws_cloudwatch_metric_alarm" "lambda_throttles" {
  count = var.alarms_enabled ? 1 : 0

  alarm_name          = "${local.function_name}-throttles"
  alarm_description   = "API function invocations were throttled (account or reserved concurrency limit)."
  namespace           = "AWS/Lambda"
  metric_name         = "Throttles"
  dimensions          = { FunctionName = aws_lambda_function.api.function_name }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
}

resource "aws_cloudwatch_metric_alarm" "lambda_duration_p95" {
  count = var.alarms_enabled ? 1 : 0

  alarm_name          = "${local.function_name}-duration-p95"
  alarm_description   = "API function p95 duration above 80% of the timeout for 15 minutes."
  namespace           = "AWS/Lambda"
  metric_name         = "Duration"
  dimensions          = { FunctionName = aws_lambda_function.api.function_name }
  extended_statistic  = "p95"
  period              = 300
  evaluation_periods  = 3
  datapoints_to_alarm = 3
  threshold           = var.lambda_timeout_seconds * 1000 * 0.8
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
}

resource "aws_cloudwatch_metric_alarm" "api_5xx" {
  count = var.alarms_enabled ? 1 : 0

  alarm_name          = "${local.name}-api-5xx"
  alarm_description   = "HTTP API returned 5xx responses."
  namespace           = "AWS/ApiGateway"
  metric_name         = "5xx"
  dimensions          = { ApiId = aws_apigatewayv2_api.http.id, Stage = aws_apigatewayv2_stage.default.name }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 5
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
}

resource "aws_cloudwatch_metric_alarm" "dynamodb_errors" {
  count = var.alarms_enabled ? 1 : 0

  alarm_name          = "${local.name}-dynamodb-throttles-errors"
  alarm_description   = "DynamoDB throttled requests or system errors on the main operations of ${aws_dynamodb_table.main.name}."
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions

  metric_query {
    id          = "total"
    expression  = "SUM(METRICS())"
    label       = "Throttled requests + system errors"
    return_data = true
  }

  dynamic "metric_query" {
    for_each = local.ddb_alarm_metrics
    content {
      id = metric_query.value.id

      metric {
        namespace   = "AWS/DynamoDB"
        metric_name = metric_query.value.metric
        dimensions  = { TableName = aws_dynamodb_table.main.name, Operation = metric_query.value.op }
        stat        = "Sum"
        period      = 300
      }
    }
  }
}
