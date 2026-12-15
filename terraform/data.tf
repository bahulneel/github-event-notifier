data "aws_caller_identity" "current" {}
data "aws_region" "current" {}

data "archive_file" "lambda_bundle" {
  count = local.use_prebuilt_zip ? 0 : 1

  type        = "zip"
  source_dir  = "${path.module}/../dist"
  output_path = "${path.module}/build/lambda.zip"
}

data "aws_secretsmanager_secret_version" "github_webhook" {
  count = var.manage_github_webhooks && var.github_webhook_secret_sm_name != "" ? 1 : 0

  secret_id = var.github_webhook_secret_sm_name
}

locals {
  github_webhook_secret_value = (
    var.manage_github_webhooks && var.github_webhook_secret_sm_name != ""
    ? data.aws_secretsmanager_secret_version.github_webhook[0].secret_string
    : var.github_webhook_secret
  )
}