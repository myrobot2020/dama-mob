variable "project_id" {
  description = "The ID of the GCP project"
  type        = string
  default     = "dama-492316"
}

variable "org_id" {
  description = "The organization ID"
  type        = string
  default     = "" # Provide your Org ID if creating projects/folders
}

variable "billing_account" {
  description = "The billing account ID"
  type        = string
  default     = "" # Provide your billing account ID
}

variable "region" {
  description = "The region to deploy resources in"
  type        = string
  default     = "us-central1"
}

variable "zone" {
  description = "The zone to deploy resources in"
  type        = string
  default     = "us-central1-a"
}
