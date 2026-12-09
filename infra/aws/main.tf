# fnox は下の Parameter Store を読む。この secret は、使う repo がすべて Parameter Store に移った後に消す。
resource "aws_secretsmanager_secret" "cloudflare_api_token" {
  name        = "MIGIWA_CLOUDFLARE_API_TOKEN"
  description = "Cloudflare provider token for infra/cloudflare."
}

resource "aws_secretsmanager_secret" "cloudflare_sink_token" {
  name        = "MIGIWA_CLOUDFLARE_SINK_TOKEN"
  description = "Catalog write token that the migiwa_events_v1 pipeline sink writes to Basin Catalog with."
}

resource "aws_secretsmanager_secret" "cloudflare_maintenance_token" {
  name        = "MIGIWA_CLOUDFLARE_MAINTENANCE_TOKEN"
  description = "Service credential for Basin Catalog compaction and snapshot expiration on migiwa-events."
}

resource "aws_secretsmanager_secret" "discord_bot_token" {
  name        = "MIGIWA_DISCORD_BOT_TOKEN"
  description = "Discord bot token that infra/cloudflare puts in the Secrets Store for the bot Worker."
}

resource "aws_secretsmanager_secret" "turso_auth_token" {
  name        = "MIGIWA_TURSO_AUTH_TOKEN"
  description = "Turso auth token for the migiwa-aggregates database."
}

resource "aws_secretsmanager_secret" "cloudflare_basin_sql_token" {
  name        = "MIGIWA_CLOUDFLARE_BASIN_SQL_TOKEN"
  description = "Read-only Basin SQL token that infra/cloudflare puts in the Secrets Store for the aggregator Worker."
}

# 値を持たない parameter は作れないので仮の値で作り、本物は Terraform を通さず `fnox set` で上書きする。
# value ではなく value_wo にするのは、value だと refresh のたびに本物の値が state に入るため。
resource "aws_ssm_parameter" "cloudflare_api_token" {
  name             = "MIGIWA_CLOUDFLARE_API_TOKEN"
  description      = "Cloudflare provider token for infra/cloudflare."
  type             = "SecureString"
  value_wo         = "set with fnox set"
  value_wo_version = 1
}

resource "aws_ssm_parameter" "cloudflare_sink_token" {
  name             = "MIGIWA_CLOUDFLARE_SINK_TOKEN"
  description      = "Catalog write token that the migiwa_events_v1 pipeline sink writes to Basin Catalog with."
  type             = "SecureString"
  value_wo         = "set with fnox set"
  value_wo_version = 1
}

resource "aws_ssm_parameter" "cloudflare_maintenance_token" {
  name             = "MIGIWA_CLOUDFLARE_MAINTENANCE_TOKEN"
  description      = "Service credential for Basin Catalog compaction and snapshot expiration on migiwa-events."
  type             = "SecureString"
  value_wo         = "set with fnox set"
  value_wo_version = 1
}

resource "aws_ssm_parameter" "discord_bot_token" {
  name             = "MIGIWA_DISCORD_BOT_TOKEN"
  description      = "Discord bot token that infra/cloudflare puts in the Secrets Store for the bot Worker."
  type             = "SecureString"
  value_wo         = "set with fnox set"
  value_wo_version = 1
}

resource "aws_ssm_parameter" "turso_auth_token" {
  name             = "MIGIWA_TURSO_AUTH_TOKEN"
  description      = "Turso auth token for the migiwa-aggregates database."
  type             = "SecureString"
  value_wo         = "set with fnox set"
  value_wo_version = 1
}

resource "aws_ssm_parameter" "cloudflare_basin_sql_token" {
  name             = "MIGIWA_CLOUDFLARE_BASIN_SQL_TOKEN"
  description      = "Read-only Basin SQL token that infra/cloudflare puts in the Secrets Store for the aggregator Worker."
  type             = "SecureString"
  value_wo         = "set with fnox set"
  value_wo_version = 1
}
