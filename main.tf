# Describes the GCP footprint for the patient registry service. Applied —
# state is the source of truth for all resources below, including the three
# Cloud Run services (prod/staging API, frontend-dev), imported 2026-09-22
# after being deployed imperatively by CI for a while first (`terraform state
# list` to confirm before assuming anything here is stub/unapplied again).
# Mirrors the Sudarad repo's infra conventions (flat root .tf files, GCS
# backend, staging/prod distinguished by resource naming, Workload Identity
# Federation for CI — no static service-account keys).

terraform {
  backend "gcs" {
    bucket = "patient-registry-terraform-state"
    prefix = "terraform/state"
  }

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "6.8.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.0"
    }
  }
}

provider "google" {
  project = var.project_id
  region  = var.region
}

# ==================== NETWORKING ====================

resource "google_compute_network" "vpc" {
  name                    = "patient-registry-vpc"
  auto_create_subnetworks = false
}

resource "google_compute_subnetwork" "subnet" {
  name                     = "patient-registry-subnet"
  ip_cidr_range            = "10.0.0.0/24"
  region                   = var.region
  network                  = google_compute_network.vpc.id
  private_ip_google_access = true
}

resource "google_compute_global_address" "private_ip_alloc" {
  name          = "google-managed-services-patient-registry-vpc"
  purpose       = "VPC_PEERING"
  address_type  = "INTERNAL"
  prefix_length = 16
  network       = google_compute_network.vpc.id
}

resource "google_service_networking_connection" "default" {
  network                 = google_compute_network.vpc.id
  service                 = "servicenetworking.googleapis.com"
  reserved_peering_ranges = [google_compute_global_address.private_ip_alloc.name]
}

# ==================== CLOUD SQL POSTGRES ====================

resource "google_sql_database_instance" "patient_registry_postgres" {
  name                = "patient-registry-postgres"
  database_version    = "POSTGRES_15"
  region              = var.region
  deletion_protection = true

  depends_on = [google_service_networking_connection.default]

  settings {
    tier = "db-f1-micro"

    ip_configuration {
      ipv4_enabled                                  = false
      private_network                               = google_compute_network.vpc.id
      enable_private_path_for_google_cloud_services = true
    }

    backup_configuration {
      enabled    = true
      start_time = "02:00"
    }
  }
}

resource "google_sql_database" "database_staging" {
  name     = "patient_registry_staging"
  instance = google_sql_database_instance.patient_registry_postgres.name
}

resource "google_sql_database" "database_prod" {
  name     = "patient_registry_prod"
  instance = google_sql_database_instance.patient_registry_postgres.name
}

resource "random_password" "db_password_staging" {
  length  = 24
  special = false
}

resource "random_password" "db_password_prod" {
  length  = 24
  special = false
}

resource "google_sql_user" "app_user_staging" {
  name     = "patient-registry-app-staging"
  instance = google_sql_database_instance.patient_registry_postgres.name
  password = random_password.db_password_staging.result
}

resource "google_sql_user" "app_user_prod" {
  name     = "patient-registry-app-prod"
  instance = google_sql_database_instance.patient_registry_postgres.name
  password = random_password.db_password_prod.result
}

# ==================== CLOUD KMS (envelope encryption for PII) ====================
#
# The app never gets Encrypt/Decrypt without going through this key, and this
# service account is granted ONLY cryptoKeyEncrypterDecrypter — never
# cryptoKeyAdmin or the ability to export key material. Rotation is handled by
# a KMS rotation policy, not by the app.

resource "google_kms_key_ring" "patient_registry" {
  name     = "patient-registry"
  location = "global"
}

resource "google_kms_crypto_key" "patient_pii" {
  name            = "patient-pii"
  key_ring        = google_kms_key_ring.patient_registry.id
  rotation_period = "7776000s" # 90 days

  lifecycle {
    prevent_destroy = true
  }
}

# ==================== SERVICE ACCOUNTS ====================

resource "google_service_account" "cloud_run_sa" {
  account_id   = "cloud-run-sa"
  display_name = "Patient Registry Cloud Run Service Account"
}

resource "google_service_account" "github_actions_sa" {
  account_id   = "github-actions-sa"
  display_name = "GitHub Actions Service Account"
  description  = "Used by GitHub Actions for CI/CD"
  project      = var.project_id
}

resource "google_project_iam_member" "cloud_run_permissions" {
  for_each = toset([
    "roles/cloudsql.client",
    "roles/secretmanager.secretAccessor",
  ])

  project = var.project_id
  role    = each.key
  member  = "serviceAccount:${google_service_account.cloud_run_sa.email}"
}

resource "google_kms_crypto_key_iam_member" "cloud_run_kms_access" {
  crypto_key_id = google_kms_crypto_key.patient_pii.id
  role          = "roles/cloudkms.cryptoKeyEncrypterDecrypter"
  member        = "serviceAccount:${google_service_account.cloud_run_sa.email}"
}

# ==================== IDENTITY DOCUMENT STORAGE ====================
# Uploaded identity documents (e.g. a national ID card photo) — private,
# never publicly readable; the app only ever hands out short-lived signed
# URLs. Split staging/prod like the database, so a staging test upload can
# never land in the same bucket as a real patient's document.

resource "google_storage_bucket" "identity_documents_staging" {
  name                        = "${var.project_id}-identity-docs-staging"
  location                    = var.region
  uniform_bucket_level_access = true
  force_destroy               = false

  versioning {
    enabled = true
  }

  lifecycle_rule {
    condition {
      age = 365
    }
    action {
      type = "Delete"
    }
  }
}

resource "google_storage_bucket" "identity_documents_prod" {
  name                        = "${var.project_id}-identity-docs-prod"
  location                    = var.region
  uniform_bucket_level_access = true
  force_destroy               = false

  versioning {
    enabled = true
  }

  lifecycle {
    prevent_destroy = true
  }
}

resource "google_storage_bucket_iam_member" "cloud_run_identity_docs_staging" {
  bucket = google_storage_bucket.identity_documents_staging.name
  role   = "roles/storage.objectAdmin"
  member = "serviceAccount:${google_service_account.cloud_run_sa.email}"
}

resource "google_storage_bucket_iam_member" "cloud_run_identity_docs_prod" {
  bucket = google_storage_bucket.identity_documents_prod.name
  role   = "roles/storage.objectAdmin"
  member = "serviceAccount:${google_service_account.cloud_run_sa.email}"
}

resource "google_project_iam_member" "github_actions_permissions" {
  for_each = toset([
    "roles/run.admin",
    "roles/artifactregistry.writer",
    "roles/iam.serviceAccountUser",
  ])

  project = var.project_id
  role    = each.key
  member  = "serviceAccount:${google_service_account.github_actions_sa.email}"
}

# ==================== WORKLOAD IDENTITY FEDERATION (GitHub Actions) ====================

resource "google_iam_workload_identity_pool" "github_pool" {
  workload_identity_pool_id = "github-pool"
  display_name              = "GitHub Actions Pool"
}

resource "google_iam_workload_identity_pool_provider" "github_provider" {
  workload_identity_pool_id          = google_iam_workload_identity_pool.github_pool.workload_identity_pool_id
  workload_identity_pool_provider_id = "github-provider"
  display_name                       = "GitHub Provider"

  attribute_mapping = {
    "google.subject"       = "assertion.sub"
    "attribute.repository" = "assertion.repository"
  }

  # Widened beyond var.github_repository (originally just this repo) to also
  # admit patient-registry-frontend's own deploy workflow, which reuses this
  # same github-actions-sa. Declared here to match the live state applied
  # imperatively via `gcloud iam workload-identity-pools providers
  # update-oidc` — leaving this out of sync would make the next
  # `terraform apply` silently revert it and break that repo's CI.
  attribute_condition = "assertion.repository == \"${var.github_repository}\" || assertion.repository == \"moatz286/patient-registry-frontend\""

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

resource "google_service_account_iam_member" "workload_identity_auth" {
  service_account_id = google_service_account.github_actions_sa.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github_pool.name}/attribute.repository/${var.github_repository}"
}

# The API signs GCS read URLs (identity/technician document review, avatars) with
# the IAM signBlob API under its own identity, which needs Token Creator on itself.
# Without it every getSignedUrl() fails with "iam.serviceAccounts.signBlob denied".
resource "google_service_account_iam_member" "cloud_run_sign_own_urls" {
  service_account_id = google_service_account.cloud_run_sa.name
  role               = "roles/iam.serviceAccountTokenCreator"
  member             = "serviceAccount:${google_service_account.cloud_run_sa.email}"
}

resource "google_service_account_iam_member" "github_impersonate_cloud_run" {
  service_account_id = google_service_account.cloud_run_sa.name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.github_actions_sa.email}"
}

# ==================== SECRET MANAGER ====================

resource "google_secret_manager_secret" "registry_jwt_secret" {
  secret_id = "REGISTRY_JWT_SECRET"
  replication {
    auto {}
  }
}

resource "random_password" "registry_jwt_secret" {
  length  = 48
  special = false
}

resource "google_secret_manager_secret_version" "registry_jwt_secret_version" {
  secret      = google_secret_manager_secret.registry_jwt_secret.id
  secret_data = random_password.registry_jwt_secret.result
}

resource "google_secret_manager_secret" "db_url_prod" {
  secret_id = "DATABASE_URL_PROD"
  replication {
    auto {}
  }
}

resource "google_secret_manager_secret_version" "db_url_prod_version" {
  secret      = google_secret_manager_secret.db_url_prod.id
  secret_data = "postgresql://${google_sql_user.app_user_prod.name}:${random_password.db_password_prod.result}@${google_sql_database_instance.patient_registry_postgres.private_ip_address}:5432/${google_sql_database.database_prod.name}?schema=public"
}

resource "google_secret_manager_secret" "db_url_staging" {
  secret_id = "DATABASE_URL_STAGING"
  replication {
    auto {}
  }
}

resource "google_secret_manager_secret_version" "db_url_staging_version" {
  secret      = google_secret_manager_secret.db_url_staging.id
  secret_data = "postgresql://${google_sql_user.app_user_staging.name}:${random_password.db_password_staging.result}@${google_sql_database_instance.patient_registry_postgres.private_ip_address}:5432/${google_sql_database.database_staging.name}?schema=public"
}

resource "google_secret_manager_secret_iam_member" "cloud_run_jwt_access" {
  secret_id = google_secret_manager_secret.registry_jwt_secret.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.cloud_run_sa.email}"
}

resource "google_secret_manager_secret_iam_member" "cloud_run_db_prod_access" {
  secret_id = google_secret_manager_secret.db_url_prod.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.cloud_run_sa.email}"
}

resource "google_secret_manager_secret_iam_member" "cloud_run_db_staging_access" {
  secret_id = google_secret_manager_secret.db_url_staging.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.cloud_run_sa.email}"
}

# ==================== ARTIFACT REGISTRY ====================

resource "google_artifact_registry_repository" "cloud_run_source_deploy" {
  location      = var.region
  repository_id = "patient-registry"
  format        = "DOCKER"
}

resource "google_artifact_registry_repository_iam_member" "github_actions_push" {
  location   = google_artifact_registry_repository.cloud_run_source_deploy.location
  repository = google_artifact_registry_repository.cloud_run_source_deploy.name
  role       = "roles/artifactregistry.writer"
  member     = "serviceAccount:${google_service_account.github_actions_sa.email}"
}

# ==================== CLOUD RUN ====================
#
# CI runs `prisma migrate deploy` via this job before deploying the API
# service, the same sequencing Sudarad uses.

resource "google_cloud_run_v2_job" "database_migrate" {
  name                = "patient-registry-migrate"
  location            = var.region
  deletion_protection = false

  template {
    template {
      containers {
        # Placeholder image for initial creation; CI/CD replaces this on first deploy
        image   = "us-docker.pkg.dev/cloudrun/container/hello"
        command = ["node"]
        args    = ["node_modules/prisma/build/index.js", "migrate", "deploy"]
      }
      # Direct VPC egress (no Serverless VPC Access connector VMs to pay for).
      vpc_access {
        network_interfaces {
          network    = google_compute_network.vpc.name
          subnetwork = google_compute_subnetwork.subnet.name
        }
        egress = "PRIVATE_RANGES_ONLY"
      }
      service_account = google_service_account.cloud_run_sa.email
    }
  }

  lifecycle {
    ignore_changes = [template] # CI/CD manages image and env
  }
}

resource "google_cloud_run_v2_service" "api" {
  name                = "patient-registry-api"
  location            = var.region
  deletion_protection = false

  template {
    containers {
      image = "us-docker.pkg.dev/cloudrun/container/hello" # Placeholder; CI/CD replaces
      resources {
        limits = {
          cpu    = "1"
          memory = "512Mi"
        }
      }
    }
    # Direct VPC egress (no Serverless VPC Access connector VMs to pay for).
    vpc_access {
      network_interfaces {
        network    = google_compute_network.vpc.name
        subnetwork = google_compute_subnetwork.subnet.name
      }
      egress = "PRIVATE_RANGES_ONLY"
    }
    service_account = google_service_account.cloud_run_sa.email
    scaling {
      min_instance_count = 0
      max_instance_count = 3
    }
  }

  lifecycle {
    ignore_changes = [template]
  }
}

# Declared and imported 2026-09-22 — previously deployed imperatively by CI
# only, same as the api-staging/frontend-dev services below. Matches the
# live service's real config: same region/service account/VPC access as
# prod, just a separate deployment target.
resource "google_cloud_run_v2_service" "api_staging" {
  name                = "patient-registry-api-staging"
  location            = var.region
  deletion_protection = false

  template {
    containers {
      image = "us-docker.pkg.dev/cloudrun/container/hello" # Placeholder; CI/CD replaces
      resources {
        limits = {
          cpu    = "1"
          memory = "512Mi"
        }
      }
    }
    # Direct VPC egress (no Serverless VPC Access connector VMs to pay for).
    vpc_access {
      network_interfaces {
        network    = google_compute_network.vpc.name
        subnetwork = google_compute_subnetwork.subnet.name
      }
      egress = "PRIVATE_RANGES_ONLY"
    }
    service_account = google_service_account.cloud_run_sa.email
    scaling {
      min_instance_count = 0
      max_instance_count = 3
    }
  }

  lifecycle {
    ignore_changes = [template]
  }
}

# Declared and imported 2026-09-22 — a static frontend with no DB/VPC
# needs, so (matching its live config) it uses the default compute service
# account rather than cloud_run_sa and has no vpc_access block.
resource "google_cloud_run_v2_service" "frontend_dev" {
  name                = "patient-registry-frontend-dev"
  location            = var.region
  deletion_protection = false

  template {
    containers {
      image = "us-docker.pkg.dev/cloudrun/container/hello" # Placeholder; CI/CD replaces
      resources {
        limits = {
          cpu    = "1"
          memory = "512Mi"
        }
      }
    }
    scaling {
      min_instance_count = 0
      max_instance_count = 2
    }
  }

  lifecycle {
    ignore_changes = [template]
  }
}

# ==================== MONITORING ====================

resource "google_monitoring_notification_channel" "email_alert" {
  display_name = "Patient Registry Alerts"
  type         = "email"
  labels = {
    email_address = var.alert_email
  }
}

resource "google_monitoring_alert_policy" "api_5xx" {
  display_name = "Patient Registry API 5xx spike"
  combiner     = "OR"
  conditions {
    display_name = "5xx rate"
    condition_threshold {
      filter          = "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"patient-registry-api\" AND metric.type=\"run.googleapis.com/request_count\" AND metric.labels.response_code_class=\"5xx\""
      comparison      = "COMPARISON_GT"
      threshold_value = 5
      duration        = "60s"
      aggregations {
        alignment_period   = "60s"
        per_series_aligner = "ALIGN_RATE"
      }
    }
  }
  notification_channels = [google_monitoring_notification_channel.email_alert.name]
}

data "google_project" "project" {}
