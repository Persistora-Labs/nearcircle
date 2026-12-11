# Everything lives in us-east-1 (CloudFront and Cognito custom domains need ACM certificates there).
provider "aws" {
  region = "us-east-1"

  default_tags {
    tags = {
      Project     = "nearcircle"
      Environment = "production"
      ManagedBy   = "terraform"
    }
  }
}
