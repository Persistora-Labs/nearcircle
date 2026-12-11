# API Gateway HTTP API -> Lambda alias "live" (AWS_PROXY, payload format 2.0).
# CORS is answered by API Gateway (preflights never reach Lambda) and mirrors the Hono cors()
# settings in apps/api/src/app.ts. When CORS is configured here, API Gateway replaces any CORS
# headers the function returns.

resource "aws_apigatewayv2_api" "http" {
  name          = "${local.name}-api"
  description   = "NearCircle ${var.environment} API"
  protocol_type = "HTTP"

  # With a custom domain the browser only uses api.<site_domain>; turn the default endpoint off.
  disable_execute_api_endpoint = var.manage_dns

  cors_configuration {
    allow_origins     = local.allowed_origins
    allow_methods     = ["GET", "POST", "PUT", "PATCH", "DELETE"]
    allow_headers     = ["authorization", "content-type", "idempotency-key", "x-request-id"]
    expose_headers    = ["x-request-id"]
    allow_credentials = false
    max_age           = 600
  }
}

resource "aws_apigatewayv2_integration" "lambda" {
  api_id                 = aws_apigatewayv2_api.http.id
  integration_type       = "AWS_PROXY"
  integration_method     = "POST"
  integration_uri        = aws_lambda_alias.live.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "default" {
  api_id    = aws_apigatewayv2_api.http.id
  route_key = "$default"
  target    = "integrations/${aws_apigatewayv2_integration.lambda.id}"
}

resource "aws_cloudwatch_log_group" "api_access" {
  name              = "/aws/apigateway/${local.name}-api"
  retention_in_days = var.log_retention_days
}

resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.http.id
  name        = "$default"
  auto_deploy = true

  default_route_settings {
    throttling_burst_limit   = var.api_throttling_burst_limit
    throttling_rate_limit    = var.api_throttling_rate_limit
    detailed_metrics_enabled = false
  }

  # Raw client IPs and user agents are deliberately not logged (the app itself only stores
  # salted IP hashes). Add $context.identity.sourceIp here if you need them for abuse response.
  access_log_settings {
    destination_arn = aws_cloudwatch_log_group.api_access.arn
    format = jsonencode({
      requestId          = "$context.requestId"
      requestTime        = "$context.requestTime"
      httpMethod         = "$context.httpMethod"
      path               = "$context.path"
      routeKey           = "$context.routeKey"
      protocol           = "$context.protocol"
      status             = "$context.status"
      responseLength     = "$context.responseLength"
      responseLatency    = "$context.responseLatency"
      integrationLatency = "$context.integrationLatency"
      integrationStatus  = "$context.integrationStatus"
      integrationError   = "$context.integrationErrorMessage"
      errorMessage       = "$context.error.message"
    })
  }
}

# ----- Optional custom domain: api.<site_domain> ----------------------------------------------

resource "aws_apigatewayv2_domain_name" "api" {
  count = var.manage_dns ? 1 : 0

  domain_name = local.api_custom_host

  domain_name_configuration {
    certificate_arn = aws_acm_certificate_validation.this[0].certificate_arn
    endpoint_type   = "REGIONAL"
    security_policy = "TLS_1_2"
  }
}

resource "aws_apigatewayv2_api_mapping" "api" {
  count = var.manage_dns ? 1 : 0

  api_id      = aws_apigatewayv2_api.http.id
  domain_name = aws_apigatewayv2_domain_name.api[0].id
  stage       = aws_apigatewayv2_stage.default.id
}
