terraform {
  required_version = ">= 1.11"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }

  # Partial configuration: copy backend.hcl.example to backend.hcl (uncommitted) and run
  #   terraform init -backend-config=backend.hcl
  backend "s3" {}
}
