variable "account_id" {
  description = "Cloudflare account that owns the Basin resources."
  type        = string
}

# 手で発行し（provider の token は token を作れない）、Parameter Store に
# MIGIWA_CLOUDFLARE_SINK_TOKEN として保存する。`fnox exec` が TF_VAR_sink_token として export する。
# token はその bucket に scope されるので、token ができる前に bucket と catalog を -target で apply
# できるよう null を許す。
# 値を変えると sink が作り直され（設定は変えられない）、新しい sink は既存の table に書けないので、
# この token の rotate は *_v2 の table への移行になる。
variable "sink_token" {
  description = "Token the pipeline sink writes to Basin Catalog with (Data Catalog Write + Bucket Item Write on migiwa-events)."
  type        = string
  sensitive   = true
  default     = null

  # infra/aws は parameter を仮の値で作るので、`fnox set` を忘れても値は null にならない。
  validation {
    condition     = var.sink_token != "set with fnox set"
    error_message = "MIGIWA_CLOUDFLARE_SINK_TOKEN still holds the infra/aws placeholder; store the token with fnox set."
  }
}

# Parameter Store に MIGIWA_DISCORD_BOT_TOKEN として保存し、`fnox exec` が TF_VAR_discord_bot_token として
# export する。cloudflare_secrets_store_secret の value は write-only ではないので、この値は state（S3）に
# 平文で残る。
variable "discord_bot_token" {
  description = "Discord bot token the bot Worker reads through its Secrets Store binding."
  type        = string
  sensitive   = true

  validation {
    condition     = var.discord_bot_token != "set with fnox set"
    error_message = "MIGIWA_DISCORD_BOT_TOKEN still holds the infra/aws placeholder; store the token with fnox set."
  }
}

# personal の repo の Terraform（cloudflare_account_token）が発行し、personal の state → fnox → Parameter Store の
# MIGIWA_CLOUDFLARE_BASIN_SQL_TOKEN に渡す。`fnox exec` が TF_VAR_basin_sql_token として export する。value は
# state（S3）に平文で残る。
variable "basin_sql_token" {
  description = "Read-only token (Data Catalog Read + Bucket Item Read on migiwa-events + Basin SQL Read) the aggregator Worker queries Basin SQL with."
  type        = string
  sensitive   = true

  validation {
    condition     = var.basin_sql_token != "set with fnox set"
    error_message = "MIGIWA_CLOUDFLARE_BASIN_SQL_TOKEN still holds the infra/aws placeholder; store the token with fnox set."
  }
}

# Parameter Store の MIGIWA_TURSO_AUTH_TOKEN（packages/db の migrate と同じ token）を、`fnox exec` が
# TF_VAR_turso_auth_token として export する。value は state（S3）に平文で残る。
variable "turso_auth_token" {
  description = "Turso auth token the aggregator Worker writes the migiwa-aggregates database with."
  type        = string
  sensitive   = true

  validation {
    condition     = var.turso_auth_token != "set with fnox set"
    error_message = "MIGIWA_TURSO_AUTH_TOKEN still holds the infra/aws placeholder; store the token with fnox set."
  }
}

# bot と集計の Worker はこれらを名前で参照するので、deploy ごとの入力にせず固定する。
variable "bucket_name" {
  description = "R2 bucket that holds the Basin Catalog."
  type        = string
  default     = "migiwa-events"
}

variable "namespace" {
  description = "Iceberg namespace of the raw event table."
  type        = string
  default     = "discord"
}

variable "table_name" {
  description = "Iceberg table the sink creates and writes raw Gateway dispatches to."
  type        = string
  default     = "events_v1"
}

variable "stream_name" {
  description = "Stream the bot Worker sends raw Gateway dispatches to."
  type        = string
  default     = "migiwa_events_v1"
}

variable "sink_name" {
  description = "Sink that writes the stream into the Iceberg table."
  type        = string
  default     = "migiwa_events_v1_sink"
}

variable "pipeline_name" {
  description = "Pipeline that connects the stream to the sink."
  type        = string
  default     = "migiwa_events_v1_pipeline"
}

# Store はアカウントのほかの用途と共有するので、名前に migiwa- の prefix を付ける。
variable "discord_bot_token_secret_name" {
  description = "Secrets Store secret that holds the Discord bot token."
  type        = string
  default     = "migiwa-discord-bot-token"
}

variable "basin_sql_token_secret_name" {
  description = "Secrets Store secret that holds the read-only Basin SQL token."
  type        = string
  default     = "migiwa-basin-sql-token"
}

variable "turso_auth_token_secret_name" {
  description = "Secrets Store secret that holds the Turso auth token."
  type        = string
  default     = "migiwa-turso-auth-token"
}
