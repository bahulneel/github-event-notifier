variable "project_name" {
  description = "Prefix for Lambda, DynamoDB table, IAM role, and log group names"
  type        = string
  default     = "github-event-notifier"
}

variable "aws_region" {
  description = "AWS region for all resources"
  type        = string
}

variable "config_ssm_parameter_name" {
  description = "SSM Parameter Store name holding the YAML config (leading / allowed)"
  type        = string
}

variable "log_retention_days" {
  description = "CloudWatch Logs retention for the Lambda log group"
  type        = number
  default     = 14
}

variable "dedupe_ttl_seconds" {
  description = "Default delivery dedupe TTL when not set in config"
  type        = number
  default     = 604800
}

variable "secrets_manager_name_prefix" {
  description = "IAM scope prefix for secretsmanager:GetSecretValue (AWS adds a random suffix to secret ARNs)"
  type        = string
  default     = "github-event-notifier/"
}

variable "lambda_zip_path" {
  description = "Optional path to a pre-built Lambda zip; leave empty to zip ../dist from pnpm run bundle"
  type        = string
  default     = ""
}

variable "manage_github_webhooks" {
  description = "When true, Terraform manages GitHub repo webhooks (requires github_token)"
  type        = bool
  default     = false
}

variable "github_token" {
  description = "GitHub token for optional webhook management (repo hook admin on target repos)"
  type        = string
  sensitive   = true
  default     = ""
}

variable "github_webhook_repositories" {
  description = "Full names owner/repo to register workflow_run webhooks when manage_github_webhooks is true"
  type        = list(string)
  default     = []
}

variable "github_webhook_secret" {
  description = "Webhook HMAC secret shared with GitHub (sensitive); ignored if github_webhook_secret_sm_name is set"
  type        = string
  sensitive   = true
  default     = ""
}

variable "github_webhook_secret_sm_name" {
  description = "Secrets Manager secret id containing the GitHub webhook secret (optional alternative to github_webhook_secret)"
  type        = string
  default     = ""
}

check "github_webhooks_inputs" {
  assert {
    condition = (
      !var.manage_github_webhooks ||
      (length(var.github_webhook_repositories) > 0 &&
        (var.github_webhook_secret != "" || var.github_webhook_secret_sm_name != "") &&
        var.github_token != "")
    )
    error_message = "manage_github_webhooks requires github_token, github_webhook_repositories, and a webhook secret (variable or Secrets Manager name)."
  }
}