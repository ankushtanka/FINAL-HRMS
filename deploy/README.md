# Deployment (Proxmox VPS → k3s → Helm → Envoy Gateway, images on GHCR)

```
git push develop|main → GitHub Actions → build image → ghcr.io/<owner>/<repo>:<sha>
                                        → SSH to VPS → helm upgrade --install (ns hrms-dev | hrms-prod)
Internet → Envoy Gateway (eg, ns envoy-gateway-system) → HTTPRoute → Service → Pod
```

- `helm/infinitive-hrms/` – app chart (`values-dev.yaml`, `values-prod.yaml`)
- `cluster/gateway.yaml` – GatewayClass + Gateway (80/443) + HTTP→HTTPS redirect
- `cluster/cluster-issuer.yaml` – Let's Encrypt via cert-manager

## GitHub setup (Environments: `develop` and `main`)
Secrets: `SSH_HOST`, `SSH_USER`, `SSH_PRIVATE_KEY`, `SSH_PORT` (optional), `APP_ENV_FILE` (full .env content),
`GHCR_PULL_TOKEN` (PAT with `read:packages`)
Variables: `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_DEMO_MODE`

`APP_ENV_FILE` must contain at least: MONGODB_URI, MONGODB_DB, JWT_SECRET, ENCRYPTION_KEY,
INTEGRATION_ENCRYPTION_KEY, CRON_SECRET, NEXT_PUBLIC_APP_URL, SMTP_*; plus WHATSAPP_* / MICROSOFT_* if used.
Format: plain `KEY=value` lines (no quotes, no `export`).

Hostnames: prod `hr.infinitivecloud.com`, dev `dev-hr.infinitivecloud.com` (set in `cluster/gateway.yaml` and the values files).
.
