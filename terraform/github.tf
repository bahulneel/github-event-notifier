module "github_webhooks" {
  count = var.manage_github_webhooks ? 1 : 0

  source = "./modules/github_webhooks"

  webhook_url    = aws_lambda_function_url.webhook.function_url
  webhook_secret = local.github_webhook_secret_value
  repositories   = var.github_webhook_repositories
}