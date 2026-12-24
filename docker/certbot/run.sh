#!/bin/sh
# Gets a Let's Encrypt certificate for DOMAIN, keeps it renewed and copies it
# to docker/nginx/ssl. nginx notices the new file and reloads.
set -eu

owner="$(stat -c %u /ssl)"
live="/etc/letsencrypt/live/${DOMAIN}"
trap 'exit 0' TERM INT

install_certificate() {
  if cmp -s "${live}/fullchain.pem" /ssl/fullchain.pem; then return 0; fi
  for name in privkey fullchain; do
    cp -L "${live}/${name}.pem" "/ssl/.${name}.new"
    chown "${owner}:${CERT_GID}" "/ssl/.${name}.new"
    chmod 640 "/ssl/.${name}.new"
    mv "/ssl/.${name}.new" "/ssl/${name}.pem"
  done
  echo "Certificate for ${DOMAIN} installed."
}

while :; do
  if certbot certonly --non-interactive --agree-tos --no-eff-email --keep-until-expiring \
    --webroot --webroot-path /var/www/acme --email "${ADMIN_EMAIL}" \
    --cert-name "${DOMAIN}" --domain "${DOMAIN}"; then
    install_certificate
    pause=43200
  else
    echo "No certificate yet. ${DOMAIN} must point to this server and port 80 must be open. Trying again in an hour." >&2
    pause=3600
  fi
  sleep "${pause}" &
  wait $!
done
