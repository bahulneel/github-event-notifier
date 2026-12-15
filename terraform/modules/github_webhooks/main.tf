data "github_repository" "target" {
  for_each = toset(var.repositories)

  full_name = each.value
}

resource "github_repository_webhook" "workflow_run" {
  for_each = data.github_repository.target

  repository = each.value.name

  active = true
  events = ["workflow_run"]

  configuration {
    url          = var.webhook_url
    content_type = "json"
    secret       = var.webhook_secret
    insecure_ssl = false
  }
}