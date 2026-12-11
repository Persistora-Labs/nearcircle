# Account purge queue (apps/api/src/domain/accounts.ts, purge-queue.ts).
# DELETE /me writes a tombstone, then sends {"type":"account.purge","uid":...} here. The API
# function itself consumes it through its "live" alias, so CI deploys and rollbacks move the
# purge code together with the API, and the deploy role needs nothing new.
#
# A failed purge returns to the queue after the visibility timeout and is retried; after
# purge_max_receive_count attempts it moves to the dead-letter queue, which is alarmed.
# Recovery: docs/runbooks/account-deletion-and-data-requests.md.
#
# Cost: SQS-managed encryption is free. An idle Lambda SQS trigger long-polls the queue
# continuously; those requests count against the SQS free tier (1M/month per account), then
# $0.40 per million. Purge messages themselves are a handful a month.

locals {
  # AWS recommends at least six times the function timeout, so a message is not received again
  # while an attempt (and Lambda's own retries of throttled invocations) can still be running.
  purge_visibility_timeout_seconds = max(60, var.lambda_timeout_seconds * 6)
}

resource "aws_sqs_queue" "purge_dlq" {
  name                      = "${local.name}-account-purge-dlq"
  message_retention_seconds = 1209600 # 14 days, the maximum: time to fix and redrive
  sqs_managed_sse_enabled   = true
}

resource "aws_sqs_queue" "purge" {
  name                       = "${local.name}-account-purge"
  visibility_timeout_seconds = local.purge_visibility_timeout_seconds
  message_retention_seconds  = 345600 # 4 days; failures reach the DLQ long before that
  receive_wait_time_seconds  = 20
  sqs_managed_sse_enabled    = true

  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.purge_dlq.arn
    maxReceiveCount     = var.purge_max_receive_count
  })
}

# Only the purge queue may use the DLQ.
resource "aws_sqs_queue_redrive_allow_policy" "purge_dlq" {
  queue_url = aws_sqs_queue.purge_dlq.id

  redrive_allow_policy = jsonencode({
    redrivePermission = "byQueue"
    sourceQueueArns   = [aws_sqs_queue.purge.arn]
  })
}

resource "aws_lambda_event_source_mapping" "purge" {
  event_source_arn        = aws_sqs_queue.purge.arn
  function_name           = aws_lambda_alias.live.arn
  batch_size              = 1
  function_response_types = ["ReportBatchItemFailures"]

  # Purges are rare; two at a time (the minimum) keeps them from competing with API traffic.
  scaling_config {
    maximum_concurrency = 2
  }

  depends_on = [aws_iam_role_policy.lambda]
}

resource "aws_cloudwatch_metric_alarm" "purge_dlq" {
  count = var.alarms_enabled ? 1 : 0

  alarm_name          = "${local.name}-account-purge-dlq"
  alarm_description   = "An account purge failed repeatedly and is waiting in the dead-letter queue. The account is hidden (tombstoned) but its data is not fully removed. See docs/runbooks/account-deletion-and-data-requests.md."
  namespace           = "AWS/SQS"
  metric_name         = "ApproximateNumberOfMessagesVisible"
  dimensions          = { QueueName = aws_sqs_queue.purge_dlq.name }
  statistic           = "Maximum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
}
