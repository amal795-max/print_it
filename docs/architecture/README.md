# Print It architecture

[Object storage](OBJECT_STORAGE.md) describes the local and S3 adapters, access control, and the media rollout procedure.

## Database design

The PostgreSQL schema has 18 application tables after `1795824010000`. The submission export shows the 16-table baseline after account recovery, before the notification email outbox and chat. [Implemented ERD](../submission/DATABASE_ERD.svg)

- The extended inbox and email outbox follow the [notification architecture](notifications.md).
- Custom request messages and optional Socket.IO invalidations are described in [chat and realtime](realtime.md).
- v1.4 design before notifications and password recovery [Mermaid ERD v1.4](Print_It_ERD_v1_4.mmd), [editable Draw.io ERD v1.4](Print_It_ERD_v1_4_Editable.drawio), [schema rules](ERD_RULES_AR.md), and [review DDL with the account additions](schema_review.sql).
- Historical baseline [Mermaid ERD v1.3](Print_It_ERD_v1_3.mmd) and [editable Draw.io ERD v1.3](Print_It_ERD_v1_3_Editable.drawio).
