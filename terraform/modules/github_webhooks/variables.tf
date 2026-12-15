variable "webhook_url" {
  description = "Payload URL for GitHub webhooks"
  type        = string
}

variable "webhook_secret" {
  description = "Shared secret for X-Hub-Signature-256"
  type        = string
  sensitive   = true
}

variable "repositories" {
  description = "Repository full names (owner/repo)"
  type        = list(string)
}