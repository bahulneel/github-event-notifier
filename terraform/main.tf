resource "aws_cloudwatch_log_group" "webhook" {
  name              = local.log_group_name
  retention_in_days = var.log_retention_days
}

resource "aws_dynamodb_table" "dedupe" {
  name         = local.table_name
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "deliveryId"

  attribute {
    name = "deliveryId"
    type = "S"
  }

  ttl {
    attribute_name = "expiresAt"
    enabled        = true
  }
}

resource "aws_dynamodb_table" "subscriptions" {
  name         = local.subscriptions_table_name
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "label"

  attribute {
    name = "label"
    type = "S"
  }

  ttl {
    attribute_name = "expiresAt"
    enabled        = true
  }
}

data "aws_iam_policy_document" "lambda_assume" {
  statement {
    effect = "Allow"
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
    actions = ["sts:AssumeRole"]
  }
}

resource "aws_iam_role" "webhook" {
  name               = local.role_name
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

data "aws_iam_policy_document" "lambda_execution" {
  statement {
    sid    = "Logs"
    effect = "Allow"
    actions = [
      "logs:CreateLogStream",
      "logs:PutLogEvents",
    ]
    resources = [aws_cloudwatch_log_group.webhook.arn]
  }

  statement {
    sid       = "DedupePut"
    effect    = "Allow"
    actions   = ["dynamodb:PutItem"]
    resources = [aws_dynamodb_table.dedupe.arn]
  }

  statement {
    sid    = "SubscriptionsCrud"
    effect = "Allow"
    actions = [
      "dynamodb:GetItem",
      "dynamodb:PutItem",
      "dynamodb:DeleteItem",
      "dynamodb:Scan",
    ]
    resources = [aws_dynamodb_table.subscriptions.arn]
  }

  statement {
    sid       = "ConfigRead"
    effect    = "Allow"
    actions   = ["ssm:GetParameter"]
    resources = [local.ssm_parameter_arn]
  }

  statement {
    sid    = "SecretsRead"
    effect = "Allow"
    actions = [
      "secretsmanager:GetSecretValue",
    ]
    resources = ["${local.secrets_manager_arn_prefix}*"]
  }
}

resource "aws_iam_role_policy" "webhook" {
  name   = "${var.project_name}-lambda-execution"
  role   = aws_iam_role.webhook.id
  policy = data.aws_iam_policy_document.lambda_execution.json
}

locals {
  lambda_filename = local.use_prebuilt_zip ? var.lambda_zip_path : data.archive_file.lambda_bundle[0].output_path
  lambda_hash     = local.use_prebuilt_zip ? filebase64sha256(var.lambda_zip_path) : data.archive_file.lambda_bundle[0].output_base64sha256
}

resource "aws_lambda_function" "webhook" {
  depends_on = [aws_cloudwatch_log_group.webhook]

  function_name = local.function_name
  role          = aws_iam_role.webhook.arn
  handler       = "handler.handler"
  runtime       = "nodejs22.x"
  architectures = ["arm64"]

  filename         = local.lambda_filename
  source_code_hash = local.lambda_hash

  timeout     = 30
  memory_size = 256

  environment {
    variables = {
      CONFIG_SSM_PARAMETER     = var.config_ssm_parameter_name
      DEDUPE_TABLE_NAME        = aws_dynamodb_table.dedupe.name
      DEDUPE_TTL_SECONDS       = tostring(var.dedupe_ttl_seconds)
      SUBSCRIPTIONS_TABLE_NAME = aws_dynamodb_table.subscriptions.name
    }
  }
}

resource "aws_lambda_function_url" "webhook" {
  function_name      = aws_lambda_function.webhook.function_name
  authorization_type = "NONE"
}