# Print It architecture

[Object storage](OBJECT_STORAGE.md) describes the local and S3 adapters, access control, and the media rollout procedure.

## Database design

The current PostgreSQL schema has 16 application tables after `1795824007000`. It adds password reset challenges, account rate limits, and a credential version on users. The submission export shows the implemented relationships. [Implemented ERD](../submission/DATABASE_ERD.svg)

- v1.4 design before notifications and password recovery [Mermaid ERD v1.4](Print_It_ERD_v1_4.mmd), [editable Draw.io ERD v1.4](Print_It_ERD_v1_4_Editable.drawio), [schema rules](ERD_RULES_AR.md), and [review DDL with the account additions](schema_review.sql).
- Historical baseline [Mermaid ERD v1.3](Print_It_ERD_v1_3.mmd) and [editable Draw.io ERD v1.3](Print_It_ERD_v1_3_Editable.drawio).
