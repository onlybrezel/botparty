#!/usr/bin/env bash
# Fixed secrets for throwaway test stacks. Sourced by the test scripts.

write_secret() {
  printf '%s' "$2" > "${SECRET_DIR}/$1"
  chmod 600 "${SECRET_DIR}/$1"
}

write_test_secrets() {
  write_secret db_password 'test-database-password'
  write_secret api_database_url 'postgresql://botparty:test-database-password@postgres:5432/botparty?schema=public&connection_limit=10&pool_timeout=5&connect_timeout=5&sslmode=disable'
  write_secret redis_password 'test-redis-password'
  write_secret object_storage_secret_access_key 'test-object-storage-password'
  write_secret livekit_api_secret 'test-livekit-secret-at-least-32-characters'
  write_secret jwt_secret 'test-jwt-secret-at-least-32-characters'
  write_secret jwt_refresh_secret 'test-refresh-secret-at-least-32-characters'
  write_secret robot_jwt_secret 'test-robot-secret-at-least-32-characters'
  write_secret webhook_secret_encryption_key 'test-webhook-key-at-least-32-characters'
  write_secret payout_destination_encryption_key 'test-payout-key-at-least-32-characters'
  write_secret metrics_password 'test-metrics-password'
  write_secret alertmanager_webhook_url ''
  write_secret smtp_password ''
  write_secret seed_admin_password 'E2eAdminPassword!2026'
  write_secret seed_demo_user_password 'E2eDemoPassword!2026'
}
