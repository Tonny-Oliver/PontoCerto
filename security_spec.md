# Security Specification — PontoCerto Schedules & Team Rules (Phase 0)

## 1. Data Invariants

1. **Supervisor-Only Writes**: Only an authenticated supervisor (`tonny.azin@gmail.com` with verified email or an existing UID in `/admins/{uid}`) may create, update, or delete any document in `/schedules/{scheduleId}` or `/teamRules/{ruleId}`.
2. **PII-Free Public Consultation**: Documents in `/schedules/{scheduleId}` strictly forbid PII fields (no email, phone, CPF, or address) via `hasOnly(...)`. Employees may read only documents where `isPublished == true`.
3. **Admin-Only Team Rules (No List Scraping)**: Documents in `/teamRules/{ruleId}` are readable (`get`) and writable (`create`, `update`, `delete`) exclusively by authorized supervisors (`isAdmin()`). `allow list` is denied (`false`) because clients always resolve rules by deterministic `teamKey` document ID.
4. **Immutable Ownership & Timestamps**: `createdAt` must equal `request.time` on creation and never change on update; `updatedAt` must always equal `request.time`; `updatedBy` must always equal `request.auth.uid`; `teamKey` must match `ruleId` on creation and remain immutable on update.
5. **Strict ID & Payload Sizing**: Every document ID (`scheduleId`, `adminUid`, `ruleId`) must satisfy `isValidId()` (`<= 128` chars, `^[a-zA-Z0-9_\-]+$`). Every string has explicit min/max `.size()` bounds, `days` is strictly a map with `.size() <= 31`, and all arrays in `teamRules` are strictly bounded (`blockedWeekdays <= 7`, `blockedDates <= 31`, `incompatiblePairs <= 50`) with first-element type validation.
6. **No New Admin Registration (Locked)**: Creation and updates in `/admins/{adminUid}` are strictly denied (`allow create, update: if false`) for all users until explicitly re-enabled. Existing delegated admins remain readable only by themselves or the bootstrapped admin, and only the bootstrapped admin may list or revoke them.
7. **Verified Email Requirement**: Spoofed tokens where `email_verified != true` are strictly rejected even if the email string matches the bootstrapped admin.

## 2. The "Dirty Dozen" Attack Payloads (+ Team Rules Attacks)

1. **Unauthenticated Schedule Write**: Anonymous/signed-out client attempts `setDoc('/schedules/2026-11_joao', validSchedule)` -> MUST return `PERMISSION_DENIED`.
2. **Non-Admin Authenticated Write**: Regular signed-in Google user (not in `/admins` and not `tonny.azin@gmail.com`) attempts to create a schedule -> MUST return `PERMISSION_DENIED`.
3. **Email Spoofing Attack**: Token with `email: 'tonny.azin@gmail.com'` and `email_verified: false` attempts to write a schedule -> MUST return `PERMISSION_DENIED`.
4. **Shadow Field Injection (Ghost Field)**: Verified admin sends valid schedule plus extra key `isAdmin: true` or `email: 'leak@test.com'` -> MUST return `PERMISSION_DENIED`.
5. **Oversized String / Denial of Wallet**: Verified admin sends `employeeName` with 500 characters (`> 80`) -> MUST return `PERMISSION_DENIED`.
6. **Document ID Poisoning**: Verified admin attempts to write to `/schedules/bad$id!with*symbols` or an ID > 128 chars -> MUST return `PERMISSION_DENIED`.
7. **Invalid `monthKey` Pattern**: Verified admin sends `monthKey: '2026/11'` (violating `^[0-9]{4}-[0-9]{2}$`) -> MUST return `PERMISSION_DENIED`.
8. **Oversized `days` Map**: Verified admin sends a `days` map with 35 entries (`> 31`) -> MUST return `PERMISSION_DENIED`.
9. **Identity Spoofing on `updatedBy`**: Verified admin attempts to write `updatedBy: 'another-uid'` instead of `request.auth.uid` -> MUST return `PERMISSION_DENIED`.
10. **Client-Forged Timestamp**: Verified admin attempts to set `createdAt` or `updatedAt` to a past timestamp instead of `request.time` -> MUST return `PERMISSION_DENIED`.
11. **Immutable `createdAt` Mutation**: Verified admin attempts to alter `createdAt` during an `update` -> MUST return `PERMISSION_DENIED`.
12. **Self-Assigned Admin Escalation**: Non-bootstrapped authenticated user attempts to create `/admins/{ownUid}` with `role: 'admin'` -> MUST return `PERMISSION_DENIED`.
13. **Locked New Admin Creation**: Even the verified bootstrapped admin attempting to create a new `/admins/{newUid}` while admin registration is locked -> MUST return `PERMISSION_DENIED`.
14. **Unauthenticated Team Rule Read/Write**: Signed-out user attempts to `get` or `create` `/teamRules/motoristas` -> MUST return `PERMISSION_DENIED`.
15. **Team Rule Oversized Array / Invalid Rotation Pattern**: Verified admin attempts to save `/teamRules/motoristas` with `incompatiblePairs` > 50 or `rotationPattern: 'invalid'` or `teamKey != ruleId` -> MUST return `PERMISSION_DENIED`.
16. **Team Rule Collection List Scraping**: Any user attempts `list` on `/teamRules` -> MUST return `PERMISSION_DENIED`.
