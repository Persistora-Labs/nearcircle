# ----- Lambda execution role (least privilege, derived from the API code) ----------------------

data "aws_iam_policy_document" "lambda_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "lambda" {
  name               = "${local.name}-api-lambda"
  description        = "Execution role for the NearCircle ${var.environment} API function"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

data "aws_iam_policy_document" "lambda" {
  statement {
    sid       = "Logs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.lambda.arn}:*"]
  }

  # apps/api/src/store/dynamo.ts: Get, BatchGet, Put, Update, Delete, Query and TransactWrite
  # (TransactWriteItems is authorized per item as Put/Update/Delete/ConditionCheckItem).
  statement {
    sid = "TableItems"
    actions = [
      "dynamodb:GetItem",
      "dynamodb:BatchGetItem",
      "dynamodb:PutItem",
      "dynamodb:UpdateItem",
      "dynamodb:DeleteItem",
      "dynamodb:ConditionCheckItem",
      "dynamodb:Query",
    ]
    resources = [aws_dynamodb_table.main.arn]
  }

  statement {
    sid       = "IndexQueries"
    actions   = ["dynamodb:Query"]
    resources = ["${aws_dynamodb_table.main.arn}/index/*"]
  }

  # apps/api/src/lib/s3media.ts: PutObject / GetObject / DeleteObject under avatars/ and posts/.
  statement {
    sid     = "MediaObjects"
    actions = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
    resources = [
      "${aws_s3_bucket.this["media"].arn}/avatars/*",
      "${aws_s3_bucket.this["media"].arn}/posts/*",
    ]
  }

  # apps/api/src/lambda.ts: GetParameters(WithDecryption) for SECRET_PARAMETERS. The parameters
  # use the AWS managed key aws/ssm, whose key policy already lets SSM decrypt for callers in
  # this account, so no kms:Decrypt statement is required.
  statement {
    sid       = "SecretParameters"
    actions   = ["ssm:GetParameters"]
    resources = [aws_ssm_parameter.cursor_secret.arn, aws_ssm_parameter.ip_hash_salt.arn]
  }

  # apps/api/src/deps.ts: account deletion removes the Cognito user (ListUsers by sub, then
  # AdminDeleteUser).
  statement {
    sid       = "CognitoAccountDeletion"
    actions   = ["cognito-idp:ListUsers", "cognito-idp:AdminDeleteUser"]
    resources = [aws_cognito_user_pool.this.arn]
  }

  # apps/api/src/deps.ts: DELETE /me queues the purge. queue.tf: the SQS trigger on this
  # function receives and deletes purge messages with this role.
  statement {
    sid       = "QueueAccountPurge"
    actions   = ["sqs:SendMessage"]
    resources = [aws_sqs_queue.purge.arn]
  }

  statement {
    sid       = "ConsumeAccountPurges"
    actions   = ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes"]
    resources = [aws_sqs_queue.purge.arn]
  }
}

resource "aws_iam_role_policy" "lambda" {
  name   = "api"
  role   = aws_iam_role.lambda.id
  policy = data.aws_iam_policy_document.lambda.json
}

# ----- GitHub Actions deploy role (one per environment) ----------------------------------------
# CI never runs Terraform. It can only: sync the web bucket, invalidate this distribution, and
# ship code to this function / move its "live" alias.

data "aws_iam_policy_document" "deploy_assume" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [var.github_oidc_provider_arn]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }

    # Exactly one subject: this repository's deployment environment. Repositories that use
    # immutable subjects (the default for new repositories) put owner and repository IDs in the
    # prefix, e.g. repo:Owner@123/name@456:environment:staging.
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = ["${coalesce(var.github_oidc_subject_prefix, "repo:${var.github_repository}")}:environment:${var.environment}"]
    }
  }
}

resource "aws_iam_role" "deploy" {
  name                 = "${local.name}-github-deploy"
  description          = "Assumed by GitHub Actions (environment ${var.environment}) to deploy web assets and API code"
  assume_role_policy   = data.aws_iam_policy_document.deploy_assume.json
  max_session_duration = 3600
}

data "aws_iam_policy_document" "deploy" {
  statement {
    sid       = "WebBucketList"
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.this["web"].arn]
  }

  statement {
    sid       = "WebBucketWrite"
    actions   = ["s3:PutObject", "s3:DeleteObject"]
    resources = ["${aws_s3_bucket.this["web"].arn}/*"]
  }

  statement {
    sid       = "InvalidateDistribution"
    actions   = ["cloudfront:CreateInvalidation"]
    resources = [aws_cloudfront_distribution.this.arn]
  }

  statement {
    sid = "ShipFunctionCode"
    actions = [
      "lambda:UpdateFunctionCode",
      "lambda:PublishVersion",
      "lambda:GetFunction",
      "lambda:GetFunctionConfiguration",
    ]
    resources = [aws_lambda_function.api.arn]
  }

  statement {
    sid       = "ReadFunctionVersions"
    actions   = ["lambda:GetFunction", "lambda:GetFunctionConfiguration"]
    resources = ["${aws_lambda_function.api.arn}:*"]
  }

  # Lambda authorizes alias actions against the unqualified function ARN
  # (".../function:<name>"), not the alias ARN, so grant both.
  statement {
    sid       = "MoveLiveAlias"
    actions   = ["lambda:UpdateAlias", "lambda:GetAlias"]
    resources = [aws_lambda_function.api.arn, aws_lambda_alias.live.arn]
  }
}

resource "aws_iam_role_policy" "deploy" {
  name   = "deploy"
  role   = aws_iam_role.deploy.id
  policy = data.aws_iam_policy_document.deploy.json
}
