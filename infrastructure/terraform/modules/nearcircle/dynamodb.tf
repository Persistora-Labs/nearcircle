# Single table, matching apps/api/src/store/{table,keys,dynamo}.ts:
#   base key  pk / sk (strings)
#   gsi1..gsi5 with key attributes gsiNpk / gsiNsk (strings), projection ALL (queries return
#   whole items that are rendered directly)
#   TTL attribute "ttl" (epoch seconds; rate limits, idempotency keys, notifications, holds)

locals {
  gsi_names = ["gsi1", "gsi2", "gsi3", "gsi4", "gsi5"]
}

resource "aws_dynamodb_table" "main" {
  name         = local.name
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "pk"
  range_key    = "sk"

  deletion_protection_enabled = var.dynamodb_deletion_protection

  attribute {
    name = "pk"
    type = "S"
  }

  attribute {
    name = "sk"
    type = "S"
  }

  dynamic "attribute" {
    for_each = toset(flatten([for g in local.gsi_names : ["${g}pk", "${g}sk"]]))
    content {
      name = attribute.value
      type = "S"
    }
  }

  dynamic "global_secondary_index" {
    for_each = toset(local.gsi_names)
    content {
      name            = global_secondary_index.value
      projection_type = "ALL"

      key_schema {
        attribute_name = "${global_secondary_index.value}pk"
        key_type       = "HASH"
      }

      key_schema {
        attribute_name = "${global_secondary_index.value}sk"
        key_type       = "RANGE"
      }
    }
  }

  ttl {
    attribute_name = "ttl"
    enabled        = true
  }

  point_in_time_recovery {
    enabled = true
  }

  # No server_side_encryption block: DynamoDB uses its AWS owned key (no KMS charges).
}
