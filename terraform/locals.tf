locals {
  function_name            = "${var.project_name}-webhook"
  log_group_name           = "/aws/lambda/${local.function_name}"
  table_name               = "${var.project_name}-dedupe"
  subscriptions_table_name = "${var.project_name}-subscriptions"
  role_name                = "${var.project_name}-lambda-role"

  ssm_parameter_arn = "arn:aws:ssm:${data.aws_region.current.name}:${data.aws_caller_identity.current.account_id}:parameter/${trimprefix(var.config_ssm_parameter_name, "/")}"

  secrets_manager_arn_prefix = "arn:aws:secretsmanager:${data.aws_region.current.name}:${data.aws_caller_identity.current.account_id}:secret:${var.secrets_manager_name_prefix}"

  use_prebuilt_zip = var.lambda_zip_path != ""
}