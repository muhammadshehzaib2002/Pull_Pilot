# Pull Pilot bundled TFLint config: the built-in Terraform ruleset only.
# No plugin blocks (plugins are executables) and no module evaluation.
config {
  call_module_type = "none"
  force            = true
}

plugin "terraform" {
  enabled = true
  preset  = "recommended"
}
