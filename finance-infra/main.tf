# 1. Create Folder (Requires Org ID)
resource "google_folder" "finance_department" {
  count        = var.org_id != "" ? 1 : 0
  display_name = "Finance-Dept"
  parent       = "organizations/${var.org_id}"
}

# 2. Create Project
resource "google_project" "finance_project" {
  count           = var.org_id != "" ? 1 : 0
  name            = "Finance Project"
  project_id      = "fin-proj-${random_id.id.hex}"
  folder_id       = google_folder.finance_department[0].name
  billing_account = var.billing_account
}

resource "random_id" "id" {
  byte_length = 4
}

# 3. VPC Network
resource "google_compute_network" "finance_vpc" {
  name                    = "finance-vpc"
  auto_create_subnetworks = false
}

# 4. Subnetwork
resource "google_compute_subnetwork" "finance_subnet" {
  name          = "finance-subnet"
  ip_cidr_range = "10.0.1.0/24"
  region        = var.region
  network       = google_compute_network.finance_vpc.id
}

# 5. VM Instance
resource "google_compute_instance" "finance_vm" {
  name         = "finance-app-server"
  machine_type = "e2-medium"
  zone         = var.zone

  boot_disk {
    initialize_params {
      image = "debian-cloud/debian-11"
    }
  }

  network_interface {
    network    = google_compute_network.finance_vpc.id
    subnetwork = google_compute_subnetwork.finance_subnet.id
    access_config {
      # Include this block to give the VM an external IP
    }
  }

  metadata_startup_script = "echo 'Finance Server Ready' > /var/www/html/index.html"
}

# 6. Storage Bucket (from previous step)
resource "google_storage_bucket" "finance_bucket" {
  name          = "finance-data-bucket-${random_id.id.hex}"
  location      = var.region
  force_destroy = true
  uniform_bucket_level_access = true
}
