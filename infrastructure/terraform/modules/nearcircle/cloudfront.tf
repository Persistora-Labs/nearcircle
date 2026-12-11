# One distribution per environment:
#   default    -> web bucket (SPA routing + optional staging Basic Auth in a CloudFront Function)
#   /media/*   -> media bucket (key validation, "/media" prefix stripped)
# The API is NOT behind CloudFront; the browser calls API Gateway cross-origin (CORS).

data "aws_cloudfront_cache_policy" "caching_optimized" {
  name = "Managed-CachingOptimized"
}

resource "aws_cloudfront_origin_access_control" "s3" {
  name                              = "${local.name}-s3"
  description                       = "NearCircle ${var.environment}: CloudFront to private S3 buckets"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

resource "aws_cloudfront_function" "web_viewer_request" {
  name    = "${local.name}-web-viewer-request"
  runtime = "cloudfront-js-2.0"
  comment = "SPA routing${local.is_staging ? " and staging Basic Auth" : ""}"
  publish = true
  code = templatefile("${path.module}/functions/web-viewer-request.js.tftpl", {
    basic_auth_b64 = local.basic_auth_b64
    environment    = var.environment
  })
}

resource "aws_cloudfront_function" "media_viewer_request" {
  name    = "${local.name}-media-viewer-request"
  runtime = "cloudfront-js-2.0"
  comment = "Media key validation and /media prefix removal"
  publish = true
  code = templatefile("${path.module}/functions/media-viewer-request.js.tftpl", {
    basic_auth_b64 = local.basic_auth_b64
    environment    = var.environment
  })
}

resource "aws_cloudfront_response_headers_policy" "web" {
  name    = "${local.name}-web"
  comment = "NearCircle ${var.environment} web app security headers"

  security_headers_config {
    content_security_policy {
      content_security_policy = local.web_csp
      override                = true
    }

    content_type_options {
      override = true
    }

    frame_options {
      frame_option = "DENY"
      override     = true
    }

    referrer_policy {
      referrer_policy = "strict-origin-when-cross-origin"
      override        = true
    }

    strict_transport_security {
      access_control_max_age_sec = 63072000
      include_subdomains         = true
      preload                    = false
      override                   = true
    }
  }

  custom_headers_config {
    items {
      header   = "Permissions-Policy"
      value    = local.permissions_policy
      override = true
    }

    dynamic "items" {
      for_each = local.is_staging ? [1] : []
      content {
        header   = "X-Robots-Tag"
        value    = "noindex, nofollow"
        override = true
      }
    }
  }
}

resource "aws_cloudfront_response_headers_policy" "media" {
  name    = "${local.name}-media"
  comment = "NearCircle ${var.environment} media headers"

  security_headers_config {
    content_security_policy {
      content_security_policy = local.media_csp
      override                = true
    }

    content_type_options {
      override = true
    }

    frame_options {
      frame_option = "DENY"
      override     = true
    }

    referrer_policy {
      referrer_policy = "strict-origin-when-cross-origin"
      override        = true
    }

    strict_transport_security {
      access_control_max_age_sec = 63072000
      include_subdomains         = true
      preload                    = false
      override                   = true
    }
  }

  custom_headers_config {
    items {
      header   = "Cross-Origin-Resource-Policy"
      value    = "cross-origin"
      override = true
    }

    dynamic "items" {
      for_each = local.is_staging ? [1] : []
      content {
        header   = "X-Robots-Tag"
        value    = "noindex, nofollow"
        override = true
      }
    }
  }
}

resource "aws_cloudfront_distribution" "this" {
  enabled             = true
  comment             = "NearCircle ${var.environment}"
  price_class         = var.cloudfront_price_class
  http_version        = "http2and3"
  is_ipv6_enabled     = true
  default_root_object = "index.html"
  aliases             = var.manage_dns ? [var.site_domain] : []

  origin {
    origin_id                = "web"
    domain_name              = aws_s3_bucket.this["web"].bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.s3.id
  }

  origin {
    origin_id                = "media"
    domain_name              = aws_s3_bucket.this["media"].bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.s3.id
  }

  default_cache_behavior {
    target_origin_id           = "web"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = data.aws_cloudfront_cache_policy.caching_optimized.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.web.id

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.web_viewer_request.arn
    }
  }

  ordered_cache_behavior {
    path_pattern               = "/media/*"
    target_origin_id           = "media"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = data.aws_cloudfront_cache_policy.caching_optimized.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.media.id

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.media_viewer_request.arn
    }
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = var.manage_dns ? null : true
    acm_certificate_arn            = var.manage_dns ? one(aws_acm_certificate_validation.this[*].certificate_arn) : null
    ssl_support_method             = var.manage_dns ? "sni-only" : null
    minimum_protocol_version       = var.manage_dns ? "TLSv1.2_2021" : "TLSv1"
  }
}
