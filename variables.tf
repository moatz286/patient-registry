variable "project_id" {
  description = "GCP Project ID"
  default     = "patient-registry-126975"
}

variable "region" {
  description = "GCP Region"
  default     = "me-central1"
}

variable "github_repository" {
  description = "GitHub repository name (format: owner/repo)"
  default     = "moatz286/patient-registry"
}

variable "environment" {
  description = "Environment (development/staging/production)"
  default     = "production"
}

variable "alert_email" {
  description = "Email address to receive GCP monitoring alerts (5xx spike, uptime failures)"
  default     = "azizaalrhman@gmail.com"
}
