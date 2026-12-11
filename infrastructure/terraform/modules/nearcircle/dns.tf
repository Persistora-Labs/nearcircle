# Optional (manage_dns = true): certificate, DNS records and SES identity in an existing
# Route 53 hosted zone. Everything is in us-east-1, which CloudFront and Cognito custom
# domains require for ACM certificates.

resource "aws_acm_certificate" "this" {
  count = var.manage_dns ? 1 : 0

  domain_name               = var.site_domain
  subject_alternative_names = ["api.${var.site_domain}", "auth.${var.site_domain}"]
  validation_method         = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_route53_record" "cert_validation" {
  for_each = {
    for dvo in flatten(aws_acm_certificate.this[*].domain_validation_options) : dvo.domain_name => {
      name   = dvo.resource_record_name
      type   = dvo.resource_record_type
      record = dvo.resource_record_value
    }
  }

  zone_id         = var.hosted_zone_id
  name            = each.value.name
  type            = each.value.type
  records         = [each.value.record]
  ttl             = 300
  allow_overwrite = true
}

resource "aws_acm_certificate_validation" "this" {
  count = var.manage_dns ? 1 : 0

  certificate_arn         = aws_acm_certificate.this[0].arn
  validation_record_fqdns = [for r in aws_route53_record.cert_validation : r.fqdn]
}

# ----- Site (CloudFront) ----------------------------------------------------------------------

resource "aws_route53_record" "site" {
  for_each = var.manage_dns ? toset(["A", "AAAA"]) : toset([])

  zone_id = var.hosted_zone_id
  name    = var.site_domain
  type    = each.value

  alias {
    name                   = aws_cloudfront_distribution.this.domain_name
    zone_id                = aws_cloudfront_distribution.this.hosted_zone_id
    evaluate_target_health = false
  }
}

# ----- API (regional API Gateway custom domain) -----------------------------------------------

resource "aws_route53_record" "api" {
  count = var.manage_dns ? 1 : 0

  zone_id = var.hosted_zone_id
  name    = local.api_custom_host
  type    = "A"

  alias {
    name                   = aws_apigatewayv2_domain_name.api[0].domain_name_configuration[0].target_domain_name
    zone_id                = aws_apigatewayv2_domain_name.api[0].domain_name_configuration[0].hosted_zone_id
    evaluate_target_health = false
  }
}

# ----- Auth (Cognito custom domain, served by a Cognito-managed CloudFront distribution) ------

resource "aws_route53_record" "auth" {
  count = local.custom_auth_domain ? 1 : 0

  zone_id = var.hosted_zone_id
  name    = "auth.${var.site_domain}"
  type    = "A"

  alias {
    name                   = aws_cognito_user_pool_domain.custom[0].cloudfront_distribution
    zone_id                = aws_cognito_user_pool_domain.custom[0].cloudfront_distribution_zone_id
    evaluate_target_health = false
  }
}

# ----- SES domain identity with Easy DKIM -----------------------------------------------------

resource "aws_sesv2_email_identity" "domain" {
  count = local.ses_enabled ? 1 : 0

  email_identity = var.site_domain
}

resource "aws_route53_record" "dkim" {
  count = local.ses_enabled ? 3 : 0 # Easy DKIM always issues three tokens

  zone_id = var.hosted_zone_id
  name    = "${aws_sesv2_email_identity.domain[0].dkim_signing_attributes[0].tokens[count.index]}._domainkey.${var.site_domain}"
  type    = "CNAME"
  ttl     = 1800
  records = ["${aws_sesv2_email_identity.domain[0].dkim_signing_attributes[0].tokens[count.index]}.dkim.amazonses.com"]
}
