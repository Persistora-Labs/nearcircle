# Budgets and Cost Explorer (anomaly detection) are global services served from us-east-1.
provider "aws" {
  region = "us-east-1"

  default_tags {
    tags = {
      Project     = "nearcircle"
      Environment = "account"
      ManagedBy   = "terraform"
    }
  }
}
