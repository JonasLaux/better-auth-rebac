# Security

This independent beta has not had a security audit. For a suspected authorization issue, contact the repository maintainers privately using GitHub private vulnerability reporting if available. Include the package version, a minimal policy, synthetic grants, and expected versus actual access. Keep credentials, session cookies, and customer data out of reports.

The host application authenticates users, chooses a trusted tenant and target, and controls who may modify grants. Never expose the plugin's server methods as generic HTTP endpoints. Review the lifecycle and transaction limits in the README before deploying.
