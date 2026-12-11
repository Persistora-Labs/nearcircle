# API Lambda (apps/api/src/lambda.ts, built by esbuild to dist/lambda.mjs -> handler "lambda.handler").
# Terraform creates the function from a placeholder; CI deploys real code
# (UpdateFunctionCode -> PublishVersion -> UpdateAlias "live"). Terraform ignores code and the
# alias version afterwards, so applies never roll the API back.

data "archive_file" "placeholder" {
  type             = "zip"
  output_path      = "${path.root}/.build/${local.function_name}-placeholder.zip"
  output_file_mode = "0644"

  source {
    filename = "lambda.mjs"
    content  = <<-EOT
      // Placeholder deployed by Terraform. CI replaces this with apps/api/dist/lambda.mjs.
      export const handler = async () => ({
        statusCode: 503,
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
        body: JSON.stringify({ error: { code: 'not_deployed', message: 'The API has not been deployed yet.' } }),
      });
    EOT
  }
}

resource "aws_cloudwatch_log_group" "lambda" {
  name              = "/aws/lambda/${local.function_name}"
  retention_in_days = var.log_retention_days
}

resource "aws_lambda_function" "api" {
  function_name = local.function_name
  description   = "NearCircle ${var.environment} API (Hono on API Gateway HTTP API, payload v2)"
  role          = aws_iam_role.lambda.arn

  runtime       = "nodejs22.x"
  architectures = ["arm64"]
  handler       = "lambda.handler"
  memory_size   = var.lambda_memory_mb
  timeout       = var.lambda_timeout_seconds

  reserved_concurrent_executions = var.lambda_reserved_concurrency

  filename         = data.archive_file.placeholder.output_path
  source_code_hash = data.archive_file.placeholder.output_base64sha256
  publish          = true # version 1 exists so the "live" alias has something to point at

  environment {
    variables = {
      STAGE                = var.environment
      AUTH_MODE            = "cognito"
      COGNITO_REGION       = local.region
      COGNITO_USER_POOL_ID = aws_cognito_user_pool.this.id
      COGNITO_CLIENT_ID    = aws_cognito_user_pool_client.web.id
      TABLE_NAME           = aws_dynamodb_table.main.name
      MEDIA_BUCKET         = aws_s3_bucket.this["media"].id
      ALLOWED_ORIGINS      = join(",", local.allowed_origins)
      PUBLIC_BASE_URL      = local.site_url
      MEDIA_BASE_URL       = local.media_base_url
      PURGE_QUEUE_URL      = aws_sqs_queue.purge.url
      # Read once per cold start; /nearcircle/<env>/cursor-secret -> CURSOR_SECRET, etc.
      SECRET_PARAMETERS = join(",", [aws_ssm_parameter.cursor_secret.name, aws_ssm_parameter.ip_hash_salt.name])
    }
  }

  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.lambda.name
  }

  tracing_config {
    mode = "PassThrough" # X-Ray off
  }

  lifecycle {
    # Code is owned by CI. Configuration (env vars, memory, timeout) stays with Terraform; a
    # configuration change reaches traffic only after CI publishes a new version (see README).
    ignore_changes = [filename, source_code_hash, s3_bucket, s3_key, s3_object_version]
  }
}

resource "aws_lambda_alias" "live" {
  name             = local.alias_name
  description      = "Version serving traffic. Moved by CI on deploy and by hand on rollback."
  function_name    = aws_lambda_function.api.function_name
  function_version = aws_lambda_function.api.version

  lifecycle {
    ignore_changes = [function_version, routing_config]
  }
}

resource "aws_lambda_permission" "api_gateway" {
  statement_id  = "AllowHttpApiInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.api.function_name
  qualifier     = aws_lambda_alias.live.name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.http.execution_arn}/*"
}
