# How long data is kept

The API deletes old data every six hours. The periods are in days and can be changed in `.env`;
0 keeps the data forever.

| Data | Default | Setting |
| --- | --- | --- |
| Chat messages | 30 | `CHAT_RETENTION_DAYS` |
| Recordings | 30 | `RECORDING_RETENTION_DAYS` |
| Usage statistics | 90, or until consent is withdrawn | `ANALYTICS_RETENTION_DAYS` |
| Bans and timeouts that ended | 180 | `MODERATION_RETENTION_DAYS` |
| Staff actions | 180 | `ADMIN_AUDIT_LOG_RETENTION_DAYS` |
| Payment messages (contents) | 30 | `BILLING_WEBHOOK_PAYLOAD_RETENTION_DAYS` |
| Notifications | 180 | |
| Email confirmation links | until they expire | |
| Backups | 30 | `BACKUP_RETENTION_DAYS` |

Server logs are limited by size: 5 files of 10 MB for each service.

The record of staff actions contains names as text. After an account is deleted, its name stays there
until the entry expires. The record holds no passwords, email addresses or message contents.

Deleting an account removes the personal details. Bookings and payouts stay for ten years as the law
requires. The account export contains the account, robots, sessions, chat, moderation, statistics,
credits, payments and recordings.

If you change a period, check that your privacy policy still matches.
