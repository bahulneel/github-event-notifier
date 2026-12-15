output "webhook_function_url" {
  description = "Lambda function URL for GitHub repo webhooks (Workflow runs event, JSON)"
  value       = aws_lambda_function_url.webhook.function_url
}

output "dedupe_table_name" {
  description = "DynamoDB table used for X-GitHub-Delivery deduplication"
  value       = aws_dynamodb_table.dedupe.name
}

output "subscriptions_table_name" {
  description = "DynamoDB table for runtime agent forward subscriptions (label primary key)"
  value       = aws_dynamodb_table.subscriptions.name
}

output "config_ssm_parameter_name" {
  description = "SSM parameter that must contain your YAML config"
  value       = var.config_ssm_parameter_name
}